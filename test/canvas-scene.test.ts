import { readFileSync } from 'node:fs'
import { compileWorkspaceWithProfileContext, evaluateProjection, loadProjection } from '../src/index.js'
import { projectGraphForCanvas } from '../src/graph-projection.js'
import cytoscape from 'cytoscape'
import { describe, expect, it } from 'vitest'
import { canvasSceneInput, resolveCanvasScene } from '../src/canvas-scene.js'
import { applyFilter, graphToElements } from '../src/visual-app/graph-canvas.js'
import type { CanvasEdge, CanvasGraph, CanvasNode } from '../src/graph-projection.js'
import type { NestingKind } from '../src/nesting.js'

// #577. The canvas and a host drawing its picture elsewhere must read one set
// of decisions. The canvas builds its scene input back off cytoscape elements;
// a host builds it with `canvasSceneInput` from the graph. The parity cases
// below hold those two paths to the same answer on every combination that
// has a rule of its own: nesting, a fold, lifted edges, a relationship-level
// selection, the quick filter.

const ASSIGNMENT = 'yarramate/core@0.1#assignment'
const COMPOSITION = 'yarramate/core@0.1#composition'
const SERVING = 'yarramate/core@0.1#serving'
const FLOW = 'yarramate/core@0.1#flow'

const node = (id: string, coreKindLabel: string, name = `${id} name`): CanvasNode =>
  ({
    id,
    localId: id,
    document: 'main.yaml',
    kind: `acme/p@1.0#${id}-kind`,
    kindLabel: `${id}-kind`,
    coreKindLabel,
    portKinds: [],
    layer: null,
    aspect: null,
    name,
    description: null,
    aka: [],
    status: null,
    owner: null,
    attestations: [],
    references: [],
  }) as unknown as CanvasNode

const edge = (id: string, kind: string, from: string, to: string): CanvasEdge =>
  ({
    id,
    localId: id,
    document: 'main.yaml',
    kind,
    kindLabel: kind.split('#')[1]!,
    coreKindLabel: kind.split('#')[1]!,
    from,
    to,
    name: null,
    description: null,
    mode: null,
    content: null,
    status: null,
    references: [],
  }) as unknown as CanvasEdge

// `app` holds an interface and a function (assignment), `platform` holds a
// component (composition). `flow-in` runs from `app` to its own function, so
// it is implied by the nesting. Three serving edges cross boxes, so folding
// `app` lifts two of them onto it.
const graph: CanvasGraph = {
  nodes: [
    node('app', 'applicationComponent'),
    node('iface', 'applicationInterface'),
    node('fn', 'applicationFunction'),
    // Named apart from its id and kind, so a quick filter on 'portal' can only
    // match it by name.
    node('outside', 'applicationComponent', 'Customer portal'),
    node('platform', 'applicationComponent'),
    node('part', 'applicationComponent'),
  ],
  edges: [
    edge('e-iface', ASSIGNMENT, 'app', 'iface'),
    edge('e-fn', ASSIGNMENT, 'app', 'fn'),
    edge('e-part', COMPOSITION, 'platform', 'part'),
    edge('flow-in', FLOW, 'app', 'fn'),
    edge('r1', SERVING, 'iface', 'outside'),
    edge('r2', SERVING, 'fn', 'outside'),
    edge('r3', SERVING, 'outside', 'part'),
  ],
} as unknown as CanvasGraph

const nesting: readonly NestingKind[] = ['composition', 'assignment']

/** What the canvas shows after `applyFilter`, read off cytoscape. */
const canvasReading = (
  folded: ReadonlySet<string>,
  matchedIds: readonly string[] | null,
  filter: string,
) => {
  const cy = cytoscape({
    styleEnabled: true,
    elements: graphToElements(graph, nesting, new Map(), { folded }),
  })
  applyFilter(cy, matchedIds, filter)
  const parentOf = new Map<string, string>()
  cy.nodes().forEach((n) => {
    if (n.parent().nonempty()) parentOf.set(n.id(), n.parent().first().id())
  })
  return {
    visibleNodeIds: new Set(cy.nodes().filter((n) => n.visible()).map((n) => n.id())),
    visibleEdgeIds: new Set(cy.edges().filter((e) => e.visible()).map((e) => e.id())),
    parentOf,
    insideCount: new Map(cy.nodes('.folded').map((n) => [n.id(), n.data('insideCount') as number])),
    liftedCount: new Map(cy.edges('.lifted').map((e) => [e.id(), e.data('liftedCount') as number])),
  }
}

const hostReading = (
  folded: ReadonlySet<string>,
  matchedIds: readonly string[] | null,
  filter: string,
) => resolveCanvasScene(canvasSceneInput(graph, nesting, { folded }), matchedIds, filter)

describe('resolveCanvasScene', () => {
  const cases: readonly [string, readonly string[], readonly string[] | null, string][] = [
    ['the whole model, nothing folded', [], null, ''],
    ['the whole model, app folded', ['app'], null, ''],
    ['a view of one box member and its consumer', [], ['fn', 'outside', 'r2'], ''],
    ['a view with app folded, one serving edge selected', ['app'], ['app', 'iface', 'fn', 'outside', 'r1'], ''],
    ['a view with no relationships selected', [], ['iface', 'fn', 'outside', 'part'], ''],
    ['the quick filter hides a member', [], ['app', 'iface', 'fn', 'outside', 'r1', 'r2'], 'iface'],
    ['the quick filter over a folded box', ['app'], null, 'outside'],
    ['the quick filter matches by name alone', [], null, 'portal'],
  ]

  it.each(cases)('the canvas and a host read the same scene: %s', (_name, folded, matched, filter) => {
    const canvas = canvasReading(new Set(folded), matched, filter)
    const host = hostReading(new Set(folded), matched, filter)
    expect(host.visibleNodeIds).toEqual(canvas.visibleNodeIds)
    expect(host.visibleEdgeIds).toEqual(canvas.visibleEdgeIds)
    expect(host.parentOf).toEqual(canvas.parentOf)
    expect(host.insideCount).toEqual(canvas.insideCount)
    expect(host.liftedCount).toEqual(canvas.liftedCount)
  })

  it('pulls in the box a matched member sits in, and says it is context', () => {
    const scene = hostReading(new Set(), ['fn', 'outside', 'r2'], '')
    expect([...scene.visibleNodeIds].sort()).toEqual(['app', 'fn', 'outside'])
    expect([...scene.contextNodeIds]).toEqual(['app'])
    expect(scene.parentOf.get('fn')).toBe('app')
    expect([...scene.visibleEdgeIds]).toEqual(['r2'])
  })

  it('hides what a folded box holds and draws the box as a leaf (#473)', () => {
    const scene = hostReading(new Set(['app']), null, '')
    expect(scene.visibleNodeIds.has('app')).toBe(true)
    expect(scene.visibleNodeIds.has('iface')).toBe(false)
    expect(scene.visibleNodeIds.has('fn')).toBe(false)
    expect(scene.parentOf.has('iface')).toBe(false)
    expect(scene.insideCount.get('app')).toBe(2)
    // The canvas agrees, read off cytoscape.
    expect(canvasReading(new Set(['app']), null, '').visibleNodeIds.has('fn')).toBe(false)
  })

  it('matches the quick filter on a subject\'s name', () => {
    expect([...hostReading(new Set(), null, 'portal').visibleNodeIds]).toEqual(['outside'])
  })

  it('never draws an edge between a box and its own member', () => {
    const scene = hostReading(new Set(), null, '')
    expect(scene.impliedEdgeIds.has('flow-in')).toBe(true)
    expect(scene.visibleEdgeIds.has('flow-in')).toBe(false)
  })

  it('counts a lifted edge against what the view selected (#584)', () => {
    const lifted = 'lift:app|outside|' + SERVING
    expect(hostReading(new Set(['app']), null, '').liftedCount.get(lifted)).toBe(2)
    const scene = hostReading(new Set(['app']), ['app', 'iface', 'fn', 'outside', 'r1'], '')
    expect(scene.liftedCount.get(lifted)).toBe(1)
    expect(scene.visibleEdgeIds.has(lifted)).toBe(true)
  })

  it('names what a saved layout keeps: the view and its boxes, whatever the filter hides (#578)', () => {
    const scene = hostReading(new Set(), ['fn', 'outside', 'r2'], 'outside')
    expect([...scene.visibleNodeIds]).toEqual(['outside'])
    expect([...(scene.viewNodeIds ?? [])].sort()).toEqual(['app', 'fn', 'outside'])
    expect(hostReading(new Set(), null, '').viewNodeIds).toBeNull()
  })
})

// Explicit vetoes cut the drawing tree, not the model's containment (#734).
describe('excluded context and fold boundaries (#734)', () => {
  const nested: CanvasGraph = {
    nodes: [node('r', 'applicationComponent'), node('c', 'applicationComponent'),
      node('i', 'applicationInterface'), node('s', 'applicationService'),
      node('p', 'applicationComponent'), node('o', 'applicationComponent')],
    edges: [edge('rc', COMPOSITION, 'r', 'c'), edge('cp', COMPOSITION, 'c', 'p'),
      edge('ci', COMPOSITION, 'c', 'i'), edge('is', ASSIGNMENT, 'i', 's'),
      edge('r1', SERVING, 's', 'o'), edge('r2', SERVING, 'p', 'o')],
  }
  const cases = [
    { name: 'ordinary context', matched: ['p'], excluded: [], folded: [], nodes: ['c', 'p', 'r'], parents: [['c', 'r'], ['p', 'c']] },
    { name: 'excluded immediate parent', matched: ['p'], excluded: ['c'], folded: [], nodes: ['p'], parents: [] },
    { name: 'excluded two levels above', matched: ['p'], excluded: ['r'], folded: [], nodes: ['c', 'p'], parents: [['p', 'c']] },
    { name: 'excluded instance', matched: ['c', 'i', 's', 'p'], excluded: ['r'], folded: [], nodes: ['c', 'i', 'p', 's'], parents: [['i', 'c'], ['p', 'c'], ['s', 'i']] },
    { name: 'excluded folded instance', matched: ['c', 'i', 's', 'p'], excluded: ['r'], folded: ['r'], nodes: ['c', 'i', 'p', 's'], parents: [['i', 'c'], ['p', 'c'], ['s', 'i']] },
    { name: 'excluded terminal part', matched: ['r', 'c', 'i', 's'], excluded: ['p'], folded: [], nodes: ['c', 'i', 'r', 's'], parents: [['c', 'r'], ['i', 'c'], ['s', 'i']] },
    { name: 'independently selected higher ancestor', matched: ['r', 'p'], excluded: ['c'], folded: ['r'], nodes: ['p', 'r'], parents: [] },
    { name: 'nested fold survives the boundary', matched: ['s', 'o', 'r1'], excluded: ['r'], folded: ['r', 'c'], nodes: ['c', 'o'], parents: [] },
  ]
  it.each(cases)('$name agrees in the public helper and canvas', ({ matched, excluded, folded, nodes, parents }) => {
    const options = { excluded: new Set(excluded), folded: new Set(folded) }
    const input = canvasSceneInput(nested, nesting, options)
    const host = resolveCanvasScene(input, matched, '')
    expect([...host.visibleNodeIds].sort()).toEqual(nodes)
    expect([...host.parentOf].sort()).toEqual(parents)
    for (const id of excluded) {
      expect(input.nodes.some(n => n.id === id)).toBe(false)
      expect(input.nodes.some(n => n.insideIds.includes(id))).toBe(false)
      expect(input.edges.some(e => e.from === id || e.to === id)).toBe(false)
      expect(host.viewNodeIds?.has(id)).toBe(false)
    }
    const cy = cytoscape({ styleEnabled: true, elements: graphToElements(nested, nesting, new Map(), options) })
    applyFilter(cy, matched, '')
    expect(new Set(cy.nodes(':visible').map(n => n.id()))).toEqual(host.visibleNodeIds)
    expect(new Set(cy.edges(':visible').map(e => e.id()))).toEqual(host.visibleEdgeIds)
    const canvasParents = new Map<string, string>()
    cy.nodes().forEach(n => { if (n.parent().nonempty()) canvasParents.set(n.id(), n.parent().first().id()) })
    expect(canvasParents).toEqual(host.parentOf)
    expect(new Map(cy.edges('.lifted').map(e => [e.id(), e.data('liftedCount') as number])))
      .toEqual(host.liftedCount)
    cy.destroy()
  })

  it('does not lift an excluded endpoint or count an excluded relationship', () => {
    const input = canvasSceneInput(nested, nesting, { folded: new Set(['c']), excluded: new Set(['r', 'p', 'r1']) })
    expect(input.edges.some(e => e.id === 'r1' || e.id === 'r2' || e.relationshipIds?.some(id => ['r1', 'r2'].includes(id)))).toBe(false)
    const scene = resolveCanvasScene(input, null, '')
    expect([...scene.visibleNodeIds].sort()).toEqual(['c', 'o'])
    expect([...scene.visibleEdgeIds]).toEqual([])
    expect(scene.insideCount.get('c')).toBe(2)
  })

  it('keeps the omitted-input scene byte-identical to an empty veto', () => {
    for (const folded of [new Set<string>(), new Set(['r', 'c'])]) {
      expect(canvasSceneInput(nested, nesting, { folded, excluded: new Set() }))
        .toEqual(canvasSceneInput(nested, nesting, { folded }))
    }
  })
})


it('carries a loaded view veto through real pattern memberships into the scene (#734)', () => {
  const source = (name: string) => ({ path: name,
    source: readFileSync(new URL(`./fixtures/membership/${name}`, import.meta.url), 'utf8') })
  const compiled = compileWorkspaceWithProfileContext([source('model.yaml'), source('pattern.yaml')])
  const loaded = loadProjection(source('view.yaml'))
  if (!compiled.ok || !loaded.ok) throw new Error(JSON.stringify({ compiled, loaded }))
  const projection = { ...loaded.projection, query: { instances: ['box'], exclude: ['box'] } }
  const selected = evaluateProjection(compiled.graph, projection, compiled.profileContext, compiled.patternMemberships)
  const input = canvasSceneInput(projectGraphForCanvas(compiled.graph, compiled.profileContext), nesting, {
    memberships: compiled.patternMemberships, folded: new Set(['box']), excluded: new Set(projection.query.exclude),
  })
  const scene = resolveCanvasScene(input, selected.subjects.map(s => s.id), '')
  expect([...scene.visibleNodeIds]).toEqual(['c'])
  expect([...scene.parentOf]).toEqual([])
  expect(scene.viewNodeIds).toEqual(new Set(['c']))
})


it('keeps shared-member parent choices when an excluded holder leaves (#734)', () => {
  const shared: CanvasGraph = {
    nodes: [node('r', 'applicationComponent'), node('c', 'applicationComponent'),
      node('i', 'applicationComponent'), node('p', 'applicationComponent')],
    edges: [edge('rc', COMPOSITION, 'r', 'c'), edge('ri', COMPOSITION, 'r', 'i')],
  }
  const memberships = [{ member: 'p', instance: 'c', slot: 'owned' }, { member: 'p', instance: 'i', slot: 'owned' }]
  const input = canvasSceneInput(shared, nesting, { memberships, excluded: new Set(['c']) })
  const scene = resolveCanvasScene(input, ['p'], '')
  expect(input.tree.parentOf.get('p')).toBe('r')
  expect([...scene.visibleNodeIds].sort()).toEqual(['p', 'r'])
  expect(scene.parentOf).toEqual(new Map([['p', 'r']]))
})

it('does not build vetoed original edges while dressing the shared scene (#734)', () => {
  const options = { folded: new Set<string>(), excluded: new Set(['r1']) }
  const scene = resolveCanvasScene(canvasSceneInput(graph, nesting, options), null, '')
  const cy = cytoscape({ styleEnabled: true, elements: graphToElements(graph, nesting, new Map(), options) })
  applyFilter(cy, null, '')
  expect(cy.getElementById('r1').empty()).toBe(true)
  expect(new Set(cy.edges(':visible').map(edge => edge.id()))).toEqual(scene.visibleEdgeIds)
  cy.destroy()
})
