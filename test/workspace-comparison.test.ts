import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Ajv2020Module from 'ajv/dist/2020.js'
import { describe, expect, it } from 'vitest'
import {
  compareWorkspaces,
  compileWorkspace,
  serializeSemanticGraph,
  type WorkspaceComparison,
  type WorkspaceMove,
} from '../src/index.js'
import type { GraphClaim, SemanticGraph } from '../src/compiler.js'
import {
  attestationClaimId,
  attestationClaimValue,
  distinctFromClaimId,
  parseAttestationClaimValue,
  presenceClaimId,
  supersedesClaimId,
} from '../src/graph-claims.js'

const fixtureRoot = fileURLToPath(
  new URL('./fixtures/workspace-comparison/', import.meta.url),
)

const sourcesOf = (directory: string) =>
  readdirSync(`${fixtureRoot}${directory}`)
    .sort()
    .map((file) => ({
      path: `${directory}/${file}`,
      source: readFileSync(`${fixtureRoot}${directory}/${file}`, 'utf8'),
    }))

const graphOf = (
  sources: ReadonlyArray<{ readonly path: string; readonly source: string }>,
): SemanticGraph => {
  const compiled = compileWorkspace(sources)
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics))
  return compiled.graph
}

const before = graphOf(sourcesOf('from'))
const after = graphOf(sourcesOf('to'))
const multi = graphOf(sourcesOf('multi'))
const rename: WorkspaceMove = { from: 'booking-api', to: 'reservation-api' }
// An attestation's claim id is its subject, topic and authority (ADR 0172).
const releaseClaim = attestationClaimId('report-publisher', 'release-readiness', 'quality-chair')
const calibrationClaim = attestationClaimId('label-printer', 'calibration', 'quality-chair')

type Sources = ReadonlyArray<{ readonly path: string; readonly source: string }>

// The same workspace with some text replaced, compiled again.
const edited = (sources: Sources, replacements: ReadonlyArray<readonly [string, string]>) =>
  graphOf(
    sources.map(({ path, source }) => ({
      path,
      source: replacements.reduce((text, [old, next]) => {
        if (!text.includes(old) && path.endsWith('operations.yaml')) {
          throw new Error(`"${old}" is not in ${path}`)
        }
        return text.split(old).join(next)
      }, source),
    })),
  )

// An id renamed everywhere it is written as a whole word.
const renamedIn = (sources: Sources, pairs: ReadonlyArray<readonly [string, string]>) =>
  graphOf(
    sources.map(({ path, source }) => ({
      path,
      source: pairs.reduce(
        (text, [oldId, newId]) =>
          text.replace(new RegExp(`(?<![a-z0-9-])${oldId}(?![a-z0-9-])`, 'g'), newId),
        source,
      ),
    })),
  )

const compare = (
  from: SemanticGraph,
  to: SemanticGraph,
  moves?: readonly WorkspaceMove[],
): WorkspaceComparison => {
  const result = compareWorkspaces(from, to, moves === undefined ? {} : { moves })
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  return result.comparison
}

const lines = (comparison: WorkspaceComparison) =>
  comparison.facts.map(
    ({ change, subject, claim }) => `${change} ${subject} ${claim}`,
  )

// Hand-built graphs for the shapes a compiler would not write twice.
const SOURCE = { document: 'd', path: 'p', pointer: '/x', line: 1, column: 1 }
const handBuilt = (
  subjects: ReadonlyArray<readonly [string, 'concept' | 'relationship']>,
  claims: ReadonlyArray<
    readonly [string, string, string, GraphClaim['object']]
  >,
): SemanticGraph => ({
  format: 'yarramate/graph/v2',
  profiles: [],
  documents: [],
  subjects: subjects.map(([id, type]) => ({ id, type })),
  claims: claims.map(([id, subject, predicate, object]) => ({
    id,
    subject,
    predicate,
    object,
    origin: 'declared',
    source: SOURCE,
  })),
})

const named = (...ids: string[]) =>
  handBuilt(
    ids.map((id) => [id, 'concept'] as const),
    ids.map((id) => [`${id}~name`, id, 'yarramate/concept/name', { value: id }] as const),
  )

describe('compiled graphs do not move with the id builders (#677)', () => {
  // The three content-derived id builders moved from compiler.ts to
  // graph-claims.ts. These hashes were taken from the build BEFORE the move:
  // a graph that differs by one byte fails here.
  it('compiled graphs are byte-identical before and after the id builders moved', () => {
    const hash = (graph: SemanticGraph) =>
      createHash('sha256').update(serializeSemanticGraph(graph)).digest('hex')
    // Since #679 an attestation's claim id carries its authority, so these two
    // moved; `multi` has no attestation and did not.
    expect(hash(before)).toBe('8d73ba66729124232c67ed39baf1b9e7ec54adac9abcfca1145d5193d479c5b0')
    expect(hash(after)).toBe('5fb5cb036e5a2ed1031e5b0cf039a88f2c592e51abfda60e793db127cc144ec4')
    expect(hash(multi)).toBe(
      '6e83a1fd565f1fd2ceafa382ebc43b658f90cf3f42d96a600d4936beaa77df09',
    )
  })

  it('and nothing but the attestation ids moved: with those put back, the graphs are byte-identical to before #679', () => {
    // The pin that held for the id builders still holds for everything else: give
    // each attestation claim its old id (subject, topic) and the old hashes return.
    const oldForm = (graph: SemanticGraph): SemanticGraph => ({
      ...graph,
      claims: graph.claims
        .map((claim) =>
          claim.predicate.startsWith('yarramate/attestation/')
            ? { ...claim, id: `${claim.subject}~attestation-${claim.predicate.slice('yarramate/attestation/'.length)}` }
            : claim,
        )
        .sort((left, right) => left.id.localeCompare(right.id)),
    })
    const hash = (graph: SemanticGraph) =>
      createHash('sha256').update(serializeSemanticGraph(oldForm(graph))).digest('hex')
    expect(hash(before)).toBe(
      '18bf8688f40655e716ed4ef83d79d9c9619b5004e6111176860b20e1e3c430f1',
    )
    expect(hash(after)).toBe(
      'a8f897ceea4330d21556004175c72ae2c287524ccaa2fb3a755641b4e86ede70',
    )
  })

  it('the shared builders reproduce every content-derived id the compiler wrote', () => {
    const builders = {
      'yarramate/state/present-in': presenceClaimId,
      'yarramate/identity/distinct-from': distinctFromClaimId,
      'yarramate/lineage/supersedes': supersedesClaimId,
    } as const
    let seen = 0
    for (const claim of multi.claims) {
      const builder = builders[claim.predicate as keyof typeof builders]
      if (builder === undefined || !('ref' in claim.object)) continue
      seen += 1
      expect(builder(claim.subject, claim.object.ref)).toBe(claim.id)
    }
    // Two presence claims on the concept, one on the relationship, one
    // distinct-from, one succession: the loop is not vacuous.
    expect(seen).toBe(5)
  })
})

describe('compareWorkspaces: the nine authored changes', () => {
  it('without moves: 6 removed, 6 added, 7 changed, one claim at a time', () => {
    const comparison = compare(before, after)
    expect(lines(comparison)).toEqual([
      'removed booking-api booking-api~description',
      'removed booking-api booking-api~kind',
      'removed booking-api booking-api~name',
      'removed booking-api booking-api~status',
      'removed booking-api booking-api~owner',
      'changed booking-serves-intake booking-serves-intake',
      'changed dispatch-worker dispatch-worker~status',
      'changed intake-desk intake-desk~owner',
      'changed intake-realizes-booking intake-realizes-booking',
      `removed label-printer ${calibrationClaim}`,
      'changed publisher-reads-output publisher-reads-output',
      'changed quality-chair-association-review-record quality-chair-association-review-record',
      `added report-publisher ${releaseClaim}`,
      'added reservation-api reservation-api~description',
      'added reservation-api reservation-api~kind',
      'added reservation-api reservation-api~name',
      'added reservation-api reservation-api~status',
      'added reservation-api reservation-api~owner',
      'changed results-api results-api~description',
    ])
    const count = (change: string) =>
      comparison.facts.filter((fact) => fact.change === change).length
    expect([count('removed'), count('added'), count('changed')]).toEqual([6, 6, 7])
    expect(comparison.subjects.moved).toEqual([])
    expect(comparison.subjects.removed).toEqual([
      { id: 'booking-api', type: 'concept', kind: 'yarramate/core@0.1#applicationService' },
    ])
    expect(comparison.subjects.added).toEqual([
      { id: 'reservation-api', type: 'concept', kind: 'yarramate/core@0.1#applicationService' },
    ])
  })

  it('with the one move: the rename is reported once and costs no fact', () => {
    const comparison = compare(before, after, [rename])
    expect(lines(comparison)).toEqual([
      'changed dispatch-worker dispatch-worker~status',
      'changed intake-desk intake-desk~owner',
      `removed label-printer ${calibrationClaim}`,
      'changed publisher-reads-output publisher-reads-output',
      'changed quality-chair-association-review-record quality-chair-association-review-record',
      `added report-publisher ${releaseClaim}`,
      'changed results-api results-api~description',
    ])
    expect(comparison.subjects).toEqual({
      added: [],
      removed: [],
      moved: [{ from: 'booking-api', to: 'reservation-api', type: 'concept' }],
    })
  })

  it('1, 2, 8: a changed scalar carries both values, both texts for a description', () => {
    const facts = compare(before, after).facts
    const find = (claim: string) => facts.find((fact) => fact.claim === claim)!
    expect(find('intake-desk~owner')).toMatchObject({
      change: 'changed',
      predicate: 'yarramate/ownership/owner',
      from: { object: { ref: 'intake-team' } },
      to: { object: { ref: 'platform-team' } },
    })
    expect(find('dispatch-worker~status')).toMatchObject({
      from: { object: { value: 'planned' } },
      to: { object: { value: 'current' } },
    })
    expect(find('results-api~description')).toMatchObject({
      from: { object: { value: 'Returns the most recent approved result for each sample.' } },
      to: {
        object: {
          value:
            'Returns the most recent approved result and its release timestamp for each sample.',
        },
      },
    })
  })

  it('3, 4: an attestation comes apart into topic, authority, day and recorder', () => {
    const facts = compare(before, after).facts
    expect(
      facts.find((fact) => fact.claim === releaseClaim),
    ).toEqual({
      subject: 'report-publisher',
      predicate: 'yarramate/attestation/release-readiness',
      change: 'added',
      claim: releaseClaim,
      from: null,
      to: {
        predicate: 'yarramate/attestation/release-readiness',
        object: {
          attestation: {
            topic: 'release-readiness',
            by: 'quality-chair',
            on: '2026-11-20',
            recordedBy: 'cedar-release-recorder',
          },
        },
      },
    })
    expect(
      facts.find((fact) => fact.claim === calibrationClaim),
    ).toMatchObject({
      change: 'removed',
      from: {
        object: {
          attestation: {
            topic: 'calibration',
            by: 'quality-chair',
            on: '2026-11-18',
            recordedBy: 'cedar-equipment-recorder',
          },
        },
      },
      to: null,
    })
  })

  it('an attestation with no recorder reports recordedBy as null, and every packed value round-trips', () => {
    const packed = (claim: GraphClaim) => (claim.object as { value: string }).value
    for (const graph of [before, after]) {
      for (const claim of graph.claims.filter(({ predicate }) =>
        predicate.startsWith('yarramate/attestation/'),
      )) {
        const parts = parseAttestationClaimValue(packed(claim))!
        expect(attestationClaimValue(parts)).toBe(packed(claim))
      }
    }
    const bare = handBuilt(
      [['s', 'concept']],
      [['s~attestation-t', 's', 'yarramate/attestation/t', { value: 'x 2026-01-02' }]],
    )
    const comparison = compare(named('s'), {
      ...bare,
      claims: [...named('s').claims, ...bare.claims],
    })
    expect(comparison.facts[0]!.to!.object).toEqual({
      attestation: { topic: 't', by: 'x', on: '2026-01-02', recordedBy: null },
    })
  })

  it('7, 9: a relationship says what it is; a retarget is one changed claim, the mode claim is silent', () => {
    const facts = compare(before, after).facts
    const retarget = facts.find((fact) => fact.claim === 'publisher-reads-output')!
    expect(retarget).toMatchObject({
      subject: 'publisher-reads-output',
      change: 'changed',
      from: {
        relationship: {
          kind: 'yarramate/core@0.1#access',
          source: 'publish-result',
          target: 'result-record',
        },
      },
      to: {
        relationship: {
          kind: 'yarramate/core@0.1#access',
          source: 'publish-result',
          target: 'archive-record',
        },
      },
    })
    expect(facts.some((fact) => fact.claim === 'publisher-reads-output~mode')).toBe(false)
    // The minted relationship reads like any other: the graph cannot say it was minted.
    expect(
      facts.find((fact) => fact.claim === 'quality-chair-association-review-record'),
    ).toMatchObject({
      change: 'changed',
      from: { relationship: { source: 'quality-chair', target: 'result-record' } },
      to: { relationship: { source: 'quality-chair', target: 'archive-record' } },
    })
  })

  it('5 without the move: the two rewritten endpoints are changed claims, filed under their relationship', () => {
    const facts = compare(before, after).facts
    expect(
      facts.find((fact) => fact.claim === 'booking-serves-intake')!.from!.relationship,
    ).toEqual({
      kind: 'yarramate/core@0.1#serving',
      source: 'booking-api',
      target: 'intake-desk',
    })
    expect(
      facts.find((fact) => fact.claim === 'intake-realizes-booking')!.to!.relationship!.target,
    ).toBe('reservation-api')
  })

  it('6: a subject moved to another document reports nothing, and provenance is never compared', () => {
    const comparison = compare(before, after)
    expect(lines(comparison).some((line) => line.includes('sample-ledger'))).toBe(false)
    // Same graph, every source rewritten: nothing to report.
    const elsewhere: SemanticGraph = {
      ...after,
      claims: after.claims.map((claim) => ({
        ...claim,
        source: { ...claim.source, document: 'other', path: 'x/y.yaml', pointer: '/z', line: 99, column: 7 },
      })),
    }
    expect(compare(after, elsewhere).facts).toEqual([])
  })
})

describe('compareWorkspaces: the shape of the document', () => {
  const validate = (() => {
    const schema = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL('../schema/yarramate-workspace-comparison.schema.json', import.meta.url),
        ),
        'utf8',
      ),
    )
    const Ajv2020 = Ajv2020Module.default
    return new Ajv2020({ allErrors: true }).compile(schema)
  })()

  it('comparing a graph with itself is a valid document with empty lists', () => {
    const comparison = compare(after, after)
    expect(comparison).toEqual({
      format: 'yarramate/workspace-comparison/v1',
      subjects: { added: [], removed: [], moved: [] },
      facts: [],
    })
    expect(validate(comparison), JSON.stringify(validate.errors ?? [])).toBe(true)
  })

  it('conforms to its schema, with and without moves, and the schema refuses what is not a comparison', () => {
    for (const comparison of [
      compare(before, after),
      compare(before, after, [rename]),
      compare(multi, multi),
    ]) {
      expect(validate(comparison), JSON.stringify(validate.errors ?? [])).toBe(true)
    }
    const good = compare(before, after, [rename])
    // The two sides follow the change: added has no `from`, removed has no `to`, changed has both.
    const ofKind = (change: string) =>
      compare(before, after).facts.find((fact) => fact.change === change)!
    for (const [change, wrong] of [
      ['added', (fact: WorkspaceComparison['facts'][number]) => ({ ...fact, from: fact.to })],
      ['removed', (fact: WorkspaceComparison['facts'][number]) => ({ ...fact, to: fact.from })],
      ['changed', (fact: WorkspaceComparison['facts'][number]) => ({ ...fact, to: null })],
    ] as const) {
      expect(validate({ ...good, facts: [ofKind(change)] }), change).toBe(true)
      expect(validate({ ...good, facts: [wrong(ofKind(change))] }), change).toBe(false)
    }
    expect(validate({ ...good, format: 'yarramate/workspace-comparison/v2' })).toBe(false)
    const { facts: _facts, ...withoutFacts } = good
    expect(validate(withoutFacts)).toBe(false)
  })

  it('two runs are byte-identical, and so is a run over reordered graphs', () => {
    const run = (from: SemanticGraph, to: SemanticGraph) =>
      JSON.stringify(compare(from, to, [rename]))
    const reversed = (graph: SemanticGraph): SemanticGraph => ({
      ...graph,
      subjects: [...graph.subjects].reverse(),
      claims: [...graph.claims].reverse(),
    })
    expect(run(before, after)).toBe(run(before, after))
    expect(run(reversed(before), reversed(after))).toBe(run(before, after))
  })

  it('orders by subject, then predicate, then claim id, by UTF-16 code unit and not by locale', () => {
    const comparison = compare(
      named('s'),
      handBuilt(
        [['s', 'concept']],
        [
          ['s~name', 's', 'yarramate/concept/name', { value: 's' }],
          ['s~b', 's', 'yarramate/x/B', { value: '1' }],
          ['s~a', 's', 'yarramate/x/a', { value: '1' }],
          ['s~c2', 's', 'yarramate/x/c', { value: '1' }],
          ['s~c1', 's', 'yarramate/x/c', { value: '1' }],
        ],
      ),
    )
    // `B` is 0x42 and `a` is 0x61: localeCompare would put `a` first.
    expect(comparison.facts.map((fact) => fact.claim)).toEqual(['s~b', 's~a', 's~c1', 's~c2'])
  })

  it('a changed claim whose predicate alone differs is changed, and says both predicates', () => {
    const left = handBuilt(
      [['r', 'relationship'], ['a', 'concept'], ['b', 'concept']],
      [['r', 'a', 'yarramate/core@0.1#access', { ref: 'b' }]],
    )
    const right = handBuilt(
      [['r', 'relationship'], ['a', 'concept'], ['b', 'concept']],
      [['r', 'a', 'yarramate/core@0.1#flow', { ref: 'b' }]],
    )
    const [fact] = compare(left, right).facts
    expect(fact).toMatchObject({
      change: 'changed',
      predicate: 'yarramate/core@0.1#flow',
      from: { predicate: 'yarramate/core@0.1#access' },
      to: { predicate: 'yarramate/core@0.1#flow' },
    })
  })
})

describe('compareWorkspaces: moves', () => {
  const issuesOf = (
    from: SemanticGraph,
    to: SemanticGraph,
    moves: readonly WorkspaceMove[],
  ) => {
    const result = compareWorkspaces(from, to, { moves })
    expect(result.ok).toBe(false)
    return result.ok
      ? []
      : result.issues.map((issue) => `${issue.code}@${'index' in issue ? issue.index : issue.claim}`)
  }

  it('refuses, with a typed result and never a throw, each input that cannot be a rename', () => {
    expect(issuesOf(named('a'), named('b'), [{ from: 'zz', to: 'b' }])).toEqual(['YMW101@0'])
    expect(issuesOf(named('a'), named('b'), [{ from: 'a', to: 'zz' }])).toEqual(['YMW102@0'])
    // A split: one `from`, two `to`.
    expect(
      issuesOf(named('a'), named('b', 'c'), [
        { from: 'a', to: 'b' },
        { from: 'a', to: 'c' },
      ]),
    ).toEqual(['YMW103@1'])
    // A merge: two `from`, one `to`.
    expect(
      issuesOf(named('a', 'b'), named('c'), [
        { from: 'a', to: 'c' },
        { from: 'b', to: 'c' },
      ]),
    ).toEqual(['YMW104@1'])
    // `to` is a first-graph subject that stays where it is.
    expect(issuesOf(named('a', 'b'), named('b'), [{ from: 'a', to: 'b' }])).toEqual(['YMW105@0'])
    // A concept cannot become a relationship.
    expect(
      issuesOf(
        named('a'),
        handBuilt([['b', 'relationship']], [['b', 'x', 'yarramate/core@0.1#access', { ref: 'y' }]]),
        [{ from: 'a', to: 'b' }],
      ),
    ).toEqual(['YMW106@0'])
    expect(issuesOf(named('a'), named('a'), [{ from: 'a', to: 'a' }])).toEqual(['YMW107@0'])
  })

  it('collects every issue, in input order, and carries the move', () => {
    const result = compareWorkspaces(named('a'), named('b'), {
      moves: [
        { from: 'x', to: 'b' },
        { from: 'a', to: 'y' },
      ],
    })
    expect(result).toEqual({
      ok: false,
      issues: [
        expect.objectContaining({ code: 'YMW101', index: 0, move: { from: 'x', to: 'b' } }),
        expect.objectContaining({ code: 'YMW102', index: 1, move: { from: 'a', to: 'y' } }),
      ],
    })
  })

  it('a chain is two renames applied once, and a swap is valid', () => {
    // a becomes b and b becomes c: the first graph's a is the second graph's b.
    const chainFrom = handBuilt(
      [['a', 'concept'], ['b', 'concept']],
      [
        ['a~name', 'a', 'yarramate/concept/name', { value: 'Alpha' }],
        ['b~name', 'b', 'yarramate/concept/name', { value: 'Beta' }],
      ],
    )
    const chainTo = handBuilt(
      [['b', 'concept'], ['c', 'concept']],
      [
        ['b~name', 'b', 'yarramate/concept/name', { value: 'Alpha' }],
        ['c~name', 'c', 'yarramate/concept/name', { value: 'Beta' }],
      ],
    )
    const chain = compare(chainFrom, chainTo, [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ])
    expect(chain.facts).toEqual([])
    expect(chain.subjects.moved).toEqual([
      { from: 'a', to: 'b', type: 'concept' },
      { from: 'b', to: 'c', type: 'concept' },
    ])
    const swapTo = handBuilt(
      [['a', 'concept'], ['b', 'concept']],
      [
        ['a~name', 'a', 'yarramate/concept/name', { value: 'Beta' }],
        ['b~name', 'b', 'yarramate/concept/name', { value: 'Alpha' }],
      ],
    )
    expect(
      compare(chainFrom, swapTo, [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' },
      ]).facts,
    ).toEqual([])
  })

  it('a moved subject that also changed is reported under its new id, the first graph as written on the from side', () => {
    const left = handBuilt(
      [['a', 'concept']],
      [['a~name', 'a', 'yarramate/concept/name', { value: 'Alpha' }]],
    )
    const right = handBuilt(
      [['b', 'concept']],
      [['b~name', 'b', 'yarramate/concept/name', { value: 'Alpha prime' }]],
    )
    expect(compare(left, right, [{ from: 'a', to: 'b' }]).facts).toEqual([
      {
        subject: 'b',
        predicate: 'yarramate/concept/name',
        change: 'changed',
        claim: 'b~name',
        from: {
          predicate: 'yarramate/concept/name',
          object: { value: 'Alpha' },
          claim: 'a~name',
        },
        to: { predicate: 'yarramate/concept/name', object: { value: 'Alpha prime' } },
      },
    ])
  })
})

describe('compareWorkspaces: a renamed subject carries its claims, whatever their ids are made of', () => {
  it('re-derives the ids of presence, distinct-from and succession claims, and the succession scope with them', () => {
    const renamed = renamedIn(sourcesOf('multi'), [
      ['old-svc', 'legacy-svc'],
      ['goal', 'target'],
    ])
    const moves = [
      { from: 'old-svc', to: 'legacy-svc' },
      { from: 'goal', to: 'target' },
    ]
    // Four claims carry a renamed subject inside their id.
    const comparison = compare(multi, renamed, moves)
    expect(comparison.facts).toEqual([])
    expect(comparison.subjects.moved.map(({ from }) => from)).toEqual(['goal', 'old-svc'])
    // Not listing them is removed plus added, claim by claim.
    const unlisted = compare(multi, renamed)
    expect(
      unlisted.facts
        .filter((fact) => fact.claim.includes('~distinct-from-') || fact.claim.includes('~supersedes-'))
        .map((fact) => `${fact.change} ${fact.claim.split('~')[1]!.replace(/-[0-9a-f]{8,}/, '-…')}`)
        .sort(),
    ).toEqual([
      'added distinct-from-…',
      'added supersedes-…',
      'added supersedes-…',
      'removed distinct-from-…',
      'removed supersedes-…',
      'removed supersedes-…',
    ])
  })

  it('the multi-valued shapes: authored ids change in place, content ids are removed plus added', () => {
    const edited = graphOf(
      sourcesOf('multi').map(({ path, source }) => ({
        path,
        source: source
          .replace('aka: [OG, the gateway]', 'aka: [OG, the edge]')
          .replace('value: au east', 'value: au west'),
      })),
    )
    expect(lines(compare(multi, edited))).toEqual([
      'added svc svc~alias-7468652065646765',
      'removed svc svc~alias-7468652067617465776179',
      'changed svc svc~expects-residency',
    ])
    const comparison = compare(multi, edited)
    expect(comparison.facts.find((fact) => fact.claim === 'svc~expects-residency')).toMatchObject({
      change: 'changed',
      from: { object: { value: 'file region au east' } },
      to: { object: { value: 'file region au west' } },
    })
  })

  it('states compare like any subject, and a state renamed with its presence claims costs no fact', () => {
    const states = compare(multi, multi)
    expect(states.facts).toEqual([])
    const withoutGoal = graphOf(
      sourcesOf('multi').map(({ path, source }) => ({
        path,
        source: source
          .replace('presentIn: [base, goal]', 'presentIn: [base]')
          .replace('presentIn: [goal]', 'presentIn: [base]'),
      })),
    )
    const comparison = compare(multi, withoutGoal)
    expect(comparison.facts.map((fact) => `${fact.change} ${fact.claim.split('~')[0]}`)).toEqual(
      expect.arrayContaining(['removed svc', 'removed svc-uses-rule', 'added svc-uses-rule']),
    )
    expect(comparison.subjects.removed.concat(comparison.subjects.added)).toEqual([])
  })

  it('a pattern-minted relationship is renamed with its instance only if the caller lists it', () => {
    // `quality-chair` becomes `review-chair`; the pattern mints the relationship's id from the instance's.
    const renamed = renamedIn(sourcesOf('to'), [['quality-chair', 'review-chair']])
    const mintedBefore = 'quality-chair-association-review-record'
    const mintedAfter = 'review-chair-association-review-record'
    expect(renamed.subjects.some(({ id }) => id === mintedAfter)).toBe(true)
    const chair: WorkspaceMove = { from: 'quality-chair', to: 'review-chair' }

    // Not listed: the instance is one rename, the relationship is removed plus added.
    const unlisted = compare(after, renamed, [chair])
    expect(unlisted.subjects.moved).toEqual([{ from: 'quality-chair', to: 'review-chair', type: 'concept' }])
    expect(unlisted.subjects.removed.map(({ id, kind }) => `${id} ${kind}`)).toEqual([
      `${mintedBefore} yarramate/core@0.1#association`,
    ])
    expect(unlisted.subjects.added.map(({ id }) => id)).toEqual([mintedAfter])
    expect(lines(unlisted)).toEqual([`removed ${mintedBefore} ${mintedBefore}`, `added ${mintedAfter} ${mintedAfter}`])

    // The attestations' authority was `quality-chair` too, and it is a reference: with the move it is
    // not a change, without it each attestation is a removed id and an added one.
    expect(
      compare(after, renamed).facts.filter((fact) => fact.claim.includes('~attestation-')).map((fact) => fact.change).sort(),
    ).toEqual(['added', 'added', 'removed', 'removed'])
    expect(lines(unlisted).some((line) => line.includes('attestation'))).toBe(false)

    // Listed: nothing but the two renames.
    const listed = compare(after, renamed, [
      chair,
      { from: mintedBefore, to: mintedAfter },
    ])
    expect(listed.facts).toEqual([])
    expect(listed.subjects.moved.map(({ type }) => type)).toEqual(['concept', 'relationship'])
  })
})

describe('compareWorkspaces: a graph whose claim ids repeat (#679)', () => {
  // The compiler no longer writes one id twice (two authorities on a topic are two
  // claims, a repeated authority is refused), so the graph is made by hand: a claim
  // copied under a later day by the same authority.
  const repeated = releaseClaim
  const doubled: SemanticGraph = {
    ...after,
    claims: [
      ...after.claims,
      ...after.claims
        .filter((claim) => claim.id === repeated)
        .map((claim) => ({ ...claim, object: { value: 'quality-chair 2026-12-01' } })),
    ],
  }
  const issuesOf = (result: ReturnType<typeof compareWorkspaces>) =>
    result.ok ? null : result.issues

  it('two authorities on one topic are two ids, so the compiler never writes the repeat', () => {
    const second = edited(sourcesOf('to'), [
      [
        '"on": "2026-11-20"\n',
        '"on": "2026-11-20"\n      - topic: release-readiness\n        by: platform-team\n        "on": "2026-12-01"\n',
      ],
    ])
    const ids = second.claims
      .filter((claim) => claim.predicate === 'yarramate/attestation/release-readiness')
      .map((claim) => claim.id)
    expect(ids).toEqual([releaseClaim, attestationClaimId('report-publisher', 'release-readiness', 'platform-team')].sort())
    expect(doubled.claims.filter((claim) => claim.id === repeated)).toHaveLength(2)
    expect(after.claims.filter((claim) => claim.id === repeated)).toHaveLength(1)
  })

  it('refuses, naming the id and the graph it is in, in either position', () => {
    expect(issuesOf(compareWorkspaces(after, doubled))).toEqual([
      expect.objectContaining({ code: 'YMW108', graph: 'to', claim: repeated, count: 2 }),
    ])
    expect(issuesOf(compareWorkspaces(doubled, after))).toEqual([
      expect.objectContaining({ code: 'YMW108', graph: 'from', claim: repeated, count: 2 }),
    ])
    expect(issuesOf(compareWorkspaces(doubled, doubled))!.map((issue) => 'graph' in issue && issue.graph)).toEqual([
      'from',
      'to',
    ])
  })

  it('answers the same whatever order the claims are listed in', () => {
    const shuffled = (graph: SemanticGraph): SemanticGraph => ({
      ...graph,
      claims: [...graph.claims].reverse(),
    })
    expect(JSON.stringify(compareWorkspaces(shuffled(doubled), after))).toBe(
      JSON.stringify(compareWorkspaces(doubled, after)),
    )
    expect(JSON.stringify(compareWorkspaces(after, shuffled(doubled)))).toBe(
      JSON.stringify(compareWorkspaces(after, doubled)),
    )
  })

  it('lists every repeated id, by code unit, and still checks the moves', () => {
    const twice = handBuilt(
      [['b', 'concept'], ['a', 'concept']],
      [
        ['b~name', 'b', 'yarramate/concept/name', { value: '1' }],
        ['b~name', 'b', 'yarramate/concept/name', { value: '2' }],
        ['a~name', 'a', 'yarramate/concept/name', { value: '1' }],
        ['a~name', 'a', 'yarramate/concept/name', { value: '2' }],
        ['a~name', 'a', 'yarramate/concept/name', { value: '3' }],
      ],
    )
    const result = compareWorkspaces(twice, named('a'), { moves: [{ from: 'zz', to: 'a' }] })
    expect(result.ok ? [] : result.issues.map((issue) => `${issue.code} ${'claim' in issue ? `${issue.claim} x${issue.count}` : ''}`.trim())).toEqual([
      'YMW108 a~name x3',
      'YMW108 b~name x2',
      'YMW101',
      'YMW105',
    ])
  })
})

describe('compareWorkspaces: a subject is its id and its type', () => {
  it('a concept replaced by a relationship of the same id is one removed and one added', () => {
    const concept = handBuilt(
      [['r2', 'concept']],
      [
        ['r2~kind', 'r2', 'yarramate/concept/kind', { value: 'yarramate/core@0.1#constraint' }],
        ['r2~name', 'r2', 'yarramate/concept/name', { value: 'Rule' }],
      ],
    )
    const relationship = handBuilt(
      [['r2', 'relationship']],
      [['r2', 'a', 'yarramate/core@0.1#association', { ref: 'b' }]],
    )
    const comparison = compare(concept, relationship)
    expect(comparison.subjects).toEqual({
      added: [{ id: 'r2', type: 'relationship', kind: 'yarramate/core@0.1#association' }],
      removed: [{ id: 'r2', type: 'concept', kind: 'yarramate/core@0.1#constraint' }],
      moved: [],
    })
    expect(comparison.facts.map((fact) => `${fact.change} ${fact.claim}`)).toEqual([
      'removed r2~kind',
      'removed r2~name',
      'added r2',
    ])
  })
})

describe('compareWorkspaces: an attestation is taken apart whatever the recorder wrote', () => {
  const lineBreak = 'bot\nsecond line'
  const withBreak = [['recordedBy: cedar-release-recorder', 'recordedBy: "bot\\nsecond line"']] as const

  it('the shared reader crosses a line break in the recorder, and packs it back', () => {
    const value = attestationClaimValue({ by: 'a', on: '2026-08-01', recordedBy: lineBreak })
    expect(parseAttestationClaimValue(value)).toEqual({ by: 'a', on: '2026-08-01', recordedBy: lineBreak })
  })

  it('a recorder with a line break comes apart, and a renamed authority is still no change', () => {
    const base = sourcesOf('to')
    const left = edited(base, withBreak)
    const right = renamedIn(
      base.map(({ path, source }) => ({
        path,
        source: source.split(withBreak[0][0]).join(withBreak[0][1]),
      })),
      [['quality-chair', 'review-chair']],
    )
    const chair: WorkspaceMove = { from: 'quality-chair', to: 'review-chair' }
    const attestations = (comparison: WorkspaceComparison) =>
      comparison.facts.filter((fact) => fact.claim.includes('~attestation-'))
    expect(attestations(compare(left, right, [chair]))).toEqual([])
    // Without the move the authority is another identity (its id carries it), so the
    // sign-off reads as removed plus added, and the parts are separate.
    const unmoved = attestations(compare(left, right))
    expect(unmoved.length).toBeGreaterThan(0)
    expect(
      unmoved.find((fact) => fact.change === 'added' && fact.claim.startsWith('report-publisher'))!.to!.object,
    ).toEqual({
      attestation: {
        topic: 'release-readiness',
        by: 'review-chair',
        on: '2026-11-20',
        recordedBy: lineBreak,
      },
    })
  })

  it('a change to the recorder alone is one fact, and says both recorders', () => {
    const changed = edited(sourcesOf('to'), [['recordedBy: cedar-release-recorder', 'recordedBy: someone-else']])
    const facts = compare(after, changed).facts
    expect(facts).toHaveLength(1)
    expect(facts[0]).toMatchObject({
      change: 'changed',
      claim: releaseClaim,
      from: { object: { attestation: { by: 'quality-chair', recordedBy: 'cedar-release-recorder' } } },
      to: { object: { attestation: { by: 'quality-chair', recordedBy: 'someone-else' } } },
    })
  })
})

describe('compareWorkspaces: what each side and subject of a fact says', () => {
  it('a supersession respect is filed under the subject that owns it', () => {
    const respected = edited(sourcesOf('multi'), [['inRespectOf: billing', 'inRespectOf: payments']])
    const facts = compare(multi, respected).facts
    expect(facts).toHaveLength(1)
    expect(facts[0]).toMatchObject({
      subject: 'svc',
      predicate: 'yarramate/lineage/supersedes-respect',
      change: 'changed',
      from: { object: { value: 'billing' } },
      to: { object: { value: 'payments' } },
    })
    expect(facts[0]!.claim).toMatch(/^svc~supersedes-[0-9a-f]+~respect$/)
  })

  it('names the old claim id on the from side only when a move renamed it', () => {
    const everySide = (comparison: WorkspaceComparison) =>
      comparison.facts.flatMap((fact) => [fact.from, fact.to]).filter((side) => side !== null)
    expect(everySide(compare(before, after)).some((side) => 'claim' in side!)).toBe(false)
    // The fixture's rename costs no fact, so nothing a move did shows in any side.
    expect(everySide(compare(before, after, [rename])).some((side) => 'claim' in side!)).toBe(false)
    const left = handBuilt([['a', 'concept']], [['a~name', 'a', 'yarramate/concept/name', { value: 'A' }]])
    const right = handBuilt([['b', 'concept']], [['b~name', 'b', 'yarramate/concept/name', { value: 'B' }]])
    const [fact] = compare(left, right, [{ from: 'a', to: 'b' }]).facts
    expect(fact!.from).toHaveProperty('claim', 'a~name')
    expect(fact!.to).not.toHaveProperty('claim')
  })

  it('the from side is the first graph as written: a moved relationship source is not mapped', () => {
    const left = handBuilt(
      [['r', 'relationship'], ['a', 'concept'], ['b', 'concept']],
      [['r', 'a', 'yarramate/core@0.1#access', { ref: 'b' }]],
    )
    const right = handBuilt(
      [['r', 'relationship'], ['a2', 'concept'], ['c', 'concept']],
      [['r', 'a2', 'yarramate/core@0.1#access', { ref: 'c' }]],
    )
    const [fact] = compare(left, right, [{ from: 'a', to: 'a2' }, { from: 'b', to: 'c' }]).facts
    expect(fact).toBeUndefined()
    const other = handBuilt(
      [['r', 'relationship'], ['a2', 'concept'], ['c', 'concept'], ['d', 'concept']],
      [['r', 'a2', 'yarramate/core@0.1#access', { ref: 'd' }]],
    )
    const [changed] = compare(left, other, [{ from: 'a', to: 'a2' }]).facts
    expect(changed!.from!.relationship).toEqual({
      kind: 'yarramate/core@0.1#access',
      source: 'a',
      target: 'b',
    })
    expect(changed!.to!.relationship).toEqual({
      kind: 'yarramate/core@0.1#access',
      source: 'a2',
      target: 'd',
    })
  })

  it('a removed fact on a moved subject is filed under the second graph id', () => {
    const left = handBuilt(
      [['a', 'concept']],
      [
        ['a~name', 'a', 'yarramate/concept/name', { value: 'A' }],
        ['a~description', 'a', 'yarramate/concept/description', { value: 'gone' }],
      ],
    )
    const right = handBuilt([['b', 'concept']], [['b~name', 'b', 'yarramate/concept/name', { value: 'A' }]])
    expect(compare(left, right, [{ from: 'a', to: 'b' }]).facts).toEqual([
      {
        subject: 'b',
        predicate: 'yarramate/concept/description',
        change: 'removed',
        claim: 'b~description',
        from: {
          predicate: 'yarramate/concept/description',
          object: { value: 'gone' },
          claim: 'a~description',
        },
        to: null,
      },
    ])
  })
})

describe('compareWorkspaces: input that is not what the types say', () => {
  it('null options mean none', () => {
    expect(compareWorkspaces(after, after, null as never)).toEqual(compareWorkspaces(after, after))
    expect(compareWorkspaces(after, after, { moves: undefined })).toEqual(compareWorkspaces(after, after))
  })

  it('moves that is not an array is a typed issue, not a TypeError', () => {
    for (const moves of ['svc', { from: 'a', to: 'b' }, 7]) {
      const result = compareWorkspaces(named('a'), named('b'), { moves: moves as never })
      expect(result).toEqual({
        ok: false,
        issues: [expect.objectContaining({ code: 'YMW109', index: null })],
      })
    }
  })

  it('an entry that is not an object is a typed issue naming its index', () => {
    const result = compareWorkspaces(named('a'), named('b'), {
      moves: [{ from: 'a', to: 'b' }, null, 'x', ['a', 'b']] as never,
    })
    expect(result).toEqual({
      ok: false,
      issues: [
        expect.objectContaining({ code: 'YMW109', index: 1 }),
        expect.objectContaining({ code: 'YMW109', index: 2 }),
        expect.objectContaining({ code: 'YMW109', index: 3 }),
      ],
    })
  })

  it('a move listed twice, identically, is one move', () => {
    const move = { from: 'a', to: 'b' }
    const result = compareWorkspaces(named('a'), named('b'), { moves: [move, { ...move }] })
    expect(result).toMatchObject({ ok: true })
    expect(result.ok && result.comparison.subjects.moved).toEqual([{ from: 'a', to: 'b', type: 'concept' }])
    // Not identical is still a split.
    expect(
      issuesOfMoves(named('a'), named('b', 'c'), [move, { from: 'a', to: 'c' }]),
    ).toEqual(['YMW103@1'])
  })
})

const issuesOfMoves = (
  from: SemanticGraph,
  to: SemanticGraph,
  moves: readonly WorkspaceMove[],
) => {
  const result = compareWorkspaces(from, to, { moves })
  return result.ok
    ? []
    : result.issues.map((issue) => `${issue.code}@${'index' in issue ? issue.index : ''}`)
}

describe('compareWorkspaces: a sign-off is its subject, topic and authority (#679)', () => {
  const second = [
    '"on": "2026-11-20"\n',
    '"on": "2026-11-20"\n      - topic: release-readiness\n        by: platform-team\n        "on": "2026-12-01"\n',
  ] as const
  const withSecond: Sources = sourcesOf('to').map(({ path, source }) => ({
    path,
    source: source.split(second[0]).join(second[1]),
  }))
  const both = graphOf(withSecond)
  const platformClaim = attestationClaimId('report-publisher', 'release-readiness', 'platform-team')

  it('a second authority is one added fact, and the first sign-off is untouched', () => {
    const facts = compare(after, both).facts
    expect(facts.map((fact) => `${fact.change} ${fact.claim}`)).toEqual([`added ${platformClaim}`])
    expect(facts[0]!.to!.object).toEqual({
      attestation: { topic: 'release-readiness', by: 'platform-team', on: '2026-12-01', recordedBy: null },
    })
  })

  it('a changed day by the same authority is ONE changed fact', () => {
    const later = edited(sourcesOf('to'), [['"on": "2026-11-20"', '"on": "2026-12-05"']])
    const facts = compare(after, later).facts
    expect(facts).toHaveLength(1)
    expect(facts[0]).toMatchObject({
      change: 'changed',
      claim: releaseClaim,
      from: { object: { attestation: { by: 'quality-chair', on: '2026-11-20' } } },
      to: { object: { attestation: { by: 'quality-chair', on: '2026-12-05' } } },
    })
  })

  it('another authority in place of the first is a different identity: removed plus added', () => {
    const replaced = edited(sourcesOf('to'), [
      [
        'topic: release-readiness\n        by: quality-chair',
        'topic: release-readiness\n        by: platform-team',
      ],
    ])
    expect(lines(compare(after, replaced))).toEqual([
      `added report-publisher ${platformClaim}`,
      `removed report-publisher ${releaseClaim}`,
    ])
  })

  it('a moved subject carries its sign-offs with it, and a moved authority as well', () => {
    const from = handBuilt(
      [['s', 'concept'], ['pm', 'concept']],
      [[attestationClaimId('s', 't', 'pm'), 's', 'yarramate/attestation/t', { value: 'pm 2026-01-02' }]],
    )
    const to = handBuilt(
      [['s2', 'concept'], ['pm2', 'concept']],
      [[attestationClaimId('s2', 't', 'pm2'), 's2', 'yarramate/attestation/t', { value: 'pm2 2026-01-02' }]],
    )
    const subjectOnly = compareWorkspaces(
      from,
      handBuilt(
        [['s2', 'concept'], ['pm', 'concept']],
        [[attestationClaimId('s2', 't', 'pm'), 's2', 'yarramate/attestation/t', { value: 'pm 2026-01-02' }]],
      ),
      { moves: [{ from: 's', to: 's2' }] },
    )
    expect(subjectOnly.ok && subjectOnly.comparison.facts).toEqual([])
    const both = compareWorkspaces(from, to, {
      moves: [{ from: 's', to: 's2' }, { from: 'pm', to: 'pm2' }],
    })
    expect(both.ok && both.comparison.facts).toEqual([])
  })

  it('a renamed authority, with the move, costs nothing for either of two authorities on a topic', () => {
    const renamedBoth = renamedIn(withSecond, [
      ['quality-chair', 'review-chair'],
      ['platform-team', 'org-team'],
    ])
    const moves: WorkspaceMove[] = [
      { from: 'quality-chair', to: 'review-chair' },
      { from: 'platform-team', to: 'org-team' },
      // The relationship the pattern mints takes its id from the instance's.
      {
        from: 'quality-chair-association-review-record',
        to: 'review-chair-association-review-record',
      },
    ]
    expect(compare(both, renamedBoth, moves).facts).toEqual([])
    // Without the moves each sign-off is a different identity, and so is everything else that named them.
    const unmoved = compare(both, renamedBoth).facts.filter((fact) => fact.claim.includes('~attestation-'))
    expect(unmoved.map((fact) => fact.change).sort()).toEqual(['added', 'added', 'added', 'removed', 'removed', 'removed'])
  })
})

// An attestation graph as one compiled before the id carried the authority held it.
const inOldForm = (graph: SemanticGraph): SemanticGraph => ({
  ...graph,
  claims: graph.claims.map((claim) =>
    claim.predicate.startsWith('yarramate/attestation/')
      ? { ...claim, id: `${claim.subject}~attestation-${claim.predicate.slice('yarramate/attestation/'.length)}` }
      : claim,
  ),
})

describe('compareWorkspaces: a sign-off is read by what it says, whatever id its graph gave it (#679)', () => {
  const oldId = (subject: string, topic: string) => `${subject}~attestation-${topic}`
  const sign = (id: string, subject: string, topic: string, value: string): readonly [string, string, string, GraphClaim['object']] => [
    id,
    subject,
    `yarramate/attestation/${topic}`,
    { value },
  ]
  const attestationFacts = (comparison: WorkspaceComparison) =>
    comparison.facts.filter((fact) => fact.claim.includes('~attestation-'))

  it('a graph compiled before the change against one compiled after: no attestation fact, with no move', () => {
    const old = inOldForm(after)
    expect(old.claims.some((claim) => claim.id === releaseClaim)).toBe(false)
    expect(compare(old, after).facts).toEqual([])
    expect(compare(after, old).facts).toEqual([])
  })

  it('and with a move that concerns no attestation, or one that renames an authority', () => {
    const from = handBuilt(
      [['s', 'concept'], ['y', 'concept'], ['pm', 'concept']],
      [sign(oldId('s', 't'), 's', 't', 'pm 2026-01-02')],
    )
    const sameAuthority = handBuilt(
      [['s', 'concept'], ['y2', 'concept'], ['pm', 'concept']],
      [sign(attestationClaimId('s', 't', 'pm'), 's', 't', 'pm 2026-01-02')],
    )
    const unrelated = compareWorkspaces(from, sameAuthority, { moves: [{ from: 'y', to: 'y2' }] })
    expect(unrelated.ok && unrelated.comparison.facts).toEqual([])
    const renamedAuthority = handBuilt(
      [['s', 'concept'], ['y', 'concept'], ['pm2', 'concept']],
      [sign(attestationClaimId('s', 't', 'pm2'), 's', 't', 'pm2 2026-01-02')],
    )
    const moved = compareWorkspaces(from, renamedAuthority, { moves: [{ from: 'pm', to: 'pm2' }] })
    expect(moved.ok && moved.comparison.facts).toEqual([])
    // Without the move another authority is another sign-off, old form or new.
    expect(lines(compare(from, renamedAuthority))).toEqual([
      `removed s ${attestationClaimId('s', 't', 'pm')}`,
      `added s ${attestationClaimId('s', 't', 'pm2')}`,
    ])
  })

  it('two authorities who shared one id in an old graph are two sign-offs, not a refusal', () => {
    const old = handBuilt(
      [['s', 'concept'], ['pm', 'concept'], ['sponsor', 'concept']],
      [
        sign(oldId('s', 't'), 's', 't', 'pm 2026-01-02'),
        sign(oldId('s', 't'), 's', 't', 'sponsor 2026-01-03'),
      ],
    )
    const now = (sponsorDay: string) =>
      handBuilt(
        [['s', 'concept'], ['pm', 'concept'], ['sponsor', 'concept']],
        [
          sign(attestationClaimId('s', 't', 'pm'), 's', 't', 'pm 2026-01-02'),
          sign(attestationClaimId('s', 't', 'sponsor'), 's', 't', `sponsor ${sponsorDay}`),
        ],
      )
    expect(compareWorkspaces(old, now('2026-01-03')).ok).toBe(true)
    expect(compare(old, now('2026-01-03')).facts).toEqual([])
    // One authority's day changed: one fact, reported under the derived id, with the id the old graph held.
    const changed = compare(old, now('2026-02-01')).facts
    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({
      change: 'changed',
      claim: attestationClaimId('s', 't', 'sponsor'),
      from: { claim: oldId('s', 't'), object: { attestation: { by: 'sponsor', on: '2026-01-03' } } },
      to: { object: { attestation: { by: 'sponsor', on: '2026-02-01' } } },
    })
    expect('claim' in changed[0]!.to!).toBe(false)
  })

  it('the same authority twice in an old graph is still refused, under the id the comparison matches on', () => {
    const old = handBuilt(
      [['s', 'concept'], ['pm', 'concept']],
      [
        sign(oldId('s', 't'), 's', 't', 'pm 2026-01-02'),
        sign(oldId('s', 't'), 's', 't', 'pm 2026-01-09'),
      ],
    )
    const result = compareWorkspaces(old, handBuilt([['s', 'concept'], ['pm', 'concept']], []))
    expect(result.ok ? null : result.issues).toEqual([
      expect.objectContaining({ code: 'YMW108', graph: 'from', claim: attestationClaimId('s', 't', 'pm'), count: 2 }),
    ])
  })

  it('a value that does not parse keeps its own id, in either form', () => {
    const odd = (id: string, value: string) =>
      handBuilt([['s', 'concept']], [sign(id, 's', 't', value)])
    expect(parseAttestationClaimValue('not a sign-off')).toBeUndefined()
    expect(compare(odd(oldId('s', 't'), 'not a sign-off'), odd(oldId('s', 't'), 'not a sign-off')).facts).toEqual([])
    const changed = compare(odd(oldId('s', 't'), 'not a sign-off'), odd(oldId('s', 't'), 'still not')).facts
    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({ change: 'changed', claim: oldId('s', 't') })
    // It is not mistaken for the sign-off it might have been: another id is removed plus added.
    expect(lines(compare(odd(oldId('s', 't'), 'not a sign-off'), odd(attestationClaimId('s', 't', 'pm'), 'not a sign-off')))).toEqual([
      `removed s ${oldId('s', 't')}`,
      `added s ${attestationClaimId('s', 't', 'pm')}`,
    ])
  })

  it('claims that are not attestations are still matched by the id their graph holds', () => {
    const was = handBuilt([['s', 'concept']], [['s', 's', 'yarramate/concept/name', { value: 'A' }]])
    const is = handBuilt([['s', 'concept']], [['s', 's', 'yarramate/concept/name', { value: 'B' }]])
    expect(attestationFacts(compare(was, is))).toEqual([])
    expect(compare(was, is).facts).toHaveLength(1)
  })
})
