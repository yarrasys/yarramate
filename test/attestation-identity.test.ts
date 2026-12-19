import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Ajv2020Module from 'ajv/dist/2020.js'
import { afterEach, describe, expect, it } from 'vitest'
import {
  compileWorkspace,
  compileWorkspaceWithProfileContext,
  evaluateCatalogue,
  loadQuestionCatalogue,
  deriveAttestationStaleness,
  reconcileEvidenceReports,
} from '../src/index.js'
import { runCli } from '../src/cli.js'
import { attestationClaimId } from '../src/graph-claims.js'
import graphSchema from '../schema/yarramate-graph-v2.schema.json' with { type: 'json' }

// A sign-off is its subject, its topic and its authority (ADR 0172, #679).

const document = (attestations: string, extra = '') =>
  'format: yarramate/v1\n' +
  'id: main\n' +
  'profile: yarramate/core@0.1\n' +
  'concepts:\n' +
  '  - id: pm\n    kind: stakeholder\n    name: Project manager\n' +
  '  - id: sponsor\n    kind: stakeholder\n    name: Sponsor\n' +
  '  - id: checkout\n    kind: applicationComponent\n    name: Checkout\n' +
  (attestations === '' ? '' : `    attestations:\n${attestations}`) +
  extra +
  'relationships: []\n'

const entry = (topic: string, by: string, on: string, recordedBy?: string) =>
  `      - topic: ${topic}\n        by: ${by}\n` +
  (recordedBy === undefined ? '' : `        recordedBy: ${recordedBy}\n`) +
  `        on: "${on}"\n`

const compile = (attestations: string) =>
  compileWorkspace([{ path: 'main.yaml', source: document(attestations) }])

const attestationIds = (attestations: string): readonly string[] => {
  const result = compile(attestations)
  if (!result.ok) throw new Error(result.diagnostics.map(({ code }) => code).join(','))
  return result.graph.claims
    .filter(({ predicate }) => predicate.startsWith('yarramate/attestation/'))
    .map(({ id }) => id)
}

describe('an attestation is its subject, its topic and its authority', () => {
  it('two authorities on one topic are two claims, and the first keeps its id when the second arrives', () => {
    const alone = attestationIds(entry('adequacy', 'pm', '2026-08-01'))
    const both = attestationIds(
      entry('adequacy', 'pm', '2026-08-01') + entry('adequacy', 'sponsor', '2026-08-02'),
    )
    expect(alone).toEqual([attestationClaimId('checkout', 'adequacy', 'pm')])
    expect(both).toHaveLength(2)
    expect(both).toContain(alone[0])
    expect(both).toContain(attestationClaimId('checkout', 'adequacy', 'sponsor'))
  })

  it('the id is subject, topic and the hex of the authority; the owner is what comes before the first tilde', () => {
    const [id] = attestationIds(entry('adequacy', 'pm', '2026-08-01'))
    expect(id).toBe('checkout~attestation-adequacy-706d')
    expect(id!.split('~')[0]).toBe('checkout')
  })

  it('no two (topic, authority) pairs give one id, hyphens in a topic included', () => {
    const topics = ['a', 'a-b', 'a-', 'a--b', 'b-706d', 'a-b-706d']
    const authorities = ['pm', 'sponsor', 'pm-2', 'p']
    const ids = topics.flatMap((topic) =>
      authorities.map((authority) => attestationClaimId('checkout', topic, authority)),
    )
    expect(new Set(ids).size).toBe(topics.length * authorities.length)
    // The last segment is the authority and the rest is the topic, whatever the topic holds.
    for (const [position, id] of ids.entries()) {
      const rest = id.slice('checkout~attestation-'.length)
      const cut = rest.lastIndexOf('-')
      expect(rest.slice(0, cut)).toBe(topics[Math.floor(position / authorities.length)])
    }
  })

  it('the compiled graph validates against the published graph v2 schema', () => {
    const result = compile(
      entry('adequacy', 'pm', '2026-08-01') +
        entry('adequacy', 'sponsor', '2026-08-02') +
        entry('release-readiness', 'pm', '2026-08-03', 'agent'),
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const Ajv2020 = Ajv2020Module.default
    const validate = new Ajv2020({ allErrors: true }).compile(graphSchema)
    expect(validate(result.graph), JSON.stringify(validate.errors ?? [])).toBe(true)
  })

  it('a changed day by the same authority keeps the id', () => {
    const early = attestationIds(entry('adequacy', 'pm', '2026-08-01'))
    const late = attestationIds(entry('adequacy', 'pm', '2026-09-30', 'agent'))
    expect(late).toEqual(early)
  })
})

describe('YM317: an authority stands behind a topic once', () => {
  const refused = (attestations: string) => {
    const result = compile(attestations)
    expect(result.ok).toBe(false)
    return result.ok ? [] : result.diagnostics.filter(({ code }) => code === 'YM317')
  }

  it('refuses a second entry by the same authority on a topic, whatever its day or recorder', () => {
    for (const second of [
      entry('adequacy', 'pm', '2026-08-01'),
      entry('adequacy', 'pm', '2026-09-30'),
      entry('adequacy', 'pm', '2026-08-01', 'agent'),
      entry('adequacy', 'pm', '2026-09-30', 'another-agent'),
    ]) {
      const diagnostics = refused(entry('adequacy', 'pm', '2026-08-01') + second)
      expect(diagnostics).toHaveLength(1)
      expect(diagnostics[0]!.message).toContain('Concept "checkout" records topic "adequacy" by "pm" more than once')
    }
  })

  it('anchors at the repeat and names the first, and says what to do', () => {
    const [diagnostic] = refused(
      entry('adequacy', 'pm', '2026-08-01') + entry('adequacy', 'pm', '2026-09-30'),
    )
    expect(diagnostic).toMatchObject({
      severity: 'error',
      code: 'YM317',
      pointer: '/concepts/2/attestations/1/by',
    })
    expect(diagnostic!.message).toMatch(/\(first at \d+:\d+\)/)
    expect(diagnostic!.message).toContain('change the day of the entry that is there')
  })

  it('lists each repeat, and accepts another topic or another authority', () => {
    expect(
      refused(
        entry('adequacy', 'pm', '2026-08-01') +
          entry('adequacy', 'pm', '2026-08-02') +
          entry('adequacy', 'pm', '2026-08-03'),
      ),
    ).toHaveLength(2)
    expect(compile(entry('adequacy', 'pm', '2026-08-01') + entry('review', 'pm', '2026-08-01')).ok).toBe(true)
    expect(compile(entry('adequacy', 'pm', '2026-08-01') + entry('adequacy', 'sponsor', '2026-08-01')).ok).toBe(true)
  })

  it('leaves an authority that is not in the model to YM304', () => {
    const result = compile(entry('adequacy', 'nobody', '2026-08-01') + entry('adequacy', 'nobody', '2026-08-02'))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.diagnostics.map(({ code }) => code).sort()).toEqual(['YM304', 'YM304'])
  })
})

describe('what reads attestations with two authorities on one topic', () => {
  const catalogue =
    'format: yarramate/question-catalogue/v1\n' +
    'id: attest\n' +
    'version: "1.0"\n' +
    'profile: yarramate/core@0.1\n' +
    'waves:\n' +
    '  - id: assurance\n' +
    '    name: Assurance\n' +
    'questions:\n' +
    '  - id: component-unattested\n' +
    '    wave: assurance\n' +
    '    scope: subject\n' +
    '    subjects:\n' +
    '      kinds: ["yarramate/core@0.1#applicationComponent"]\n' +
    '    trigger:\n' +
    '      - condition: missing-attestation\n' +
    '        topic: adequacy\n' +
    '    question: Who signed off {subject.name}?\n' +
    '    materiality: An unattested component carries nobody judgment.\n' +
    '    authority: human\n' +
    '    resolution: Record an adequacy attestation.\n'

  const open = (attestations: Readonly<Record<string, string>>) => {
    const components = Object.entries(attestations)
      .map(
        ([id, entries]) =>
          `  - id: ${id}\n    kind: applicationComponent\n    name: ${id}\n` +
          (entries === '' ? '' : `    attestations:\n${entries}`),
      )
      .join('')
    const compiled = compileWorkspaceWithProfileContext([
      {
        path: 'main.yaml',
        source:
          'format: yarramate/v1\nid: main\nprofile: yarramate/core@0.1\nconcepts:\n' +
          '  - id: pm\n    kind: stakeholder\n    name: PM\n' +
          '  - id: sponsor\n    kind: stakeholder\n    name: Sponsor\n' +
          components +
          'relationships: []\n',
      },
    ])
    if (!compiled.ok) throw new Error(compiled.diagnostics.map(({ message }) => message).join('; '))
    const loaded = loadQuestionCatalogue({ path: 'c.yaml', source: catalogue })
    if (!loaded.ok) throw new Error('catalogue')
    const report = evaluateCatalogue(loaded.catalogue, compiled.graph, compiled.profileContext)
    return report.waves
      .flatMap(({ questions }) => questions)
      .find(({ id }) => id === 'component-unattested')!
      .subjects!.map(({ id }) => id)
  }

  it('missing-attestation asks of a subject nobody has signed off, and one authority is enough', () => {
    expect(
      open({
        unsigned: '',
        'once-signed': entry('adequacy', 'pm', '2026-08-01'),
        'twice-signed': entry('adequacy', 'pm', '2026-08-01') + entry('adequacy', 'sponsor', '2026-08-01'),
      }),
    ).toEqual(['unsigned'])
  })

  it('unconfirmed attestations are one finding per entry, ordered by authority whatever the claim order', () => {
    // The days run against the authorities' order, so only the authority can put pm first.
    const result = compile(
      entry('adequacy', 'sponsor', '2026-08-01', 'agent') + entry('adequacy', 'pm', '2026-08-02', 'agent'),
    )
    if (!result.ok) throw new Error('compile')
    const findingsOf = (graph: typeof result.graph) =>
      reconcileEvidenceReports('main', [], graph).findings.filter(
        (finding) => finding.result === 'unconfirmed-attestation',
      )
    const forward = findingsOf(result.graph)
    expect(forward.map((finding) => 'attestation' in finding && finding.attestation.by)).toEqual(['pm', 'sponsor'])
    const reversed = findingsOf({ ...result.graph, claims: [...result.graph.claims].reverse() })
    expect(JSON.stringify(reversed)).toBe(JSON.stringify(forward))
  })

  it('the same authority twice (a graph nobody compiled) is ordered by day, whatever the claim order', () => {
    const result = compile(entry('adequacy', 'pm', '2026-08-01', 'agent'))
    if (!result.ok) throw new Error('compile')
    const [only] = result.graph.claims.filter(({ predicate }) => predicate.startsWith('yarramate/attestation/'))
    const twice = {
      ...result.graph,
      claims: [
        { ...only!, id: 'checkout~attestation-adequacy-706d-late', object: { value: 'pm 2026-09-01 agent' } },
        { ...only!, id: 'checkout~attestation-adequacy-706d-early', object: { value: 'pm 2026-08-01 agent' } },
      ],
    }
    const days = (graph: typeof twice) =>
      reconcileEvidenceReports('main', [], graph).findings.map(
        (finding) => 'attestation' in finding && finding.attestation.on,
      )
    expect(days(twice)).toEqual(['2026-08-01', '2026-09-01'])
  })
})

describe('stale attestations with two authorities on one topic', () => {
  const workspaces: string[] = []
  afterEach(() => {
    while (workspaces.length > 0) rmSync(workspaces.pop()!, { recursive: true, force: true })
  })
  const git = (cwd: string, date: string | undefined, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'fixture',
        GIT_AUTHOR_EMAIL: 'fixture@test',
        GIT_COMMITTER_NAME: 'fixture',
        GIT_COMMITTER_EMAIL: 'fixture@test',
        ...(date === undefined ? {} : { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }),
      },
    })
  const source = (description: string) =>
    'format: yarramate/v1\nid: policy\nprofile: yarramate/core@0.1\nconcepts:\n' +
    '  - id: dana\n    kind: stakeholder\n    name: Dana\n' +
    '  - id: zed\n    kind: stakeholder\n    name: Zed\n' +
    '  - id: refund-rule\n    kind: businessProcess\n    name: Refund rule\n    status: current\n' +
    `    description: ${description}\n    attestations:\n` +
    entry('signed-off', 'zed', '2026-03-01') +
    entry('signed-off', 'dana', '2026-03-01') +
    'relationships: []\n'

  it('is one finding per entry, ordered by authority, with nothing standing in for the other', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'yarramate-two-authorities-'))
    workspaces.push(workspace)
    mkdirSync(join(workspace, 'architecture'))
    writeFileSync(
      join(workspace, 'workspace.yaml'),
      'format: yarramate/workspace/v1\nid: policy\ndocuments:\n  - architecture/*.yaml\nprofiles: []\nprojections: []\nadapterMappings: []\nevidence: []\n',
    )
    writeFileSync(join(workspace, 'architecture/policy.yaml'), source('Refunds are approved by a human.'))
    git(workspace, undefined, 'init', '-q')
    git(workspace, undefined, 'add', '-A')
    git(workspace, '2026-02-01T10:00:00Z', 'commit', '-q', '-m', 'sign off')
    writeFileSync(join(workspace, 'architecture/policy.yaml'), source('Refunds under $50 are automatic.'))
    git(workspace, undefined, 'add', '-A')
    git(workspace, '2026-04-01T10:00:00Z', 'commit', '-q', '-m', 'reword')
    const result = runCli(['reconcile', 'workspace.yaml'], workspace)
    expect(result.exitCode).toBe(0)
    const report = JSON.parse(result.stdout) as {
      findings: ReadonlyArray<{ result: string; attestation?: { by: string; topic: string } }>
    }
    expect(
      report.findings
        .filter(({ result: kind }) => kind === 'stale-attestation')
        .map(({ attestation }) => `${attestation!.topic} ${attestation!.by}`),
    ).toEqual(['signed-off dana', 'signed-off zed'])
  })

  it('the derivation itself orders by authority, then day, whatever order the entries are written in', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'yarramate-two-authorities-'))
    workspaces.push(workspace)
    mkdirSync(join(workspace, 'architecture'))
    const body = (entries: string, description: string) =>
      'format: yarramate/v1\nid: policy\nprofile: yarramate/core@0.1\nconcepts:\n' +
      '  - id: dana\n    kind: stakeholder\n    name: Dana\n' +
      '  - id: zed\n    kind: stakeholder\n    name: Zed\n' +
      '  - id: refund-rule\n    kind: businessProcess\n    name: Refund rule\n    status: current\n' +
      `    description: ${description}\n    attestations:\n${entries}relationships: []\n`
    // The same authority twice is YM317 to the compiler; the derivation reads the YAML alone, and still orders it.
    const entries =
      entry('signed-off', 'zed', '2026-03-01') +
      entry('signed-off', 'dana', '2026-03-02') +
      entry('signed-off', 'dana', '2026-03-01')
    writeFileSync(join(workspace, 'architecture/policy.yaml'), body(entries, 'Refunds are approved by a human.'))
    git(workspace, undefined, 'init', '-q')
    git(workspace, undefined, 'add', '-A')
    git(workspace, '2026-02-01T10:00:00Z', 'commit', '-q', '-m', 'sign off')
    const changed = body(entries, 'Refunds under $50 are automatic.')
    writeFileSync(join(workspace, 'architecture/policy.yaml'), changed)
    git(workspace, undefined, 'add', '-A')
    git(workspace, '2026-04-01T10:00:00Z', 'commit', '-q', '-m', 'reword')
    const derived = deriveAttestationStaleness(workspace, [
      { path: 'architecture/policy.yaml', source: changed, documentId: 'policy' },
    ])
    expect(derived.findings.map(({ attestation }) => `${attestation.by} ${attestation.on}`)).toEqual([
      'dana 2026-03-01',
      'dana 2026-03-02',
      'zed 2026-03-01',
    ])
  })
})
