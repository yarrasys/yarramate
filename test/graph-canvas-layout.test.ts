import cytoscape from 'cytoscape'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyFilter,
  applySavedPositions,
  buildPositionMap,
  effectiveSavedRoutes,
  relayoutAfterFold,
  buildStylesheet,
  DRAG_SAVE_DEBOUNCE_MS,
  effectiveSavedPositions,
  layoutSettled,
  registerDragSave,
  relayoutVisible,
  savedLayoutInForce,
  steppedZoom,
} from '../src/visual-app/graph-canvas.js'
import { ASPECT_SHAPES, RELATIONSHIP_NOTATION } from '../src/notation/archimate.js'
import { DEFAULT_DIRECTION } from '../src/layout-direction.js'
import { LAYOUT_MODES } from '../src/layout-mode.js'
import { installLayoutEngine, rootLayoutOptions } from '../src/visual-app/elk-layout.js'
import { buildRouteMap, registerRouteInvalidation } from '../src/visual-app/edge-routes.js'
import type {
  VisualLayoutPositions,
  VisualLayoutSavePayload,
} from '../src/adapters/visual/protocol-contract.js'

// Headless cytoscape defaults to the `grid` layout, which discards authored
// positions; these tests are about positions, so every instance pins `preset`.
const canvasWith = (positions: readonly (readonly [string, number, number])[]) =>
  cytoscape({
    styleEnabled: true,
    layout: { name: 'preset' },
    elements: positions.map(([id, x, y]) => ({
      data: { id },
      position: { x, y },
      group: 'nodes' as const,
    })),
  })

describe('layout drag-save and position pinning', () => {
  // The tests below fake the clock and the platform's reportError; a failing
  // assertion must not leave either behind for the next test.
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    // A failed assertion must not leave a fake engine installed: later tests
    // would wait on its answer.
    installLayoutEngine(undefined)
  })

  it('buildPositionMap captures all node positions keyed by id', () => {
    const cy = canvasWith([
      ['node1', 100, 200],
      ['node2', 300, 400],
    ])
    expect(buildPositionMap(cy.nodes())).toEqual({
      node1: { x: 100, y: 200 },
      node2: { x: 300, y: 400 },
    })
  })

  it('applySavedPositions overrides only nodes present in the saved map', () => {
    const cy = canvasWith([
      ['node1', 1, 1],
      ['node2', 2, 2],
    ])
    const saved: VisualLayoutPositions = { node1: { x: 100, y: 100 } }

    applySavedPositions(cy, saved)

    expect(cy.getElementById('node1').position()).toEqual({ x: 100, y: 100 })
    expect(cy.getElementById('node2').position()).toEqual({ x: 2, y: 2 })
  })

  it('applySavedPositions is a no-op when passed undefined', () => {
    const cy = canvasWith([['node1', 1, 1]])

    applySavedPositions(cy, undefined)

    expect(cy.getElementById('node1').position()).toEqual({ x: 1, y: 1 })
  })

  it('leaves a hidden node alone: a sidecar entry for an undrawn subject is inert (#273)', () => {
    const cy = canvasWith([
      ['drawn', 1, 1],
      ['hidden', 2, 2],
    ])
    // What `applyFilter` does to a node the active view does not draw.
    cy.getElementById('hidden').style('display', 'none')
    const saved: VisualLayoutPositions = {
      drawn: { x: 100, y: 100 },
      hidden: { x: 900, y: 2900 },
    }

    applySavedPositions(cy, saved)

    expect(cy.getElementById('drawn').position()).toEqual({ x: 100, y: 100 })
    // Not planted at the sidecar's whole-model coordinate.
    expect(cy.getElementById('hidden').position()).toEqual({ x: 2, y: 2 })
  })

  // A box's centre is derived from its members, and positioning a box moves
  // them. The sidecar's box entry is a few pixels off the centre its pinned
  // members derive, so pinning it undid the members' pin by that much and
  // dropped their routes (#507: 7.8 px, 28 routes on the reference API tiers).
  it('pins leaves only, so a stale box centre in the sidecar cannot move the members off theirs (#507)', () => {
    const cy = cytoscape({
      styleEnabled: true,
      layout: { name: 'preset' },
      style: [{ selector: 'node', style: { width: 170, height: 50 } }],
      // The box AFTER its members, as the canvas holds them: the pin then
      // reaches the box last, and a box pinned last has the final word.
      elements: [
        { data: { id: 'a', parent: 'box' }, position: { x: 0, y: 0 }, group: 'nodes' as const },
        { data: { id: 'b', parent: 'box' }, position: { x: 200, y: 0 }, group: 'nodes' as const },
        { data: { id: 'c' }, position: { x: 500, y: 0 }, group: 'nodes' as const },
        // What a folded box is by the time the pin runs: its members detached,
        // an ordinary node drawn as the whole (#473).
        { data: { id: 'folded-box' }, position: { x: 900, y: 0 }, group: 'nodes' as const, classes: 'folded' },
        { data: { id: 'box' }, group: 'nodes' as const },
      ],
    })
    applySavedPositions(cy, {
      a: { x: 0, y: 100 },
      b: { x: 200, y: 100 },
      // The centre the members derive is (100, 100); the sidecar says 7.8 px more.
      box: { x: 107.8, y: 100 },
      c: { x: 600, y: 0 },
      'folded-box': { x: 950, y: 50 },
    })
    expect(cy.getElementById('a').position()).toEqual({ x: 0, y: 100 })
    expect(cy.getElementById('b').position()).toEqual({ x: 200, y: 100 })
    expect(cy.getElementById('c').position()).toEqual({ x: 600, y: 0 })
    ;(cy.nodes() as unknown as { updateCompoundBounds(force: boolean): void }).updateCompoundBounds(true)
    expect(cy.getElementById('box').position()).toEqual({ x: 100, y: 100 })
    // Not a parent, so pinned like any leaf.
    expect(cy.getElementById('folded-box').position()).toEqual({ x: 950, y: 50 })
  })

  it('discard unpins: a discarded view yields nothing to pin, so a fresh layout stands (#273)', () => {
    const cy = canvasWith([['node1', 1, 1]])
    const saved: VisualLayoutPositions = { node1: { x: 100, y: 100 } }
    const discarded = new Set(['view1'])

    applySavedPositions(cy, effectiveSavedPositions(saved, 'view1', discarded))
    expect(cy.getElementById('node1').position()).toEqual({ x: 1, y: 1 })

    // Another view's discard does not reach this one.
    applySavedPositions(cy, effectiveSavedPositions(saved, 'view2', discarded))
    expect(cy.getElementById('node1').position()).toEqual({ x: 100, y: 100 })
  })

  it('coalesces a burst of drags into one save carrying every node position', () => {
    vi.useFakeTimers()
    const cy = canvasWith([
      ['node1', 10, 20],
      ['node2', 30, 40],
    ])
    let saved: VisualLayoutSavePayload | null = null
    const onSaveLayout = vi.fn((payload: VisualLayoutSavePayload) => {
      saved = payload
    })
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    cy.getElementById('node1').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS - 1)
    cy.getElementById('node2').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS - 1)

    expect(onSaveLayout).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)

    expect(onSaveLayout).toHaveBeenCalledOnce()
    expect(saved).toEqual({
      projectionId: 'view1',
      positions: { node1: { x: 10, y: 20 }, node2: { x: 30, y: 40 } },
    })

    handle.dispose()
    vi.useRealTimers()
  })

  it('carries the routes the canvas is drawing beside the positions (ADR 0147)', async () => {
    const cy = cytoscape({
      styleEnabled: true,
      style: buildStylesheet(true, true, false, true, true, 'routed'),
      layout: { name: 'null' },
      elements: buildLayoutFixture().elements().jsons() as cytoscape.ElementDefinition[],
    })
    await relayoutVisible(cy, 'top-down', 'routed')
    const routed = cy.edges().filter((edge) => edge.hasClass('routed'))
    expect(routed.length).toBe(6)
    vi.useFakeTimers()
    let saved: VisualLayoutSavePayload | null = null
    const handle = registerDragSave(cy, () => 'view1', (payload) => {
      saved = payload
    })
    cy.getElementById('a').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)
    const payload = saved as VisualLayoutSavePayload | null
    expect(Object.keys(payload?.routes ?? {}).sort()).toEqual(routed.map((edge) => edge.id()).sort())
    Object.values(payload?.routes ?? {}).forEach((route) => {
      expect(route.points.length).toBeGreaterThanOrEqual(2)
    })
    // The positions the routes were computed for ride in the same save.
    expect(Object.keys(payload?.positions ?? {}).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
    handle.dispose()
    vi.useRealTimers()
  })

  it('saves the view\'s own subjects only, whatever the filter or a fold hides right now (#578)', () => {
    vi.useFakeTimers()
    // The canvas holds the whole model; the view draws a box with two members,
    // a subject the quick filter will hide, and a folded box with one member.
    // `out` is outside the view but matches the quick filter, so it is the
    // view and not the filter that keeps it out of the file.
    const node = (id: string, label: string, x: number, y: number, parent?: string) => ({
      group: 'nodes' as const,
      data: { id, label, ...(parent === undefined ? {} : { parent, compositionParent: parent }) },
      position: { x, y },
    })
    const cy = cytoscape({
      styleEnabled: true,
      layout: { name: 'preset' },
      elements: [
        node('box', 'alpha container', 0, 0),
        node('a', 'alpha one', 10, 10, 'box'),
        node('b', 'alpha two', 20, 20, 'box'),
        node('c', 'gamma', 30, 30),
        node('fbox', 'alpha folded', 40, 40),
        node('fm', 'alpha member', 50, 50, 'fbox'),
        node('out', 'alpha outside', 60, 60),
      ],
    })
    cy.getElementById('fbox').addClass('folded')
    applyFilter(cy, ['a', 'b', 'c', 'fbox', 'fm'], 'alpha')
    expect(cy.getElementById('c').visible()).toBe(false)
    expect(cy.getElementById('fm').visible()).toBe(false)

    let saved: VisualLayoutSavePayload | null = null
    const handle = registerDragSave(cy, () => 'view1', (payload) => {
      saved = payload
    })
    cy.getElementById('a').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)

    expect(Object.keys(saved!.positions).sort()).toEqual(['a', 'b', 'box', 'c', 'fbox', 'fm'])
    // The unfiltered canvas is the whole model, so it would name everything.
    applyFilter(cy, null, '')
    expect(Object.keys(buildPositionMap(cy.nodes(), null))).toContain('out')

    handle.dispose()
    vi.useRealTimers()
  })

  it('skips the save when the active view is the unfiltered pseudo-view', () => {
    vi.useFakeTimers()
    const cy = canvasWith([['node1', 10, 20]])
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => '', onSaveLayout)

    cy.getElementById('node1').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)

    expect(onSaveLayout).not.toHaveBeenCalled()

    handle.dispose()
    vi.useRealTimers()
  })

  it('cancelPending drops a queued save but keeps the handler bound', () => {
    vi.useFakeTimers()
    const cy = canvasWith([['node1', 10, 20]])
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    cy.getElementById('node1').emit('dragfree')
    handle.cancelPending()
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)

    expect(onSaveLayout).not.toHaveBeenCalled()

    // Still armed: the next drag saves normally.
    cy.getElementById('node1').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)

    expect(onSaveLayout).toHaveBeenCalledOnce()

    handle.dispose()
    vi.useRealTimers()
  })

  // #641: a save still waiting out its delay is sent, not dropped, when the
  // canvas goes or the view changes. `flush` is the send.
  it('flush sends a queued save now, once, and the delay then has nothing left to send (#641)', () => {
    vi.useFakeTimers()
    const cy = canvasWith([
      ['node1', 10, 20],
      ['node2', 30, 40],
    ])
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    cy.getElementById('node1').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS - 1)
    expect(onSaveLayout).not.toHaveBeenCalled()

    handle.flush()
    expect(onSaveLayout).toHaveBeenCalledOnce()
    // No layout ever placed these boxes, so the canvas does not vouch for the
    // save (#645): the write is the same, only the editor's own copy waits.
    expect(onSaveLayout).toHaveBeenCalledWith(
      {
        projectionId: 'view1',
        positions: { node1: { x: 10, y: 20 }, node2: { x: 30, y: 40 } },
      },
      false,
    )

    // The timer went with it: the save is not sent a second time.
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS * 2)
    expect(onSaveLayout).toHaveBeenCalledOnce()

    handle.dispose()
    vi.useRealTimers()
  })

  it('flush with nothing queued sends nothing, before any drag and after a save has gone (#641)', () => {
    vi.useFakeTimers()
    const cy = canvasWith([['node1', 10, 20]])
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    // Every view switch and every unmount flushes; most have no drag behind them.
    handle.flush()
    expect(onSaveLayout).not.toHaveBeenCalled()

    cy.getElementById('node1').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)
    expect(onSaveLayout).toHaveBeenCalledOnce()

    handle.flush()
    expect(onSaveLayout).toHaveBeenCalledOnce()

    handle.dispose()
    vi.useRealTimers()
  })

  it('flush after dispose sends nothing, and dispose still drops a queued save (#641)', () => {
    vi.useFakeTimers()
    const cy = canvasWith([['node1', 10, 20]])
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    cy.getElementById('node1').emit('dragfree')
    handle.dispose()
    handle.flush()
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)

    expect(onSaveLayout).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('flush after cancelPending sends nothing: a discard still drops the queued save (#641)', () => {
    vi.useFakeTimers()
    const cy = canvasWith([['node1', 10, 20]])
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    cy.getElementById('node1').emit('dragfree')
    handle.cancelPending()
    handle.flush()
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)

    expect(onSaveLayout).not.toHaveBeenCalled()
    handle.dispose()
    vi.useRealTimers()
  })

  // The save reads the canvas when it is SENT, as it always did. `flush` is the
  // one early send, and it only goes if the canvas is still the one the box was
  // dropped on; otherwise the pending save is dropped, as before this change.
  const deferredEngine = () => {
    const calls: {
      resolve: () => void
      reject: (error: Error) => void
    }[] = []
    installLayoutEngine({
      layout: (graph) =>
        new Promise((resolve, reject) => {
          calls.push({ resolve: () => resolve(graph), reject })
        }),
    })
    return calls
  }
  const twoNodes = () =>
    canvasWith([
      ['node1', 10, 20],
      ['node2', 30, 40],
    ])

  it('flush reads the canvas when it runs, as the delay does (#641)', () => {
    vi.useFakeTimers()
    const cy = twoNodes()
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    cy.getElementById('node1').emit('dragfree')
    cy.getElementById('node2').position({ x: 300, y: 400 })
    handle.flush()

    expect(onSaveLayout.mock.calls[0]![0].positions).toEqual({
      node1: { x: 10, y: 20 },
      node2: { x: 300, y: 400 },
    })
    handle.dispose()
  })

  it('flush sends when a layout finished before the drop and nothing has been requested since (#641)', async () => {
    vi.useFakeTimers()
    const calls = deferredEngine()
    const cy = twoNodes()
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    const laying = relayoutVisible(cy, 'top-down')
    calls[0]!.resolve()
    await laying
    cy.getElementById('node1').emit('dragfree')
    handle.flush()

    expect(onSaveLayout).toHaveBeenCalledOnce()
    handle.dispose()
  })

  // The three ways the canvas is not the one the box was dropped on. Each
  // makes `flush` drop the save, and none of them touches the delay: a save
  // the delay sends is what main always sent.
  type Unsettled = {
    readonly name: string
    readonly arrange: (
      cy: cytoscape.Core,
      calls: ReturnType<typeof deferredEngine>,
      state: { viewSettled: boolean },
    ) => Promise<() => void>
  }
  const unsettled: readonly Unsettled[] = [
    {
      name: 'a layout was requested and finished since the drop',
      arrange: async (cy, calls) => {
        const laying = relayoutVisible(cy, 'top-down')
        calls[0]!.resolve()
        await laying
        return () => undefined
      },
    },
    {
      name: 'a layout is in flight',
      arrange: async (cy, calls) => {
        const laying = relayoutVisible(cy, 'top-down')
        return () => {
          calls[0]!.resolve()
          void laying
        }
      },
    },
    {
      name: "the view on screen is not the one whose matches were drawn",
      arrange: async (_cy, _calls, state) => {
        state.viewSettled = false
        return () => undefined
      },
    },
  ]

  it.each(unsettled)('flush drops the save when $name, and does not send it later (#641)', async ({ arrange }) => {
    vi.useFakeTimers()
    const calls = deferredEngine()
    const cy = twoNodes()
    const state = { viewSettled: true }
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout, () => state.viewSettled)

    cy.getElementById('node1').emit('dragfree')
    const finish = await arrange(cy, calls, state)
    handle.flush()
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS * 2)

    expect(onSaveLayout).not.toHaveBeenCalled()
    finish()
    handle.dispose()
  })

  it.each(unsettled)('the delay still saves when $name (#641)', async ({ arrange }) => {
    vi.useFakeTimers()
    const calls = deferredEngine()
    const cy = twoNodes()
    const state = { viewSettled: true }
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout, () => state.viewSettled)

    cy.getElementById('node1').emit('dragfree')
    const finish = await arrange(cy, calls, state)
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)

    expect(onSaveLayout).toHaveBeenCalledOnce()
    finish()
    handle.dispose()
  })

  it('a layout already in flight at the drop holds the early send, and the delay still saves (#641)', async () => {
    vi.useFakeTimers()
    const calls = deferredEngine()
    const cy = twoNodes()
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    // Requested BEFORE the drop, so the generation has not moved since it.
    const laying = relayoutVisible(cy, 'top-down')
    cy.getElementById('node1').emit('dragfree')
    handle.flush()
    expect(onSaveLayout).not.toHaveBeenCalled()

    cy.getElementById('node1').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)
    expect(onSaveLayout).toHaveBeenCalledOnce()

    calls[0]!.resolve()
    await laying
    handle.dispose()
  })

  it('a layout running at the drop that lands before the person leaves still drops the early send, and the delay saves (#641)', async () => {
    // The drop records the generation of a layout still running: when it lands
    // the three checks would pass and the early send would write the new
    // layout's positions over the drag. Main writes nothing here.
    vi.useFakeTimers()
    const calls = deferredEngine()
    const cy = twoNodes()
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    const laying = relayoutVisible(cy, 'top-down')
    cy.getElementById('node1').emit('dragfree')
    calls[0]!.resolve()
    await laying
    expect(layoutSettled(cy)).toBe(true)
    handle.flush()
    expect(onSaveLayout).not.toHaveBeenCalled()

    cy.getElementById('node1').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)
    expect(onSaveLayout).toHaveBeenCalledOnce()

    handle.dispose()
  })

  // A rebuild removes every element and adds new ones at (0,0). With nothing
  // visible, `runLayout` returns before it takes a generation, so the rebuild
  // leaves no trace in the generation or in `layoutSettled`: the dropped box
  // itself is what says the canvas is not the one it was dropped on.
  const rebuildAtOrigin = (cy: cytoscape.Core): void => {
    const ids = cy.nodes().map((node) => node.id())
    cy.elements().remove()
    cy.add(ids.map((id) => ({ group: 'nodes' as const, data: { id }, position: { x: 0, y: 0 } })))
  }

  it('a rebuild that took no layout since the drop still drops the early send, and the delay saves (#641)', () => {
    vi.useFakeTimers()
    const cy = twoNodes()
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    cy.getElementById('node1').emit('dragfree')
    rebuildAtOrigin(cy)
    expect(layoutSettled(cy)).toBe(true)
    handle.flush()
    expect(onSaveLayout).not.toHaveBeenCalled()

    cy.getElementById('node1').emit('dragfree')
    rebuildAtOrigin(cy)
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)
    expect(onSaveLayout).toHaveBeenCalledOnce()

    handle.dispose()
  })

  it('a box that is still on the canvas does not hold the early send back (#641)', () => {
    vi.useFakeTimers()
    const cy = twoNodes()
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    // Hiding is not a rebuild: the element stays.
    cy.getElementById('node1').emit('dragfree')
    cy.getElementById('node1').style('display', 'none')
    handle.flush()
    expect(onSaveLayout).toHaveBeenCalledOnce()

    handle.dispose()
  })

  it('a view that never reads as settled costs the early send and nothing else (#641)', () => {
    // A, then B, then A again with no new matches asked for: the component's
    // drawn view stays B while the active view is A, for as long as it stays.
    vi.useFakeTimers()
    const cy = twoNodes()
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'A', onSaveLayout, () => false)

    for (let drop = 1; drop <= 3; drop += 1) {
      cy.getElementById('node1').emit('dragfree')
      handle.flush()
      expect(onSaveLayout).toHaveBeenCalledTimes(drop - 1)
      cy.getElementById('node1').emit('dragfree')
      vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)
      expect(onSaveLayout).toHaveBeenCalledTimes(drop)
    }
    handle.dispose()
  })

  // #645. The write is always the same write. What the canvas adds is whether
  // the editor may go on to hold it as its own layout: no layout running, the
  // view's matches drawn, and a layout has placed every box in it. A box
  // rebuilt at (0,0), or one nobody drew (inside a folded box, hidden by the
  // quick filter), has not been placed, and a save that holds it is not one the
  // editor can come back to.
  const answeringEngine = () =>
    installLayoutEngine({ layout: async (graph) => graph })
  const sentWith = (
    cy: cytoscape.Core,
    viewSettled: () => boolean = () => true,
  ): { readonly payload: unknown; readonly drawn: unknown } => {
    vi.useFakeTimers()
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout, viewSettled)
    cy.getElementById('node1').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)
    handle.dispose()
    expect(onSaveLayout).toHaveBeenCalledOnce()
    return { payload: onSaveLayout.mock.calls[0]![0], drawn: onSaveLayout.mock.calls[0]![1] }
  }

  it('vouches for a save once a layout has placed every box in it (#645)', async () => {
    answeringEngine()
    const cy = twoNodes()
    await relayoutVisible(cy, 'top-down')
    expect(sentWith(cy).drawn).toBe(true)
  })

  it('keeps the vouch through a drag, which moves a box a layout placed (#645)', async () => {
    answeringEngine()
    const cy = twoNodes()
    await relayoutVisible(cy, 'top-down')
    cy.getElementById('node2').position({ x: 500, y: 600 })
    expect(sentWith(cy).drawn).toBe(true)
  })

  it('does not vouch for a box no layout has placed: a canvas as the editor builds it, a fold rebuild (#645)', async () => {
    answeringEngine()
    const cy = twoNodes()
    await relayoutVisible(cy, 'top-down')
    // What a fold or a refresh does: every element removed and added again at
    // the origin. The hidden members of a folded box are then never laid out.
    cy.elements().remove()
    cy.add(['node1', 'node2'].map((id) => ({ group: 'nodes' as const, data: { id }, position: { x: 0, y: 0 } })))
    const sent = sentWith(cy)
    expect(sent.drawn).toBe(false)
    // The write is the one main writes.
    expect(sent.payload).toEqual({
      projectionId: 'view1',
      positions: { node1: { x: 0, y: 0 }, node2: { x: 0, y: 0 } },
    })
  })

  it('does not vouch while one box of the save was never laid out over, though the rest were (#645)', async () => {
    answeringEngine()
    const cy = twoNodes()
    cy.getElementById('node2').style('display', 'none')
    await relayoutVisible(cy, 'top-down')
    expect(sentWith(cy).drawn).toBe(false)
  })

  it('vouches for a container laid out over with its members (#645)', async () => {
    answeringEngine()
    const cy = cytoscape({
      styleEnabled: true,
      elements: [
        { group: 'nodes', data: { id: 'node1', parent: 'box' } },
        { group: 'nodes', data: { id: 'node2', parent: 'box' } },
        { group: 'nodes', data: { id: 'box' } },
      ],
    })
    await relayoutVisible(cy, 'top-down')
    expect(sentWith(cy).drawn).toBe(true)
  })

  it('does not vouch for a box one layout placed and the latest layout skipped (#645)', async () => {
    // The quick filter hid node2 when the second layout ran: its position is
    // the first layout's, made for what was on screen then.
    answeringEngine()
    const cy = twoNodes()
    await relayoutVisible(cy, 'top-down')
    expect(sentWith(cy).drawn).toBe(true)
    cy.getElementById('node2').style('display', 'none')
    await relayoutVisible(cy, 'top-down')
    expect(sentWith(cy).drawn).toBe(false)
  })

  it('a layout that failed leaves no marks, so the next save is not vouched for (#645)', async () => {
    const calls = deferredEngine()
    const cy = twoNodes()
    const first = relayoutVisible(cy, 'top-down')
    calls[0]!.resolve()
    await first
    cy.getElementById('node2').style('display', 'none')
    const failing = relayoutVisible(cy, 'top-down')
    calls[1]!.reject(new Error('refused'))
    await expect(failing).rejects.toThrow('refused')
    // The positions on screen were made for what the first layout was asked
    // for, not for this one, so nothing vouches for them.
    expect(sentWith(cy).drawn).toBe(false)
  })

  it('a run with nothing visible clears the marks the last run left, and the next save is not vouched for (#645)', async () => {
    answeringEngine()
    const cy = twoNodes()
    await relayoutVisible(cy, 'top-down')
    expect(sentWith(cy).drawn).toBe(true)
    // A quick filter that matches nothing: the run finds nothing to lay out and
    // returns at once, long before anything is placed.
    cy.nodes().style('display', 'none')
    await relayoutVisible(cy, 'top-down')
    cy.nodes().style('display', 'element')
    expect(sentWith(cy).drawn).toBe(false)
  })

  it('a layout that was superseded leaves no marks of the run before it (#645)', async () => {
    const calls = deferredEngine()
    const cy = twoNodes()
    const first = relayoutVisible(cy, 'top-down')
    calls[0]!.resolve()
    await first
    const older = relayoutVisible(cy, 'top-down')
    const newer = relayoutVisible(cy, 'top-down')
    calls[1]!.resolve()
    await older
    calls[2]!.reject(new Error('refused'))
    await expect(newer).rejects.toThrow('refused')
    expect(sentWith(cy).drawn).toBe(false)
  })

  it('does not vouch for a leaf the layout engine gave no place (#645)', async () => {
    installLayoutEngine({
      layout: async (graph) => ({
        ...graph,
        children: (graph.children ?? []).filter((child) => child.id !== 'node2'),
      }),
    })
    const cy = twoNodes()
    await relayoutVisible(cy, 'top-down')
    expect(sentWith(cy).drawn).toBe(false)
  })

  it('does not vouch while a layout is running, and the write is unchanged (#645)', async () => {
    const calls = deferredEngine()
    const cy = twoNodes()
    const first = relayoutVisible(cy, 'top-down')
    calls[0]!.resolve()
    await first
    const running = relayoutVisible(cy, 'top-down')
    const sent = sentWith(cy)
    expect(sent.drawn).toBe(false)
    expect(sent.payload).toMatchObject({ projectionId: 'view1' })
    calls[1]!.resolve()
    await running
  })

  it('does not vouch while the view on screen is not the one whose matches were drawn (#645)', async () => {
    answeringEngine()
    const cy = twoNodes()
    await relayoutVisible(cy, 'top-down')
    expect(sentWith(cy, () => false).drawn).toBe(false)
  })

  it('a layout that was superseded places nothing, so it vouches for nothing (#645)', async () => {
    const calls = deferredEngine()
    const cy = twoNodes()
    const older = relayoutVisible(cy, 'top-down')
    const newer = relayoutVisible(cy, 'top-down')
    calls[0]!.resolve()
    await older
    calls[1]!.reject(new Error('refused'))
    await expect(newer).rejects.toThrow('refused')
    expect(sentWith(cy).drawn).toBe(false)
  })

  it('a layout that fails still settles, so a later flush sends (#641)', async () => {
    vi.useFakeTimers()
    const calls = deferredEngine()
    const cy = twoNodes()
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    const laying = relayoutVisible(cy, 'top-down')
    calls[0]!.reject(new Error('ELK refused the graph'))
    await expect(laying).rejects.toThrow('ELK refused the graph')
    expect(layoutSettled(cy)).toBe(true)

    cy.getElementById('node1').emit('dragfree')
    handle.flush()
    expect(onSaveLayout).toHaveBeenCalledOnce()

    handle.dispose()
  })

  it.each([
    ['the newer answer first', [1, 0]],
    ['the older answer first', [0, 1]],
  ] as const)('a superseded layout does not leave the canvas unsettled: %s (#641)', async (_name, order) => {
    const calls = deferredEngine()
    const cy = twoNodes()

    const older = relayoutVisible(cy, 'top-down')
    const newer = relayoutVisible(cy, 'top-down')
    expect(layoutSettled(cy)).toBe(false)

    calls[order[0]!]!.resolve()
    await [older, newer][order[0]!]!
    // Settled only once the NEWEST request has answered, whichever order the
    // two came back in.
    expect(layoutSettled(cy)).toBe(order[0] === 1)

    calls[order[1]!]!.resolve()
    await Promise.all([older, newer])
    expect(layoutSettled(cy)).toBe(true)
  })

  it('a save the store throws on is reported and does not escape flush or the delay (#641)', () => {
    vi.useFakeTimers()
    const reported = vi.fn()
    vi.stubGlobal('reportError', reported)
    const cy = canvasWith([['node1', 10, 20]])
    const refused = new Error('QuotaExceededError')
    const handle = registerDragSave(cy, () => 'view1', () => {
      throw refused
    })

    cy.getElementById('node1').emit('dragfree')
    expect(() => handle.flush()).not.toThrow()
    expect(reported).toHaveBeenCalledExactlyOnceWith(refused)

    cy.getElementById('node1').emit('dragfree')
    expect(() => vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)).not.toThrow()
    expect(reported).toHaveBeenCalledTimes(2)

    handle.dispose()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('falls back to the console where the platform has no reportError (#641)', () => {
    vi.useFakeTimers()
    vi.stubGlobal('reportError', undefined)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const cy = canvasWith([['node1', 10, 20]])
    const refused = new Error('refused')
    const handle = registerDragSave(cy, () => 'view1', () => {
      throw refused
    })

    cy.getElementById('node1').emit('dragfree')
    expect(() => handle.flush()).not.toThrow()
    expect(logged).toHaveBeenCalledExactlyOnceWith(refused)

    handle.dispose()
    logged.mockRestore()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('flush skips the unfiltered pseudo-view like the delay does (#641)', () => {
    vi.useFakeTimers()
    const cy = canvasWith([['node1', 10, 20]])
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => '', onSaveLayout)

    cy.getElementById('node1').emit('dragfree')
    handle.flush()

    expect(onSaveLayout).not.toHaveBeenCalled()
    handle.dispose()
    vi.useRealTimers()
  })

  it('dispose unbinds the handler so later drags never save', () => {
    vi.useFakeTimers()
    const cy = canvasWith([['node1', 10, 20]])
    const onSaveLayout = vi.fn()
    const handle = registerDragSave(cy, () => 'view1', onSaveLayout)

    handle.dispose()
    cy.getElementById('node1').emit('dragfree')
    vi.advanceTimersByTime(DRAG_SAVE_DEBOUNCE_MS)

    expect(onSaveLayout).not.toHaveBeenCalled()

    vi.useRealTimers()
  })
})

// The standing indicator's one question (#273): does the active view's
// sidecar pin anything the view draws? Derived from the view's match set,
// the same base `applyFilter` starts from, so it is answerable with no
// canvas mounted.
describe('savedLayoutInForce', () => {
  const graphNodeIds = ['a', 'b', 'c']

  it('is false when the view has no sidecar', () => {
    expect(savedLayoutInForce(undefined, graphNodeIds, ['a'])).toBe(false)
  })

  it('is true when the sidecar names a subject the view draws', () => {
    expect(
      savedLayoutInForce({ a: { x: 0, y: 0 } }, graphNodeIds, ['a', 'b']),
    ).toBe(true)
  })

  it('is false when the sidecar names only subjects the view does not draw', () => {
    // The stale-sidecar case: positions survive for subjects the view no
    // longer selects, and every one of them is inert - nothing is in force.
    expect(
      savedLayoutInForce({ c: { x: 0, y: 0 } }, graphNodeIds, ['a', 'b']),
    ).toBe(false)
  })

  it('measures against the whole graph when no structural filter stands', () => {
    expect(
      savedLayoutInForce({ c: { x: 0, y: 0 } }, graphNodeIds, null),
    ).toBe(true)
  })
})

// Fixed node size (matching production's NODE_WIDTH/NODE_HEIGHT) so bounding-
// box overlap checks below are meaningful instead of comparing cytoscape's
// zero-size headless default boxes.
const LAYOUT_FIXTURE_STYLE: cytoscape.StylesheetJsonBlock[] = [
  { selector: 'node', style: { width: 170, height: 50 } },
]

// A small cycle - every node has exactly two neighbours - so each backend's
// spacing/overlap behavior is exercised without a compound parent muddying
// the bounding-box check (a parent legitimately overlaps its own children).
const buildLayoutFixture = () =>
  cytoscape({
    styleEnabled: true,
    style: LAYOUT_FIXTURE_STYLE,
    layout: { name: 'null' },
    elements: [
      { data: { id: 'a' }, group: 'nodes' as const },
      { data: { id: 'b' }, group: 'nodes' as const },
      { data: { id: 'c' }, group: 'nodes' as const },
      { data: { id: 'd' }, group: 'nodes' as const },
      { data: { id: 'e' }, group: 'nodes' as const },
      { data: { id: 'f' }, group: 'nodes' as const },
      { data: { id: 'ab', source: 'a', target: 'b' }, group: 'edges' as const },
      { data: { id: 'bc', source: 'b', target: 'c' }, group: 'edges' as const },
      { data: { id: 'cd', source: 'c', target: 'd' }, group: 'edges' as const },
      { data: { id: 'de', source: 'd', target: 'e' }, group: 'edges' as const },
      { data: { id: 'ef', source: 'e', target: 'f' }, group: 'edges' as const },
      { data: { id: 'fa', source: 'f', target: 'a' }, group: 'edges' as const },
    ],
  })

// A hub with many leaves at the same graph distance from it and from each
// other: a `stress` pass places them equidistant from the hub on a circle
// too small for `desiredEdgeLength: 320`'s worth of leaves to fit without
// their fixed-size boxes overlapping their neighbours on that circle. This
// is what makes the fixture actually exercise the second `sporeOverlap`
// pass below, instead of a topology small enough to never overlap.
const buildHubFixture = () =>
  cytoscape({
    styleEnabled: true,
    style: LAYOUT_FIXTURE_STYLE,
    layout: { name: 'null' },
    elements: [
      { data: { id: 'hub' }, group: 'nodes' as const },
      ...Array.from({ length: 16 }, (_, i) => ({
        data: { id: `leaf${i}` },
        group: 'nodes' as const,
      })),
      ...Array.from({ length: 16 }, (_, i) => ({
        data: { id: `edge${i}`, source: 'hub', target: `leaf${i}` },
        group: 'edges' as const,
      })),
    ],
  })

// Subjects with no relationships at all - the register-transcription shape
// (#308): every node is its own ELK component, so what this exercises is the
// component packing, not the layering.
const buildDisconnectedFixture = (count: number) =>
  cytoscape({
    styleEnabled: true,
    style: LAYOUT_FIXTURE_STYLE,
    layout: { name: 'null' },
    elements: Array.from({ length: count }, (_, i) => ({
      data: { id: `subject${i}` },
      group: 'nodes' as const,
    })),
  })

const countOverlappingPairs = (cy: cytoscape.Core): number => {
  const boxes = cy.nodes().map((node) => node.boundingBox())
  let overlaps = 0
  boxes.forEach((a, i) => {
    boxes.slice(i + 1).forEach((b) => {
      if (a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1) {
        overlaps++
      }
    })
  })
  return overlaps
}

// A leaf-only fixture drawn with the production stylesheet, so an edge's
// resting `curve-style` is the stylesheet's `round-taxi` and not headless
// cytoscape's default. `a serves b`, unnamed, so the label is the reading.
const buildStyledPair = (mode: Parameters<typeof buildStylesheet>[5] = 'routed') =>
  cytoscape({
    styleEnabled: true,
    style: buildStylesheet(true, true, false, true, true, mode),
    layout: { name: 'null' },
    elements: [
      { data: { id: 'a', label: 'a', wrapLabel: 'a' }, group: 'nodes' as const },
      { data: { id: 'b', label: 'b', wrapLabel: 'b' }, group: 'nodes' as const },
      { data: { id: 'c', label: 'c', wrapLabel: 'c' }, group: 'nodes' as const },
      {
        data: {
          id: 'ab',
          source: 'a',
          target: 'b',
          name: null,
          kindLabel: 'serving',
          coreKindLabel: 'serving',
        },
        group: 'edges' as const,
      },
      {
        data: {
          id: 'bc',
          source: 'b',
          target: 'c',
          name: 'hands over',
          kindLabel: 'flow',
          coreKindLabel: 'flow',
        },
        group: 'edges' as const,
      },
    ],
  })

describe('layout runs', () => {
  it.each(LAYOUT_MODES)('lays out %s with zero overlapping node bounding boxes', async (mode) => {
    const cy = buildLayoutFixture()
    await relayoutVisible(cy, 'top-down', mode)
    expect(countOverlappingPairs(cy)).toBe(0)
  })

  // The view says which way it runs (#274, ADR 0121). The DOWN pin was right
  // for a layer-band view and wrong for the others, and the format has
  // declared `presentation.direction` all along.
  it('runs the direction the view declares', () => {
    expect(rootLayoutOptions('top-down', 'layered')['elk.direction']).toBe('DOWN')
    expect(rootLayoutOptions('left-right', 'layered')['elk.direction']).toBe('RIGHT')
    // The default is the format's, not a second opinion held here.
    expect(rootLayoutOptions(DEFAULT_DIRECTION, 'layered')['elk.direction']).toBe('DOWN')
  })

  // Adopted on a sweep of every authored view in this repository (ADR 0121)
  // and kept by every mode: the modes differ in what happens to edges and to
  // which end sits above, never in how a layer is placed.
  it('places with NETWORK_SIMPLEX whichever way the view runs, in every mode (#274)', () => {
    for (const direction of ['top-down', 'left-right'] as const) {
      for (const mode of LAYOUT_MODES) {
        expect(rootLayoutOptions(direction, mode)['elk.layered.nodePlacement.strategy']).toBe(
          'NETWORK_SIMPLEX',
        )
      }
    }
  })

  // Nine subjects, no relationships (#308). Before the packing ratio was
  // pinned, the viewport's momentary shape (NaN headless) let ELK's component
  // packing emit one 172x1092 column. A grid has several lanes in both axes
  // and bounded elongation either way; asserted for both directions because
  // the packer breaks rows in the pre-rotation frame.
  it.each(['top-down', 'left-right'] as const)(
    'packs disconnected subjects into a grid, never one column, running %s (#308)',
    async (direction) => {
      const cy = buildDisconnectedFixture(9)
      await relayoutVisible(cy, direction, 'layered')
      const bb = cy.nodes().boundingBox()
      expect(bb.w / bb.h).toBeGreaterThan(0.5)
      expect(bb.w / bb.h).toBeLessThan(4)
      const xs = new Set(cy.nodes().map((node) => Math.round(node.position().x)))
      const ys = new Set(cy.nodes().map((node) => Math.round(node.position().y)))
      expect(xs.size).toBeGreaterThan(1)
      expect(ys.size).toBeGreaterThan(1)
      expect(countOverlappingPairs(cy)).toBe(0)
    },
  )

  // The packing ratio is this canvas's own, under ELK's own key. The bare
  // `aspectRatio` spelling existed only to overwrite the viewport ratio the
  // cytoscape-elk extension injected, and went with the extension (ADR 0147).
  it('pins the component packing ratio under its qualified key (#308)', () => {
    expect(rootLayoutOptions('top-down', 'layered')['elk.aspectRatio']).toBe('2.5')
    expect(rootLayoutOptions('top-down', 'layered')).not.toHaveProperty('aspectRatio')
  })

  // Layout has always resolved asynchronously - ELK answers behind a promise
  // even on the calling thread - and the canvas now says so in its types
  // (ADR 0147). Positions land when the promise does, through cytoscape's own
  // `preset` layout, which is what fires `layoutstop` for the saved-position
  // pin exactly once per run.
  it('resolves asynchronously and applies positions exactly once', async () => {
    const cy = buildHubFixture()
    const before = buildPositionMap(cy.nodes())
    let stops = 0
    cy.on('layoutstop', () => {
      stops += 1
    })
    const run = relayoutVisible(cy, 'top-down', 'layered')
    expect(buildPositionMap(cy.nodes())).toEqual(before)
    await run
    expect(buildPositionMap(cy.nodes())).not.toEqual(before)
    expect(stops).toBe(1)
  })

  // A view switch during a slow layout: the first run's answer describes a
  // graph the reviewer has left. The last request wins and the superseded
  // one applies nothing - not positions, not a fit, not a `layoutstop`.
  it('applies only the last of two overlapping runs', async () => {
    const cy = buildHubFixture()
    let stops = 0
    cy.on('layoutstop', () => {
      stops += 1
    })
    const first = relayoutVisible(cy, 'top-down', 'layered')
    const second = relayoutVisible(cy, 'left-right', 'layered')
    await Promise.all([first, second])
    expect(stops).toBe(1)
    // The hub's sixteen leaves stack in one layer beside it under RIGHT, so
    // the surviving layout is taller than it is wide; DOWN would be the
    // other way round.
    const bb = cy.nodes().boundingBox()
    expect(bb.h).toBeGreaterThan(bb.w)
  })

  it('resolves at once when nothing is visible, asking ELK nothing', async () => {
    const cy = buildLayoutFixture()
    cy.elements().style('display', 'none')
    let stops = 0
    cy.on('layoutstop', () => {
      stops += 1
    })
    await expect(relayoutVisible(cy, 'top-down', 'routed')).resolves.toBeUndefined()
    expect(stops).toBe(0)
  })

  // A fold relayouts, and the reader's eye is on the box they just clicked
  // (#473, ADR 0143). The anchor is read from the FINISHED layout - layout has
  // always resolved asynchronously, and reading it before ELK ran left the
  // translation a no-op - so the toggled node ends where it started, and the
  // rest of the graph moves around it.
  it('keeps the toggled box where the reader last saw it after a fold relayout', async () => {
    const cy = buildLayoutFixture()
    await relayoutVisible(cy, 'top-down', 'layered')
    const eye = { x: 1234, y: 567 }
    cy.getElementById('a').position(eye)
    // Settled through cytoscape's own event as well as the returned promise:
    // an implementation that forgot to await would resolve before ELK did,
    // and an assertion made in that gap would read the anchor before the
    // layout had moved it - green for the wrong reason.
    const settled = new Promise<void>((resolve) => cy.one('layoutstop', () => resolve()))
    await relayoutAfterFold(cy, 'left-right', 'layered', true, 'a')
    await settled
    expect(cy.getElementById('a').position()).toEqual(eye)
    // Everything else was placed relative to it, not left where it was.
    expect(countOverlappingPairs(cy)).toBe(0)
  })

  describe('routed modes (ADR 0147)', () => {
    it("draws every edge on ELK's route, and layered gives them back to the stylesheet", async () => {
      const cy = buildStyledPair('routed')
      await relayoutVisible(cy, 'top-down', 'routed')
      cy.edges().forEach((edge) => {
        expect(edge.hasClass('routed')).toBe(true)
        expect(['segments', 'straight']).toContain(edge.style('curve-style'))
      })
      await relayoutVisible(cy, 'top-down', 'layered')
      cy.edges().forEach((edge) => {
        expect(edge.hasClass('routed')).toBe(false)
        expect(edge.style('curve-style')).toBe('taxi')
      })
    })

    // A route belongs to the placement ELK made. The saved-position pin lands
    // on `layoutstop`, before routes are drawn, so an edge with a pinned end
    // is never drawn on a route computed for where that end was.
    it('leaves an edge on the stylesheet when a saved position moved one of its ends', async () => {
      const cy = buildStyledPair('routed')
      cy.on('layoutstop', () => applySavedPositions(cy, { a: { x: 5000, y: 5000 } }))
      await relayoutVisible(cy, 'top-down', 'routed')
      expect(cy.getElementById('ab').hasClass('routed')).toBe(false)
      expect(cy.getElementById('ab').style('curve-style')).toBe('taxi')
      expect(cy.getElementById('bc').hasClass('routed')).toBe(true)
    })

    it('says the routed label as a source label where ELK reserved room for it', async () => {
      const cy = buildStyledPair('routed')
      await relayoutVisible(cy, 'top-down', 'routed')
      const edge = cy.getElementById('ab')
      expect(edge.style('label')).toBe('')
      expect(edge.style('source-label')).toBe('serves')
      expect(edge.numericStyle('source-text-offset')).toBeGreaterThan(0)
      // A named relationship says its name, routed or not.
      expect(cy.getElementById('bc').style('source-label')).toBe('hands over')
    })

    // The served element sits ABOVE what serves it under served-by; the
    // arrow still points at it, since only the layering turned.
    it('puts the served element above what serves it under served-by', async () => {
      const routed = buildStyledPair('routed')
      await relayoutVisible(routed, 'top-down', 'routed')
      expect(routed.getElementById('a').position().y).toBeLessThan(
        routed.getElementById('b').position().y,
      )
      const served = buildStyledPair('served-by')
      await relayoutVisible(served, 'top-down', 'served-by')
      expect(served.getElementById('b').position().y).toBeLessThan(
        served.getElementById('a').position().y,
      )
      expect(served.getElementById('ab').style('target-arrow-shape')).toBe('vee')
    })
  })

  // Square corners in every mode, by looking at the reference model: rounded
  // bends read as edges swerving where they meet a container's border. So
  // neither the stylesheet's taxi nor a routed edge asks for a radius.
  it('turns square corners, layered and routed alike', async () => {
    const cy = cytoscape({
      styleEnabled: true,
      style: buildStylesheet(true, true, false, true, true, 'routed'),
      layout: { name: 'null' },
      elements: buildLayoutFixture().elements().jsons() as cytoscape.ElementDefinition[],
    })
    expect(cy.edges().first().style('curve-style')).toBe('taxi')
    await relayoutVisible(cy, 'top-down', 'routed')
    const bent = cy.edges().filter((edge) => edge.style('curve-style') === 'segments')
    expect(bent.length).toBeGreaterThan(0)
    // Plain `segments` draws square corners whatever radius the defaults hold;
    // only `round-segments` would round them, and no route asks for it.
    expect(cy.edges().filter((edge) => edge.style('curve-style').startsWith('round')).length).toBe(0)
    bent.forEach((edge) => {
      const parsed = edge as unknown as { pstyle(name: string): { bypass?: boolean } | null }
      expect(parsed.pstyle('segment-radii')?.bypass ?? false).toBe(false)
    })
  })

  // A saved layout keeps the routes it was drawing (ADR 0147). On the next
  // run the pin moves every subject to its saved place, so none sits where
  // ELK just put it and ELK's fresh routes fit nothing; the saved routes then
  // draw between every pair of pinned ends, and only the edges of the subject
  // the reader moved after the save fall back to the stylesheet.
  it('keeps the saved routes on every edge the reader did not disturb', async () => {
    const cy = cytoscape({
      styleEnabled: true,
      style: buildStylesheet(true, true, false, true, true, 'routed'),
      layout: { name: 'null' },
      elements: buildLayoutFixture().elements().jsons() as cytoscape.ElementDefinition[],
    })
    await relayoutVisible(cy, 'top-down', 'routed')
    // The snapshot a drag-save takes, shifted wholesale so the saved layout is
    // not ELK's own answer; the routes touching `a` were dropped by that drag.
    const shift = 1000
    const routes = Object.fromEntries(
      Object.entries(buildRouteMap(cy.edges()))
        .filter(([id]) => !cy.getElementById(id).connectedNodes().contains(cy.getElementById('a')))
        .map(([id, route]) => [
          id,
          { points: route.points.map((p) => ({ x: p.x + shift, y: p.y + shift })), labelAt: route.labelAt },
        ]),
    )
    expect(Object.keys(routes).length).toBe(4)
    const positions = Object.fromEntries(
      Object.entries(buildPositionMap(cy.nodes())).map(([id, p]) => [
        id,
        // `a` was moved after the save: its saved place is off its old routes.
        { x: p.x + shift + (id === 'a' ? 400 : 0), y: p.y + shift },
      ]),
    )
    // What the mount handler does on every layoutstop: pin the saved layout.
    cy.on('layoutstop', () => applySavedPositions(cy, positions))
    await relayoutVisible(cy, 'top-down', 'routed', true, { positions, routes })
    const touchingA = cy.getElementById('a').connectedEdges()
    expect(touchingA.length).toBe(2)
    touchingA.forEach((edge) => {
      expect(edge.hasClass('routed')).toBe(false)
      expect(edge.style('curve-style')).toBe('taxi')
    })
    cy.edges()
      .difference(touchingA)
      .forEach((edge) => {
        expect(edge.hasClass('routed')).toBe(true)
        // A two-point route is drawn straight, a bent one as segments.
        expect(['segments', 'straight']).toContain(edge.style('curve-style'))
      })
    // A discarded view yields no routes to pin, as it yields no positions.
    expect(effectiveSavedRoutes(routes, 'v', new Set(['v']))).toBeUndefined()
    expect(effectiveSavedRoutes(routes, 'v', new Set())).toBe(routes)
  })

  // A container's title sits in the band above its children, where a route
  // entering the box from above crosses it. An opaque ground under the title
  // keeps it legible; without one the route cuts through the letters.
  it('grounds a container title so a route entering the box does not cut through it', () => {
    const styleOf = (block: unknown): Record<string, unknown> =>
      ((block as { style?: Record<string, unknown> }).style ?? {})
    const parent = buildStylesheet(true, true, false, true).find(
      (block) => (block as { selector: string }).selector === 'node:parent',
    )
    expect(styleOf(parent)['text-background-opacity']).toBe(1)
    expect(styleOf(parent)['text-background-color']).toBe('#FFFFFF')
  })

  // What an edge says is decided in one place, and the stylesheet asks it in
  // the layout's voice: the same unnamed serving reads "serves" where the
  // server is drawn above and "served by" where it is drawn below. Off, an
  // unnamed edge says nothing and a named one keeps its name.
  it("labels an unnamed edge with its reading in the layout's voice", () => {
    const cy = buildStyledPair('routed')
    expect(cy.getElementById('ab').style('label')).toBe('serves')
    expect(cy.getElementById('bc').style('label')).toBe('hands over')
    cy.style(buildStylesheet(true, true, false, true, true, 'served-by'))
    expect(cy.getElementById('ab').style('label')).toBe('served by')
    cy.style(buildStylesheet(true, true, false, true, false, 'served-by'))
    expect(cy.getElementById('ab').style('label')).toBe('')
    expect(cy.getElementById('bc').style('label')).toBe('hands over')
  })
})


// One press of the on-canvas zoom buttons (#308): a full quarter step, where
// a wheel notch at `wheelSensitivity: 0.1` barely moves, clamped only
// against runaway repeat-presses.
describe('steppedZoom', () => {
  it('steps a quarter up or down from where the viewport stands', () => {
    expect(steppedZoom(0.4, 1)).toBeCloseTo(0.5)
    expect(steppedZoom(0.5, -1)).toBeCloseTo(0.4)
  })

  it('clamps runaway presses at both ends', () => {
    expect(steppedZoom(0.02, -1)).toBe(0.02)
    expect(steppedZoom(10, 1)).toBe(10)
  })
})

describe('buildStylesheet ArchiMate notation', () => {
  const edgeRule = (
    sheet: cytoscape.StylesheetJsonBlock[],
    coreKindLabel: string,
  ): cytoscape.Css.Edge => {
    const rule = sheet.find(
      (block): block is cytoscape.StylesheetStyle =>
        'style' in block && block.selector === `edge[coreKindLabel = "${coreKindLabel}"]`,
    )
    if (rule === undefined) {
      throw new Error(`missing archimate edge rule for coreKindLabel "${coreKindLabel}"`)
    }
    return rule.style as cytoscape.Css.Edge
  }

  it('renders a realization edge as a dotted line with a hollow target triangle', () => {
    const style = edgeRule(buildStylesheet(false, false, false, true), 'realization')
    expect(style['line-style']).toBe('dotted')
    expect(style['source-arrow-shape']).toBe('none')
    expect(style['target-arrow-shape']).toBe('triangle')
    expect(style['target-arrow-fill']).toBe('hollow')
  })

  it('resolves a derived development kind to its core lineage style via coreKindLabel, not kindLabel', () => {
    const sheet = buildStylesheet(false, false, false, true)
    const cy = cytoscape({
      headless: true,
      styleEnabled: true,
      style: sheet,
      elements: [
        { data: { id: 'a' }, group: 'nodes' },
        { data: { id: 'b' }, group: 'nodes' },
        {
          data: { id: 'core-edge', source: 'a', target: 'b', coreKindLabel: 'realization', kindLabel: 'realization' },
          group: 'edges',
        },
        {
          // Simulates a `yarramate/development@1.0#implements` edge after
          // graph-projection.ts resolves its lineage: kindLabel stays
          // "implements", but coreKindLabel collapses onto "realization".
          data: { id: 'derived-edge', source: 'a', target: 'b', coreKindLabel: 'realization', kindLabel: 'implements' },
          group: 'edges',
        },
      ],
    })
    const core = cy.getElementById('core-edge')
    const derived = cy.getElementById('derived-edge')
    for (const prop of ['line-style', 'source-arrow-shape', 'target-arrow-shape', 'target-arrow-fill'] as const) {
      expect(derived.css(prop)).toEqual(core.css(prop))
    }
    expect(derived.css('line-style')).toBe('dotted')
    expect(derived.css('target-arrow-shape')).toBe('triangle')
    expect(derived.css('target-arrow-fill')).toBe('hollow')
  })

  // A compound container is an ordinary concept node that acquired children
  // (graphToElements sets `parent` from composition claims), so it carries the
  // same `aspect`, `layer`, and `kindLabel` as any leaf of its kind. That is
  // what makes the cascade order load-bearing: the per-aspect rules are
  // appended after `node:parent`, so an unscoped `node[aspect = "..."]` would
  // hand a container whatever shape its own kind implies and silently undo the
  // grouping-box presentation. Asserted through resolved style on real
  // elements rather than by reading the selector string, because the selector
  // being right is not the same claim as the cascade landing right.
  describe('compound containers', () => {
    const containerGraph = () => {
      const node = (id: string, parent?: string) => ({
        group: 'nodes' as const,
        data: {
          id,
          parent,
          label: id,
          wrapLabel: id,
          kindLabel: 'applicationComponent',
          aspect: 'active-structure',
          layer: 'application',
          status: null,
          hasAttestations: false,
          owner: null,
          ownerInitials: null,
        },
      })
      return cytoscape({
        headless: true,
        styleEnabled: true,
        style: buildStylesheet(true, true, true, true),
        elements: [node('container'), node('child', 'container'), node('leaf')],
      })
    }

    it('keeps the grouping-box shape a leaf of the same aspect does not get', () => {
      const cy = containerGraph()
      const container = cy.getElementById('container')
      const leaf = cy.getElementById('leaf')
      expect(container.isParent()).toBe(true)
      expect(container.css('shape')).toBe('roundrectangle')
      expect(container.css('border-style')).toBe('dashed')
      // Same aspect, no children: this is the rule the container must not take.
      expect(leaf.css('shape')).toBe('rectangle')
      expect(leaf.css('border-style')).toBe('solid')
    })

    it('draws its own kind glyph at full strength despite the faded fill', () => {
      const cy = containerGraph()
      const container = cy.getElementById('container')
      const leaf = cy.getElementById('leaf')
      // The glyph reaches a parent exactly as it reaches a leaf: same data,
      // same badge layer, and cytoscape has no compound-node carve-out in its
      // image drawing.
      expect(container.css('background-image')).toEqual(leaf.css('background-image'))
      expect(String(container.css('background-image'))).toMatch(/^data:image\/svg\+xml/)
      // The faded fill is the container's alone and never reaches the glyph,
      // which is why no `background-image-opacity` is pinned here.
      expect(container.numericStyle('background-opacity')).toBe(0.25)
      // One entry per image layer, so a container's single glyph reads as [1]
      // with nothing pinned - the same value the leaf resolves to.
      expect(container.numericStyle('background-image-opacity')).toEqual([1])
      expect(leaf.numericStyle('background-image-opacity')).toEqual([1])
    })
  })

  // There is no longer a notation to switch off, so the shape and arrow rules
  // are not a mode the stylesheet can be built without. A build that dropped
  // them would draw every kind as an undifferentiated box and every
  // relationship with the same line, which is what this asserts cannot happen.
  it('always carries the ArchiMate shape and arrow rules', () => {
    const sheet = buildStylesheet(true, true, true, true)
    expect(sheet.filter((block) => block.selector.startsWith('node[aspect')))
      .toHaveLength(Object.keys(ASPECT_SHAPES).length)
    expect(sheet.filter((block) => block.selector.startsWith('edge[coreKindLabel')))
      .toHaveLength(RELATIONSHIP_NOTATION.length)

    const bare = buildStylesheet(false, false, false, true)
    expect(bare.filter((block) => block.selector.startsWith('node[aspect')))
      .toHaveLength(Object.keys(ASPECT_SHAPES).length)
  })
})
