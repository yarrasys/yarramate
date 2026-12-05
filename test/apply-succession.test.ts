import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runCli } from '../src/cli.js'

/**
 * A scoped succession through operations (#606, ADR 0109). The document format
 * took `{ subject, inRespectOf }` and operations took strings only, so a client
 * that writes through operations could not answer `succession-unscoped`.
 */

const manifest = `format: yarramate/workspace/v1
id: succession
documents:
  - architecture/main.yaml
profiles: []
projections: []
adapterMappings: []
evidence: []
`

const model = (supersedes: string) => `format: yarramate/v1
id: main
profile: yarramate/core@0.1
concepts:
  - id: zoekt
    kind: applicationComponent
    name: Zoekt
    status: current
${supersedes}  - id: es-indexer
    kind: applicationComponent
    name: Elasticsearch indexer
    status: current
  - id: sphinx
    kind: applicationComponent
    name: Sphinx
    status: current
relationships: []
`

const update = (body: string) => `  - op: update-concept
    document: architecture/main.yaml
    concept:
      id: zoekt
${body}`

const scopedEntry = `      supersedes:
        - subject: es-indexer
          inRespectOf: code search
`

const retract = `  - op: update-concept
    document: architecture/main.yaml
    concept:
      id: zoekt
    remove: [supersedes]
`

let workspace = ''

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), 'yarramate-apply-succession-'))
  mkdirSync(join(workspace, 'architecture'))
  writeFileSync(join(workspace, 'workspace.yaml'), manifest, 'utf8')
})

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true })
})

const given = (supersedes: string): void => {
  writeFileSync(join(workspace, 'architecture/main.yaml'), model(supersedes), 'utf8')
}

const written = (): string =>
  readFileSync(join(workspace, 'architecture/main.yaml'), 'utf8')

const apply = (...operations: readonly string[]) => {
  writeFileSync(
    join(workspace, 'operations.yaml'),
    `format: yarramate/operations/v1\noperations:\n${operations.join('')}`,
    'utf8',
  )
  return runCli(['apply', 'operations.yaml', 'workspace.yaml'], workspace)
}

const succeeds = (result: ReturnType<typeof apply>): void => {
  expect(result.exitCode, result.stderr + result.stdout).toBe(0)
}

/** The lineage claims of the workspace as it now compiles. */
const lineage = () => {
  const result = runCli(['export', 'graph', 'workspace.yaml'], workspace)
  expect(result.exitCode, result.stderr).toBe(0)
  const graph = JSON.parse(result.stdout) as {
    claims: readonly {
      id: string
      predicate: string
      object: { ref?: string; value?: string }
    }[]
  }
  return graph.claims
    .filter(({ predicate }) => predicate.startsWith('yarramate/lineage/'))
    .map(({ predicate, object }) => [predicate, object.ref ?? object.value])
}

/** Whether the shipped catalogue is still asking `succession-unscoped`. */
const asking = (): boolean => {
  const result = runCli(['ask', 'workspace.yaml', '--open', '--json'], workspace)
  expect(result.exitCode, result.stderr).toBe(0)
  const { report } = JSON.parse(result.stdout) as {
    report: {
      waves: readonly { questions: readonly { id: string; open: boolean }[] }[]
    }
  }
  const question = report.waves
    .flatMap(({ questions }) => questions)
    .find(({ id }) => id.endsWith('#succession-unscoped'))
  if (question === undefined) throw new Error('the catalogue lost the question')
  return question.open
}

describe('operations can write a scoped succession', () => {
  it('lands it on a new concept, and the respect compiles to its claim', () => {
    given('')
    succeeds(
      apply(`  - op: add-concept
    document: architecture/main.yaml
    concept:
      id: blackbird
      kind: applicationComponent
      name: Blackbird
${scopedEntry}`),
    )
    expect(lineage()).toEqual([
      ['yarramate/lineage/supersedes', 'es-indexer'],
      ['yarramate/lineage/supersedes-respect', 'code search'],
    ])
  })

  it.each([
    ['no list yet', ''],
    ['a block list', '    supersedes:\n      - sphinx\n'],
    ['a flow list', '    supersedes: [sphinx]\n'],
  ])('appends it to a concept with %s', (_shape, supersedes) => {
    given(supersedes)
    succeeds(apply(update(scopedEntry)))
    expect(written()).toMatch(/subject: es-indexer,?\s+inRespectOf: code search/)
    expect(lineage()).toContainEqual([
      'yarramate/lineage/supersedes-respect',
      'code search',
    ])
    expect(lineage()).toHaveLength(supersedes === '' ? 2 : 3)
  })

  it('takes both shapes in one list', () => {
    given('')
    succeeds(
      apply(
        update(`      supersedes:
        - sphinx
        - subject: es-indexer
          inRespectOf: code search
`),
      ),
    )
    expect(lineage()).toHaveLength(3)
  })

  it('leaves the bare form as it was', () => {
    given('')
    succeeds(apply(update('      supersedes:\n        - es-indexer\n')))
    expect(written()).toContain('    supersedes:\n      - es-indexer\n')
    expect(lineage()).toEqual([['yarramate/lineage/supersedes', 'es-indexer']])
  })

  it.each([
    ['no respect', 'subject: es-indexer', "required property 'inRespectOf'"],
    [
      'a property of its own',
      'subject: es-indexer\n          inRespectOf: code search\n          since: 2026',
      'Property "since" is not allowed',
    ],
    ['an empty respect', 'subject: es-indexer\n          inRespectOf: ""', 'must not be blank'],
  ])('refuses an entry with %s, where it was written', (_fault, entry, message) => {
    given('')
    const before = written()
    const result = apply(update(`      supersedes:\n        - ${entry}\n`))
    expect(result.exitCode).toBe(1)
    const line = (result.stderr + result.stdout)
      .split('\n')
      .find((one) => one.includes(message))
    expect(line).toMatch(/^operations\.yaml:\d+:\d+ error YM201 /)
    expect(written()).toBe(before)
  })

  // `update-concept` appends (ADR 0062), so recording the respect on a bare
  // entry is a retraction and a write, in one batch.
  it('closes succession-unscoped by replacing a bare entry', () => {
    given('    supersedes:\n      - es-indexer\n')
    expect(asking()).toBe(true)

    succeeds(apply(retract, update(scopedEntry)))

    expect(asking()).toBe(false)
    expect(lineage()).toEqual([
      ['yarramate/lineage/supersedes', 'es-indexer'],
      ['yarramate/lineage/supersedes-respect', 'code search'],
    ])
  })
})
