import cytoscape from 'cytoscape'
import type { ElementDefinition } from 'cytoscape'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyFilter,
  arrangementTicket,
  boxInfoOf,
  buildStylesheet,
  fitVisible,
  REVEAL_AFTER_MS,
  endWait,
  setViewPending,
  startFirstOpenWait,
  viewPending,
  markUnplaced,
  markWaiting,
  placesOnScreen,
  prepareFilterClear,
  clearQuickFilter,
  trackFraming,
  nothingInView,
  INVALID_PLACE,
  recordDrop,
  rebuildElements,
  relayoutAfterFold,
  relayoutVisible,
  graphToElements,
  drawnPicture,
  stripUnplaced,
  withoutUnplaced,
} from '../src/visual-app/graph-canvas.js'
import { buildRouteMap } from '../src/visual-app/edge-routes.js'
import { installLayoutEngine } from '../src/visual-app/elk-layout.js'
import { createArrangements, recordedPlaces, layoutPayload, type Picture } from '../src/visual-app/arrangements.js'
import { UNPLACED, UNPLACED_OPACITY, mergePlaces, withPlaces, type Places } from '../src/visual-app/places.js'
import type { CanvasEdge, CanvasGraph, CanvasNode } from '../src/graph-projection.js'

// #726: every rebuild of the canvas (a refresh, a commit, a fold) removed the
// boxes and added them again with no position, and the layout that places them
// is asynchronous, so every frame rendered before ELK answered drew the stack
// at the origin. These tests hold the layout promise, the way the host's own
// deterministic repro does, and read positions, visibility and the class in the
// window: the frames between the rebuild and the landing.

// ---------------------------------------------------------------------------
// The engine: a grid whose answer a test can hold, as graph-canvas-record does.
// ---------------------------------------------------------------------------

const engine = () => {
  const asked: { resolve: () => void; reject: (error: Error) => void }[] = []
  const hold = { on: false, shift: 0, calls: 0 }
  installLayoutEngine({
    layout: (graph) => {
      hold.calls += 1
      const place = () => {
        let i = 0
        const walk = (node: { children?: any[] }): void => {
          for (const child of node.children ?? []) {
            if ((child.children ?? []).length === 0) {
              i += 1
              child.x = 100 * i + hold.shift
              child.y = 100 * i + hold.shift
              child.width = 0
              child.height = 0
            }
            walk(child)
          }
        }
        walk(graph)
        return graph
      }
      if (!hold.on) return Promise.resolve(place())
      return new Promise((resolve, reject) => {
        asked.push({ resolve: () => resolve(place()), reject })
      })
    },
  })
  return { asked, hold }
}

afterEach(() => {
  installLayoutEngine(undefined)
})

// ---------------------------------------------------------------------------
// The canvas and the record, wired as the component wires them.
// ---------------------------------------------------------------------------

const A: Picture = { viewId: 'A', own: true }

interface Spec {
  readonly nodes: readonly (string | readonly [id: string, parent: string])[]
  readonly edges?: readonly (readonly [id: string, from: string, to: string])[]
}

const definitions = (spec: Spec): ElementDefinition[] => [
  ...spec.nodes.map((entry): ElementDefinition => {
    const [id, parent] = typeof entry === 'string' ? [entry, undefined] : entry
    return {
      group: 'nodes',
      data: { id, label: id, ...(parent === undefined ? {} : { parent, compositionParent: parent }) },
    }
  }),
  ...(spec.edges ?? []).map(
    ([id, source, target]): ElementDefinition => ({
      group: 'edges',
      data: { id, source, target, label: id },
    }),
  ),
]

const IDS = ['a', 'b', 'c', 'd', 'e']
const FLAT: Spec = {
  nodes: IDS,
  edges: [
    ['ab', 'a', 'b'],
    ['bc', 'b', 'c'],
    ['ac', 'a', 'c'],
  ],
}

const canvas = (mode: Parameters<typeof buildStylesheet>[5] = 'layered') => {
  const cy = cytoscape({
    styleEnabled: true,
    layout: { name: 'null' },
    style: buildStylesheet(true, true, false, true, true, mode),
    elements: [],
  })
  const box = { width: 800, height: 600 }
  cy.width = () => box.width
  cy.height = () => box.height
  return cy
}

const world = (cy: cytoscape.Core, picture: Picture = A) => {
  const arrangements = createArrangements()
  const framing = { current: trackFraming(cy) }
  const state = { picture, matched: null as readonly string[] | null, quick: '' }
  const filter = () => applyFilter(cy, state.matched, state.quick)
  const pins = () =>
    state.picture.viewId === '' ? undefined : arrangements.pins(state.picture.viewId)?.positions
  /** The first open: the elements as the mount makes them, then the effect's marking. */
  const open = (spec: Spec, answerPending: () => boolean = () => false) => {
    setViewPending(cy, answerPending)
    cy.add(definitions(spec))
    filter()
    startFirstOpenWait(cy)
  }
  const lay = (mode: Parameters<typeof relayoutVisible>[2] = 'layered') =>
    relayoutVisible(
      cy,
      'top-down',
      mode,
      true,
      arrangementTicket(cy, arrangements, state.picture, state.quick),
    )
  /** What the graph effect does: rebuild, then ask for a layout. */
  const refresh = (spec: Spec, mode: Parameters<typeof relayoutVisible>[2] = 'layered') => {
    rebuildElements(cy, definitions(spec), pins(), filter)
    return lay(mode)
  }
  /** The matched branch of the filter effect: the answer arrives, the box shows, a layout is asked for. */
  const answer = (matched: readonly string[] | null, mode: Parameters<typeof relayoutVisible>[2] = 'layered') => {
    state.matched = matched
    filter()
    markWaiting(cy)
    return lay(mode)
  }
  return { arrangements, state, filter, pins, open, lay, refresh, answer, framing }
}

const at = (cy: cytoscape.Core) =>
  Object.fromEntries(cy.nodes().map((node) => [node.id(), { ...node.position() }]))
const painted = (cy: cytoscape.Core): cytoscape.NodeCollection =>
  cy
    .nodes()
    .filter((node) => node.visible() && Number(node.style('opacity')) > 0.01 && !node.hasClass(UNPLACED)) as cytoscape.NodeCollection
const unplacedIds = (cy: cytoscape.Core) =>
  cy.elements(`.${UNPLACED}`).map((ele) => ele.id()).sort()
/** How many distinct points the painted boxes stand on: a stack is one. */
const spots = (cy: cytoscape.Core) =>
  new Set(painted(cy).map((node) => `${node.position().x},${node.position().y}`)).size

// ---------------------------------------------------------------------------
// The pure part.
// ---------------------------------------------------------------------------

describe('whether the view the host asked for has answered (#726)', () => {
  it('is pending only when a view is asked for and the picture on screen is not its own', () => {
    expect(viewPending('', '')).toBe(false) // no view asked for
    expect(viewPending('', 'apps')).toBe(false) // none asked for, a picture on screen
    expect(viewPending('apps', '')).toBe(true) // asked for, nothing answered yet
    expect(viewPending('apps', 'people')).toBe(true) // asked for, the previous view's picture
    expect(viewPending('apps', 'apps')).toBe(false) // answered
  })
})

describe('the places a rebuild starts from (#726)', () => {
  const on: Places = new Map([
    ['a', { x: 1, y: 1 }],
    ['b', { x: 2, y: 2 }],
  ])

  it('the record wins over the canvas, the canvas fills in, and no record leaves the canvas as it is', () => {
    const merged = mergePlaces(on, { b: { x: 9, y: 9 }, z: { x: 5, y: 5 } })
    expect(merged.get('a')).toEqual({ x: 1, y: 1 })
    expect(merged.get('b')).toEqual({ x: 9, y: 9 })
    expect(merged.get('z')).toEqual({ x: 5, y: 5 })
    expect(mergePlaces(on, undefined)).toBe(on)
  })

  it('a box with a place is added there, and a box without one is parked among its siblings and unplaced', () => {
    const { elements, unplaced } = withPlaces(definitions(FLAT), new Map([
      ['a', { x: 0, y: 0 }],
      ['b', { x: 100, y: 200 }],
    ]))
    const position = (id: string) => elements.find((el) => el.data.id === id)!.position
    expect(position('a')).toEqual({ x: 0, y: 0 })
    expect(position('b')).toEqual({ x: 100, y: 200 })
    // c, d, e have no place: the mean of the placed siblings, inside their hull.
    for (const id of ['c', 'd', 'e']) expect(position(id)).toEqual({ x: 50, y: 100 })
    expect([...unplaced].sort()).toEqual(['c', 'd', 'e'])
  })

  it('a parked box with no placed sibling goes to its container, then to the mean of everything, then to the origin', () => {
    const spec: Spec = { nodes: ['box', ['x', 'box'], ['y', 'box'], 'solo'] }
    const inBox = withPlaces(definitions(spec), new Map([['box', { x: 40, y: 50 }]]))
    expect(inBox.elements.find((el) => el.data.id === 'x')!.position).toEqual({ x: 40, y: 50 })
    const loose = withPlaces(definitions(spec), new Map([['solo', { x: 7, y: 9 }]]))
    expect(loose.elements.find((el) => el.data.id === 'x')!.position).toEqual({ x: 7, y: 9 })
    const nothing = withPlaces(definitions(spec), new Map())
    expect(nothing.elements.find((el) => el.data.id === 'x')!.position).toEqual({ x: 0, y: 0 })
  })

  it('a parked box waits among its placed siblings before it waits at its container', () => {
    const spec: Spec = { nodes: ['box', ['x', 'box'], ['y', 'box'], ['z', 'box']] }
    const places = new Map([
      ['box', { x: 0, y: 0 }],
      ['y', { x: 100, y: 100 }],
      ['z', { x: 300, y: 100 }],
    ])
    const { elements } = withPlaces(definitions(spec), places)
    expect(elements.find((el) => el.data.id === 'x')!.position).toEqual({ x: 200, y: 100 })
  })

  it('a container is unplaced only when it has no place and every part of it is', () => {
    const spec: Spec = {
      nodes: ['p', ['p1', 'p'], ['p2', 'p'], 'q', ['q1', 'q'], ['q2', 'q'], 'r'],
    }
    const { unplaced } = withPlaces(definitions(spec), new Map([['q1', { x: 3, y: 3 }]]))
    // p holds only boxes without a place; q's box is drawn around q1, though q2
    // is new; r is a new leaf.
    expect([...unplaced].sort()).toEqual(['p', 'p1', 'p2', 'q2', 'r'])
  })

  it('leaves edges, and every other field of a node, exactly as they were', () => {
    const input = definitions(FLAT)
    const { elements } = withPlaces(input, new Map([['a', { x: 0, y: 0 }]]))
    for (const edge of input.filter((el) => el.group === 'edges')) {
      expect(elements).toContain(edge)
    }
    const node = elements.find((el) => el.data.id === 'a')!
    expect(node.data).toBe(input.find((el) => el.data.id === 'a')!.data)
  })
})

// ---------------------------------------------------------------------------
// The window: the engine is held, the rebuild has happened, nothing has landed.
// ---------------------------------------------------------------------------

describe('a rebuild keeps the previous drawing until the layout lands (#726)', () => {
  it('a refresh of an unchanged model: every box stays where it was, none is stacked, none is hidden', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    const before = at(cy)
    expect(spots(cy)).toBe(5)
    it_.hold.on = true
    const landing = w.refresh(FLAT)
    expect(at(cy)).toEqual(before)
    expect(spots(cy)).toBe(5)
    expect(unplacedIds(cy)).toEqual([])
    expect(cy.nodes(':visible')).toHaveLength(5)
    it_.asked[0]!.resolve()
    await landing
    expect(at(cy)).toEqual(before)
    expect(unplacedIds(cy)).toEqual([])
  })

  it('asks ELK once for a rebuild, as it always did (no second layout)', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    const calls = it_.hold.calls
    await w.refresh(FLAT)
    expect(it_.hold.calls).toBe(calls + 1)
  })

  it('a new box with no place is parked, not painted and not clickable, with its edges, until the layout lands', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    const before = at(cy)
    it_.hold.on = true
    const bigger: Spec = { nodes: [...IDS, 'f'], edges: [...FLAT.edges!, ['af', 'a', 'f']] }
    const landing = w.refresh(bigger)
    expect(unplacedIds(cy)).toEqual(['af', 'f'])
    expect(cy.getElementById('f').style('opacity')).toBe(String(UNPLACED_OPACITY))
    expect(cy.getElementById('f').style('events')).toBe('no')
    expect(cy.getElementById('f').style('background-opacity')).toBe('0')
    expect(cy.getElementById('f').style('text-opacity')).toBe('0')
    expect(cy.getElementById('f').visible()).toBe(true)
    expect(cy.getElementById('af').style('opacity')).toBe(String(UNPLACED_OPACITY))
    // The edge draws nothing at all, and stays visible to cytoscape so the layout is asked for it.
    expect(cy.getElementById('af').style('line-opacity')).toBe('0')
    expect(cy.getElementById('af').style('target-arrow-shape')).toBe('none')
    expect(cy.getElementById('af').style('text-opacity')).toBe('0')
    expect(cy.getElementById('af').visible()).toBe(true)
    // Parked inside the hull of the others, so nothing around it stretches.
    const f = cy.getElementById('f').position()
    const xs = IDS.map((id) => before[id]!.x)
    expect(f.x).toBeGreaterThanOrEqual(Math.min(...xs))
    expect(f.x).toBeLessThanOrEqual(Math.max(...xs))
    for (const id of IDS) expect(cy.getElementById(id).position()).toEqual(before[id])
    expect(spots(cy)).toBe(5)
    it_.asked[0]!.resolve()
    await landing
    expect(unplacedIds(cy)).toEqual([])
    expect(cy.getElementById('f').style('opacity')).toBe('1')
    expect(cy.nodes()).toHaveLength(6)
  })

  it('an unplaced box is still visible to cytoscape, so the layout is asked over it (an opacity of 0 would take it out of `:visible`)', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    it_.hold.on = true
    const landing = w.refresh({ nodes: [...IDS, 'f'], edges: [['af', 'a', 'f']] })
    expect(cy.getElementById('f').hasClass(UNPLACED)).toBe(true)
    expect(cy.getElementById('f').visible()).toBe(true)
    expect(cy.getElementById('af').visible()).toBe(true)
    expect(cy.elements(':visible').map((ele) => ele.id()).sort()).toEqual([...IDS, 'f', 'af'].sort())
    it_.asked[0]!.resolve()
    await landing
    expect(cy.getElementById('f').position()).not.toEqual({ x: 0, y: 0 })
  })

  it('a removed box and its edges are gone at once; the rest keep their places', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    const before = at(cy)
    it_.hold.on = true
    const landing = w.refresh({ nodes: ['a', 'b', 'c', 'd'], edges: [['ab', 'a', 'b']] })
    expect(cy.getElementById('e').empty()).toBe(true)
    for (const id of ['a', 'b', 'c', 'd']) expect(cy.getElementById(id).position()).toEqual(before[id])
    expect(cy.edges()).toHaveLength(1)
    it_.asked[0]!.resolve()
    await landing
  })

  it('a rename: the old id is gone, the new id has no place, and it is the one that is not painted', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    const before = at(cy)
    it_.hold.on = true
    const landing = w.refresh({ nodes: ['a', 'b', 'c', 'd', 'e2'], edges: [] })
    expect(cy.getElementById('e').empty()).toBe(true)
    expect(unplacedIds(cy)).toEqual(['e2'])
    for (const id of ['a', 'b', 'c', 'd']) expect(cy.getElementById(id).position()).toEqual(before[id])
    it_.asked[0]!.resolve()
    await landing
    expect(unplacedIds(cy)).toEqual([])
  })

  it('a part that moves to another container keeps its place; both containers are drawn around what they hold', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    const before: Spec = { nodes: ['x', ['x1', 'x'], ['x2', 'x'], 'y', ['y1', 'y']] }
    w.open(before)
    await w.lay()
    const places = at(cy)
    it_.hold.on = true
    const landing = w.refresh({ nodes: ['x', ['x1', 'x'], 'y', ['y1', 'y'], ['x2', 'y']] })
    expect(cy.getElementById('x2').parent().first().id()).toBe('y')
    for (const id of ['x1', 'x2', 'y1']) expect(cy.getElementById(id).position()).toEqual(places[id])
    expect(unplacedIds(cy)).toEqual([])
    expect(new Set(cy.nodes().filter((n) => !n.isParent()).map((n) => `${(n as cytoscape.NodeSingular).position().x},${(n as cytoscape.NodeSingular).position().y}`)).size).toBe(3)
    // y's box is derived from its parts: it spans y1 and the part that arrived.
    const box = cy.getElementById('y').boundingBox({ includeLabels: false })
    for (const id of ['y1', 'x2']) {
      expect(cy.getElementById(id).position().x).toBeGreaterThanOrEqual(box.x1)
      expect(cy.getElementById(id).position().x).toBeLessThanOrEqual(box.x2)
    }
    it_.asked[0]!.resolve()
    await landing
  })

  it('a new member of a container does not stretch the box toward the origin', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open({ nodes: ['x', ['x1', 'x'], ['x2', 'x']] })
    await w.lay()
    const was = cy.getElementById('x').boundingBox({ includeLabels: false })
    it_.hold.on = true
    const landing = w.refresh({ nodes: ['x', ['x1', 'x'], ['x2', 'x'], ['x3', 'x']] })
    const now = cy.getElementById('x').boundingBox({ includeLabels: false })
    expect(now.x1).toBeGreaterThanOrEqual(was.x1 - 1)
    expect(now.x2).toBeLessThanOrEqual(was.x2 + 1)
    expect(now.y1).toBeGreaterThanOrEqual(was.y1 - 1)
    expect(now.y2).toBeLessThanOrEqual(was.y2 + 1)
    it_.asked[0]!.resolve()
    await landing
  })

  it('a box hidden by the filter at the rebuild is never marked, so clearing the filter cannot leave it unpainted', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    w.state.matched = ['a', 'b', 'c']
    w.filter()
    it_.hold.on = true
    const landing = w.refresh({ nodes: [...IDS, 'f'], edges: [] })
    // f is new and hidden by the view; d and e were hidden and are still.
    expect(unplacedIds(cy)).toEqual([])
    // A hidden box is where a rebuild has always left it, on the origin, so no
    // edge to it is routed and no save writes a place nobody drew.
    for (const id of ['d', 'e', 'f']) expect(cy.getElementById(id).position()).toEqual({ x: 0, y: 0 })
    it_.asked[0]!.resolve()
    await landing
    w.state.matched = null
    w.filter()
    expect(cy.nodes(':visible')).toHaveLength(6)
    expect(painted(cy)).toHaveLength(6)
  })

  it('a box new to the model that the standing filter hides, shown by the answer that follows, waits unpainted until the layout it asks for lands', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    const EDGES = ['ab', 'bc', 'ac']
    w.state.matched = [...IDS, ...EDGES]
    w.filter()
    await w.lay()
    it_.hold.on = true
    // The refresh adds f while the filter still holds last answer's ids: f is hidden.
    const first = w.refresh({ nodes: [...IDS, 'f'], edges: [['fa', 'f', 'a'], ...(FLAT.edges ?? [])] })
    expect(unplacedIds(cy)).toEqual([])
    expect(cy.getElementById('f').visible()).toBe(false)
    // The answer arrives while the first run is out: f shows, with no place, and a second run is asked for.
    const second = w.answer([...IDS, 'f', 'fa', ...EDGES])
    expect(unplacedIds(cy)).toEqual(['f', 'fa'])
    expect(painted(cy).map((node) => node.id()).sort()).toEqual(IDS)
    expect(spots(cy)).toBe(IDS.length)
    it_.asked[0]!.resolve()
    await first
    // The superseded run leaves the class to the newer one.
    expect(unplacedIds(cy)).toEqual(['f', 'fa'])
    it_.asked[1]!.resolve()
    await second
    expect(unplacedIds(cy)).toEqual([])
    expect(painted(cy)).toHaveLength(6)
    expect(spots(cy)).toBe(6)
  })

  it('an unplaced box is selectable like any box: the selection class and its data are its own, and both survive the landing', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    it_.hold.on = true
    const landing = w.refresh({ nodes: [...IDS, 'f'], edges: [] })
    const f = cy.getElementById('f')
    expect(f.hasClass(UNPLACED)).toBe(true)
    // The component's selection effect adds this class by id, whatever else the box wears.
    f.addClass('selected')
    f.select()
    expect(f.hasClass('selected') && f.hasClass(UNPLACED)).toBe(true)
    expect(f.selected()).toBe(true)
    expect(f.data('label')).toBe('f')
    // Stripping the class takes only its own: the selection stays.
    stripUnplaced(cy)
    expect(f.hasClass(UNPLACED)).toBe(false)
    expect(f.hasClass('selected')).toBe(true)
    expect(f.selected()).toBe(true)
    it_.asked[0]!.resolve()
    await landing
    expect(f.hasClass('selected')).toBe(true)
    expect(f.selected()).toBe(true)
  })

  it('an answer that shows nothing new marks nothing, and after a landing there is nothing left to mark', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    w.state.matched = IDS
    w.filter()
    await w.lay()
    await w.refresh({ nodes: [...IDS, 'f'], edges: [] })
    expect(unplacedIds(cy)).toEqual([])
    await w.answer([...IDS, 'f'])
    expect(unplacedIds(cy)).toEqual([])
    markWaiting(cy)
    expect(unplacedIds(cy)).toEqual([])
    expect(it_.hold.calls).toBeGreaterThan(0)
  })

  it('nothing visible after the rebuild: no run starts and no box carries the class', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    w.state.matched = []
    w.filter()
    const calls = it_.hold.calls
    await w.refresh({ nodes: [...IDS, 'f'], edges: [] })
    expect(it_.hold.calls).toBe(calls)
    expect(unplacedIds(cy)).toEqual([])
  })
})

describe('a box new to the view, shown by the answer that follows the rebuild (#726)', () => {
  // The standing answer predates the new box, so the rebuild hides it; the next
  // answer shows it while the layout is still out.
  const NESTED: Spec = {
    nodes: ['k', ['p1', 'k'], ['p2', 'k'], 'o', 'q'],
    edges: [['po', 'p1', 'o']],
  }
  const OLD = ['k', 'p1', 'p2', 'o', 'q', 'po']
  const boxOf = (cy: cytoscape.Core, id: string) => {
    const box = cy.getElementById(id).boundingBox({ includeLabels: false })
    return [box.x1, box.y1, box.x2, box.y2].map(Math.round)
  }
  const setup = async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(NESTED)
    w.state.matched = OLD
    w.filter()
    await w.lay()
    return { it_, cy, w }
  }

  it('a new part of a placed container waits inside its siblings, the container box is the one it had, and it is not painted', async () => {
    const { it_, cy, w } = await setup()
    const before = boxOf(cy, 'k')
    const placed = at(cy)
    it_.hold.on = true
    const first = w.refresh({ nodes: [...NESTED.nodes, ['p3', 'k']], edges: NESTED.edges })
    expect(cy.getElementById('p3').visible()).toBe(false)
    const second = w.answer([...OLD, 'p3'])
    const p3 = cy.getElementById('p3')
    expect(p3.visible()).toBe(true)
    expect(p3.hasClass(UNPLACED)).toBe(true)
    expect(painted(cy).map((node) => node.id())).not.toContain('p3')
    // The mean of its two siblings, so inside their hull.
    expect(p3.position()).toEqual({
      x: (placed.p1!.x + placed.p2!.x) / 2,
      y: (placed.p1!.y + placed.p2!.y) / 2,
    })
    expect(boxOf(cy, 'k')).toEqual(before)
    for (const id of ['p1', 'p2', 'o', 'q']) expect(cy.getElementById(id).position()).toEqual(placed[id])
    it_.asked[0]!.resolve()
    await first
    it_.asked[1]!.resolve()
    await second
    expect(unplacedIds(cy)).toEqual([])
    expect(painted(cy).map((node) => node.id())).toContain('p3')
  })

  it('a new top-level box waits at the mean of everything placed, inside the drawing', async () => {
    const { it_, cy, w } = await setup()
    const placed = at(cy)
    it_.hold.on = true
    const first = w.refresh({ nodes: [...NESTED.nodes, 'n'], edges: NESTED.edges })
    const second = w.answer([...OLD, 'n'])
    const n = cy.getElementById('n')
    expect(n.hasClass(UNPLACED)).toBe(true)
    const leaves = ['p1', 'p2', 'o', 'q', 'k']
    const xs = leaves.map((id) => placed[id]!.x)
    const ys = leaves.map((id) => placed[id]!.y)
    expect(n.position().x).toBeGreaterThanOrEqual(Math.min(...xs))
    expect(n.position().x).toBeLessThanOrEqual(Math.max(...xs))
    expect(n.position().y).toBeGreaterThanOrEqual(Math.min(...ys))
    expect(n.position().y).toBeLessThanOrEqual(Math.max(...ys))
    expect(n.position()).not.toEqual({ x: 0, y: 0 })
    it_.asked[0]!.resolve()
    await first
    it_.asked[1]!.resolve()
    await second
    expect(unplacedIds(cy)).toEqual([])
  })

  it('a new container with new parts waits as one point, unpainted, and every part and the container are placed together', async () => {
    const { it_, cy, w } = await setup()
    const placed = at(cy)
    it_.hold.on = true
    const spec: Spec = { nodes: [...NESTED.nodes, 'nk', ['n1', 'nk'], ['n2', 'nk']], edges: NESTED.edges }
    const first = w.refresh(spec)
    const second = w.answer([...OLD, 'nk', 'n1', 'n2'])
    expect(unplacedIds(cy)).toEqual(['n1', 'n2', 'nk'])
    const spot = cy.getElementById('n1').position()
    expect(cy.getElementById('n2').position()).toEqual(spot)
    expect(spot).not.toEqual({ x: 0, y: 0 })
    for (const id of ['p1', 'p2', 'o', 'q']) expect(cy.getElementById(id).position()).toEqual(placed[id])
    it_.asked[0]!.resolve()
    await first
    it_.asked[1]!.resolve()
    await second
    expect(unplacedIds(cy)).toEqual([])
    expect(spots(cy)).toBe(8)
  })

  it('fifty new boxes wait unpainted, none moves an old box, and all are placed by the one layout', async () => {
    const { it_, cy, w } = await setup()
    const placed = at(cy)
    const before = boxOf(cy, 'k')
    const fresh = Array.from({ length: 50 }, (_, i) => `x${i}`)
    it_.hold.on = true
    const first = w.refresh({ nodes: [...NESTED.nodes, ...fresh], edges: NESTED.edges })
    const calls = it_.hold.calls
    const second = w.answer([...OLD, ...fresh])
    expect(unplacedIds(cy)).toEqual([...fresh].sort())
    expect(painted(cy)).toHaveLength(5)
    for (const id of ['p1', 'p2', 'o', 'q']) expect(cy.getElementById(id).position()).toEqual(placed[id])
    expect(boxOf(cy, 'k')).toEqual(before)
    it_.asked[0]!.resolve()
    await first
    it_.asked[it_.asked.length - 1]!.resolve()
    await second
    expect(it_.hold.calls).toBe(calls + 1)
    expect(unplacedIds(cy)).toEqual([])
    expect(painted(cy)).toHaveLength(55)
    expect(spots(cy)).toBe(55)
  })

  it('a box the answer never shows stays where a rebuild leaves it, on the origin, unmarked and unmoved', async () => {
    const { it_, cy, w } = await setup()
    it_.hold.on = true
    const first = w.refresh({ nodes: [...NESTED.nodes, 'h', 'n'], edges: NESTED.edges })
    const second = w.answer([...OLD, 'n'])
    expect(cy.getElementById('h').visible()).toBe(false)
    expect(cy.getElementById('h').position()).toEqual({ x: 0, y: 0 })
    expect(cy.getElementById('h').hasClass(UNPLACED)).toBe(false)
    it_.asked[0]!.resolve()
    await first
    it_.asked[1]!.resolve()
    await second
    expect(cy.getElementById('h').position()).toEqual({ x: 0, y: 0 })
    expect(unplacedIds(cy)).toEqual([])
  })

  it('a box carried to its place that an answer hides, and the next answer shows, is at the place it had the whole time', async () => {
    const { it_, cy, w } = await setup()
    const placed = at(cy)
    it_.hold.on = true
    const first = w.refresh(NESTED)
    const second = w.answer(OLD.filter((id) => id !== 'q'))
    expect(cy.getElementById('q').visible()).toBe(false)
    expect(cy.getElementById('q').position()).toEqual(placed.q)
    const third = w.answer(OLD)
    expect(cy.getElementById('q').visible()).toBe(true)
    expect(cy.getElementById('q').position()).toEqual(placed.q)
    expect(cy.getElementById('q').hasClass(UNPLACED)).toBe(false)
    expect(painted(cy).map((node) => node.id())).toContain('q')
    for (const call of it_.asked) call.resolve()
    await Promise.all([first, second, third])
    expect(unplacedIds(cy)).toEqual([])
  })

  it('a box the reviewer dragged in the window, hidden by the quick filter and shown again, is where it was dropped', async () => {
    const { it_, cy, w } = await setup()
    it_.hold.on = true
    const first = w.refresh(NESTED)
    cy.getElementById('q').position({ x: 321, y: 654 })
    w.state.quick = 'zzz'
    w.filter()
    expect(cy.getElementById('q').visible()).toBe(false)
    w.state.quick = ''
    w.filter()
    expect(cy.getElementById('q').position()).toEqual({ x: 321, y: 654 })
    const second = w.answer(OLD)
    expect(cy.getElementById('q').position()).toEqual({ x: 321, y: 654 })
    for (const call of it_.asked) call.resolve()
    await Promise.all([first, second])
  })

  it('a box the rebuild hid that the record pins is shown at its pin, never at the origin, and is not marked', async () => {
    const { it_, cy, w } = await setup()
    // q is not in the view the standing answer names, and the record pins it.
    w.state.matched = OLD.filter((id) => id !== 'q')
    w.filter()
    w.arrangements.dropped('A', { q: { x: 777, y: 888 } }, new Set(), boxInfoOf(cy))
    it_.hold.on = true
    const first = w.refresh(NESTED)
    expect(cy.getElementById('q').visible()).toBe(false)
    const second = w.answer(OLD)
    expect(cy.getElementById('q').visible()).toBe(true)
    expect(cy.getElementById('q').position()).toEqual({ x: 777, y: 888 })
    expect(cy.getElementById('q').hasClass(UNPLACED)).toBe(false)
    for (const call of it_.asked) call.resolve()
    await Promise.all([first, second])
    expect(cy.getElementById('q').position()).toEqual({ x: 777, y: 888 })
  })

  it('a second answer in the same window leaves a box where the reviewer dropped it after the first answer showed it', async () => {
    const { it_, cy, w } = await setup()
    const kept = at(cy).q!
    // q is on screen, and the answer the rebuild applies hides it: it has a kept place.
    w.state.matched = OLD.filter((id) => id !== 'q')
    it_.hold.on = true
    const first = w.refresh(NESTED)
    expect(cy.getElementById('q').visible()).toBe(false)
    // The first answer shows q: it goes to the place it had.
    const second = w.answer(OLD)
    expect(cy.getElementById('q').visible()).toBe(true)
    expect(cy.getElementById('q').position()).toEqual(kept)
    // The reviewer drops it elsewhere: the record takes the drop and the canvas shows it.
    const drop = { x: 555, y: 444 }
    w.arrangements.dropped('A', { q: drop }, new Set(), boxInfoOf(cy))
    cy.getElementById('q').position(drop)
    // A second answer for the same query, in the same window.
    const third = w.answer([...OLD])
    expect(cy.getElementById('q').position()).toEqual(drop)
    for (const call of it_.asked) call.resolve()
    await Promise.all([first, second, third])
    expect(cy.getElementById('q').position()).toEqual(drop)
  })

  it('a placed leaf that gains its first parts keeps its place: the new parts wait where it stood, and nothing changes in the window', async () => {
    const { it_, cy, w } = await setup()
    const before = at(cy)
    const boxes = Object.fromEntries(['k', 'o', 'q'].map((id) => [id, boxOf(cy, id)]))
    it_.hold.on = true
    const first = w.refresh({ nodes: [...NESTED.nodes.filter((id) => id !== 'q'), 'q', ['q1', 'q'], ['q2', 'q']], edges: NESTED.edges })
    const second = w.answer([...OLD, 'q1', 'q2'])
    expect(cy.getElementById('q1').position()).toEqual(before.q)
    expect(cy.getElementById('q2').position()).toEqual(before.q)
    expect(unplacedIds(cy)).toEqual(['q1', 'q2'])
    expect(boxOf(cy, 'k')).toEqual(boxes.k)
    expect(boxOf(cy, 'o')).toEqual(boxes.o)
    expect(cy.getElementById('q').position().x).toBeCloseTo(before.q!.x, 5)
    expect(cy.getElementById('q').position().y).toBeCloseTo(before.q!.y, 5)
    for (const id of ['p1', 'p2', 'o']) expect(cy.getElementById(id).position()).toEqual(before[id])
    for (const call of it_.asked) call.resolve()
    await Promise.all([first, second])
    expect(unplacedIds(cy)).toEqual([])
  })

  it('nothing visible: a run that finds nothing to lay out ends the wait, so a later answer marks nothing', async () => {
    const { it_, cy, w } = await setup()
    w.state.matched = []
    w.filter()
    await w.refresh(NESTED)
    it_.hold.on = true
    const landing = w.answer(OLD)
    expect(unplacedIds(cy)).toEqual([])
    it_.asked[0]!.resolve()
    await landing
  })

  it('the export leaves the unplaced out of the photograph\'s bounds, and puts them back', async () => {
    const { it_, cy, w } = await setup()
    const drawing = cy.elements().boundingBox()
    it_.hold.on = true
    const first = w.refresh({ nodes: [...NESTED.nodes, 'n'], edges: NESTED.edges })
    const second = w.answer([...OLD, 'n'])
    // Far from the drawing, so the bounds would show it.
    cy.getElementById('n').position({ x: 5000, y: 5000 })
    expect(cy.elements().boundingBox().x2).toBeGreaterThan(drawing.x2 + 1000)
    const inside = withoutUnplaced(cy, () => cy.elements().boundingBox())
    expect(inside.x2).toBeLessThan(drawing.x2 + 100)
    expect(inside.y2).toBeLessThan(drawing.y2 + 100)
    expect(cy.getElementById('n').visible()).toBe(true)
    expect(cy.getElementById('n').hasClass(UNPLACED)).toBe(true)
    it_.asked[0]!.resolve()
    await first
    it_.asked[1]!.resolve()
    await second
  })

  it('the export touches only the boxes that are drawn: one the filter hides stays hidden, and a read that throws gives the others back', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    // A first open: every box is marked, then the filter answer hides some.
    w.state.matched = ['a', 'b', 'c', 'ab', 'bc', 'ac']
    w.filter()
    // d and e carry the class and are hidden: the export must not show them.
    expect(cy.getElementById('d').hasClass(UNPLACED)).toBe(true)
    expect(cy.getElementById('d').visible()).toBe(false)
    expect(it_.hold.calls).toBe(0)
    const seen = withoutUnplaced(cy, () => cy.nodes(':visible').length)
    expect(seen).toBe(0)
    expect(cy.getElementById('d').visible()).toBe(false)
    expect(cy.getElementById('a').visible()).toBe(true)
    expect(() =>
      withoutUnplaced(cy, () => {
        expect(cy.getElementById('a').visible()).toBe(false)
        throw new Error('png failed')
      }),
    ).toThrow('png failed')
    expect(cy.getElementById('a').visible()).toBe(true)
    expect(cy.getElementById('d').visible()).toBe(false)
  })

  it('nothing drawn: no photograph, and one that is drawn is taken without the waiting boxes', () => {
    const cy = canvas()
    cy.add(definitions(FLAT))
    const none = canvas()
    expect(drawnPicture(none, () => 'data:image/png;base64,AAAA')).toBeNull()
    markUnplaced(cy, new Set(IDS))
    expect(cy.nodes(':visible').length).toBe(5)
    expect(drawnPicture(cy, () => 'x')).toBeNull()
    cy.getElementById('a').removeClass(UNPLACED)
    expect(drawnPicture(cy, () => 'x')).toBe('x')
  })
})

describe('the record and the canvas disagree about a box (#726)', () => {
  it('a drop whose save has not landed: the drop is the record\'s, so it is drawn in the window and kept at the landing', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    // The reviewer drops c; the record takes it at once, whatever the save does.
    cy.getElementById('c').position({ x: 777, y: 888 })
    w.arrangements.dropped('A', { c: { x: 777, y: 888 } }, new Set(), boxInfoOf(cy))
    it_.hold.on = true
    const landing = w.refresh(FLAT)
    expect(cy.getElementById('c').position()).toEqual({ x: 777, y: 888 })
    it_.asked[0]!.resolve()
    await landing
    expect(cy.getElementById('c').position()).toEqual({ x: 777, y: 888 })
  })

  it('a canvas move the record never heard of (a read-only drag) loses to the record in the window and at the landing, by the same rule', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    const pinned = { ...cy.getElementById('c').position() }
    w.arrangements.dropped('A', { c: pinned }, new Set(), boxInfoOf(cy))
    cy.getElementById('c').position({ x: 5, y: 5 })
    it_.hold.on = true
    const landing = w.refresh(FLAT)
    expect(cy.getElementById('c').position()).toEqual(pinned)
    it_.asked[0]!.resolve()
    await landing
    expect(cy.getElementById('c').position()).toEqual(pinned)
  })

  it('a host copy that arrives with the refresh is drawn at once, and the landing leaves it', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    const copy = { ...at(cy), b: { x: -40, y: -50 } }
    w.arrangements.hosted('A', { positions: copy, routes: undefined, folds: undefined }, () => false)
    it_.hold.on = true
    const landing = w.refresh(FLAT)
    expect(cy.getElementById('b').position()).toEqual({ x: -40, y: -50 })
    it_.asked[0]!.resolve()
    await landing
    expect(cy.getElementById('b').position()).toEqual({ x: -40, y: -50 })
  })
})

describe('an unplaced box never survives a run (#726)', () => {
  const rebuilt = async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    it_.hold.on = true
    const bigger: Spec = { nodes: [...IDS, 'f'], edges: [['af', 'a', 'f']] }
    return { it_, cy, w, bigger }
  }

  it('landed: stripped in the task that places the boxes', async () => {
    const { it_, cy, w, bigger } = await rebuilt()
    const landing = w.refresh(bigger)
    expect(unplacedIds(cy)).toEqual(['af', 'f'])
    it_.asked[0]!.resolve()
    await landing
    expect(unplacedIds(cy)).toEqual([])
  })

  it('thrown: the engine refuses, and the boxes are drawn where they are', async () => {
    const { it_, cy, w, bigger } = await rebuilt()
    const landing = w.refresh(bigger)
    it_.asked[0]!.reject(new Error('ELK refused'))
    await expect(landing).rejects.toThrow('ELK refused')
    expect(unplacedIds(cy)).toEqual([])
    expect(cy.getElementById('f').style('opacity')).toBe('1')
  })

  it('superseded: the older answer strips nothing and the newer one strips everything', async () => {
    const { it_, cy, w, bigger } = await rebuilt()
    const first = w.refresh(bigger)
    const second = w.lay()
    // The older run answers first, and finds a newer one stamped on the canvas.
    it_.asked[0]!.resolve()
    await first
    expect(unplacedIds(cy)).toEqual(['af', 'f'])
    it_.asked[1]!.resolve()
    await second
    expect(unplacedIds(cy)).toEqual([])
  })

  it('superseded the other way round: the newer run lands first and the older one cannot bring the class back', async () => {
    const { it_, cy, w, bigger } = await rebuilt()
    const first = w.refresh(bigger)
    const second = w.lay()
    it_.asked[1]!.resolve()
    await second
    expect(unplacedIds(cy)).toEqual([])
    it_.asked[0]!.resolve()
    await first
    expect(unplacedIds(cy)).toEqual([])
  })

  it('a view switch mid-run (a filter and a new run) leaves none behind', async () => {
    const { it_, cy, w, bigger } = await rebuilt()
    const first = w.refresh(bigger)
    w.state.matched = ['a', 'b', 'c']
    w.filter()
    const second = w.lay()
    it_.asked[0]!.resolve()
    it_.asked[1]!.resolve()
    await Promise.all([first, second])
    expect(unplacedIds(cy)).toEqual([])
  })

  it('a rebuild mid-run replaces the elements; the older run lands on nothing and the newer one strips', async () => {
    const { it_, cy, w, bigger } = await rebuilt()
    const first = w.refresh(bigger)
    const second = w.refresh({ nodes: [...IDS, 'f', 'g'], edges: [] })
    expect(unplacedIds(cy)).toEqual(['f', 'g'])
    it_.asked[0]!.resolve()
    await first
    expect(unplacedIds(cy)).toEqual(['f', 'g'])
    it_.asked[1]!.resolve()
    await second
    expect(unplacedIds(cy)).toEqual([])
  })

  it('unmounted mid-run: the answer arrives at a destroyed canvas and nothing throws', async () => {
    const { it_, cy, w, bigger } = await rebuilt()
    const landing = w.refresh(bigger)
    cy.destroy()
    it_.asked[0]!.resolve()
    await expect(landing).resolves.toBeUndefined()
  })

  it('stripUnplaced is the one thing that ends it, on every element', async () => {
    const cy = canvas()
    cy.add(definitions(FLAT))
    markUnplaced(cy, new Set(IDS))
    expect(unplacedIds(cy)).toHaveLength(8)
    stripUnplaced(cy)
    expect(unplacedIds(cy)).toEqual([])
  })
})

describe('a first open paints nothing until a layout places the boxes (#726)', () => {
  it('every visible box is unplaced at the start and drawn once the first layout lands', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    it_.hold.on = true
    w.open(FLAT)
    const landing = w.lay()
    expect(unplacedIds(cy)).toEqual([...IDS, 'ab', 'ac', 'bc'].sort())
    expect(painted(cy)).toHaveLength(0)
    it_.asked[0]!.resolve()
    await landing
    expect(unplacedIds(cy)).toEqual([])
    expect(spots(cy)).toBe(5)
  })

  it('boxes the filter hides at the first open are not marked', () => {
    const cy = canvas()
    const w = world(cy)
    w.state.matched = ['a']
    w.open(FLAT)
    expect(unplacedIds(cy)).toEqual(['a'])
  })
})

describe('what the window\'s readers see (#726)', () => {
  it('Fit in the window frames the previous drawing, not the origin', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    fitVisible(cy)
    const fitted = { zoom: cy.zoom(), pan: { ...cy.pan() } }
    it_.hold.on = true
    const landing = w.refresh(FLAT)
    cy.viewport({ zoom: 1, pan: { x: 0, y: 0 } })
    expect(fitVisible(cy)).toBe(true)
    expect(cy.zoom()).toBeCloseTo(fitted.zoom, 9)
    expect(cy.pan().x).toBeCloseTo(fitted.pan.x, 9)
    expect(cy.pan().y).toBeCloseTo(fitted.pan.y, 9)
    it_.asked[0]!.resolve()
    await landing
  })

  it('Fit with nothing placed yet does nothing and says so', () => {
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    cy.viewport({ zoom: 0.7, pan: { x: 11, y: 12 } })
    expect(fitVisible(cy)).toBe(false)
    expect(cy.zoom()).toBe(0.7)
    expect(cy.pan()).toEqual({ x: 11, y: 12 })
  })

  it('only boxes on screen and placed are read back as places', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    expect(placesOnScreen(cy).size).toBe(0)
    await w.lay()
    expect([...placesOnScreen(cy).keys()].sort()).toEqual(IDS)
    w.state.matched = ['a', 'b']
    w.filter()
    expect([...placesOnScreen(cy).keys()].sort()).toEqual(['a', 'b'])
    it_.hold.on = true
    w.refresh({ nodes: [...IDS, 'f'], edges: [] })
    expect([...placesOnScreen(cy).keys()].sort()).toEqual(['a', 'b'])
  })

  it('an anchored fold does not anchor on a box that only has a parked place', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    cy.viewport({ zoom: 1, pan: { x: 30, y: 40 } })
    it_.hold.on = true
    w.refresh({ nodes: [...IDS, 'f'], edges: [] })
    const pans: unknown[] = []
    const panBy = cy.panBy.bind(cy)
    cy.panBy = ((delta: unknown) => {
      pans.push(delta)
      return panBy(delta as never)
    }) as typeof cy.panBy
    const folding = relayoutAfterFold(cy, 'top-down', 'layered', true, 'f', undefined, { x: 5, y: 5 })
    it_.asked.at(-1)!.resolve()
    await folding
    expect(pans).toEqual([])
  })
})

describe('a fold keeps every box where it stood while the layout runs (#726)', () => {
  const node = (id: string): CanvasNode =>
    ({
      id,
      localId: id,
      document: 'main.yaml',
      kind: `acme/p@1.0#${id}-kind`,
      kindLabel: `${id}-kind`,
      coreKindLabel: id === 'app' ? 'applicationComponent' : 'applicationFunction',
      portKinds: [],
      layer: null,
      aspect: null,
      name: id,
      description: null,
      aka: [],
      status: null,
      owner: null,
      attestations: [],
      references: [],
    }) as unknown as CanvasNode
  const edge = (id: string, from: string, to: string): CanvasEdge =>
    ({
      id,
      localId: id,
      document: 'main.yaml',
      kind: 'yarramate/core@0.1#assignment',
      kindLabel: 'assignment',
      coreKindLabel: 'assignment',
      from,
      to,
      name: null,
      description: null,
      mode: null,
      content: null,
      status: null,
      references: [],
    }) as unknown as CanvasEdge
  const graph = {
    nodes: [node('app'), node('f1'), node('f2'), node('other')],
    edges: [edge('e1', 'app', 'f1'), edge('e2', 'app', 'f2')],
  } as unknown as CanvasGraph
  const elementsFor = (folded: readonly string[]) =>
    graphToElements(graph, ['composition', 'assignment'], new Map(), { folded: new Set(folded) })

  it('a fold: the shut box is at the open box\'s centre, its members are gone from view, the rest have not moved', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    cy.add(elementsFor([]))
    w.filter()
    markUnplaced(cy, new Set(cy.nodes().map((n) => n.id())))
    await w.lay()
    const centre = { ...cy.getElementById('app').position() }
    const other = { ...cy.getElementById('other').position() }
    it_.hold.on = true
    rebuildElements(cy, elementsFor(['app']), w.pins(), w.filter)
    expect(cy.getElementById('app').position()).toEqual(centre)
    expect(cy.getElementById('app').isParent()).toBe(false)
    expect(cy.getElementById('f1').visible()).toBe(false)
    expect(cy.getElementById('other').position()).toEqual(other)
    expect(unplacedIds(cy)).toEqual([])
    const landing = w.lay()
    it_.asked[0]!.resolve()
    await landing
  })

  it('an unfold: the members have places of their own or are parked, and the box around them is not stretched', async () => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    cy.add(elementsFor(['app']))
    w.filter()
    markUnplaced(cy, new Set(cy.nodes().map((n) => n.id())))
    await w.lay()
    const centre = { ...cy.getElementById('app').position() }
    it_.hold.on = true
    rebuildElements(cy, elementsFor([]), w.pins(), w.filter)
    expect(cy.getElementById('app').isParent()).toBe(true)
    for (const id of ['f1', 'f2']) expect(cy.getElementById(id).position().x).toBeCloseTo(centre.x, 6)
    expect(unplacedIds(cy).filter((id) => id.startsWith('f'))).toEqual(['f1', 'f2'])
    const landing = w.lay()
    it_.asked[0]!.resolve()
    await landing
    expect(unplacedIds(cy)).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Routes: the previous drawing includes the way its edges ran.
// ---------------------------------------------------------------------------

describe('the routes on the edges stay until the layout answers (#726)', () => {
  const realEngine = () => {
    const asked: (() => void)[] = []
    const hold = { on: false }
    const layout = async (graph: unknown) => {
      const module = (await import('elkjs/lib/elk.bundled.js')) as unknown as {
        default?: new () => { layout: (g: unknown) => Promise<never> }
      }
      const Elk = (module.default ?? module) as unknown as new () => { layout: (g: unknown) => Promise<never> }
      return new Elk().layout(graph)
    }
    installLayoutEngine({
      layout: (graph) =>
        hold.on
          ? new Promise((resolve) => {
              asked.push(() => resolve(layout(graph)))
            })
          : layout(graph),
    })
    return { asked, hold }
  }
  const routedWorld = async () => {
    const it_ = realEngine()
    const cy = canvas('routed')
    const w = world(cy)
    w.open(FLAT)
    await w.lay('routed')
    return { it_, cy, w }
  }
  const routed = (cy: cytoscape.Core) =>
    cy.edges().filter((edge) => edge.hasClass('routed')).map((edge) => edge.id()).sort()

  it('a rebuild draws them again on the new edges, the same routes, before ELK has answered', async () => {
    const { it_, cy, w } = await routedWorld()
    const before = buildRouteMap(cy.edges())
    expect(Object.keys(before).length).toBeGreaterThan(0)
    it_.hold.on = true
    const landing = w.refresh(FLAT, 'routed')
    expect(buildRouteMap(cy.edges())).toEqual(before)
    expect(routed(cy)).toEqual(Object.keys(before).sort())
    it_.asked[0]!()
    await landing
    expect(buildRouteMap(cy.edges())).toEqual(before)
  })

  it('an edge that ends on a container is drawn as it was: the box is measured as it will be drawn', async () => {
    const it_ = realEngine()
    const cy = canvas('routed')
    const w = world(cy)
    const spec: Spec = {
      nodes: ['x', ['x1', 'x'], ['x2', 'x'], 'y', 'z'],
      edges: [
        ['xy', 'x', 'y'],
        ['yz', 'y', 'z'],
        ['x1z', 'x1', 'z'],
      ],
    }
    w.open(spec)
    await w.lay('routed')
    const drawn = () =>
      Object.fromEntries(
        cy
          .edges()
          .filter((edge) => edge.hasClass('routed'))
          .map((edge) => [
            edge.id(),
            [edge.style('source-endpoint'), edge.style('target-endpoint'), edge.style('segment-distances')],
          ]),
      )
    const before = drawn()
    expect(Object.keys(before).length).toBeGreaterThan(0)
    it_.hold.on = true
    const landing = w.refresh(spec, 'routed')
    expect(drawn()).toEqual(before)
    it_.asked[0]!()
    await landing
    expect(drawn()).toEqual(before)
  })

  it('an edge whose end the record moved is not drawn on a route computed for the old place', async () => {
    const { it_, cy, w } = await routedWorld()
    const places = at(cy)
    w.arrangements.dropped('A', { b: { x: places.b!.x + 50, y: places.b!.y + 50 } }, new Set(), boxInfoOf(cy))
    it_.hold.on = true
    const landing = w.refresh(FLAT, 'routed')
    const carried = routed(cy)
    expect(carried).not.toContain('ab')
    expect(carried).not.toContain('bc')
    expect(carried).toContain('ac')
    it_.asked[0]!()
    await landing
  })

  it('a layout that persists the elements (Direction, Layout mode, Discard) keeps its routes until the answer', async () => {
    const { it_, cy, w } = await routedWorld()
    const before = routed(cy)
    expect(before.length).toBeGreaterThan(0)
    it_.hold.on = true
    const landing = w.lay('routed')
    expect(routed(cy)).toEqual(before)
    it_.asked[0]!()
    await landing
    expect(routed(cy)).toEqual(before)
  })

  it('a layout that routes nothing takes the old routes off when it lands, not before', async () => {
    const { it_, cy, w } = await routedWorld()
    const before = routed(cy)
    it_.hold.on = true
    const landing = w.lay('layered')
    expect(routed(cy)).toEqual(before)
    it_.asked[0]!()
    await landing
    expect(routed(cy)).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// The record: what is saved is what a layout placed and what was dropped.
// ---------------------------------------------------------------------------

describe('a save is the same bytes with and without the carried places (#726)', () => {
  const sequence = async (carry: boolean) => {
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    cy.getElementById('c').position({ x: 777, y: 888 })
    w.arrangements.dropped('A', { c: { x: 777, y: 888 } }, new Set(), boxInfoOf(cy))
    it_.hold.on = true
    let landing: Promise<void>
    if (carry) landing = w.refresh({ nodes: [...IDS, 'f'], edges: FLAT.edges! })
    else {
      // What main does: remove, add with no place, filter, lay out.
      cy.elements().remove()
      cy.add(definitions({ nodes: [...IDS, 'f'], edges: FLAT.edges! }))
      w.filter()
      landing = w.lay()
    }
    // A save in the window, as `saveLayout()` makes one.
    expect(w.arrangements.pinWhole('A')).toBe(true)
    const inWindow = layoutPayload(w.arrangements, 'A', [...IDS, 'f'], { folded: [], unfolded: [] })
    it_.asked[0]!.resolve()
    await landing
    const after = layoutPayload(w.arrangements, 'A', [...IDS, 'f'], { folded: [], unfolded: [] })
    return { inWindow: JSON.stringify(inWindow), after: JSON.stringify(after) }
  }

  it('the payload written inside the window and the one written after the landing are byte-equal to main\'s', async () => {
    const withIt = await sequence(true)
    const main = await sequence(false)
    expect(withIt.inWindow).toBe(main.inWindow)
    expect(withIt.after).toBe(main.after)
    expect(withIt.after).not.toContain('"x":0,"y":0')
  })
})

// ---------------------------------------------------------------------------
// Wiring, pinned from the source as test/graph-canvas-effect-deps does.
// ---------------------------------------------------------------------------

import { readFileSync } from 'node:fs'
describe('the effects and the layout run are wired as the plan says (#726)', () => {
  const SOURCE = readFileSync(new URL('../src/visual-app/graph-canvas.tsx', import.meta.url), 'utf8')
  const bodyOf = (start: string): string => {
    const at = SOURCE.indexOf(start)
    expect(at).toBeGreaterThan(-1)
    return SOURCE.slice(at, SOURCE.indexOf('\n}\n', at))
  }

  it('both rebuild sites go through rebuildElements, and neither removes the elements itself', () => {
    expect(SOURCE.split('rebuildElements(').length - 1).toBe(3) // the definition and two calls
    expect(SOURCE).not.toMatch(/cyRef\.current\.elements\(\)\.remove\(\)/)
    expect(SOURCE.split('.elements().remove()').length - 1).toBe(1) // inside rebuildElements
  })

  it('the filter answer that asks for a layout marks the waiting boxes first, and only there', () => {
    expect(SOURCE.split('markWaiting(cyRef.current)').length - 1).toBe(1)
    const at = SOURCE.indexOf('markWaiting(cyRef.current)')
    const call = SOURCE.indexOf('void relayoutVisible(', at)
    expect(call).toBeGreaterThan(at)
    expect(SOURCE.slice(at, call)).not.toContain('}')
    expect(SOURCE.lastIndexOf('applyFilter(cyRef.current, matchedIds, quickFilterText)', at)).toBeGreaterThan(-1)
  })

  it('the photograph is taken without the unplaced boxes', () => {
    expect(SOURCE).toContain("drawnPicture(cy, () => cy.png({ full: true, scale: 2, bg: '#ffffff' }))")
  })

  it('both rebuild sites hand the record\'s pins for the picture on screen, and no view means no pins', () => {
    expect(SOURCE.split('pinsOnScreen(),').length - 1).toBe(2)
    const pins = SOURCE.slice(SOURCE.indexOf('const pinsOnScreen = () =>'))
    const body = pins.slice(0, pins.indexOf('\n\n'))
    expect(body).toContain("pictureRef.current.viewId === ''")
    expect(body).toContain('arrangements.pins(pictureRef.current.viewId)?.positions')
  })

  it('the first open marks every visible box, after the filter, and the mount hands the canvas the one question it asks', () => {
    const effect = SOURCE.slice(SOURCE.indexOf('if (isInitialSyncRef.current) {', SOURCE.indexOf('const filterNow')))
    const first = effect.slice(0, effect.indexOf('} else {'))
    expect(first.indexOf('filterNow()')).toBeGreaterThan(-1)
    expect(first.indexOf('startFirstOpenWait(')).toBeGreaterThan(first.indexOf('filterNow()'))
    expect(first).toContain('startFirstOpenWait(cyRef.current)')
    // The one wiring line: the canvas is told, once, how to ask. Nothing is passed to a wait.
    const mount = SOURCE.slice(SOURCE.indexOf('const cy = cytoscape({\n      container'))
    expect(mount.slice(0, mount.indexOf('cyRef.current = cy'))).toContain(
      'setViewPending(cy, () => viewPending(activeViewIdRef.current, pictureRef.current.viewId))',
    )
    expect(SOURCE.split('setViewPending(').length - 1).toBe(2) // the definition and the mount
    expect(SOURCE.split('viewPending(').length - 1).toBe(2) // the definition and the mount's one use
    const marks = bodyOf('export function startFirstOpenWait(')
    expect(marks).toContain('markUnplaced(cy, everyone)')
  })

  it('a run strips once, in its finally, for the latest run only and before it reports to the record', () => {
    const run = bodyOf('async function runLayout(')
    expect(run.split('stripUnplaced(cy)').length - 1).toBe(1)
    const finals = run.slice(run.indexOf('} finally {'))
    expect(finals).toContain('cy.scratch(LAYOUT_GENERATION) === generation')
    expect(finals).toContain('!cy.destroyed()')
    expect(finals.indexOf('stripUnplaced(cy)')).toBeLessThan(finals.indexOf('ticket?.landed'))
  })

  it('a run hands the routes back when the answer is here, not when it starts', () => {
    const run = bodyOf('async function runLayout(')
    expect(run.indexOf('clearEdgeRoutes(cy.edges())')).toBeGreaterThan(run.indexOf('await layoutWithElk(graph)'))
    expect(run.split('clearEdgeRoutes(').length - 1).toBe(1)
  })

  it('the layout is asked over every visible box, the unplaced included', () => {
    const relayout = bodyOf('export function relayoutVisible(')
    expect(relayout).toContain("cy.elements(':visible')")
    expect(relayout).not.toContain('UNPLACED')
    const fit = bodyOf('export function fitVisible(')
    expect(fit).toContain('.not(`.${UNPLACED}`)')
  })

  it('the unplaced rule paints nothing and takes no events', () => {
    const rule = buildStylesheet(true, true, false, true).find((block) => block.selector === `.${UNPLACED}`)
    expect(rule !== undefined && 'style' in rule ? rule.style : undefined).toEqual({
      opacity: UNPLACED_OPACITY,
      events: 'no',
    })
    const edge = buildStylesheet(true, true, false, true).find((block) => block.selector === `edge.${UNPLACED}`)
    expect(edge !== undefined && 'style' in edge ? edge.style : undefined).toMatchObject({
      'line-opacity': 0,
      'target-arrow-shape': 'none',
      'text-opacity': 0,
    })
  })
})

// ---------------------------------------------------------------------------
// One bounded wait for every run (#726): the boxes that wait for a layout are
// drawn where they are when it has not answered in time, and a first open is
// not drawn over the whole model while the view it was opened for is out.
// ---------------------------------------------------------------------------

describe('the wait for a layout is bounded, and ended on every path (#726)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const NESTED: Spec = {
    nodes: ['k', ['p1', 'k'], ['p2', 'k'], 'o', 'q'],
    edges: [['po', 'p1', 'o']],
  }
  const OLD = ['k', 'p1', 'p2', 'o', 'q', 'po']

  const setup = async () => {
    vi.useFakeTimers()
    const it_ = engine()
    const cy = canvas()
    // The instance keeps a timer of its own: the wait's are the ones counted over it.
    const base = vi.getTimerCount()
    const w = world(cy)
    w.open(NESTED)
    w.state.matched = OLD
    w.filter()
    await w.lay()
    return { it_, cy, w, base }
  }
  const fresh = { nodes: [...NESTED.nodes, 'n'], edges: NESTED.edges }

  it('a layout that never answers: the waiting boxes are drawn where they are at the bound, not before, and a late answer lands as usual', async () => {
    const { it_, cy, w, base } = await setup()
    const placed = at(cy)
    it_.hold.on = true
    const run = w.refresh(fresh)
    w.state.matched = [...OLD, 'n']
    w.filter()
    markWaiting(cy)
    expect(unplacedIds(cy)).toEqual(['n'])
    vi.advanceTimersByTime(REVEAL_AFTER_MS - 1)
    expect(unplacedIds(cy)).toEqual(['n'])
    vi.advanceTimersByTime(1)
    expect(unplacedIds(cy)).toEqual([])
    expect(painted(cy).map((node) => node.id())).toContain('n')
    for (const id of Object.keys(placed)) expect(cy.getElementById(id).position()).toEqual(placed[id])
    // The answer that comes late lands as usual: placed by the layout, nothing left marked.
    it_.hold.shift = 7
    it_.asked[0]!.resolve()
    await run
    expect(unplacedIds(cy)).toEqual([])
    expect(cy.getElementById('n').position()).not.toEqual({ x: 0, y: 0 })
    expect(vi.getTimerCount() - base).toBe(0)
  })

  it('a first open whose engine never answers draws the stack at the bound, as it was drawn before this change, and a late answer places it', async () => {
    vi.useFakeTimers()
    const it_ = engine()
    it_.hold.on = true
    const cy = canvas()
    const base = vi.getTimerCount()
    const w = world(cy)
    w.open(FLAT)
    const run = w.lay()
    expect(painted(cy)).toHaveLength(0)
    vi.advanceTimersByTime(REVEAL_AFTER_MS)
    expect(painted(cy)).toHaveLength(IDS.length)
    expect(spots(cy)).toBe(1)
    it_.asked[0]!.resolve()
    await run
    expect(spots(cy)).toBe(IDS.length)
    expect(unplacedIds(cy)).toEqual([])
  })

  it('a slow layout is not cut short: nothing is drawn before it lands, and each box moves once', async () => {
    const { it_, cy, w, base } = await setup()
    const before = at(cy)
    it_.hold.on = true
    it_.hold.shift = 50
    const run = w.refresh(fresh)
    w.state.matched = [...OLD, 'n']
    w.filter()
    markWaiting(cy)
    vi.advanceTimersByTime(1500)
    expect(unplacedIds(cy)).toEqual(['n'])
    expect(at(cy)).toMatchObject(before)
    it_.asked[0]!.resolve()
    await run
    expect(unplacedIds(cy)).toEqual([])
    const after = at(cy)
    expect(Object.keys(after).filter((id) => id in before && (after[id]!.x !== before[id]!.x || after[id]!.y !== before[id]!.y)).length).toBeGreaterThan(0)
    expect(vi.getTimerCount() - base).toBe(0)
  })

  it('landed: the timer is gone', async () => {
    const { cy, w, base } = await setup()
    await w.refresh(fresh)
    expect(unplacedIds(cy)).toEqual([])
    expect(vi.getTimerCount() - base).toBe(0)
  })

  it('thrown: the boxes are drawn and the timer is gone', async () => {
    const { it_, cy, w, base } = await setup()
    it_.hold.on = true
    w.state.matched = [...OLD, 'n']
    const run = w.refresh(fresh)
    expect(vi.getTimerCount() - base).toBe(1)
    it_.asked[0]!.reject(new Error('engine failed'))
    await expect(run).rejects.toThrow('engine failed')
    expect(unplacedIds(cy)).toEqual([])
    expect(vi.getTimerCount() - base).toBe(0)
  })

  it('superseded: a newer rebuild replaces the timer, the older run ends nothing, the newer one does', async () => {
    const { it_, cy, w, base } = await setup()
    it_.hold.on = true
    w.state.matched = [...OLD, 'n']
    const older = w.refresh(fresh)
    expect(vi.getTimerCount() - base).toBe(1)
    vi.advanceTimersByTime(REVEAL_AFTER_MS - 10)
    const newer = w.refresh(fresh)
    expect(vi.getTimerCount() - base).toBe(1)
    // The older bound would have fired by now: the replaced timer is the newer one's.
    vi.advanceTimersByTime(20)
    expect(unplacedIds(cy)).toEqual(['n'])
    it_.asked[0]!.resolve()
    await older
    expect(unplacedIds(cy)).toEqual(['n'])
    expect(vi.getTimerCount() - base).toBe(1)
    it_.asked[1]!.resolve()
    await newer
    expect(unplacedIds(cy)).toEqual([])
    expect(vi.getTimerCount() - base).toBe(0)
  })

  it('early return: a rebuild with nothing visible starts no run, and leaves no timer', async () => {
    const { cy, w, base } = await setup()
    w.state.matched = []
    await w.refresh(fresh)
    expect(unplacedIds(cy)).toEqual([])
    expect(vi.getTimerCount() - base).toBe(0)
  })

  it('ending a wait clears its timer', async () => {
    const { it_, cy, w, base } = await setup()
    it_.hold.on = true
    void w.refresh(fresh)
    expect(vi.getTimerCount() - base).toBe(1)
    endWait(cy)
    expect(vi.getTimerCount() - base).toBe(0)
  })

  it('unmount: destroying the canvas clears the wait\'s timer by itself, with no call to endWait', () => {
    vi.useFakeTimers()
    // What a destroyed canvas leaves behind with a wait, against one without.
    const left = (waiting: boolean) => {
      vi.clearAllTimers()
      engine()
      const cy = canvas()
      const w = world(cy)
      if (waiting) w.open(FLAT)
      const during = vi.getTimerCount()
      cy.destroy()
      return { during, after: vi.getTimerCount() }
    }
    const without = left(false)
    const withWait = left(true)
    expect(withWait.during).toBe(without.during + 1)
    expect(withWait.after).toBe(without.after)
    expect(() => vi.advanceTimersByTime(REVEAL_AFTER_MS)).not.toThrow()
  })

  it('unmount: a wait that destroy cleared never strips a box on the destroyed canvas', () => {
    vi.useFakeTimers()
    engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    const boxes = cy.nodes()
    expect(boxes.map((node) => node.hasClass(UNPLACED))).not.toContain(false)
    cy.destroy()
    vi.advanceTimersByTime(REVEAL_AFTER_MS)
    expect(boxes.map((node) => node.hasClass(UNPLACED))).not.toContain(false)
  })

  it('each wait leaves one destroy listener, and an ended or replaced wait leaves none behind', async () => {
    const { it_, cy, w } = await setup()
    const listeners = () => (cy as any)._private.emitter.listeners.filter((l: any) => l.type === 'destroy').length
    const start = listeners()
    it_.hold.on = true
    void w.refresh(fresh)
    expect(listeners()).toBe(start + 1)
    void w.refresh(fresh)
    void w.refresh(fresh)
    expect(listeners()).toBe(start + 1)
    endWait(cy)
    expect(listeners()).toBe(start)
    void w.refresh(fresh)
    expect(listeners()).toBe(start + 1)
    cy.destroy()
    expect(listeners()).toBe(start)
  })

  describe('a first open under the view the host asked for', () => {
    const opening = async (pending: { on: boolean }) => {
      vi.useFakeTimers()
      const it_ = engine()
      const cy = canvas()
      const base = vi.getTimerCount()
      const w = world(cy)
      w.open(NESTED, () => pending.on)
      return { it_, cy, w, base }
    }

    it('the whole model landing keeps the boxes unpainted, and the view\'s own landing draws them', async () => {
      const pending = { on: true }
      const { cy, w, base } = await opening(pending)
      await w.lay()
      // Placed and framed as always, but not drawn.
      expect(new Set(cy.nodes().leaves().map((node) => `${node.position().x},${node.position().y}`)).size).toBe(4)
      expect(painted(cy)).toHaveLength(0)
      expect(unplacedIds(cy).length).toBeGreaterThan(0)
      expect(vi.getTimerCount() - base).toBe(1)
      // The view's answer arrives and its layout lands.
      pending.on = false
      await w.answer(OLD)
      expect(unplacedIds(cy)).toEqual([])
      expect(painted(cy).length).toBeGreaterThan(0)
      expect(vi.getTimerCount() - base).toBe(0)
    })

    it('a refresh or a fold while a view is out holds its new boxes the same way, until the view lands', async () => {
      vi.useFakeTimers()
      const it_ = engine()
      const cy = canvas()
      const base = vi.getTimerCount()
      const w = world(cy)
      const pending = { on: false }
      w.open(NESTED, () => pending.on)
      w.state.matched = OLD
      w.filter()
      await w.lay()
      pending.on = true
      rebuildElements(cy, definitions({ nodes: [...NESTED.nodes, 'n'], edges: NESTED.edges }), w.pins(), w.filter)
      w.state.matched = [...OLD, 'n']
      w.filter()
      markWaiting(cy)
      await w.lay()
      expect(unplacedIds(cy)).toEqual(['n'])
      expect(it_.hold.calls).toBeGreaterThan(0)
      expect(vi.getTimerCount() - base).toBe(1)
      pending.on = false
      await w.lay()
      expect(unplacedIds(cy)).toEqual([])
      expect(vi.getTimerCount() - base).toBe(0)
    })

    it('with no view asked for the landing draws at once', async () => {
      const { cy, w, base } = await opening({ on: false })
      await w.lay()
      expect(unplacedIds(cy)).toEqual([])
      expect(painted(cy).length).toBeGreaterThan(0)
      expect(vi.getTimerCount() - base).toBe(0)
    })

    it('the view being asked for is read when the layout lands, not when the canvas opens', async () => {
      const pending = { on: false }
      const { it_, cy, w } = await opening(pending)
      it_.hold.on = true
      const run = w.lay()
      // The host opens its view after the canvas has its model, before the layout answers.
      pending.on = true
      it_.asked[0]!.resolve()
      await run
      expect(painted(cy)).toHaveLength(0)
      expect(unplacedIds(cy).length).toBeGreaterThan(0)
    })

    it('the bound is above the slowest layout measured working', () => {
      expect(REVEAL_AFTER_MS).toBe(3000)
    })

    it('a view that never answers: the whole model is drawn at the bound, where the layout put it', async () => {
      const pending = { on: true }
      const { cy, w, base } = await opening(pending)
      await w.lay()
      const placed = at(cy)
      expect(painted(cy)).toHaveLength(0)
      vi.advanceTimersByTime(REVEAL_AFTER_MS)
      expect(unplacedIds(cy)).toEqual([])
      expect(painted(cy).length).toBeGreaterThan(0)
      expect(at(cy)).toEqual(placed)
    })

    it('a layout that fails under the gate draws what is there', async () => {
      const pending = { on: true }
      const { it_, cy, w, base } = await opening(pending)
      it_.hold.on = true
      const run = w.lay()
      it_.asked[0]!.reject(new Error('engine failed'))
      await expect(run).rejects.toThrow('engine failed')
      expect(unplacedIds(cy)).toEqual([])
      expect(vi.getTimerCount() - base).toBe(0)
    })
  })
})


// #729: clearing the filter restores the record before any frame can paint,
// then asks for one layout only where a visible leaf has no recorded place.
describe('clearing a quick filter after a filtered rebuild (#729)', () => {
  afterEach(() => vi.useRealTimers())

  const NESTED: Spec = { nodes: ['k', ['a', 'k'], ['b', 'k'], 'o'] }
  const prepare = (cy: cytoscape.Core, w: ReturnType<typeof world>, before = 'a') =>
    prepareFilterClear(cy, before, w.state.quick, w.state.picture, w.arrangements.places(w.state.picture.viewId), w.arrangements.laid(w.state.picture.viewId))

  it('uses drawn places and lets pins win, without pinning the record just by reading it', async () => {
    engine()
    const cy = canvas()
    const w = world(cy)
    w.open(NESTED)
    await w.lay()
    const drawn = at(cy)
    expect(w.arrangements.places('A')).toEqual(drawn)
    expect(w.arrangements.pins('A')).toBeNull()
    expect(w.arrangements.places('unknown')).toEqual({})
    w.arrangements.dropped('A', { o: { x: 777, y: 888 } }, new Set(), boxInfoOf(cy))
    expect(w.arrangements.places('A')).toEqual({ ...drawn, o: { x: 777, y: 888 } })
  })

  it.each([false, true])('restores a fully recorded view without a layout or a wait, saved=%s', async (saved) => {
    vi.useFakeTimers()
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(NESTED)
    await w.lay()
    if (saved) {
      expect(w.arrangements.pinWhole('A')).toBe(true)
      layoutPayload(w.arrangements, 'A', ['k', 'a', 'b', 'o'], { folded: [], unfolded: [] })
    }
    const record = w.arrangements.places('A')
    w.state.quick = 'a'
    await w.refresh(NESTED)
    const calls = it_.hold.calls
    expect(cy.getElementById('b').position()).toEqual({ x: 0, y: 0 })
    w.state.quick = ''
    w.filter()
    expect(prepare(cy, w)).toBe(false)
    expect(at(cy)).toEqual(record)
    expect(it_.hold.calls).toBe(calls)
    expect(unplacedIds(cy)).toEqual([])
  })

  it.each([false, true])('a new leaf waits for exactly one clear layout, with existing pins restored, saved=%s', async (saved) => {
    vi.useFakeTimers()
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(NESTED)
    await w.lay()
    if (saved) expect(w.arrangements.pinWhole('A')).toBe(true)
    const old = w.arrangements.places('A')
    const fresh: Spec = { nodes: [...NESTED.nodes, 'n', 'empty'] }
    w.state.quick = 'a'
    await w.refresh(fresh)
    const calls = it_.hold.calls
    w.state.quick = ''
    w.filter()
    const base = vi.getTimerCount()
    expect(prepare(cy, w)).toBe(true)
    expect(unplacedIds(cy)).toEqual(['empty', 'n'])
    expect(painted(cy).map((n) => n.id())).not.toContain('n')
    for (const id of ['a', 'b', 'o']) expect(cy.getElementById(id).position()).toEqual(old[id])
    expect(vi.getTimerCount() - base).toBe(1)
    it_.hold.on = true
    const run = w.lay()
    expect(it_.hold.calls).toBe(calls + 1)
    expect(unplacedIds(cy)).toEqual(['empty', 'n'])
    it_.asked[0]!.resolve()
    await run
    expect(unplacedIds(cy)).toEqual([])
    expect(cy.getElementById('n').position()).not.toEqual({ x: 0, y: 0 })
    expect(vi.getTimerCount() - base).toBe(0)
    if (saved) for (const id of ['k', 'a', 'b', 'o']) expect(cy.getElementById(id).position()).toEqual(old[id])
  })

  it('typing and a clear on an edited or focus picture restore nothing and start no wait', async () => {
    vi.useFakeTimers()
    engine()
    const cy = canvas()
    const w = world(cy)
    w.open(NESTED)
    await w.lay()
    const before = at(cy)
    cy.getElementById('a').position({ x: 777, y: 888 })
    w.state.quick = 'a'
    w.filter()
    expect(prepare(cy, w, '')).toBe(false)
    expect(cy.getElementById('a').position()).toEqual({ x: 777, y: 888 })
    w.state.quick = ''
    w.filter()
    w.state.picture = { viewId: 'A', own: false }
    expect(prepare(cy, w)).toBe(false)
    w.state.picture = { viewId: '', own: false }
    expect(prepare(cy, w)).toBe(false)
    expect(cy.getElementById('a').position()).not.toEqual(before.a)
  })

  it('a real save followed by unfiltered additions stays partial, and a later filtered addition leaves its saved parents and parts fixed', async () => {
    vi.useFakeTimers()
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(NESTED)
    await w.lay()
    expect(w.arrangements.pinWhole('A')).toBe(true)
    const saved = layoutPayload(w.arrangements, 'A', ['k', 'a', 'b', 'o'], { folded: [], unfolded: [] })!
    w.arrangements.settled('A', true)
    const added: Spec = { nodes: [...NESTED.nodes, 'u'] }
    await w.refresh(added)
    expect(w.arrangements.pins('A')!.positions.u).toBeUndefined()
    expect(w.arrangements.places('A').u).toEqual(cy.getElementById('u').position())
    w.state.quick = 'a'
    await w.refresh({ nodes: [...added.nodes, 'newbox', ['n', 'newbox']] })
    w.state.quick = ''
    w.filter()
    expect(prepare(cy, w)).toBe(true)
    expect(unplacedIds(cy)).toEqual(['n', 'newbox'])
    for (const [id, position] of Object.entries(saved.positions)) expect(cy.getElementById(id).position()).toEqual(position)
    const calls = it_.hold.calls
    it_.hold.on = true
    const run = w.lay()
    expect(it_.hold.calls).toBe(calls + 1)
    it_.asked[0]!.resolve()
    await run
    expect(unplacedIds(cy)).toEqual([])
    for (const [id, position] of Object.entries(saved.positions)) expect(cy.getElementById(id).position()).toEqual(position)
    expect(cy.getElementById('n').position()).not.toEqual({ x: 0, y: 0 })
    expect(w.arrangements.pins('A')!.positions.u).toBeUndefined()
  })

  it('a container missing from the record needs no layout when all its visible parts have places', async () => {
    engine()
    const cy = canvas()
    const w = world(cy)
    w.open(NESTED)
    await w.lay()
    const { k: _container, ...leaves } = w.arrangements.places('A')
    w.state.quick = 'o'
    await w.refresh(NESTED)
    expect(cy.getElementById('k').hasClass(INVALID_PLACE)).toBe(true)
    w.state.quick = ''
    w.filter()
    expect(prepareFilterClear(cy, 'o', '', A, leaves, true)).toBe(false)
    expect(unplacedIds(cy)).toEqual([])
  })
})


// #732: the record is a fallback for damaged positions, never a reason to
// overwrite a live layout or a viewer's unsaved drop.
describe('the lifetime of an invalid canvas place (#732)', () => {
  afterEach(() => vi.useRealTimers())

  const opened = async () => {
    vi.useFakeTimers()
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.open(FLAT)
    await w.lay()
    return { it_, cy, w }
  }
  const fresh: Spec = { nodes: [...FLAT.nodes, 'n'], edges: FLAT.edges }
  const damaged = async () => {
    const s = await opened()
    s.w.state.quick = 'a'
    await s.w.refresh(fresh)
    s.w.state.quick = ''
    s.w.filter()
    return s
  }
  const clear = (cy: cytoscape.Core, w: ReturnType<typeof world>) =>
    clearQuickFilter(cy, 'a', '', w.state.picture, w.arrangements, 'top-down', 'layered', true, w.framing)
  const inView = (cy: cytoscape.Core) => !nothingInView(
    cy.nodes(':visible').filter((node) => !node.hasClass(UNPLACED)).map((node) => node.boundingBox({ includeLabels: false })),
    cy.extent(),
  )

  it('a conflicting pin wins over the layout place, not just over a matching copy', () => {
    expect(recordedPlaces({ a: { x: 10, y: 20 }, b: { x: 30, y: 40 } }, { a: { x: 700, y: 800 } }))
      .toEqual({ a: { x: 700, y: 800 }, b: { x: 30, y: 40 } })
  })

  it('marks hidden rebuild positions, keeps the mark after a wait ends, and clears only the boxes a layout places', async () => {
    const { cy, w } = await opened()
    w.state.quick = 'a'
    await w.refresh(fresh)
    expect(cy.getElementById('a').hasClass(INVALID_PLACE)).toBe(false)
    expect(cy.getElementById('b').hasClass(INVALID_PLACE)).toBe(true)
    expect(cy.getElementById('n').hasClass(INVALID_PLACE)).toBe(true)
    endWait(cy)
    expect(cy.getElementById('n').hasClass(INVALID_PLACE)).toBe(true)
    w.state.quick = ''
    w.filter()
    rebuildElements(cy, definitions(fresh), w.pins(), w.filter)
    expect(cy.getElementById('n').hasClass(INVALID_PLACE)).toBe(true)
    await w.lay()
    expect(cy.nodes(`.${INVALID_PLACE}`)).toHaveLength(0)
  })

  it('restores only marked boxes, keeps a live position, and clears a restored mark without a layout', async () => {
    const { cy, w } = await opened()
    const known = w.arrangements.places('A')
    w.state.quick = 'a'
    await w.refresh(FLAT)
    cy.getElementById('a').position({ x: 777, y: 888 })
    w.state.quick = ''
    w.filter()
    expect(await clear(cy, w)).toBe(false)
    expect(cy.getElementById('a').position()).toEqual({ x: 777, y: 888 })
    expect(cy.getElementById('b').position()).toEqual(known.b)
    expect(cy.getElementById('b').hasClass(INVALID_PLACE)).toBe(false)
  })

  it.each([false, true])('a drop at the origin is valid even without a save record, keepsDrops=%s', async (keepsDrops) => {
    const { cy, w } = await opened()
    w.state.quick = 'a'
    await w.refresh(FLAT)
    w.state.quick = ''
    w.filter()
    const b = cy.getElementById('b')
    expect(b.hasClass(INVALID_PLACE)).toBe(true)
    b.position({ x: 0, y: 0 })
    recordDrop(cy, w.arrangements, w.state.picture, keepsDrops, b)
    expect(b.hasClass(INVALID_PLACE)).toBe(false)
    expect(await clear(cy, w)).toBe(false)
    expect(b.position()).toEqual({ x: 0, y: 0 })
  })

  it('drops routes that touch a restored endpoint, and leaves a route between valid endpoints alone', async () => {
    const { cy, w } = await opened()
    w.state.quick = 'a'
    await w.refresh(FLAT)
    w.state.quick = ''
    w.filter()
    cy.getElementById('ab').addClass('routed')
    cy.add({ group: 'edges', data: { id: 'aa', source: 'a', target: 'a' }, classes: 'routed' })
    expect(await clear(cy, w)).toBe(false)
    expect(cy.getElementById('ab').hasClass('routed')).toBe(false)
    expect(cy.getElementById('aa').hasClass('routed')).toBe(true)
  })

  it('rescues placed boxes at the clear, and checks their intersections again when the wait reveals', async () => {
    const { it_, cy, w } = await damaged()
    cy.zoom(3.2)
    cy.pan({ x: -10000, y: -10000 })
    expect(inView(cy)).toBe(false)
    it_.hold.on = true
    const run = clear(cy, w)
    expect(inView(cy)).toBe(true)
    expect(unplacedIds(cy)).toContain('n')
    // A timer is also responsible for the case in which nothing is in sight
    // when it reveals. The ordinary refresh's timer has no such policy.
    cy.pan({ x: -10000, y: -10000 })
    expect(inView(cy)).toBe(false)
    vi.advanceTimersByTime(REVEAL_AFTER_MS)
    expect(inView(cy)).toBe(true)
    expect(unplacedIds(cy)).toEqual([])
    it_.asked[0]!.resolve()
    await run
  })

  it('a complete hosted file restores the first clear before its held whole-view layout lands', async () => {
    const writer = await opened()
    expect(writer.w.arrangements.pinWhole('A')).toBe(true)
    const file = layoutPayload(writer.w.arrangements, 'A', IDS, { folded: [], unfolded: [] })!
    const it_ = engine()
    const cy = canvas()
    const w = world(cy)
    w.arrangements.hosted('A', { positions: file.positions, routes: undefined, folds: undefined }, () => false)
    w.state.quick = 'a'
    w.open(FLAT)
    await w.lay()
    expect(w.arrangements.pinWhole('A')).toBe(false)
    w.state.quick = ''
    w.filter()
    it_.hold.on = true
    const run = clear(cy, w)
    expect(at(cy)).toEqual(file.positions)
    expect(painted(cy)).toHaveLength(5)
    expect(unplacedIds(cy)).toEqual([])
    it_.asked[0]!.resolve()
    await run
    expect(w.arrangements.pinWhole('A')).toBe(true)
  })

  it('the bound rescues a first clear that had no placed boxes to frame', async () => {
    vi.useFakeTimers()
    const it_ = engine()
    it_.hold.on = true
    const cy = canvas()
    const w = world(cy)
    w.state.quick = 'a'
    w.open(FLAT)
    w.state.quick = ''
    w.filter()
    cy.pan({ x: -10000, y: -10000 })
    const run = clear(cy, w)
    expect(painted(cy)).toHaveLength(0)
    expect(inView(cy)).toBe(false)
    vi.advanceTimersByTime(REVEAL_AFTER_MS)
    expect(painted(cy)).toHaveLength(5)
    expect(inView(cy)).toBe(true)
    it_.asked[0]!.resolve()
    await run
  })

  it.each([false, true])('the clear landing follows whether the framing is still ours, reviewerMoved=%s', async (reviewerMoved) => {
    const { it_, cy, w } = await damaged()
    w.framing.current.fitAndRemember()
    cy.zoom(cy.zoom() * 1.1)
    cy.panBy({ x: 5, y: 6 })
    expect(w.framing.current.isOurs()).toBe(false) // a pre-clear zoom is replaced, as on main
    it_.hold.on = true
    const run = clear(cy, w)
    expect(w.framing.current.isOurs()).toBe(true) // the clear actually frames placed boxes
    if (reviewerMoved) {
      cy.zoom(cy.zoom() * 0.8)
      cy.panBy({ x: 12, y: 15 })
    }
    const before = { zoom: cy.zoom(), pan: { ...cy.pan() } }
    expect(inView(cy)).toBe(true)
    it_.hold.shift = 30
    it_.asked[0]!.resolve()
    await run
    const after = { zoom: cy.zoom(), pan: { ...cy.pan() } }
    if (reviewerMoved) expect(after).toEqual(before)
    else expect(after).not.toEqual(before)
    expect(inView(cy)).toBe(true)
  })
})
