import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { applyOperations } from '../src/apply-command.js'
import { compileWorkspaceWithProfileContext } from '../src/compiler.js'
import { projectGraphForCanvas } from '../src/graph-projection.js'
import type { CanvasNode } from '../src/graph-projection.js'
import type { YarramateOperation } from '../src/operations.js'
import { loadWorkspaceManifest } from '../src/workspace.js'
import { carriedRespect, overlayConceptFields, stageSuccessionChange } from '../src/visual-app/subject-form.js'

/**
 * Editing the Supersedes list keeps the respect of every entry it does not
 * touch (#620, ADR 0109). A list edit is a retraction of the whole field and
 * the list written again, so the node has to carry what the entries say.
 */

const document = (supersedes: string) => `format: yarramate/v1
id: main
profile: yarramate/core@0.1
concepts:
  - id: legacy-a
    kind: applicationComponent
    name: Legacy A
  - id: legacy-b
    kind: applicationComponent
    name: Legacy B
  - id: legacy-c
    kind: applicationComponent
    name: Legacy C
  - id: legacy-d
    kind: applicationComponent
    name: Legacy D
  - id: next
    kind: applicationComponent
    name: Next
${supersedes}relationships: []
`

const MIXED = `    supersedes:
      - legacy-a
      - subject: legacy-b
        inRespectOf: reads of the order feed
      - subject: legacy-c
        inRespectOf: nightly batch
`

const project = (source: string) => {
  const result = compileWorkspaceWithProfileContext([{ path: 'main.yaml', source }])
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  return projectGraphForCanvas(result.graph, result.profileContext)
}

const nodeOf = (source: string): CanvasNode => {
  const found = project(source).nodes.find((candidate) => candidate.localId === 'next')
  if (found === undefined) throw new Error('no node')
  return found
}

describe('the Supersedes row writes untouched entries back with their respect', () => {
  const next = nodeOf(document(MIXED))
  const stage = (to: readonly string[]) =>
    stageSuccessionChange(next.document, next.localId, next.supersedes, next.supersedesRespect, to)

  it('removing the bare entry keeps both scoped ones', () => {
    expect(stage(['legacy-b', 'legacy-c'])).toEqual([
      { op: 'update-concept', document: 'main.yaml', concept: { id: 'next' }, remove: ['supersedes'] },
      {
        op: 'update-concept',
        document: 'main.yaml',
        concept: {
          id: 'next',
          supersedes: [
            { subject: 'legacy-b', inRespectOf: 'reads of the order feed' },
            { subject: 'legacy-c', inRespectOf: 'nightly batch' },
          ],
        },
      },
    ])
  })

  it('removing a scoped entry keeps the other, and the bare one stays bare', () => {
    const ops = stage(['legacy-a', 'legacy-c'])
    expect(ops[1]).toMatchObject({
      concept: { supersedes: ['legacy-a', { subject: 'legacy-c', inRespectOf: 'nightly batch' }] },
    })
  })

  it('a retyped row names another predecessor and is written bare', () => {
    const ops = stage(['legacy-d', 'legacy-b', 'legacy-c'])
    expect(ops[1]).toMatchObject({
      concept: {
        supersedes: [
          'legacy-d',
          { subject: 'legacy-b', inRespectOf: 'reads of the order feed' },
          { subject: 'legacy-c', inRespectOf: 'nightly batch' },
        ],
      },
    })
  })

  it('a pure append stays one append and writes only the new entry', () => {
    expect(stage(['legacy-a', 'legacy-b', 'legacy-c', 'legacy-d'])).toEqual([
      {
        op: 'update-concept',
        document: 'main.yaml',
        concept: { id: 'next', supersedes: ['legacy-d'] },
      },
    ])
  })

  it('a change that touches nothing stages nothing', () => {
    expect(stage(['legacy-a', 'legacy-b', 'legacy-c'])).toEqual([])
  })
})

describe('the overlay keeps the respect in step with what is staged', () => {
  const base = nodeOf(document(MIXED))

  it('a second edit before the commit still keeps the respects', () => {
    const first = stageSuccessionChange(base.document, base.localId, base.supersedes, base.supersedesRespect, [
      'legacy-b',
      'legacy-c',
    ])
    const afterFirst = overlayConceptFields(base, first)
    expect(afterFirst.supersedes).toEqual(['legacy-b', 'legacy-c'])
    expect(afterFirst.supersedesRespect).toEqual({
      'legacy-b': 'reads of the order feed',
      'legacy-c': 'nightly batch',
    })
    const second = stageSuccessionChange(
      afterFirst.document,
      afterFirst.localId,
      afterFirst.supersedes,
      afterFirst.supersedesRespect,
      ['legacy-c'],
    )
    const all = [...first, ...second]
    expect(second[1]).toMatchObject({
      concept: { supersedes: [{ subject: 'legacy-c', inRespectOf: 'nightly batch' }] },
    })
    expect(overlayConceptFields(base, all).supersedesRespect).toEqual({ 'legacy-c': 'nightly batch' })
  })

  it('a retraction with nothing written back leaves no respect behind', () => {
    const retract: YarramateOperation = {
      op: 'update-concept',
      document: base.document,
      concept: { id: base.localId },
      remove: ['supersedes'],
    }
    const staged = overlayConceptFields(base, [retract])
    expect(staged.supersedes).toEqual([])
    expect('supersedesRespect' in staged).toBe(false)
  })

  it('clearing another field leaves the respect of the Supersedes list in place', () => {
    const clear: YarramateOperation = {
      op: 'update-concept',
      document: base.document,
      concept: { id: base.localId },
      remove: ['description'],
    }
    const staged = overlayConceptFields(base, [clear])
    expect(staged.supersedes).toEqual(base.supersedes)
    expect(staged.supersedesRespect).toEqual(base.supersedesRespect)
  })

  it('a proposed scoped entry shows its respect, so a later list edit keeps it', () => {
    const proposal: YarramateOperation = {
      op: 'update-concept',
      document: base.document,
      concept: { id: base.localId, supersedes: [{ subject: 'legacy-d', inRespectOf: 'reporting' }] },
    }
    const staged = overlayConceptFields(base, [proposal])
    expect(staged.supersedes).toEqual([...base.supersedes, 'legacy-d'])
    expect(staged.supersedesRespect).toEqual({ ...base.supersedesRespect, 'legacy-d': 'reporting' })
  })
})

describe('through apply, the edit leaves the respects in the file', () => {
  // The manifest resolves its document patterns against a directory; the
  // batch itself is applied in memory and nothing is written back.
  const directory = mkdtempSync(join(tmpdir(), 'yarramate-supersedes-respect-'))
  mkdirSync(join(directory, 'architecture'))
  writeFileSync(join(directory, 'architecture/main.yaml'), document(MIXED), 'utf8')
  afterAll(() => rmSync(directory, { recursive: true, force: true }))
  const workspace = loadWorkspaceManifest(
    {
      path: 'workspace.yaml',
      source:
        'format: yarramate/workspace/v1\nid: respect\ndocuments:\n  - architecture/main.yaml\nprofiles: []\nprojections: []\nadapterMappings: []\nevidence: []\n',
    },
    directory,
  )
  if (!workspace.ok) throw new Error(JSON.stringify(workspace.diagnostics))

  const applied = (source: string, operations: readonly YarramateOperation[]): string => {
    const withPath = operations.map((operation) => ({ ...operation, document: 'architecture/main.yaml' }))
    const outcome = applyOperations({
      workspace: workspace.workspace,
      sources: [{ path: 'architecture/main.yaml', source }],
      operations: {
        path: 'operations.yaml',
        source: `format: yarramate/operations/v1\noperations: ${JSON.stringify(withPath)}\n`,
      },
      manifestDirectory: '',
    })
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.diagnostics))
    return outcome.sources[0]!.source
  }

  it('removing the bare entry keeps the respect of the two scoped ones', () => {
    const node = nodeOf(document(MIXED))
    const text = applied(
      document(MIXED),
      stageSuccessionChange(node.document, node.localId, node.supersedes, node.supersedesRespect, [
        'legacy-b',
        'legacy-c',
      ]),
    )
    expect(text).toContain('inRespectOf: reads of the order feed')
    expect(text).toContain('inRespectOf: nightly batch')
    expect(text).not.toContain('- legacy-a')
    const after = nodeOf(text)
    expect(after.supersedes).toEqual(['legacy-b', 'legacy-c'])
    expect(after.supersedesRespect).toEqual({
      'legacy-b': 'reads of the order feed',
      'legacy-c': 'nightly batch',
    })
  })

  // What the form does for each edit: read the row as the pending edits leave it,
  // write back the respect the pending edits and the committed node carry.
  const editRow = (
    committed: CanvasNode,
    pending: readonly YarramateOperation[],
    to: readonly string[],
  ): readonly YarramateOperation[] => {
    const seen = overlayConceptFields(committed, pending)
    return stageSuccessionChange(
      seen.document,
      seen.localId,
      seen.supersedes,
      carriedRespect(committed.supersedesRespect, seen.supersedesRespect),
      to,
    )
  }

  it('a predecessor retyped away and back keeps the respect the model recorded for it', () => {
    const node = nodeOf(document(MIXED))
    const away = editRow(node, [], ['legacy-a', 'legacy-d', 'legacy-c'])
    const back = editRow(node, away, ['legacy-a', 'legacy-b', 'legacy-c'])
    const text = applied(document(MIXED), [...away, ...back])
    const after = nodeOf(text)
    expect(after.supersedes).toEqual(['legacy-a', 'legacy-b', 'legacy-c'])
    expect(after.supersedesRespect).toEqual({
      'legacy-b': 'reads of the order feed',
      'legacy-c': 'nightly batch',
    })
  })

  it('removing every row and then naming one again keeps its respect', () => {
    const node = nodeOf(document(MIXED))
    const none = editRow(node, [], [])
    const again = editRow(node, none, ['legacy-b'])
    const after = nodeOf(applied(document(MIXED), [...none, ...again]))
    expect(after.supersedes).toEqual(['legacy-b'])
    expect(after.supersedesRespect).toEqual({ 'legacy-b': 'reads of the order feed' })
  })

  it('a predecessor that was never scoped stays bare when it comes back', () => {
    const node = nodeOf(document(MIXED))
    const away = editRow(node, [], ['legacy-d', 'legacy-b', 'legacy-c'])
    const back = editRow(node, away, ['legacy-a', 'legacy-b', 'legacy-c'])
    const after = nodeOf(applied(document(MIXED), [...away, ...back]))
    expect(after.supersedes).toEqual(['legacy-a', 'legacy-b', 'legacy-c'])
    expect(after.supersedesRespect).toEqual({
      'legacy-b': 'reads of the order feed',
      'legacy-c': 'nightly batch',
    })
  })

  it('carriedRespect: what is pending wins, the committed map fills in, nothing stays nothing', () => {
    expect(carriedRespect({ b: 'old', c: 'kept' }, { b: 'new', d: 'added' })).toEqual({ b: 'new', c: 'kept', d: 'added' })
    expect(carriedRespect({ b: 'old' }, undefined)).toEqual({ b: 'old' })
    expect(carriedRespect(undefined, { d: 'added' })).toEqual({ d: 'added' })
    expect(carriedRespect(undefined, undefined)).toBeUndefined()
  })

  it('the form writes the row back through carriedRespect', () => {
    const source = readFileSync(new URL('../src/visual-app/subject-form.tsx', import.meta.url), 'utf8')
    // The respect of what stays staged (the base) and of everything pending (#703).
    expect(source).toContain('carriedRespect(base.supersedesRespect, pending.supersedesRespect)')
  })

  it('two edits staged before one commit land with the respects of what is left', () => {
    const node = nodeOf(document(MIXED))
    const first = stageSuccessionChange(node.document, node.localId, node.supersedes, node.supersedesRespect, [
      'legacy-b',
      'legacy-c',
    ])
    const seen = overlayConceptFields(node, first)
    const second = stageSuccessionChange(seen.document, seen.localId, seen.supersedes, seen.supersedesRespect, [
      'legacy-c',
      'legacy-d',
    ])
    const after = nodeOf(applied(document(MIXED), [...first, ...second]))
    expect(after.supersedes).toEqual(['legacy-c', 'legacy-d'])
    expect(after.supersedesRespect).toEqual({ 'legacy-c': 'nightly batch' })
  })
})
