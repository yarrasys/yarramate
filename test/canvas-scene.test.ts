import { readFileSync } from 'node:fs'
import { compileWorkspaceWithProfileContext, evaluateProjection, loadProjection } from '../src/index.js'
import { projectGraphForCanvas } from '../src/graph-projection.js'
import cytoscape from 'cytoscape'
import { describe, expect, it } from 'vitest'
import { canvasSceneInput, resolveCanvasScene } from '../src/canvas-scene.js'
import { applyFilter, graphToElements, applySavedPositions } from '../src/visual-app/graph-canvas.js'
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
      edge('r1', SERVING, 's', 'o'), edge('r2', SERVING, 'p', 'o'),
      edge('incoming', SERVING, 'o', 'p')],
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


describe('only overlapping pins made standalone by an explicit cut are released (#734)', () => {
  const graph: CanvasGraph = {
    nodes: ['r', 'c', 'p', 'o'].map(id => node(id, 'applicationComponent')),
    edges: [edge('rc', COMPOSITION, 'r', 'c'), edge('cp', COMPOSITION, 'c', 'p')],
  }
  const open = (excluded: readonly string[] = ['c']) => {
    const cy = cytoscape({ styleEnabled: true, layout: { name: 'null' },
      style: [{ selector: 'node', style: { width: 190, height: 70, padding: '30px' } }],
      elements: graphToElements(graph, ['composition'], new Map(), { folded: new Set(), excluded: new Set(excluded) }),
    })
    applyFilter(cy, ['r', 'p', 'o'], '')
    cy.getElementById('r').position({ x: 100, y: 100 })
    return cy
  }
  const saved = { r: { x: 400, y: 390 }, p: { x: 400, y: 400 }, o: { x: 1000, y: 1000 } }
  const overlap = (cy: cytoscape.Core, a: string, b: string) => {
    const left = cy.getElementById(a).boundingBox({ includeLabels: false, includeOverlays: false })
    const right = cy.getElementById(b).boundingBox({ includeLabels: false, includeOverlays: false })
    return Math.min(left.x2, right.x2) > Math.max(left.x1, right.x1) &&
      Math.min(left.y2, right.y2) > Math.max(left.y1, right.y1)
  }

  const expectReleasedClear = (cy: cytoscape.Core, released: ReadonlySet<string>) => {
    for (const id of released) {
      const box = cy.getElementById(id)
      const cutAway = new Set(box.data('cutAwayIds') as readonly string[])
      const others = cy.nodes(':visible').difference(box.union(box.ancestors()).union(box.descendants()))
      for (const other of others) {
        if (cutAway.has(other.id()) || !other.isParent() || other.hasClass('folded') || released.has(other.id())) {
          expect(overlap(cy, id, other.id()), `${id}, ${other.id()}`).toBe(false)
        }
      }
    }
  }

  it('leaves the detached part pinned and uses the clear automatic place of its former ancestor', () => {
    const cy = open()
    expect(applySavedPositions(cy, saved)).toEqual(new Set(['r']))
    expect(cy.getElementById('p').position()).toEqual(saved.p)
    expect(cy.getElementById('r').position()).toEqual({ x: 100, y: 100 })
    expect(overlap(cy, 'r', 'p')).toBe(false)
    cy.destroy()
  })

  it('a released box clears an unrelated retained pin at its automatic place', () => {
    const cy = open()
    const pins = { ...saved, o: { x: 100, y: 100 } }
    expect(applySavedPositions(cy, pins)).toEqual(new Set(['r']))
    expect(cy.getElementById('o').position()).toEqual(pins.o)
    expect(overlap(cy, 'r', 'o')).toBe(false)
    cy.destroy()
  })

  it('a fallback clears a later candidate that retains its pin', () => {
    const both: CanvasGraph = {
      nodes: [...graph.nodes, ...['r2', 'c2', 'p2'].map(id => node(id, 'applicationComponent'))],
      edges: [...graph.edges, edge('r2c2', COMPOSITION, 'r2', 'c2'), edge('c2p2', COMPOSITION, 'c2', 'p2')],
    }
    const cy = cytoscape({ styleEnabled: true, layout: { name: 'null' },
      style: [{ selector: 'node', style: { width: 190, height: 70 } }],
      elements: graphToElements(both, ['composition'], new Map(), { folded: new Set(), excluded: new Set(['c', 'c2']) }),
    })
    applyFilter(cy, ['r', 'p', 'r2', 'p2', 'o'], '')
    cy.getElementById('r').position(saved.p)
    cy.getElementById('r2').position({ x: 600, y: 400 })
    const width = cy.getElementById('r').boundingBox({ includeLabels: false, includeOverlays: false }).w
    const pins = { ...saved, r2: { x: 1000 + width + 20, y: 400 }, p2: { x: 600, y: 400 } }
    expect(applySavedPositions(cy, pins)).toEqual(new Set(['r']))
    expect(cy.getElementById('r2').position()).toEqual(pins.r2)
    expect(overlap(cy, 'r', 'r2')).toBe(false)
    cy.destroy()
  })

  it('an ancestor tests the final place of a released detached descendant first', () => {
    const nested: CanvasGraph = {
      nodes: ['r', 'c', 'r2', 'c2', 'p'].map(id => node(id, 'applicationComponent')),
      edges: [edge('rc', COMPOSITION, 'r', 'c'), edge('cr2', COMPOSITION, 'c', 'r2'),
        edge('r2c2', COMPOSITION, 'r2', 'c2'), edge('c2p', COMPOSITION, 'c2', 'p')],
    }
    const cy = cytoscape({ styleEnabled: true, layout: { name: 'null' },
      style: [{ selector: 'node', style: { width: 190, height: 70 } }],
      elements: graphToElements(nested, ['composition'], new Map(), { folded: new Set(), excluded: new Set(['c', 'c2']) }),
    })
    applyFilter(cy, ['r', 'r2', 'p'], '')
    cy.getElementById('r2').position({ x: 100, y: 100 })
    const pins = { r: { x: 400, y: 520 }, r2: { x: 400, y: 460 }, p: { x: 400, y: 400 } }
    expect(applySavedPositions(cy, pins)).toEqual(new Set(['r2']))
    expect(cy.getElementById('r').position()).toEqual(pins.r)
    expect(overlap(cy, 'r', 'r2')).toBe(false)
    cy.destroy()
  })

  it('released boxes satisfy descendant, childless and mutual clearance over seeded arrangements', () => {
    let seed = 0x734
    const next = (limit: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return (seed >>> 8) % limit
    }
    const chainCounts = new Set<number>()
    for (let sample = 0; sample < 120; sample += 1) {
      const count = 2 + next(2), chains = Array.from({ length: count }, (_, i) => String(i))
      chainCounts.add(count)
      const insideParents = sample % 2 === 0
      const ids = chains.flatMap(i => ['r' + i, 'c' + i, 'p' + i, 't' + i, ...(insideParents ? ['u' + i, 's' + i] : [])])
      const arrangement: CanvasGraph = {
        nodes: (next(2) ? [...ids].reverse() : ids).map(id => node(id, 'applicationComponent')),
        edges: chains.flatMap(i => [edge('rc' + i, COMPOSITION, 'r' + i, 'c' + i),
          edge('cp' + i, COMPOSITION, 'c' + i, 'p' + i), edge('pt' + i, COMPOSITION, 'p' + i, 't' + i),
          ...(insideParents ? [edge('ur' + i, COMPOSITION, 'u' + i, 'r' + i), edge('us' + i, COMPOSITION, 'u' + i, 's' + i)] : [])]),
      }
      const cy = cytoscape({ styleEnabled: true, layout: { name: 'null' },
        style: [{ selector: 'node', style: { width: 100 + next(160), height: 40 + next(80), padding: '20px' } }],
        elements: graphToElements(arrangement, ['composition'], new Map(), {
          folded: new Set(), excluded: new Set(chains.map(i => 'c' + i)),
        }),
      })
      applyFilter(cy, ids.filter(id => !id.startsWith('c')), '')
      const pins: Record<string, { x: number; y: number }> = {}
      const expected = new Set<string>()
      for (const i of chains) {
        const place = { x: next(800), y: next(400) }
        pins['t' + i] = place
        if (insideParents) pins['s' + i] = { x: next(800), y: next(400) }
        // p remains a drawn parent; its centre is derived from t.
        cy.getElementById('t' + i).position(place)
        const parent = cy.getElementById('p' + i).position()
        const release = i === '0' || next(2) === 0
        pins['r' + i] = release ? { ...parent } : { x: 4000 + Number(i) * 500, y: -2000 }
        if (release) expected.add('r' + i)
      }
      for (const i of chains) {
        const other = chains[(Number(i) + 1) % count]!
        cy.getElementById('r' + i).position(next(2) ? pins['r' + other]! : { x: next(800), y: next(400) })
      }
      const released = applySavedPositions(cy, pins)
      expect(released, `sample ${sample}`).toEqual(expected)
      expectReleasedClear(cy, released)
      for (const [id, pin] of Object.entries(pins)) {
        if (!released.has(id)) expect(cy.getElementById(id).position(), `sample ${sample}: ${id}`).toEqual(pin)
      }
      cy.destroy()
    }
    expect(chainCounts).toEqual(new Set([2, 3]))
  })

  it('drawn containers may grow across a neighbour while released boxes satisfy clearance', () => {
    const nested: CanvasGraph = {
      nodes: ['u', 'r', 'c', 'p', 's', 'v', 'r2', 'c2', 'p2', 's2'].map(id => node(id, 'applicationComponent')),
      edges: [edge('ur', COMPOSITION, 'u', 'r'), edge('us', COMPOSITION, 'u', 's'),
        edge('rc', COMPOSITION, 'r', 'c'), edge('cp', COMPOSITION, 'c', 'p'),
        edge('vr', COMPOSITION, 'v', 'r2'), edge('vs', COMPOSITION, 'v', 's2'),
        edge('r2c2', COMPOSITION, 'r2', 'c2'), edge('c2p2', COMPOSITION, 'c2', 'p2')],
    }
    const cy = cytoscape({ styleEnabled: true, layout: { name: 'null' },
      style: [{ selector: 'node', style: { width: 190, height: 70, padding: '30px' } }],
      elements: graphToElements(nested, ['composition'], new Map(), { folded: new Set(), excluded: new Set(['c', 'c2']) }),
    })
    applyFilter(cy, ['u', 'r', 'p', 's', 'v', 'r2', 'p2', 's2'], '')
    cy.getElementById('r').position({ x: 400, y: 400 })
    cy.getElementById('r2').position({ x: 600, y: 400 })
    const pins = { r: { x: 400, y: 390 }, p: { x: 400, y: 400 }, s: { x: 0, y: 400 },
      r2: { x: 600, y: 390 }, p2: { x: 600, y: 400 }, s2: { x: 100, y: 400 } }
    const released = applySavedPositions(cy, pins)
    expect(released).toEqual(new Set(['r', 'r2']))
    expectReleasedClear(cy, released)
    // The parents derive their extents from pinned siblings and released
    // children. A growing parent can reach across an unrelated released box.
    expect(overlap(cy, 'r', 'v')).toBe(true)
    cy.destroy()
  })

  it('a hidden descendant under the saved bounds does not release the pin', () => {
    const cy = open()
    cy.getElementById('p').position(saved.p).style('visibility', 'hidden')
    expect(applySavedPositions(cy, saved).size).toBe(0)
    expect(cy.getElementById('r').position()).toEqual(saved.r)
    cy.destroy()
  })

  it('vertical separation alone keeps a saved pin', () => {
    const cy = open()
    const pins = { ...saved, r: { x: saved.p.x, y: saved.p.y + 200 } }
    expect(applySavedPositions(cy, pins).size).toBe(0)
    expect(cy.getElementById('r').position()).toEqual(pins.r)
    cy.destroy()
  })

  it('guarantees clearance when the automatic place also collides with the pinned part', () => {
    const cy = open()
    cy.getElementById('r').position(saved.p)
    expect(applySavedPositions(cy, saved)).toEqual(new Set(['r']))
    expect(overlap(cy, 'r', 'p')).toBe(false)
    expect(overlap(cy, 'r', 'o')).toBe(false)
    const bounds = (id: string) => cy.getElementById(id).boundingBox({ includeLabels: false, includeOverlays: false })
    expect(bounds('r').x1 - Math.max(bounds('p').x2, bounds('o').x2)).toBe(20)
    expect(cy.getElementById('p').position()).toEqual(saved.p)
    expect(cy.getElementById('o').position()).toEqual(saved.o)
    cy.destroy()
  })

  it('two released ancestors in one landing stay clear of each other and every pinned part', () => {
    const both: CanvasGraph = {
      nodes: [...graph.nodes, ...['r2', 'c2', 'p2'].map(id => node(id, 'applicationComponent'))],
      edges: [...graph.edges, edge('r2c2', COMPOSITION, 'r2', 'c2'), edge('c2p2', COMPOSITION, 'c2', 'p2')],
    }
    const cy = cytoscape({ styleEnabled: true, layout: { name: 'null' },
      style: [{ selector: 'node', style: { width: 190, height: 70 } }],
      elements: graphToElements(both, ['composition'], new Map(), { folded: new Set(), excluded: new Set(['c', 'c2']) }),
    })
    applyFilter(cy, ['r', 'p', 'r2', 'p2', 'o'], '')
    cy.getElementById('r').position(saved.p)
    cy.getElementById('r2').position({ x: 600, y: 400 })
    const pins = { ...saved, r2: { x: 600, y: 390 }, p2: { x: 600, y: 400 } }
    expect(applySavedPositions(cy, pins)).toEqual(new Set(['r', 'r2']))
    for (const [a, b] of [['r', 'r2'], ['r', 'p'], ['r', 'p2'], ['r2', 'p'], ['r2', 'p2']]) {
      expect(overlap(cy, a!, b!)).toBe(false)
    }
    expect(cy.getElementById('p').position()).toEqual(pins.p)
    expect(cy.getElementById('p2').position()).toEqual(pins.p2)
    cy.destroy()
  })

  it('touching edges have no positive-area overlap, so the saved place stays', () => {
    const cy = open()
    cy.getElementById('p').position(saved.p)
    const part = cy.getElementById('p').boundingBox({ includeLabels: false, includeOverlays: false })
    const ancestor = cy.getElementById('r').boundingBox({ includeLabels: false, includeOverlays: false })
    const pin = { x: part.x2 + 100 - ancestor.x1, y: saved.p.y }
    expect(applySavedPositions(cy, { ...saved, r: pin }).size).toBe(0)
    expect(cy.getElementById('r').position()).toEqual(pin)
    expect(cy.getElementById('r').boundingBox({ includeLabels: false, includeOverlays: false }).x1).toBe(part.x2)
    cy.destroy()
  })

  it('an unrelated leaf keeps its deliberate overlap with a cut-away part', () => {
    const cy = open()
    const pins = { ...saved, r: { x: 1600, y: 900 }, o: { x: saved.p.x, y: saved.p.y - 10 } }
    expect(applySavedPositions(cy, pins).size).toBe(0)
    expect(cy.getElementById('o').position()).toEqual(pins.o)
    expect(overlap(cy, 'o', 'p')).toBe(true)
    cy.destroy()
  })

  it.each(['clear', 'ordinary leaf', 'folded', 'hidden part', 'drawn parent'] as const)('%s keeps the existing pin rule', scenario => {
    const cy = open(scenario === 'ordinary leaf' || scenario === 'drawn parent' ? [] : ['c'])
    if (scenario === 'ordinary leaf') {
      cy.getElementById('p').move({ parent: null }); cy.getElementById('c').remove()
    }
    if (scenario === 'folded') cy.getElementById('r').addClass('folded')
    if (scenario === 'hidden part') cy.getElementById('p').style('display', 'none')
    const pins = scenario === 'clear' ? { ...saved, r: { x: 1600, y: 900 } } : saved
    expect(applySavedPositions(cy, pins).size).toBe(0)
    if (scenario !== 'drawn parent') expect(cy.getElementById('r').position()).toEqual(pins.r)
    expect(cy.getElementById('o').position()).toEqual(pins.o)
    cy.destroy()
  })

  it('never releases an ancestor that is still drawn as a parent', () => {
    const nested: CanvasGraph = { nodes: [...graph.nodes, node('s', 'applicationService')],
      edges: [...graph.edges, edge('rs', COMPOSITION, 'r', 's')] }
    const cy = cytoscape({ styleEnabled: true, layout: { name: 'null' },
      style: [{ selector: 'node', style: { width: 190, height: 70, padding: '30px' } }],
      elements: graphToElements(nested, ['composition'], new Map(), { folded: new Set(), excluded: new Set(['c']) }),
    })
    applyFilter(cy, ['r', 's', 'p', 'o'], '')
    const pins = { ...saved, s: { x: 900, y: 100 } }
    expect(applySavedPositions(cy, pins).size).toBe(0)
    expect(cy.getElementById('s').position()).toEqual(pins.s)
    cy.destroy()
  })

  it('tests the bounds of a detached drawn container as well as its leaves', () => {
    const nested: CanvasGraph = { nodes: [...graph.nodes, node('s', 'applicationService')],
      edges: [...graph.edges, edge('ps', COMPOSITION, 'p', 's')] }
    const cy = cytoscape({ styleEnabled: true, layout: { name: 'null' },
      style: [{ selector: 'node', style: { width: 190, height: 70, padding: '30px' } }],
      elements: graphToElements(nested, ['composition'], new Map(), { folded: new Set(), excluded: new Set(['c']) }),
    })
    applyFilter(cy, ['r', 'p', 's', 'o'], '')
    cy.getElementById('r').position({ x: 100, y: 100 })
    cy.getElementById('s').position({ x: 400, y: 400 })
    const leaf = cy.getElementById('s').boundingBox({ includeLabels: false, includeOverlays: false })
    const box = cy.getElementById('r').boundingBox({ includeLabels: false, includeOverlays: false })
    const pin = { x: leaf.x2 + 5 + 100 - box.x1, y: 400 }
    cy.getElementById('r').position(pin)
    expect(overlap(cy, 'r', 's')).toBe(false)
    expect(overlap(cy, 'r', 'p')).toBe(true)
    cy.getElementById('r').position({ x: 100, y: 100 })
    const pins = { ...saved, r: pin, s: { x: 400, y: 400 } }
    expect(applySavedPositions(cy, pins)).toEqual(new Set(['r']))
    expect(overlap(cy, 'r', 'p')).toBe(false)
    expect(cy.getElementById('s').position()).toEqual(pins.s)
    cy.destroy()
  })
})
