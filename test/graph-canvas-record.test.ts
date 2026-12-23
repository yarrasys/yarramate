import cytoscape from 'cytoscape'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyFilter,
  arrangementTicket,
  containersUnderAnyNesting,
  forgetViewsThatLeft,
  graphToElements,
  positionsOf,
  recordDrop,
  registerDragSave,
  saveRecordNow,
  sendDragSave,
  watchHold,
  drawnWhileHeld,
  layOutOnFilterCleared,
  relayoutVisible,
  type DragSaveHandle,
} from '../src/visual-app/graph-canvas.js'
import {
  createArrangements,
  layoutPayload,
  settleLayoutSave,
  NO_PICTURE,
  type Picture,
} from '../src/visual-app/arrangements.js'
import type { VisualLayoutSavePayload } from '../src/adapters/visual/protocol-contract.js'
import { installLayoutEngine } from '../src/visual-app/elk-layout.js'
import { initialVisualAppState, visualAppReducer, type VisualAppState } from '../src/visual-app/state.js'
import type { ProjectionQuery } from '../src/projection.js'
import type { LayoutDirection } from '../src/layout-direction.js'
import type { CanvasEdge, CanvasGraph, CanvasNode } from '../src/graph-projection.js'

// The inventory of ADR 0170, run through the canvas the way the editor drives
// it: a layout takes a ticket when it starts, a drop is recorded for the
// picture on screen, and a save writes the record. Each test names the row it
// answers and says what main wrote in its place.
//
// The layout engine is a fake that places the i-th box of the run at
// (100 i + shift, 100 i + shift): deterministic, and `shift` lets a test say
// "the next layout wants everything somewhere else".

const IDS = ['a', 'b', 'c', 'd', 'e']
const A: Picture = { viewId: 'A', own: true }
const B: Picture = { viewId: 'B', own: true }
const NOT_OWN: Picture = { viewId: 'A', own: false }

const gridEngine = () => {
  const shift = { x: 0 }
  const asked: { resolve: () => void; reject: (e: Error) => void }[] = []
  const hold = { on: false }
  installLayoutEngine({
    layout: (graph) => {
      const place = () => {
        let i = 0
        const walk = (node: { children?: any[] }): void => {
          for (const child of node.children ?? []) {
            if ((child.children ?? []).length === 0) {
              i += 1
              child.x = 100 * i + shift.x
              child.y = 100 * i + shift.x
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
  return { shift, asked, hold }
}

// Names chosen so a quick filter of `al` keeps two boxes of the five.
const NAMES: Record<string, string> = { a: 'alpha', b: 'alpine', c: 'beta', d: 'gamma', e: 'delta' }
const canvas = (ids: readonly string[] = IDS) =>
  cytoscape({
    styleEnabled: true,
    layout: { name: 'null' },
    style: [{ selector: 'node', style: { width: 10, height: 10 } }],
    elements: ids.map((id) => ({ data: { id, label: NAMES[id] ?? id }, group: 'nodes' as const })),
  })

const world = (cy: cytoscape.Core, picture: Picture = A, order: readonly string[] = IDS) => {
  const arrangements = createArrangements()
  const sent: VisualLayoutSavePayload[] = []
  const state = { picture, keepsDrops: true, quick: '', direction: 'top-down' as LayoutDirection }
  const handle: DragSaveHandle = registerDragSave(
    cy,
    (node) => recordDrop(cy, arrangements, state.picture, state.keepsDrops, node),
    (view) => {
      const payload = layoutPayload(arrangements, view, order, { folded: [], unfolded: [] })
      if (payload !== null) sent.push(payload)
    },
  )
  const lay = () =>
    relayoutVisible(
      cy,
      state.direction,
      'layered',
      true,
      arrangementTicket(cy, arrangements, state.picture, state.quick),
    )
  const drop = (id: string, x: number, y: number) => {
    cy.getElementById(id).position({ x, y })
    cy.getElementById(id).emit('dragfree')
  }
  return { arrangements, sent, state, handle, lay, drop }
}

afterEach(() => {
  installLayoutEngine(undefined)
})

describe('rows of ADR 0170 through the canvas', () => {
  it('row 1: a refresh right after a drop, with the layout slow, writes the drop and no junk', async () => {
    // Main: every box at (0,0), five of six lost.
    const engine = gridEngine()
    engine.hold.on = true
    const cy = canvas()
    const w = world(cy)
    const laying = w.lay()
    w.drop('c', 777, 888)
    w.handle.flush()
    expect(w.sent).toHaveLength(1)
    expect(w.sent[0]!.positions).toEqual({ c: { x: 777, y: 888 } })
    // The layout lands afterwards: it leaves the dropped box and places the rest.
    engine.asked[0]!.resolve()
    await laying
    expect(cy.getElementById('c').position()).toEqual({ x: 777, y: 888 })
    w.drop('a', 5, 6)
    w.handle.flush()
    expect(Object.keys(w.sent[1]!.positions).sort()).toEqual(IDS)
    expect(w.sent[1]!.positions.c).toEqual({ x: 777, y: 888 })
    expect(w.sent[1]!.positions.a).toEqual({ x: 5, y: 6 })
    w.handle.dispose()
  })

  it('row 2: a refresh after a drop, with a fast layout, keeps the drop and the layout\'s other places', async () => {
    // Main: the layout\'s place for the dropped box, the drag lost.
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await w.lay()
    const laid = positionsOf(cy.nodes())
    w.drop('c', 777, 888)
    await w.lay()
    w.handle.flush()
    expect(w.sent[0]!.positions).toEqual({ ...laid, c: { x: 777, y: 888 } })
    w.handle.dispose()
  })

  it('row 3: a quick filter that hides everything, a refresh, then clearing it, saves every box where it was', async () => {
    // Main: all at (0,0), four of five lost.
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await w.lay()
    const laid = positionsOf(cy.nodes())
    w.drop('c', 777, 888)
    applyFilter(cy, null, 'zzz')
    w.state.quick = 'zzz'
    await w.lay()
    w.handle.flush()
    expect(w.sent[0]!.positions).toEqual({ ...laid, c: { x: 777, y: 888 } })
    // And a layout under the filter did not tell the record anything.
    expect(w.arrangements.pins('A')?.positions).toEqual({ ...laid, c: { x: 777, y: 888 } })
    w.handle.dispose()
  })

  it('row 7: a narrowed query or a flipped Responsibility setting places nothing, so the file keeps the whole view', async () => {
    // Main: only the boxes shown were saved, four of five lost.
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy)
    await w.lay()
    const laid = positionsOf(cy.nodes())
    // The picture is no longer the view's own, and a layout draws two boxes of it.
    w.state.picture = NOT_OWN
    engine.shift.x = 1000
    applyFilter(cy, ['a', 'b'], '')
    await w.lay()
    w.drop('a', 5, 6)
    w.handle.flush()
    expect(w.sent[0]!.positions).toEqual({ ...laid, a: { x: 5, y: 6 } })
    w.handle.dispose()
  })

  it('row 8: a drop before the new view\'s matches arrive goes to the view whose boxes are on screen', async () => {
    // Main: that picture\'s boxes under the new view\'s name.
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await w.lay()
    const laid = positionsOf(cy.nodes())
    // The person has opened B; its answer has not come, so A is still drawn.
    w.drop('a', 5, 6)
    w.handle.flush()
    expect(w.sent.map((payload) => payload.projectionId)).toEqual(['A'])
    expect(w.arrangements.pins('B')).toBeNull()
    expect(w.sent[0]!.positions).toEqual({ ...laid, a: { x: 5, y: 6 } })
    w.handle.dispose()
  })

  it('row 8: a first open with no picture at all records nothing, the one drop that cannot be kept', () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy, NO_PICTURE)
    w.drop('a', 5, 6)
    w.handle.flush()
    expect(w.sent).toEqual([])
    w.handle.dispose()
  })

  it('row 9: a layout that fails when a view opens leaves that view with its own drops, never the last view\'s places', async () => {
    // Main: the last view\'s positions under this view\'s name.
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy, A)
    await w.lay()
    w.drop('a', 5, 6)
    w.handle.flush()
    w.state.picture = B
    engine.hold.on = true
    const failing = w.lay()
    engine.asked[0]!.reject(new Error('worker died'))
    await expect(failing).rejects.toThrow('worker died')
    w.drop('b', 9, 9)
    w.handle.flush()
    expect(w.sent[1]!.projectionId).toBe('B')
    expect(w.sent[1]!.positions).toEqual({ b: { x: 9, y: 9 } })
    w.handle.dispose()
  })

  it('row 10: a layout that lands after the person switched views reports to the view it was started for', async () => {
    // #649, round 4. Main: the late layout's boxes written under the new view's name.
    const engine = gridEngine()
    engine.hold.on = true
    const cy = canvas()
    const w = world(cy, A)
    const late = w.lay() // started for A
    w.state.picture = B // the person moved on; B's answer has not drawn anything yet
    engine.asked[0]!.resolve()
    await late
    const placedForA = positionsOf(cy.nodes())
    // Nothing for B. A, when the person comes back to it, holds what the layout placed.
    w.drop('c', 777, 888) // recorded for B, the picture on screen
    w.handle.flush()
    expect(w.sent.map((payload) => payload.projectionId)).toEqual(['B'])
    expect(w.sent[0]!.positions).toEqual({ c: { x: 777, y: 888 } })
    w.state.picture = A
    w.drop('a', 5, 6)
    w.handle.flush()
    expect(w.sent[1]!.projectionId).toBe('A')
    // c was dropped in B's picture, so A's record has the layout's place for it.
    expect(w.sent[1]!.positions).toEqual({ ...placedForA, a: { x: 5, y: 6 } })
    w.handle.dispose()
  })

  it('row 10: when both answers come, the older view\'s lands in its own record and B\'s in B\'s', async () => {
    const engine = gridEngine()
    const cyA = canvas()
    const w = world(cyA, A)
    engine.hold.on = true
    const first = w.lay()
    engine.asked[0]!.resolve()
    await first
    w.drop('a', 1, 1)
    w.state.picture = B
    // The same canvas now draws B's picture; B has its own record.
    await (async () => {
      const second = w.lay()
      engine.asked[1]!.resolve()
      await second
    })()
    w.drop('b', 2, 2)
    w.handle.flush()
    expect(w.sent.map((payload) => payload.projectionId).sort()).toEqual(['A', 'B'])
    const forA = w.sent.find((payload) => payload.projectionId === 'A')!
    const forB = w.sent.find((payload) => payload.projectionId === 'B')!
    expect(forA.positions.a).toEqual({ x: 1, y: 1 })
    expect(forB.positions.b).toEqual({ x: 2, y: 2 })
    expect(forB.positions.a).not.toEqual({ x: 1, y: 1 })
    w.handle.dispose()
  })

  it('row 11 (#645): leave, return, drag again keeps the first drag and everything the layout placed', async () => {
    // Main: the first drag lost on the next save.
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy, A)
    await w.lay()
    w.drop('a', 5, 6)
    w.handle.flush()
    const first = w.sent[0]!
    // To B, and back to A. A\'s layout draws what A\'s record holds.
    w.state.picture = B
    await w.lay()
    w.state.picture = A
    engine.shift.x = 4000 // a layout that would put everything elsewhere
    await w.lay()
    expect(cy.getElementById('a').position()).toEqual({ x: 5, y: 6 })
    expect(positionsOf(cy.nodes())).toEqual(first.positions)
    w.drop('d', 70, 80)
    w.handle.flush()
    expect(w.sent[w.sent.length - 1]!.positions).toEqual({
      ...first.positions,
      d: { x: 70, y: 80 },
    })
    w.handle.dispose()
  })

  it('row 12: drop, change direction, drag, in a view that was never arranged: everything stays', async () => {
    // Main: everything re-laid.
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy, A)
    await w.lay()
    w.drop('a', 5, 6)
    w.handle.flush()
    const first = w.sent[0]!
    w.state.direction = 'left-right'
    engine.shift.x = 4000
    await w.lay()
    expect(positionsOf(cy.nodes())).toEqual(first.positions)
    w.drop('b', 9, 9)
    w.handle.flush()
    expect(w.sent[1]!.positions).toEqual({ ...first.positions, b: { x: 9, y: 9 } })
    w.handle.dispose()
  })

  it('row 13: a save the host refused is sent again with the next one, so the first drag is not missing', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy, A)
    await w.lay()
    w.drop('a', 5, 6)
    w.handle.flush() // never accepted
    w.drop('b', 9, 9)
    w.handle.flush()
    expect(w.sent[1]!.positions.a).toEqual({ x: 5, y: 6 })
    expect(w.sent[1]!.positions.b).toEqual({ x: 9, y: 9 })
    w.handle.dispose()
  })

  it('a refused drag stays on screen and goes out with the next save', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy, A)
    await w.lay()
    w.drop('a', 5, 6)
    expect(cy.getElementById('a').position()).toEqual({ x: 5, y: 6 })
    w.handle.cancelPending()
    w.drop('b', 9, 9)
    w.handle.flush()
    expect(w.sent[0]!.positions.a).toEqual({ x: 5, y: 6 })
    w.handle.dispose()
  })

  it('nothing can stick: the layout worker dies on a refresh and the next three drags still save', async () => {
    const engine = gridEngine()
    engine.hold.on = true
    const cy = canvas()
    const w = world(cy, A)
    const dying = w.lay()
    engine.asked[0]!.reject(new Error('worker died'))
    await expect(dying).rejects.toThrow('worker died')
    for (const [id, x] of [['a', 1], ['b', 2], ['c', 3]] as const) {
      w.drop(id, x, x)
      w.handle.flush()
    }
    expect(w.sent).toHaveLength(3)
    expect(w.sent[2]!.positions).toEqual({
      a: { x: 1, y: 1 },
      b: { x: 2, y: 2 },
      c: { x: 3, y: 3 },
    })
    w.handle.dispose()
  })

  it('nothing can stick: a model that stops compiling, another view visited, back, and two drags both save', async () => {
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy, A)
    await w.lay()
    // The model stops compiling: no frame comes, the canvas keeps what it has.
    // The person visits B (whose layout never finishes) and returns.
    engine.hold.on = true
    w.state.picture = B
    void w.lay()
    w.state.picture = A
    engine.hold.on = false
    w.drop('a', 5, 6)
    w.handle.flush()
    w.drop('b', 9, 9)
    w.handle.flush()
    expect(w.sent).toHaveLength(2)
    expect(w.sent[1]!.positions.a).toEqual({ x: 5, y: 6 })
    expect(w.sent[1]!.positions.b).toEqual({ x: 9, y: 9 })
    w.handle.dispose()
  })

  it('a layout never moves a pinned box, even when the layout started before the drop (rule 4)', async () => {
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy, A)
    await w.lay()
    const laid = positionsOf(cy.nodes())
    engine.hold.on = true
    engine.shift.x = 4000
    const laying = w.lay() // asked before the drop
    w.drop('c', 777, 888)
    engine.asked[0]!.resolve()
    await laying
    expect(positionsOf(cy.nodes())).toEqual({ ...laid, c: { x: 777, y: 888 } })
    w.handle.dispose()
  })

  it('Layout and Direction no longer move a view that has been dragged, until Discard (visible change)', async () => {
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy, A)
    await w.lay()
    w.drop('c', 777, 888)
    const held = positionsOf(cy.nodes())
    engine.shift.x = 4000
    w.state.direction = 'left-right'
    await w.lay()
    expect(positionsOf(cy.nodes())).toEqual(held)
    // Discard empties the record; the layout that follows is free.
    w.arrangements.discard('A')
    await w.lay()
    expect(positionsOf(cy.nodes())).not.toEqual(held)
    w.handle.dispose()
  })

  it('a host that refreshes after every accepted save changes nothing and is sent nothing again (condition 2)', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await w.lay()
    w.drop('c', 777, 888)
    w.handle.flush()
    expect(w.sent).toHaveLength(1)
    const sent = w.sent[0]!
    const pins = JSON.stringify(w.arrangements.pins('A'))
    const places = JSON.stringify(positionsOf(cy.nodes()))
    // The model frame comes back carrying what was sent, as the host wrote it.
    w.arrangements.hosted(
      'A',
      { positions: sent.positions, routes: sent.routes, folds: { folded: sent.folded ?? [], unfolded: sent.unfolded ?? [] } },
      () => false,
    )
    w.handle.flush()
    expect(JSON.stringify(w.arrangements.pins('A'))).toBe(pins)
    expect(JSON.stringify(positionsOf(cy.nodes()))).toBe(places)
    expect(w.sent).toHaveLength(1)
    w.handle.dispose()
  })

  it('a copy from the host that says something else wins, except a drop not yet saved (condition 2)', async () => {
    // Another tab or an edited file moved `d`; this editor has dropped `c` since its last save.
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await w.lay()
    w.drop('a', 1, 2)
    w.handle.flush()
    w.drop('c', 777, 888)
    w.arrangements.hosted(
      'A',
      { positions: { ...w.sent[0]!.positions, d: { x: 999, y: 999 } }, routes: undefined, folds: undefined },
      () => false,
    )
    w.handle.flush()
    const last = w.sent[w.sent.length - 1]!
    expect(last.positions.d).toEqual({ x: 999, y: 999 })
    expect(last.positions.c).toEqual({ x: 777, y: 888 })
    expect(last.positions.a).toEqual({ x: 1, y: 2 })
    w.handle.dispose()
  })

  it('Discard sends nothing, forgets the queued save, and the host repeating the old content does not bring the layout back (condition 3)', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await w.lay()
    w.drop('c', 777, 888)
    w.handle.flush()
    const old = w.sent[0]!
    w.drop('b', 31, 32)
    // Discard: what the editor does for the view on screen.
    w.arrangements.discard('A')
    w.handle.forget('A')
    expect(w.sent).toHaveLength(1)
    w.handle.flush()
    expect(w.sent).toHaveLength(1)
    expect(w.arrangements.pins('A')).toBeNull()
    // The host repeats what it had been sent: it is the copy already known.
    w.arrangements.hosted(
      'A',
      { positions: old.positions, routes: old.routes, folds: { folded: old.folded ?? [], unfolded: old.unfolded ?? [] } },
      () => false,
    )
    expect(w.arrangements.pins('A')).toBeNull()
    // Genuinely new content is taken.
    w.arrangements.hosted(
      'A',
      { positions: { ...old.positions, e: { x: 5, y: 5 } }, routes: undefined, folds: undefined },
      () => false,
    )
    expect(w.arrangements.pins('A')?.positions.e).toEqual({ x: 5, y: 5 })
    w.handle.dispose()
  })

  it('a drop before any layout landed saves that box alone, and the layout that lands next pins the whole view around it', async () => {
    const engine = gridEngine()
    engine.hold.on = true
    const cy = canvas()
    const w = world(cy)
    const laying = w.lay()
    w.drop('c', 777, 888)
    w.handle.flush()
    // The file between the two holds the dropped box and nothing else.
    expect(w.sent[0]!.positions).toEqual({ c: { x: 777, y: 888 } })
    engine.asked[0]!.resolve()
    await laying
    expect(Object.keys(w.arrangements.pins('A')!.positions).sort()).toEqual(IDS)
    expect(w.arrangements.pins('A')!.positions.c).toEqual({ x: 777, y: 888 })
    // From then a layout that wants everything elsewhere moves nothing.
    engine.hold.on = false
    engine.shift.x = 5000
    const before = JSON.stringify(positionsOf(cy.nodes()))
    await w.lay()
    expect(JSON.stringify(positionsOf(cy.nodes()))).toBe(before)
    w.handle.dispose()
  })

  it('a read-only editor records no drops and writes nothing (rule 8)', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy, A)
    w.state.keepsDrops = false
    await w.lay()
    w.drop('a', 5, 6)
    w.handle.flush()
    expect(w.sent).toEqual([])
    expect(w.arrangements.pins('A')).toBeNull()
    expect(cy.getElementById('a').position()).toEqual({ x: 5, y: 6 })
    w.handle.dispose()
  })

  it('a layout under a quick filter reports nothing, so a filtered layout cannot shrink the record', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy, A)
    applyFilter(cy, null, 'al')
    w.state.quick = 'al'
    await w.lay() // draws two boxes of five
    expect(cy.nodes(':visible').map((node) => node.id()).sort()).toEqual(['a', 'b'])
    expect(w.arrangements.pins('A')).toBeNull()
    w.drop('a', 5, 6)
    w.handle.flush()
    // Only what was said: the drop. Not `b`, which the filtered layout drew and
    // nobody has pinned, and not `c` to `e`, which it never drew.
    expect(w.sent[0]!.positions).toEqual({ a: { x: 5, y: 6 } })
    w.handle.dispose()
  })
})

describe('a folded box through the canvas (rows 4, 5 and the writing half of 6)', () => {
  // `fb` folds `m1` and `m2`. The canvas starts unfolded and laid out, then the
  // fold removes the parts and marks the box, as the fold effect does.
  const fold = (cy: cytoscape.Core) => {
    cy.remove(cy.getElementById('m1'))
    cy.remove(cy.getElementById('m2'))
    cy.getElementById('fb').addClass('folded').data('insideIds', ['m1', 'm2'])
  }
  const open = () =>
    cytoscape({
      styleEnabled: true,
      layout: { name: 'null' },
      style: [{ selector: 'node', style: { width: 10, height: 10 } }],
      elements: [
        { group: 'nodes' as const, data: { id: 'fb', label: 'fb', insideIds: [] } },
        { group: 'nodes' as const, data: { id: 'm1', label: 'm1' } },
        { group: 'nodes' as const, data: { id: 'm2', label: 'm2' } },
        { group: 'nodes' as const, data: { id: 'z', label: 'z' } },
      ],
    })
  const ORDER = ['fb', 'm1', 'm2', 'z']

  it('row 4: a fold right after a drop, with the layout slow, leaves the parts where they were', async () => {
    // Main: junk for the parts, two of six lost.
    const engine = gridEngine()
    const cy = open()
    const w = world(cy, A, ORDER)
    await w.lay()
    const laid = positionsOf(cy.nodes())
    w.drop('z', 700, 700)
    engine.hold.on = true
    fold(cy)
    const laying = w.lay()
    w.handle.flush()
    expect(w.sent[0]!.positions.m1).toEqual(laid.m1)
    expect(w.sent[0]!.positions.m2).toEqual(laid.m2)
    expect(w.sent[0]!.positions.z).toEqual({ x: 700, y: 700 })
    engine.asked[0]!.resolve()
    await laying
    w.handle.dispose()
  })

  it('row 5: dragging a folded box carries its parts, so they are not on one point', async () => {
    // Main: parts on one point, one of five.
    gridEngine()
    const cy = open()
    const w = world(cy, A, ORDER)
    await w.lay()
    const laid = positionsOf(cy.nodes())
    fold(cy)
    await w.lay()
    const placed = { ...cy.getElementById('fb').position() }
    w.drop('fb', placed.x + 50, placed.y + 70)
    w.handle.flush()
    const saved = w.sent[0]!.positions
    // The folded box was pinned where the unfolded layout put it, and it moved by the drop.
    expect(saved.fb).toEqual({ x: placed.x + 50, y: placed.y + 70 })
    const was = laid.fb!
    const dx = saved.fb!.x - was.x
    const dy = saved.fb!.y - was.y
    expect(saved.m1).toEqual({ x: laid.m1!.x + dx, y: laid.m1!.y + dy })
    expect(saved.m2).toEqual({ x: laid.m2!.x + dx, y: laid.m2!.y + dy })
    expect(new Set(['fb', 'm1', 'm2'].map((id) => JSON.stringify(saved[id]))).size).toBe(3)
    w.handle.dispose()
  })

  // Slice 3 (#646): when the person's unsaved fold change stands over a host
  // copy, the copy's POSITIONS are still taken and their folds are drawn over
  // them. No part may land on one point, and no pinned box moves.
  const hostCopy = (folds: { folded: string[]; unfolded: string[] } | undefined) => ({
    positions: {
      fb: { x: 200, y: 200 },
      m1: { x: 150, y: 210 },
      m2: { x: 250, y: 190 },
      z: { x: 700, y: 700 },
    },
    routes: undefined,
    folds,
  })

  it('host saved it folded, the person has it open: the parts are drawn where the host put them, apart', async () => {
    gridEngine()
    const cy = open()
    const w = world(cy, A, ORDER)
    w.arrangements.hosted('A', hostCopy({ folded: ['fb'], unfolded: [] }), () => false)
    await w.lay()
    const got = positionsOf(cy.nodes())
    expect(got.m1).toEqual({ x: 150, y: 210 })
    expect(got.m2).toEqual({ x: 250, y: 190 })
    expect(got.fb).toEqual({ x: 200, y: 200 })
    expect(new Set(['fb', 'm1', 'm2', 'z'].map((id) => JSON.stringify(got[id]))).size).toBe(4)
    w.handle.dispose()
  })

  it('host saved it open, the person has it folded: the parts keep the host\'s places for when they open it', async () => {
    gridEngine()
    const cy = open()
    fold(cy)
    const w = world(cy, A, ORDER)
    w.arrangements.hosted('A', hostCopy(undefined), () => false)
    await w.lay()
    const got = positionsOf(cy.nodes())
    expect(got.fb).toEqual({ x: 200, y: 200 })
    const kept = w.arrangements.pins('A')!.positions
    expect(kept.m1).toEqual({ x: 150, y: 210 })
    expect(kept.m2).toEqual({ x: 250, y: 190 })
    // A save from here names them where the host had them, not on one point.
    w.drop('z', 701, 701)
    w.handle.flush()
    const saved = w.sent[0]!.positions
    expect(saved.m1).toEqual({ x: 150, y: 210 })
    expect(saved.m2).toEqual({ x: 250, y: 190 })
    w.handle.dispose()
  })

  it('rule 6: a box folded from the first layout never gets a made-up entry for its parts', async () => {
    gridEngine()
    const cy = open()
    fold(cy)
    const w = world(cy, A, ORDER)
    await w.lay()
    w.drop('z', 700, 700)
    w.handle.flush()
    expect(w.sent[0]!.positions).not.toHaveProperty('m1')
    expect(w.sent[0]!.positions).not.toHaveProperty('m2')
  })
})

// B1 of the review of #657: a container that only an assignment nests is a box
// whichever view is open, so a saved layout of the view that nests it is not
// taken for a pile of two leaves on one point.
describe('the damage rule knows a box under any nesting (B1)', () => {
  const node = (id: string, coreKindLabel: string): CanvasNode =>
    ({
      id, localId: id, document: 'main.yaml', kind: `acme/p@1.0#${id}`, kindLabel: id,
      coreKindLabel, portKinds: [], layer: null, aspect: null, name: id, description: null,
      aka: [], status: null, owner: null, attestations: [], references: [],
    }) as unknown as CanvasNode
  const edge = (id: string, kind: string, from: string, to: string): CanvasEdge =>
    ({
      id, localId: id, document: 'main.yaml', kind: `yarramate/core@0.1#${kind}`, kindLabel: kind,
      coreKindLabel: kind, portKinds: [], from, to, name: null, description: null, mode: null,
      content: null, status: null, references: [],
    }) as unknown as CanvasEdge
  // x5 holds fn1 by assignment only; k holds p by composition only; q is a leaf.
  const graph = {
    nodes: [
      node('x5', 'applicationComponent'),
      node('fn1', 'applicationFunction'),
      node('k', 'applicationComponent'),
      node('p', 'applicationComponent'),
      node('q', 'applicationComponent'),
    ],
    edges: [edge('e1', 'assignment', 'x5', 'fn1'), edge('e2', 'composition', 'k', 'p')],
  } as unknown as CanvasGraph
  const boxes = containersUnderAnyNesting(graph, new Map(), {})
  const saved = { x5: { x: 997, y: 62 }, fn1: { x: 997, y: 62 }, k: { x: 5, y: 5 }, p: { x: 5, y: 5 }, q: { x: 400, y: 400 } }

  it('names the container of an assignment-only nesting, which the default nesting does not draw', () => {
    const drawnByDefault = new Set(
      graphToElements(graph, ['composition'], new Map(), { folded: new Set() }).flatMap((e) =>
        typeof e.data.parent === 'string' ? [e.data.parent] : [],
      ),
    )
    expect(drawnByDefault.has('x5')).toBe(false)
    expect([...boxes].sort()).toEqual(['k', 'x5'])
  })

  it('keeps the entries of an assignment-only container and its one part, however the open view nests', () => {
    // The reviewer's sequence: the layouts reach `hosted` while the open view
    // still nests by composition (or is another view altogether).
    const arrangements = createArrangements()
    arrangements.hosted('assign', { positions: saved, routes: undefined, folds: undefined }, (id) => boxes.has(id))
    expect(arrangements.pins('assign')?.positions).toEqual(saved)
    // Switching to the view that nests it changes nothing: the record is the same.
    arrangements.hosted('assign', { positions: saved, routes: undefined, folds: undefined }, (id) => boxes.has(id))
    expect(arrangements.pins('assign')?.positions.fn1).toEqual({ x: 997, y: 62 })
  })

  it('still catches two leaves on one point', () => {
    const arrangements = createArrangements()
    arrangements.hosted(
      'v',
      { positions: { q: { x: 1, y: 1 }, p: { x: 1, y: 1 }, z: { x: 9, y: 9 } }, routes: undefined, folds: undefined },
      (id) => boxes.has(id),
    )
    expect(arrangements.pins('v')?.positions).toEqual({ z: { x: 9, y: 9 } })
  })

  it('names the instance of a pattern that holds members, from the memberships (and not without them)', () => {
    const slotted = {
      nodes: [node('inst', 'applicationComponent'), node('m', 'applicationComponent'), node('q', 'applicationComponent')],
      edges: [],
    } as unknown as CanvasGraph
    const memberships = [{ member: 'm', slot: 's', instance: 'inst' }]
    expect([...containersUnderAnyNesting(slotted, new Map(), {})]).toEqual([])
    expect([...containersUnderAnyNesting(slotted, new Map(), { memberships })]).toEqual(['inst'])
  })

  it('names a container that a part lost to another nesting kind when both are asked for', () => {
    // fn1 sits in x5 by assignment and in k by composition: asked for together
    // it nests under k alone, but x5 is still a container of the view that asks
    // for assignment alone.
    const both = {
      nodes: [node('x5', 'applicationComponent'), node('k', 'applicationComponent'), node('fn1', 'applicationFunction')],
      edges: [edge('e1', 'assignment', 'x5', 'fn1'), edge('e2', 'composition', 'k', 'fn1')],
    } as unknown as CanvasGraph
    expect([...containersUnderAnyNesting(both, new Map(), {})].sort()).toEqual(['k', 'x5'])
  })
})

// Review of #657, should-fix 3: lines that no test held.
describe('what the canvas hands the record', () => {
  const nested = () =>
    cytoscape({
      styleEnabled: true,
      layout: { name: 'null' },
      style: [{ selector: 'node', style: { width: 10, height: 10 } }],
      elements: [
        { group: 'nodes' as const, data: { id: 'g', label: 'g' } },
        { group: 'nodes' as const, data: { id: 'k', label: 'k', parent: 'g' } },
        { group: 'nodes' as const, data: { id: 'p1', label: 'p1', parent: 'k' } },
        { group: 'nodes' as const, data: { id: 'p2', label: 'p2', parent: 'k' } },
        { group: 'nodes' as const, data: { id: 'q', label: 'q' } },
      ],
    })
  const ORDER = ['g', 'k', 'p1', 'p2', 'q']

  it('a drop records the box, its container and its parts where the drop left them', async () => {
    gridEngine()
    const cy = nested()
    const w = world(cy, A, ORDER)
    await w.lay()
    const before = positionsOf(cy.nodes())
    const k = cy.getElementById('k').position()
    w.drop('k', k.x + 40, k.y + 60)
    w.handle.flush()
    const saved = w.sent[0]!.positions
    // The parts moved with the container, and the record says where they are now.
    for (const id of ['p1', 'p2']) {
      expect(saved[id]).toEqual(cy.getElementById(id).position())
      expect(saved[id]).not.toEqual(before[id])
    }
    expect(saved.g).toEqual(cy.getElementById('g').position())
    w.handle.dispose()
  })

  it('a part dropped moves its container\'s derived centre, and the record has the new centre', async () => {
    gridEngine()
    const cy = nested()
    const w = world(cy, A, ORDER)
    await w.lay()
    const p1 = cy.getElementById('p1').position()
    w.drop('p1', p1.x + 200, p1.y + 200)
    w.handle.flush()
    const saved = w.sent[0]!.positions
    expect(saved.k).toEqual(cy.getElementById('k').position())
    expect(saved.g).toEqual(cy.getElementById('g').position())
    w.handle.dispose()
  })

  it('what the view draws is read when the ticket is taken, not when the layout lands', async () => {
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy)
    // The host's copy holds a box the view no longer draws.
    w.arrangements.hosted(
      'A',
      { positions: { ...Object.fromEntries(IDS.map((id, i) => [id, { x: i, y: i * 2 }])), gone: { x: 9, y: 9 } }, routes: undefined, folds: undefined },
      () => false,
    )
    cy.scratch('_viewNodeIds', new Set(IDS))
    engine.hold.on = true
    const laying = w.lay()
    // The view changes under the layout, before it lands: `gone` is drawn again.
    cy.scratch('_viewNodeIds', new Set([...IDS, 'gone']))
    engine.asked[0]!.resolve()
    await laying
    expect(w.arrangements.pins('A')!.positions.gone).toBeUndefined()
    w.handle.dispose()
  })
})

// `MountedEditor.saveLayout()` (#642): the same send a drop's save goes
// through, from the record, with no question asked of the canvas. `ask` is
// what the shell's callback does: a payload from the record, or nothing sent.
describe('saveLayout through the record (#642)', () => {
  const asking = (w: ReturnType<typeof world>, order: readonly string[] = IDS) => {
    const calls: VisualLayoutSavePayload[] = []
    const behaviour = { throws: false, refuses: false, connected: true }
    const send = (view: string): boolean => {
      // The shell's send builds the payload (which marks the record sent and
      // clears the unsent drops) before the host is handed the frame; a host
      // that then throws or goes nowhere is the case a `false` must undo.
      if (behaviour.throws || behaviour.refuses) {
        layoutPayload(w.arrangements, view, order, { folded: [], unfolded: [] })
        if (behaviour.throws) throw new Error('the host went away')
        return false
      }
      const payload = layoutPayload(w.arrangements, view, order, { folded: [], unfolded: [] })
      if (payload === null) return false
      calls.push(payload)
      return true
    }
    const ask = () =>
      saveRecordNow(w.arrangements, w.state.picture, w.state.keepsDrops, behaviour.connected, w.handle, send)
    return { calls, behaviour, ask }
  }

  it('a view nobody dragged on is saved as its layout drew it, and is then pinned whole', async () => {
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    await w.lay()
    const laid = positionsOf(cy.nodes())
    expect(s.ask()).toBe(true)
    expect(s.calls).toHaveLength(1)
    expect(s.calls[0]!.projectionId).toBe('A')
    expect(s.calls[0]!.positions).toEqual(laid)
    // Pinned: a layout that wants everything elsewhere moves nothing.
    engine.shift.x = 500
    await w.lay()
    expect(positionsOf(cy.nodes())).toEqual(laid)
    expect(w.arrangements.pins('A')?.positions).toEqual(laid)
    w.handle.dispose()
  })

  it('false while the first layout is still running: nothing is sent and nothing pinned', async () => {
    const engine = gridEngine()
    engine.hold.on = true
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    const laying = w.lay()
    expect(s.ask()).toBe(false)
    expect(s.calls).toHaveLength(0)
    expect(w.arrangements.pins('A')).toBeNull()
    engine.asked[0]!.resolve()
    await laying
    // The record answers by its own state: now there is a layout to save.
    expect(s.ask()).toBe(true)
    expect(s.calls).toHaveLength(1)
    w.handle.dispose()
  })

  it('false with no view\'s picture on screen and in a read-only editor, and writes nothing', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    await w.lay()
    w.state.picture = NO_PICTURE
    expect(s.ask()).toBe(false)
    w.state.picture = A
    w.state.keepsDrops = false
    expect(s.ask()).toBe(false)
    expect(s.calls).toHaveLength(0)
    expect(w.arrangements.pins('A')).toBeNull()
    w.handle.dispose()
  })

  it('an edited query saves the record: the whole view reaches the file, never the narrowed picture', async () => {
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    await w.lay()
    const laid = positionsOf(cy.nodes())
    w.state.picture = NOT_OWN
    engine.shift.x = 1000
    applyFilter(cy, ['a', 'b'], '')
    await w.lay()
    expect(s.ask()).toBe(true)
    expect(s.calls[0]!.positions).toEqual(laid)
    expect(Object.keys(s.calls[0]!.positions).sort()).toEqual(IDS)
    w.handle.dispose()
  })

  // #662: the query was edited before the view's first layout landed, so no
  // layout over the view's own picture had finished. Putting the query back
  // draws the view's own picture again, and the layout over it counts, without
  // the view being opened again. The picture is the reducer's, from the answer
  // the query panel got (`editor`), so the test fails where `pictureOf` does
  // not call that answer the view's own.
  describe('a query edited before the first layout, then put back (#662)', () => {
    const OWN: ProjectionQuery = { layers: ['application'] }
    const NARROWED: ProjectionQuery = { layers: ['application'], kinds: ['node'] }
    const open: VisualAppState = {
      ...initialVisualAppState,
      activeView: 'A',
      views: [
        {
          id: 'A',
          title: 'A',
          description: '',
          query: OWN,
          presentation: { title: 'A', description: '' },
          path: '.yarramate/projections/A.yaml',
          subjectCount: 5,
        },
      ],
    }
    /** The picture the canvas is handed when the query panel's answer lands. */
    const pictureAfter = (query: ProjectionQuery, showResponsibility = false): Picture =>
      visualAppReducer(open, {
        type: 'filter.applied',
        query,
        matchedIds: [],
        excluded: [],
        source: 'editor',
        showResponsibility,
        askedFor: 'A',
      }).activeFilter!.picture

    it('saves once the layout over the query put back has landed, with every box', async () => {
      gridEngine()
      const cy = canvas()
      const w = world(cy, pictureAfter(NARROWED))
      const s = asking(w)
      // The edit landed first: the only layout so far is over the narrowed query.
      applyFilter(cy, ['a', 'b'], '')
      await w.lay()
      expect(s.ask()).toBe(false)
      // Direction changes nothing: the picture is still not the view's own.
      w.state.direction = 'left-right'
      await w.lay()
      expect(s.ask()).toBe(false)
      // What was added is removed: the query equals the view's own.
      w.state.picture = pictureAfter(OWN)
      applyFilter(cy, null, '')
      await w.lay()
      expect(s.ask()).toBe(true)
      expect(Object.keys(s.calls[0]!.positions).sort()).toEqual(IDS)
      expect(s.calls[0]!.positions).toEqual(positionsOf(cy.nodes()))
      w.handle.dispose()
    })

    it('and after Discard, the layout Discard asks for counts too', async () => {
      gridEngine()
      const cy = canvas()
      const w = world(cy, pictureAfter(OWN))
      const s = asking(w)
      await w.lay()
      expect(s.ask()).toBe(true)
      w.arrangements.discard('A')
      expect(s.ask()).toBe(false)
      await w.lay()
      expect(s.ask()).toBe(true)
      w.handle.dispose()
    })

    it('a query still edited, or put back under another Responsibility setting, is not the view\'s own', async () => {
      gridEngine()
      const cy = canvas()
      const w = world(cy, pictureAfter(NARROWED))
      const s = asking(w)
      await w.lay()
      expect(s.ask()).toBe(false)
      w.state.picture = pictureAfter(OWN, true)
      await w.lay()
      expect(s.ask()).toBe(false)
      expect(w.arrangements.pins('A')).toBeNull()
      w.handle.dispose()
    })
  })

  it('a quick filter on saves every box where it was', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    await w.lay()
    const laid = positionsOf(cy.nodes())
    applyFilter(cy, null, 'al')
    w.state.quick = 'al'
    await w.lay()
    expect(s.ask()).toBe(true)
    expect(s.calls[0]!.positions).toEqual(laid)
    w.handle.dispose()
  })

  it('a view dropped on before any layout landed: false, and the drop\'s own save still goes out on its timer', async () => {
    vi.useFakeTimers()
    try {
      const engine = gridEngine()
      engine.hold.on = true
      const cy = canvas()
      const w = world(cy)
      const s = asking(w)
      void w.lay()
      w.drop('c', 777, 888)
      expect(s.ask()).toBe(false)
      expect(s.calls).toHaveLength(0)
      vi.advanceTimersByTime(600)
      // The timer's own save, untouched by the refused call.
      expect(w.sent).toHaveLength(1)
      expect(w.sent[0]!.positions).toEqual({ c: { x: 777, y: 888 } })
      w.handle.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a drag save still waiting is sent by the call, and the timer does not send it again', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await w.lay()
    vi.useFakeTimers()
    try {
      const s = asking(w)
      w.drop('a', 5, 6)
      expect(s.ask()).toBe(true)
      expect(s.calls).toHaveLength(1)
      expect(s.calls[0]!.positions.a).toEqual({ x: 5, y: 6 })
      vi.advanceTimersByTime(600)
      expect(w.sent).toHaveLength(0)
      // A drop made after the call queues as ever.
      w.drop('b', 7, 8)
      vi.advanceTimersByTime(600)
      expect(w.sent).toHaveLength(1)
      expect(w.sent[0]!.positions.b).toEqual({ x: 7, y: 8 })
      w.handle.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a send that throws or goes nowhere does not lose the drag save waiting behind it', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await w.lay()
    vi.useFakeTimers()
    // Under node there is no `reportError`, so the failure goes to the console.
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const s = asking(w)
      w.drop('a', 5, 6)
      s.behaviour.throws = true
      expect(s.ask()).toBe(false)
      expect(reported).toHaveBeenCalledOnce()
      s.behaviour.throws = false
      s.behaviour.refuses = true
      expect(s.ask()).toBe(false)
      vi.advanceTimersByTime(600)
      // The queued drop went out on its timer, where it would have anyway.
      expect(w.sent).toHaveLength(1)
      expect(w.sent[0]!.positions.a).toEqual({ x: 5, y: 6 })
      w.handle.dispose()
    } finally {
      reported.mockRestore()
      vi.useRealTimers()
    }
  })

  it('two calls in a row send twice, and the host showing the save back changes nothing', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    await w.lay()
    const laid = positionsOf(cy.nodes())
    expect(s.ask()).toBe(true)
    expect(s.ask()).toBe(true)
    expect(s.calls).toHaveLength(2)
    expect(s.calls[1]).toEqual(s.calls[0])
    // `saveLayout()` then `refresh()` at once: the host reads its copy back,
    // as many times as it likes, in any order, and the record stays as saved.
    for (const copy of [s.calls[0]!, s.calls[1]!, s.calls[0]!]) {
      expect(
        w.arrangements.hosted(
          'A',
          { positions: copy.positions, routes: copy.routes, folds: { folded: copy.folded ?? [], unfolded: copy.unfolded ?? [] } },
          () => false,
        ),
      ).toBe(false)
    }
    expect(w.arrangements.pins('A')?.positions).toEqual(laid)
    w.handle.dispose()
  })

  it('after Discard: false until the relayout lands, then true, and the save re-arms the layout', async () => {
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    await w.lay()
    expect(s.ask()).toBe(true)
    w.arrangements.discard('A')
    w.handle.forget('A')
    engine.hold.on = true
    const laying = w.lay()
    expect(s.ask()).toBe(false)
    engine.shift.x = 40
    engine.asked[0]!.resolve()
    await laying
    expect(s.ask()).toBe(true)
    expect(s.calls).toHaveLength(2)
    expect(s.calls[1]!.positions.a).toEqual({ x: 140, y: 140 })
    expect(w.arrangements.pins('A')).not.toBeNull()
    w.handle.dispose()
  })

  it('a record that holds only part of the view is saved whole', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    w.arrangements.hosted('A', { positions: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }, routes: undefined, folds: undefined }, () => false)
    await w.lay()
    expect(s.ask()).toBe(true)
    expect(Object.keys(s.calls[0]!.positions).sort()).toEqual(IDS)
    expect(s.calls[0]!.positions.a).toEqual({ x: 1, y: 2 })
    expect(Object.keys(w.arrangements.pins('A')!.positions).sort()).toEqual(IDS)
    w.handle.dispose()
  })

  it('with the host connection down it answers false and changes nothing: the unsent drop, the queued save and the pins are intact; after reconnecting one write holds the drop', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    await w.lay()
    vi.useFakeTimers()
    try {
      // A host copy is on screen: the view is pinned by the file, and the person drops a box.
      const file = positionsOf(cy.nodes())
      w.arrangements.hosted('A', { positions: file, routes: undefined, folds: undefined }, () => false)
      w.drop('a', 5, 6)
      s.behaviour.connected = false
      expect(s.ask()).toBe(false)
      expect(s.calls).toHaveLength(0)
      // Intact: the record still says the drop is not in any file, so a host copy
      // that differs cannot take it away.
      expect(
        w.arrangements.hosted('A', { positions: { ...file, a: { x: 1, y: 1 }, b: { x: 2, y: 2 } }, routes: undefined, folds: undefined }, () => false),
      ).toBe(true)
      expect(w.arrangements.pins('A')?.positions.a).toEqual({ x: 5, y: 6 })
      expect(w.arrangements.pins('A')?.positions.b).toEqual({ x: 2, y: 2 })
      // Reconnected: one write, holding the drop; the drag save waiting behind it is the same one.
      s.behaviour.connected = true
      expect(s.ask()).toBe(true)
      expect(s.calls).toHaveLength(1)
      expect(s.calls[0]!.positions.a).toEqual({ x: 5, y: 6 })
      vi.advanceTimersByTime(600)
      expect(w.sent).toHaveLength(0)
      w.handle.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('with the connection down a view nobody arranged is not newly pinned, and the drag save still goes out on its timer', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    await w.lay()
    s.behaviour.connected = false
    expect(s.ask()).toBe(false)
    expect(w.arrangements.pins('A')).toBeNull()
    vi.useFakeTimers()
    try {
      w.drop('b', 7, 8)
      expect(s.ask()).toBe(false)
      vi.advanceTimersByTime(600)
      expect(w.sent).toHaveLength(1)
      expect(w.sent[0]!.positions.b).toEqual({ x: 7, y: 8 })
      w.handle.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  for (const [how, set] of [
    ['throws', (b: { throws: boolean; refuses: boolean }) => { b.throws = true }],
    ['answers not sent', (b: { throws: boolean; refuses: boolean }) => { b.refuses = true }],
  ] as const) {
    it(`a send that ${how} leaves a never-arranged view unpinned, and a later layout still moves its boxes`, async () => {
      const engine = gridEngine()
      const cy = canvas()
      const w = world(cy)
      const s = asking(w)
      const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        await w.lay()
        const laid = positionsOf(cy.nodes())
        set(s.behaviour)
        expect(s.ask()).toBe(false)
        expect(w.arrangements.pins('A')).toBeNull()
        engine.shift.x = 500
        await w.lay()
        expect(positionsOf(cy.nodes())).not.toEqual(laid)
        expect(positionsOf(cy.nodes()).a).toEqual({ x: 600, y: 600 })
      } finally {
        reported.mockRestore()
        w.handle.dispose()
      }
    })

    it(`a send that ${how} with a drop waiting: a differing host copy does not take the drop, and the timer's save holds it`, async () => {
      gridEngine()
      const cy = canvas()
      const w = world(cy)
      const s = asking(w)
      await w.lay()
      vi.useFakeTimers()
      const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        const file = positionsOf(cy.nodes())
        w.arrangements.hosted('A', { positions: file, routes: undefined, folds: undefined }, () => false)
        w.drop('a', 5, 6)
        set(s.behaviour)
        expect(s.ask()).toBe(false)
        // Another writer's copy arrives before the timer.
        expect(
          w.arrangements.hosted('A', { positions: { ...file, a: { x: 1, y: 1 }, b: { x: 2, y: 2 } }, routes: undefined, folds: undefined }, () => false),
        ).toBe(true)
        expect(w.arrangements.pins('A')?.positions.a).toEqual({ x: 5, y: 6 })
        vi.advanceTimersByTime(600)
        expect(w.sent).toHaveLength(1)
        expect(w.sent[0]!.positions.a).toEqual({ x: 5, y: 6 })
        expect(w.sent[0]!.positions.b).toEqual({ x: 2, y: 2 })
      } finally {
        reported.mockRestore()
        vi.useRealTimers()
        w.handle.dispose()
      }
    })
  }

  it('a file naming only some boxes, called before the first layout lands: false, nothing sent, nothing changed; after it lands every box is written and pinned', async () => {
    const engine = gridEngine()
    engine.hold.on = true
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    w.arrangements.hosted('A', { positions: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }, routes: undefined, folds: undefined }, () => false)
    const before = w.arrangements.snapshot('A')
    const laying = w.lay()
    expect(s.ask()).toBe(false)
    expect(s.calls).toHaveLength(0)
    expect(w.arrangements.snapshot('A')).toEqual(before)
    expect(Object.keys(w.arrangements.pins('A')!.positions).sort()).toEqual(['a', 'b'])
    engine.asked[0]!.resolve()
    await laying
    expect(s.ask()).toBe(true)
    expect(Object.keys(s.calls[0]!.positions).sort()).toEqual(IDS)
    expect(s.calls[0]!.positions.a).toEqual({ x: 1, y: 2 })
    expect(Object.keys(w.arrangements.pins('A')!.positions).sort()).toEqual(IDS)
    w.handle.dispose()
  })

  it('a reopened view whose every box is pinned answers true once its layout has landed (the layout still reports)', async () => {
    const engine = gridEngine()
    engine.hold.on = true
    const cy = canvas()
    const w = world(cy)
    const s = asking(w)
    const everything = Object.fromEntries(IDS.map((id, i) => [id, { x: i, y: i * 2 }]))
    w.arrangements.hosted('A', { positions: everything, routes: undefined, folds: undefined }, () => false)
    const laying = w.lay()
    expect(s.ask()).toBe(false)
    engine.asked[0]!.resolve()
    await laying
    expect(s.ask()).toBe(true)
    expect(s.calls[0]!.positions).toEqual(everything)
    w.handle.dispose()
  })
})

// #668: a view that leaves the list takes its record and its queued save with
// it, so a later view with the same id starts clean and the host is never sent
// a save it can only refuse. Run through the same record and drag-save handle
// the canvas holds.
describe('a view that leaves the list is forgotten (#668)', () => {
  const both = new Set(['A', 'B'])

  it('an unsent drop is forgotten, nothing is sent for it, and the same id starts clean', async () => {
    gridEngine()
    const w = world(canvas())
    await w.lay()
    w.drop('c', 777, 888)
    expect(w.arrangements.pins('A')).not.toBeNull()

    const next = forgetViewsThatLeft(both, ['B'], w.arrangements, w.handle)
    expect(next.left).toEqual(['A'])
    expect(w.arrangements.pins('A')).toBeNull()
    w.handle.flush()
    expect(w.sent).toEqual([])

    // The same id comes back: a drop of one box is the whole record, not the
    // dead view's 777,888 as well.
    forgetViewsThatLeft(next.known, ['A', 'B'], w.arrangements, w.handle)
    w.drop('a', 5, 6)
    w.handle.flush()
    expect(Object.keys(w.sent[0]!.positions)).not.toContain('c')
    expect(w.sent[0]!.positions.a).toEqual({ x: 5, y: 6 })
    w.handle.dispose()
  })

  // Until #674 the host repeating a sent drop was ignored here, because the
  // record still remembered sending it. That is the defect: a copy the host
  // shows for the id is the file left in the store, and a view that comes back
  // must open on it. A host that dropped the arrangement shows none.
  it('a drop already sent is forgotten too: nothing is pinned, and a copy the host shows for the id later is taken as a first copy (#674)', async () => {
    gridEngine()
    const w = world(canvas())
    await w.lay()
    w.drop('c', 777, 888)
    w.handle.flush()
    const old = w.sent[0]!
    forgetViewsThatLeft(both, ['B'], w.arrangements, w.handle)
    expect(w.arrangements.pins('A')).toBeNull()
    expect(w.arrangements.flying()).toEqual([])
    w.arrangements.hosted(
      'A',
      { positions: old.positions, routes: old.routes, folds: { folded: old.folded ?? [], unfolded: old.unfolded ?? [] } },
      () => false,
    )
    expect(w.arrangements.pins('A')?.positions).toEqual(old.positions)
    w.handle.dispose()
  })

  it('a view that comes back under its id opens on the layout file left for it, and the next save keeps it (#674)', async () => {
    // Measured in the issue: the file holds one box at 402,116; the view left
    // and came back; the box was drawn by a fresh layout and the next drag
    // wrote that over the file.
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    const file = { positions: { a: { x: 402, y: 116 } }, routes: undefined, folds: undefined }
    expect(w.arrangements.hosted('A', file, () => false)).toBe(true)
    await w.lay()
    // Another writer removes the view; the file stays in the store.
    const gone = forgetViewsThatLeft(both, ['B'], w.arrangements, w.handle)
    // It comes back, and the host shows the file it read again.
    forgetViewsThatLeft(gone.known, ['A', 'B'], w.arrangements, w.handle)
    expect(w.arrangements.hosted('A', file, () => false)).toBe(true)
    expect(w.arrangements.pins('A')?.positions.a).toEqual({ x: 402, y: 116 })
    await w.lay()
    expect(cy.getElementById('a').position()).toEqual({ x: 402, y: 116 })
    w.drop('c', 7, 8)
    w.handle.flush()
    expect(w.sent.at(-1)!.positions.a).toEqual({ x: 402, y: 116 })
    w.handle.dispose()
  })

  it('the queued save is cancelled itself, whatever the record would have written', () => {
    const cy = canvas()
    const arrangements = createArrangements()
    const send = vi.fn()
    const handle = registerDragSave(
      cy,
      (node) => recordDrop(cy, arrangements, A, true, node),
      send,
    )
    cy.getElementById('c').position({ x: 7, y: 8 })
    cy.getElementById('c').emit('dragfree')
    forgetViewsThatLeft(both, ['B'], arrangements, handle)
    handle.flush()
    expect(send).not.toHaveBeenCalled()
    handle.dispose()
  })

  it('a view still listed keeps its drop and its queued save', async () => {
    gridEngine()
    const w = world(canvas())
    await w.lay()
    w.drop('c', 777, 888)
    forgetViewsThatLeft(both, ['A', 'B'], w.arrangements, w.handle)
    expect(w.arrangements.pins('A')?.positions.c).toEqual({ x: 777, y: 888 })
    w.handle.flush()
    expect(w.sent[0]!.positions.c).toEqual({ x: 777, y: 888 })
    w.handle.dispose()
  })

  it('only the view that left is forgotten: another view\'s drop and its queued save stay', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy, A)
    await w.lay()
    w.drop('c', 777, 888)
    w.handle.flush()
    w.state.picture = B
    await w.lay()
    w.drop('d', 41, 42)
    forgetViewsThatLeft(both, ['B'], w.arrangements, w.handle)
    expect(w.arrangements.pins('A')).toBeNull()
    expect(w.arrangements.pins('B')?.positions.d).toEqual({ x: 41, y: 42 })
    w.handle.flush()
    expect(w.sent.at(-1)!.projectionId).toBe('B')
    w.handle.dispose()
  })

  it('the first list forgets nothing, and a list with no handle still forgets the record', async () => {
    gridEngine()
    const w = world(canvas())
    await w.lay()
    w.drop('c', 777, 888)
    // Nothing known yet: whatever the first frame lists, nothing has left.
    const first = forgetViewsThatLeft(new Set(), ['B'], w.arrangements, w.handle)
    expect(first.left).toEqual([])
    expect(w.arrangements.pins('A')).not.toBeNull()
    forgetViewsThatLeft(new Set(['A']), [], w.arrangements, null)
    expect(w.arrangements.pins('A')).toBeNull()
    w.handle.dispose()
  })
})

// #660: a drop's save that did not reach a host is not a save. The record keeps
// the drop as unwritten, the view stays queued, and a copy the host comes back
// with is drawn under the drop.
describe('a drag save that goes nowhere (#660)', () => {
  // The shell's callback, as App wires it: false before the record is read
  // while the connection is down; a host that throws has read it already.
  const shell = (order: readonly string[] = IDS) => {
    const arrangements = createArrangements()
    // A host that answers: it has answered a save on this connection already,
    // so what is sent from here is kept until its answer.
    arrangements.settled(undefined, true)
    const sent: VisualLayoutSavePayload[] = []
    const host = { connected: true, throws: false }
    const onSaveLayout = (view: string): boolean => {
      if (!host.connected) return false
      const payload = layoutPayload(arrangements, view, order, { folded: [], unfolded: [] })
      if (payload === null) return false
      if (host.throws) throw new Error('the store went away')
      sent.push(payload)
      return true
    }
    return { arrangements, sent, host, onSaveLayout }
  }
  const wired = (cy: cytoscape.Core, s: ReturnType<typeof shell>) => {
    const handle = registerDragSave(
      cy,
      (node) => recordDrop(cy, s.arrangements, A, true, node),
      (view) => sendDragSave(s.arrangements, view, s.onSaveLayout),
    )
    const drop = (id: string, x: number, y: number) => {
      cy.getElementById(id).position({ x, y })
      cy.getElementById(id).emit('dragfree')
    }
    return { handle, drop }
  }
  const laid = Object.fromEntries(IDS.map((id, i) => [id, { x: i * 10, y: i * 10 }]))
  const PLAIN = { members: () => [], isBox: () => false }
  const copyOf = (positions: Record<string, { x: number; y: number }>) => ({
    positions,
    routes: undefined,
    folds: undefined,
  })

  it('while the host is away: nothing is sent, the drop survives a different copy on reconnect, and then goes out', () => {
    const cy = canvas()
    const s = shell()
    const w = wired(cy, s)
    s.arrangements.hosted('A', copyOf(laid), () => false)
    s.arrangements.placed('A', laid, null, {}, PLAIN)
    s.host.connected = false
    w.drop('c', 777, 888)
    w.handle.flush()
    expect(s.sent).toEqual([])
    // Nothing is waiting for an answer: nothing was sent.
    expect(s.arrangements.flying()).toEqual([])
    // The host comes back with another writer's copy: every box but the drop.
    const other = { ...laid, c: { x: 1, y: 1 }, d: { x: 400, y: 400 } }
    expect(s.arrangements.hosted('A', copyOf(other), () => false)).toBe(true)
    expect(s.arrangements.pins('A')?.positions.c).toEqual({ x: 777, y: 888 })
    expect(s.arrangements.pins('A')?.positions.d).toEqual({ x: 400, y: 400 })
    // Still queued: the flush after the host's copies sends it, over what was read.
    s.host.connected = true
    w.handle.flush()
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]!.positions).toEqual({ ...other, c: { x: 777, y: 888 } })
    // Sent once: a later flush has nothing queued.
    w.handle.flush()
    expect(s.sent).toHaveLength(1)
    w.handle.dispose()
  })

  it('a host that comes back with the same copy: the drop is saved', () => {
    const cy = canvas()
    const s = shell()
    const w = wired(cy, s)
    s.arrangements.hosted('A', copyOf(laid), () => false)
    s.arrangements.placed('A', laid, null, {}, PLAIN)
    s.host.connected = false
    w.drop('c', 777, 888)
    w.handle.flush()
    expect(s.arrangements.hosted('A', copyOf(laid), () => false)).toBe(false)
    s.host.connected = true
    w.handle.flush()
    expect(s.sent[0]!.positions).toEqual({ ...laid, c: { x: 777, y: 888 } })
    w.handle.dispose()
  })

  it('a send that throws leaves the drop unwritten and the save queued (the review of #661)', () => {
    const reported = vi.fn()
    vi.stubGlobal('reportError', reported)
    const cy = canvas()
    const s = shell()
    const w = wired(cy, s)
    s.arrangements.hosted('A', copyOf(laid), () => false)
    s.arrangements.placed('A', laid, null, {}, PLAIN)
    s.host.throws = true
    w.drop('c', 777, 888)
    expect(() => w.handle.flush()).not.toThrow()
    expect(reported).toHaveBeenCalledOnce()
    expect(s.arrangements.flying()).toEqual([])
    const other = { ...laid, c: { x: 1, y: 1 } }
    s.arrangements.hosted('A', copyOf(other), () => false)
    expect(s.arrangements.pins('A')?.positions.c).toEqual({ x: 777, y: 888 })
    s.host.throws = false
    w.handle.flush()
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]!.positions.c).toEqual({ x: 777, y: 888 })
    w.handle.dispose()
    vi.unstubAllGlobals()
  })

  it('sendDragSave puts the record back exactly, and answers whether the save went', () => {
    const s = shell()
    s.arrangements.placed('A', laid, null, {}, PLAIN)
    s.arrangements.dropped('A', { c: { x: 5, y: 6 } }, new Set(), PLAIN)
    const before = s.arrangements.snapshot('A')
    s.host.throws = true
    expect(() => sendDragSave(s.arrangements, 'A', s.onSaveLayout)).toThrow('the store went away')
    expect(s.arrangements.snapshot('A')).toEqual(before)
    s.host.throws = false
    s.host.connected = false
    expect(sendDragSave(s.arrangements, 'A', s.onSaveLayout)).toBe(false)
    expect(s.arrangements.snapshot('A')).toEqual(before)
    s.host.connected = true
    expect(sendDragSave(s.arrangements, 'A', s.onSaveLayout)).toBe(true)
    expect(s.arrangements.flying()).toEqual(['A'])
  })

  it('an answer and a host copy that arrive while a box is held: the record settles at once, the copy is taken at the release, and both drops stay (#660 with #667)', async () => {
    const cy = canvas()
    const s = shell()
    const w = wired(cy, s)
    s.arrangements.hosted('A', copyOf(laid), () => false)
    s.arrangements.placed('A', laid, null, {}, PLAIN)
    w.drop('c', 777, 888)
    w.handle.flush()
    expect(s.sent).toHaveLength(1)
    // The canvas as the shell gives it the host's copy: through props, which
    // `drawnWhileHeld` keeps as they were while a box is held, and the record
    // takes the copy from what is drawn.
    type Props = { hosted: Record<string, { x: number; y: number }>; onSave: () => void }
    let latest: Props = { hosted: laid, onSave: () => undefined }
    let drawn = latest
    let held = false
    let taken = latest.hosted
    const stop = watchHold(cy, (next) => { held = next }, new EventTarget())
    const render = () => {
      drawn = drawnWhileHeld(held, latest, drawn)
      if (drawn.hosted === taken) return
      taken = drawn.hosted
      s.arrangements.hosted('A', copyOf(taken), () => false)
    }
    cy.getElementById('a').emit('grab')
    expect(held).toBe(true)
    // The save is refused, and another writer's copy arrives, mid-hold.
    settleLayoutSave(s.arrangements, { ok: false, projectionId: 'A' })
    expect(s.arrangements.flying()).toEqual([])
    const other = { ...laid, c: { x: 1, y: 1 }, d: { x: 400, y: 400 } }
    latest = { ...latest, hosted: other }
    render()
    // Settled at once; nothing taken and nothing rebuilt while held.
    expect(s.arrangements.pins('A')?.positions.d).toEqual(laid.d)
    // The person lets go of the box they held: the drop under the pointer is recorded.
    cy.getElementById('a').position({ x: 3, y: 4 })
    // The release as the canvas says it: `free`, then `dragfree`, in one go.
    cy.getElementById('a').emit('free')
    cy.getElementById('a').emit('dragfree')
    await Promise.resolve()
    expect(held).toBe(false)
    render()
    expect(s.arrangements.pins('A')?.positions.d).toEqual({ x: 400, y: 400 })
    expect(s.arrangements.pins('A')?.positions.c).toEqual({ x: 777, y: 888 })
    expect(s.arrangements.pins('A')?.positions.a).toEqual({ x: 3, y: 4 })
    w.handle.flush()
    expect(s.sent).toHaveLength(2)
    expect(s.sent[1]!.positions).toEqual({ ...other, a: { x: 3, y: 4 }, c: { x: 777, y: 888 } })
    stop()
    w.handle.dispose()
  })

  it('a save the host refuses after taking it keeps the drop over the copy that follows', () => {
    // The local host's order (#665): the refusal, then a model frame with the
    // other writer's arrangement.
    const cy = canvas()
    const s = shell()
    const w = wired(cy, s)
    s.arrangements.hosted('A', copyOf(laid), () => false)
    s.arrangements.placed('A', laid, null, {}, PLAIN)
    w.drop('c', 777, 888)
    w.handle.flush()
    expect(s.sent).toHaveLength(1)
    s.arrangements.settled('A', false)
    const other = { ...laid, c: { x: 1, y: 1 }, d: { x: 400, y: 400 } }
    s.arrangements.hosted('A', copyOf(other), () => false)
    expect(s.arrangements.pins('A')?.positions.c).toEqual({ x: 777, y: 888 })
    expect(s.arrangements.pins('A')?.positions.d).toEqual({ x: 400, y: 400 })
    // The next change saves it, over the copy the reviewer has now seen.
    w.drop('a', 3, 4)
    w.handle.flush()
    expect(s.sent[1]!.positions).toEqual({ ...other, a: { x: 3, y: 4 }, c: { x: 777, y: 888 } })
    w.handle.dispose()
  })
})

// #662: a view first opened under a quick filter, and the filter cleared.
describe('clearing a quick filter on a view that was never laid out (#662)', () => {
  // What the effect does when the filter text changes, in the order it does it:
  // the filter is applied, then a clear on an unlaid view lays the view out.
  const retype = async (w: ReturnType<typeof world>, cy: cytoscape.Core, next: string, view = 'A') => {
    const before = w.state.quick
    w.state.quick = next
    applyFilter(cy, null, next)
    const ran = layOutOnFilterCleared(before, next, w.state.picture, w.arrangements.laid(view))
    if (ran) await w.lay()
    return ran
  }
  const distinct = (cy: cytoscape.Core) =>
    new Set(cy.nodes().map((node) => `${node.position('x')},${node.position('y')}`)).size

  it('B: opened under a filter, the record is empty and saveLayout is false; clearing lays the whole view out', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await retype(w, cy, 'al')
    await w.lay() // the layout of the open: two boxes of five
    expect(cy.nodes(':visible').map((node) => node.id()).sort()).toEqual(['a', 'b'])
    expect(w.arrangements.laid('A')).toBe(false)
    expect(w.arrangements.pinWhole('A')).toBe(false)
    // Clearing: the three boxes the filter hid are still at (0,0) with nothing placing them.
    expect(await retype(w, cy, '')).toBe(true)
    expect(w.arrangements.laid('A')).toBe(true)
    expect(distinct(cy)).toBe(5)
    expect(w.arrangements.pinWhole('A')).toBe(true)
    expect(w.arrangements.pins('A')!.positions).toEqual(positionsOf(cy.nodes()))
    w.handle.dispose()
  })

  it('C: a blank filter hides nothing, so the layout it ran under counts as the whole view', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    w.state.quick = '   '
    applyFilter(cy, null, '   ')
    await w.lay()
    expect(cy.nodes(':visible')).toHaveLength(5)
    expect(w.arrangements.laid('A')).toBe(true)
    expect(w.arrangements.pinWhole('A')).toBe(true)
    w.handle.dispose()
  })

  it('a blank filter cleared does not lay anything out (nothing was hidden)', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await retype(w, cy, '   ')
    await w.lay()
    const before = JSON.stringify(positionsOf(cy.nodes()))
    expect(await retype(w, cy, '')).toBe(false)
    expect(JSON.stringify(positionsOf(cy.nodes()))).toBe(before)
    w.handle.dispose()
  })

  it('control: a view that has a layout is never moved by a filter, typed or cleared, and sends nothing', async () => {
    const engine = gridEngine()
    const cy = canvas()
    const w = world(cy)
    await w.lay()
    const before = JSON.stringify(positionsOf(cy.nodes()))
    engine.shift.x = 4000 // a layout now would put everything elsewhere
    expect(await retype(w, cy, 'al')).toBe(false)
    expect(await retype(w, cy, '')).toBe(false)
    expect(JSON.stringify(positionsOf(cy.nodes()))).toBe(before)
    w.handle.flush()
    expect(w.sent).toEqual([])
    w.handle.dispose()
  })

  it('a view dropped on before any layout: the dropped box stays where it was put, the rest is laid around it', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await retype(w, cy, 'al')
    w.drop('a', 777, 888) // no layout has landed: the record is partial
    expect(w.arrangements.laid('A')).toBe(false)
    expect(await retype(w, cy, '')).toBe(true)
    expect(cy.getElementById('a').position()).toEqual({ x: 777, y: 888 })
    expect(Object.keys(w.arrangements.pins('A')!.positions).sort()).toEqual(IDS)
    expect(w.arrangements.pins('A')!.positions.a).toEqual({ x: 777, y: 888 })
    expect(w.arrangements.pinWhole('A')).toBe(true)
    w.handle.dispose()
  })

  it('a drop whose save is unanswered is not lost by the layout: the next save names it where it was put', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await retype(w, cy, 'al')
    w.drop('a', 777, 888)
    w.handle.flush() // goes out; the connection then goes without an answer
    expect(w.sent[0]!.positions).toEqual({ a: { x: 777, y: 888 } })
    w.arrangements.unanswered()
    expect(await retype(w, cy, '')).toBe(true)
    const next = layoutPayload(w.arrangements, 'A', IDS, { folded: [], unfolded: [] })
    expect(next!.positions.a).toEqual({ x: 777, y: 888 })
    expect(Object.keys(next!.positions).sort()).toEqual(IDS)
    w.handle.dispose()
  })

  it('a drop whose save is queued behind its timer is not lost either', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await retype(w, cy, 'al')
    w.drop('b', 31, 32) // the save is waiting out its delay
    expect(await retype(w, cy, '')).toBe(true)
    w.handle.flush()
    expect(w.sent).toHaveLength(1)
    expect(w.sent[0]!.positions.b).toEqual({ x: 31, y: 32 })
    expect(Object.keys(w.sent[0]!.positions).sort()).toEqual(IDS)
    w.handle.dispose()
  })

  it('held: a filter cleared during a hold is drawn after the release, once, and the drop is already in the record', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    await retype(w, cy, 'al')
    const reports: boolean[] = []
    const stop = watchHold(cy, (held) => reports.push(held), undefined)
    cy.getElementById('a').emit('grab')
    expect(reports).toEqual([true])
    // The canvas is handed what was drawn when the hold began, so the clear that
    // arrives meanwhile is not in its props: the effect has nothing to see.
    const props = { quickFilterText: 'al', onSelect: () => {} }
    const held = drawnWhileHeld(true, { ...props, quickFilterText: '' }, props)
    expect(held.quickFilterText).toBe('al')
    expect(layOutOnFilterCleared('al', held.quickFilterText, w.state.picture, w.arrangements.laid('A'))).toBe(false)
    // The release: the drop is recorded on `dragfree`, then the hold is reported ended.
    w.drop('a', 777, 888)
    cy.getElementById('a').emit('free')
    await Promise.resolve()
    expect(reports).toEqual([true, false])
    // The first render after it draws the newest props, once.
    const now = drawnWhileHeld(false, { ...props, quickFilterText: '' }, held)
    expect(layOutOnFilterCleared('al', now.quickFilterText, w.state.picture, w.arrangements.laid('A'))).toBe(true)
    expect(await retype(w, cy, '')).toBe(true)
    expect(cy.getElementById('a').position()).toEqual({ x: 777, y: 888 })
    stop()
    w.handle.dispose()
  })

  it('does it only for a view\'s own picture, an open view, and a filter that was on and is now blank', () => {
    const own: Picture = { viewId: 'A', own: true }
    expect(layOutOnFilterCleared('al', '', own, false)).toBe(true)
    expect(layOutOnFilterCleared('al', '  ', own, false)).toBe(true)
    expect(layOutOnFilterCleared('al', '', own, true)).toBe(false) // it has a layout (#307)
    expect(layOutOnFilterCleared('al', '', NOT_OWN, false)).toBe(false) // an edited query: a layout would place nothing
    expect(layOutOnFilterCleared('al', '', NO_PICTURE, false)).toBe(false) // no view
    expect(layOutOnFilterCleared('al', '', { viewId: '', own: true }, false)).toBe(false) // no view, whatever own says
    expect(layOutOnFilterCleared('', '', own, false)).toBe(false) // nothing was on
    expect(layOutOnFilterCleared('  ', '', own, false)).toBe(false) // nothing was hidden
    expect(layOutOnFilterCleared('al', 'a', own, false)).toBe(false) // a keystroke
    expect(layOutOnFilterCleared('', 'al', own, false)).toBe(false) // typing
  })

  it('the record says whether a view was laid out, and forgets it on Discard and forget', async () => {
    gridEngine()
    const cy = canvas()
    const w = world(cy)
    expect(w.arrangements.laid('A')).toBe(false)
    expect(w.arrangements.laid('nowhere')).toBe(false)
    await w.lay()
    expect(w.arrangements.laid('A')).toBe(true)
    w.arrangements.discard('A')
    expect(w.arrangements.laid('A')).toBe(false)
    await w.lay()
    w.arrangements.forget('A')
    expect(w.arrangements.laid('A')).toBe(false)
    w.handle.dispose()
  })
})


it('a whole landing records the released cut ancestor, then an ordinary save and fresh open keep it clear (#734)', async () => {
  gridEngine()
  const make = () => cytoscape({ styleEnabled: true, layout: { name: 'null' },
    style: [{ selector: 'node', style: { width: 190, height: 70 } }],
    elements: ['r', 'p', 'o'].map(id => ({ group: 'nodes' as const,
      data: { id, label: id, ...(id === 'r' ? { cutAwayIds: ['p'] } : {}) } })),
  })
  const cy = make(), w = world(cy, A, ['r', 'p', 'o'])
  w.arrangements.hosted('A', { positions: { r: { x: 400, y: 390 }, p: { x: 400, y: 400 }, o: { x: 900, y: 900 } }, routes: undefined, folds: undefined }, () => false)
  await w.lay()
  const clear = { ...cy.getElementById('r').position() }
  expect(clear).not.toEqual({ x: 400, y: 390 })
  expect(w.arrangements.pins('A')!.positions.r).toEqual(clear)
  expect(w.sent).toEqual([])
  w.drop('o', 950, 950); w.handle.flush()
  expect(w.sent).toHaveLength(1)
  expect(w.sent[0]!.positions.r).toEqual(clear)
  const fresh = make(), reopened = world(fresh, A, ['r', 'p', 'o'])
  reopened.arrangements.hosted('A', { positions: w.sent[0]!.positions, routes: undefined, folds: undefined }, () => false)
  await reopened.lay()
  expect(fresh.getElementById('r').position()).toEqual(clear)
  const a = fresh.getElementById('r').boundingBox(), b = fresh.getElementById('p').boundingBox()
  expect(Math.min(a.x2, b.x2) <= Math.max(a.x1, b.x1) || Math.min(a.y2, b.y2) <= Math.max(a.y1, b.y1)).toBe(true)
  expect(fresh.getElementById('p').position()).toEqual({ x: 400, y: 400 })
  w.handle.dispose(); reopened.handle.dispose(); cy.destroy(); fresh.destroy()
})


it('a released pin drops its old routes and resized ancestor routes before another landing or save (#734)', async () => {
  gridEngine()
  const order = ['u', 'r', 'p', 'o']
  const cy = cytoscape({ styleEnabled: true, layout: { name: 'null' },
    style: [{ selector: 'node', style: { width: 190, height: 70 } }],
    elements: [
      { group: 'nodes', data: { id: 'u' } },
      { group: 'nodes', data: { id: 'r', parent: 'u', cutAwayIds: ['p'] } },
      { group: 'nodes', data: { id: 'p' } }, { group: 'nodes', data: { id: 'o' } },
      ...['u', 'r', 'p'].map(id => ({ group: 'edges' as const, data: { id: id + '-o', source: id, target: 'o' } })),
    ],
  })
  const w = world(cy, A, order)
  const positions = { u: { x: 400, y: 378 }, r: { x: 400, y: 390 }, p: { x: 400, y: 400 }, o: { x: 900, y: 900 } }
  const routes = Object.fromEntries(['u', 'r', 'p'].map(id => [id + '-o', {
    points: [positions[id as 'u' | 'r' | 'p'], positions.o], labelAt: null,
  }]))
  w.arrangements.hosted('A', { positions, routes, folds: undefined }, id => id === 'u')
  await w.lay()
  expect(w.arrangements.pins('A')!.routes).toEqual({ 'p-o': routes['p-o'] })
  const root = { ...cy.getElementById('r').position() }
  await relayoutVisible(cy, 'top-down', 'routed', true, arrangementTicket(cy, w.arrangements, A, ''))
  expect(cy.getElementById('r').position()).toEqual(root)
  expect(cy.getElementById('r-o').hasClass('routed')).toBe(false)
  expect(cy.getElementById('u-o').hasClass('routed')).toBe(false)
  expect(cy.getElementById('p-o').hasClass('routed')).toBe(true)
  const saved = layoutPayload(w.arrangements, 'A', order, { folded: [], unfolded: [] })!
  expect(saved.routes).toEqual({ 'p-o': routes['p-o'] })
  w.handle.dispose(); cy.destroy()
})


it('a real release on a narrowed landing leaves the saved pin for the next ordinary save (#734)', async () => {
  gridEngine()
  const cy = cytoscape({ styleEnabled: true, layout: { name: 'null' },
    style: [{ selector: 'node', style: { width: 190, height: 70 } }],
    elements: ['r', 'p', 'o'].map(id => ({ group: 'nodes' as const,
      data: { id, label: id, ...(id === 'r' ? { cutAwayIds: ['p'] } : {}) } })),
  })
  const w = world(cy, A, ['r', 'p', 'o'])
  const positions = { r: { x: 400, y: 390 }, p: { x: 400, y: 400 }, o: { x: 900, y: 900 } }
  w.arrangements.hosted('A', { positions, routes: undefined, folds: undefined }, () => false)
  w.state.quick = 'r'
  await w.lay()
  expect(cy.getElementById('r').position()).not.toEqual(positions.r)
  const a = cy.getElementById('r').boundingBox(), b = cy.getElementById('p').boundingBox()
  expect(Math.min(a.x2, b.x2) <= Math.max(a.x1, b.x1) || Math.min(a.y2, b.y2) <= Math.max(a.y1, b.y1)).toBe(true)
  expect(w.arrangements.pins('A')!.positions.r).toEqual(positions.r)
  expect(w.sent).toEqual([])
  w.drop('o', 950, 950); w.handle.flush()
  expect(w.sent).toHaveLength(1)
  expect(w.sent[0]!.positions.r).toEqual(positions.r)
  w.handle.dispose(); cy.destroy()
})
