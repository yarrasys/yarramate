import { describe, expect, it } from 'vitest'
import { compileWorkspaceWithProfileContext } from '../src/compiler.js'
import { projectGraphForCanvas } from '../src/graph-projection.js'
import {
  successionPairs,
  type SuccessionNode,
} from '../src/succession-pairs.js'

// `successionPairs` (#643): what replaces what, as pairs a host can draw its
// own line from. It draws nothing and adds nothing to the graph.

const node = (
  id: string,
  supersedes: readonly string[] = [],
  supersedesRespect?: Readonly<Record<string, string>>,
): SuccessionNode => ({
  id,
  supersedes,
  ...(supersedesRespect === undefined ? {} : { supersedesRespect }),
})

describe('successionPairs over plain nodes', () => {
  it('is empty for a graph with no succession and for no graph at all', () => {
    expect(successionPairs({ nodes: [] })).toEqual([])
    expect(successionPairs({ nodes: [node('a'), node('b')] })).toEqual([])
  })

  it('reads a succession from the successor to what it replaces', () => {
    expect(
      successionPairs({ nodes: [node('new', ['old']), node('old')] }),
    ).toEqual([{ from: 'new', to: 'old' }])
  })

  it('carries the respect of a scoped entry, and only for that entry', () => {
    const pairs = successionPairs({
      nodes: [
        node('new', ['a', 'b', 'c'], { b: 'billing', c: 'reporting' }),
        node('a'),
        node('b'),
        node('c'),
      ],
    })
    expect(pairs).toEqual([
      { from: 'new', to: 'a' },
      { from: 'new', to: 'b', inRespectOf: 'billing' },
      { from: 'new', to: 'c', inRespectOf: 'reporting' },
    ])
    // A total succession has no `inRespectOf` key at all, not an undefined one:
    // a host serialising a pair, or comparing it with toEqual, sees the same.
    expect('inRespectOf' in pairs[0]!).toBe(false)
  })

  it('returns a pair only when BOTH ends are in the graph', () => {
    const nodes = [node('new', ['in-view', 'not-in-view']), node('in-view')]
    expect(successionPairs({ nodes })).toEqual([{ from: 'new', to: 'in-view' }])
    // The successor is absent: its predecessor has nothing to point from.
    expect(
      successionPairs({ nodes: [node('in-view'), node('other', [])] }),
    ).toEqual([])
    // Nothing is pulled in: the answer is about the nodes it is given.
    expect(successionPairs({ nodes: [node('new', ['gone'])] })).toEqual([])
  })

  it('never makes a loop, and never repeats a pair', () => {
    const pairs = successionPairs({
      nodes: [
        node('new', ['new', 'old', 'old'], { old: 'first' }),
        node('old'),
      ],
    })
    expect(pairs).toEqual([{ from: 'new', to: 'old', inRespectOf: 'first' }])
  })

  it('is ordered by the successor in the graph, then by predecessor id', () => {
    const nodes = [
      node('z-new', ['b', 'a']),
      node('a'),
      node('b'),
      node('a-new', ['b']),
    ]
    expect(successionPairs({ nodes }).map(({ from, to }) => `${from}>${to}`)).toEqual([
      'z-new>a',
      'z-new>b',
      'a-new>b',
    ])
  })

  it('does not depend on the order of a node\'s own list, and equal graphs give equal arrays', () => {
    const forward = successionPairs({
      nodes: [node('n', ['p', 'q', 'r']), node('p'), node('q'), node('r')],
    })
    const reversed = successionPairs({
      nodes: [node('n', ['r', 'q', 'p']), node('p'), node('q'), node('r')],
    })
    expect(reversed).toEqual(forward)
  })

  it('changes nothing it is given', () => {
    // An unsorted list with a repeat, so a function that sorted or deduplicated
    // in place would leave a visible mark.
    const nodes = [
      node('new', ['c', 'a', 'a', 'b'], { a: 'billing' }),
      node('a'),
      node('b'),
      node('c'),
    ]
    const before = JSON.stringify(nodes)
    successionPairs({ nodes })
    expect(JSON.stringify(nodes)).toBe(before)
  })
})

describe('successionPairs over a projected graph', () => {
  const source = `format: yarramate/v1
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
    supersedes:
      - legacy-a
      - subject: legacy-b
        inRespectOf: billing
      - subject: legacy-c
        inRespectOf: reporting
relationships:
  - id: next-serves-legacy-a
    kind: serving
    from: next
    to: legacy-a
`
  const compiled = compileWorkspaceWithProfileContext([
    { path: 'main.yaml', source },
  ])
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics))
  const graph = projectGraphForCanvas(compiled.graph, compiled.profileContext)
  const idOf = (localId: string) =>
    graph.nodes.find((candidate) => candidate.localId === localId)!.id

  it('takes a CanvasGraph as it is, with the respect the projection carries', () => {
    expect(successionPairs(graph)).toEqual([
      { from: idOf('next'), to: idOf('legacy-a') },
      { from: idOf('next'), to: idOf('legacy-b'), inRespectOf: 'billing' },
      { from: idOf('next'), to: idOf('legacy-c'), inRespectOf: 'reporting' },
    ])
  })

  it('is not in the graph: the same edges and nodes, whatever it is asked', () => {
    const before = JSON.stringify(graph)
    successionPairs(graph)
    expect(JSON.stringify(graph)).toBe(before)
    // The one relationship between the pair is the serving line, not a
    // succession: three successions, one edge.
    expect(graph.edges.map(({ localId }) => localId)).toEqual([
      'next-serves-legacy-a',
    ])
  })

  it('answers for the nodes of a view, not for the whole model', () => {
    const view = {
      nodes: graph.nodes.filter(({ localId }) =>
        ['next', 'legacy-b'].includes(localId),
      ),
    }
    expect(successionPairs(view)).toEqual([
      { from: idOf('next'), to: idOf('legacy-b'), inRespectOf: 'billing' },
    ])
  })
})
