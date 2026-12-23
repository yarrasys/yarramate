import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// #473 phase 3, and the reason this file exists at all.
//
// `showConstraints` reached `graphToElements` at both call sites, typechecked,
// and was covered by unit tests and four mutations. It was still INERT in the
// app: the effect that rebuilds the elements listed `[graph,
// openQuestionCounts]`, so flipping the toggle re-rendered the component and
// re-ran nothing. Found by the ApertureX session reading cytoscape's own
// registration in a browser, on a PUBLISHED release, after I had written
// "wired, not just built" in the pull request. That feature is WITHDRAWN in
// 1.22.1 and will be re-landed as element state; `nesting` was the same defect,
// older and unreported, and it is fixed here.
//
// This is the third time in the programme that a feature passed its own tests
// and did nothing in the product: patterns in 1.4.0, folding in 1.20.0, rows in
// 1.22.0. Each time the seam was one layer out from whatever the tests drove.
// So the check is derived from the MECHANISM rather than from this instance: an
// effect that reads a prop and does not depend on it cannot react to it, and
// that is true of every effect in this file, including the ones not written yet.
//
// The convention is already the code's own. The elements effect says of
// `openQuestionCounts`: "listed for honesty, never an extra rerun."

const SOURCE = readFileSync(
  new URL('../src/visual-app/graph-canvas.tsx', import.meta.url),
  'utf8',
)

/** The props `GraphCanvas` destructures, which are what an effect can read. */
const propNames = (): readonly string[] => {
  const start = SOURCE.indexOf('}: GraphCanvasProps): React.ReactElement {')
  expect(start).toBeGreaterThan(-1)
  const open = SOURCE.lastIndexOf('function GraphCanvasDrawing({', start)
  expect(open).toBeGreaterThan(-1)
  return SOURCE.slice(open, start)
    .split('\n')
    .slice(1)
    .map((line) => line.trim().replace(/,$/, ''))
    .filter((name) => /^[a-zA-Z][a-zA-Z0-9]*$/.test(name))
}

/**
 * The effect that REBUILDS the element set, and its dependency array.
 *
 * Narrowed to this one deliberately. A blanket sweep over every effect
 * over-fires: the cytoscape mount runs once by design, and the fold effect
 * reads the graph while depending on `folded` alone so that a fold does not
 * also trigger a full relayout. Both are decisions. What is NOT a decision is
 * an input to `graphToElements` that nothing re-triggers, and that is the
 * failure this file exists for, twice over.
 */
const elementsEffect = (): { readonly deps: readonly string[]; readonly call: string; readonly line: number } => {
  const at = SOURCE.indexOf('const elements = graphToElements(')
  expect(at).toBeGreaterThan(-1)
  // The rebuild itself (the remove and the add) is `rebuildElements`'s since
  // #726; the call that hands it the definitions ends the element build.
  const callEnd = SOURCE.indexOf('rebuildElements(cyRef.current', at)
  const depsOpen = SOURCE.indexOf('}, [', callEnd)
  const depsClose = SOURCE.indexOf(']', depsOpen)
  return {
    call: SOURCE.slice(at, callEnd),
    deps: SOURCE.slice(depsOpen + 4, depsClose)
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
    line: SOURCE.slice(0, depsOpen).split('\n').length,
  }
}

const mentions = (body: string, name: string): boolean =>
  new RegExp(`(?<![\\w.'"\`])${name}(?![\\w:])`).test(body)

describe('every input to the element build can rebuild the elements', () => {
  const props = propNames()
  const effect = elementsEffect()

  it('found the props and the effect, or it is asserting nothing', () => {
    // Guard against the parse degrading to an empty sweep, which would make
    // the assertion below vacuously true - the inert-fixture shape.
    expect(props).toContain('nesting')
    expect(props).toContain('memberships')
    expect(effect.call).toContain('graphToElements(')
    expect(effect.deps.length).toBeGreaterThan(0)
  })

  it('lists every prop passed into graphToElements', () => {
    // `folded` is the one exemption, and it is a decision rather than an
    // omission: the fold effect below rebuilds with the reader's eye anchored
    // on the box they clicked, and depending on it here would relayout the
    // whole canvas on every fold. The assertion after this one pins it, so
    // satisfying this one by adding everything cannot quietly undo it.
    const OWNED_ELSEWHERE = ['folded']
    const passed = props
      .filter((name) => mentions(effect.call, name))
      .filter((name) => !OWNED_ELSEWHERE.includes(name))
    const missing = passed.filter((name) => !effect.deps.includes(name))
    expect(
      missing,
      `graph-canvas.tsx:${effect.line} passes ${missing.join(', ')} into ` +
        `graphToElements and does not depend on it. A change to it re-renders ` +
        `the component and rebuilds nothing, so the feature is inert in the ` +
        `app while its own tests stay green.`,
    ).toEqual([])
  })

  it('does not depend on `folded`, which has its own effect', () => {
    // Not an oversight: a fold rebuilds through the anchored path so the
    // reader's eye stays where they clicked. Pinned so that satisfying the
    // assertion above by adding everything does not quietly undo it.
    expect(effect.deps).not.toContain('folded')
  })
})

// #641: a drag-save still waiting out its delay is sent when the view changes
// and when the canvas unmounts. The save reads the canvas when it is sent, so
// the early send has to run while the canvas still draws the view that was
// dragged (the effect order below), and on unmount while the session's host is
// up, which is a claim about React's teardown order. The suite has no DOM to
// mount the component in, so both are pinned here from the source, the way this
// file pins the element build, and were proven in a browser first (mountEditor,
// a drag, then `unmount()` inside the 500ms: the save reached the host before
// its stop).
describe('a pending layout save is sent, not dropped (#641)', () => {
  const APP = readFileSync(new URL('../src/visual-app/App.tsx', import.meta.url), 'utf8')
  const SESSION = readFileSync(
    new URL('../src/visual-app/session-client.tsx', import.meta.url),
    'utf8',
  )
  const FLUSH_ON_VIEW = 'dragSaveHandleRef.current?.flush()\n  }, [activeViewId])'

  const at = (needle: string, from = 0): number => {
    const found = SOURCE.indexOf(needle, from)
    expect(found, `graph-canvas.tsx no longer contains ${needle}`).toBeGreaterThan(-1)
    return found
  }

  it('flushes on a view change before any effect that moves the canvas to the new view, all of them plain useEffects', () => {
    // The early send writes the record of the view that was dragged (ADR 0170),
    // and the fold overrides that ride with it are the shell's at that moment,
    // so it has to run before the canvas moves to the new view. Same-phase
    // effects commit in source order, so it is declared above every one that
    // moves the canvas.
    // And they must be plain `useEffect`s: a `useLayoutEffect` runs before
    // every `useEffect` wherever it is written, so the order alone proves
    // nothing for one (the reviewer's mutation went unseen by a position check).
    const flush = at(FLUSH_ON_VIEW)
    const movers = [
      'activeViewIdRef.current = activeViewId',
      'const elements = graphToElements(',
      'previousFoldedRef.current = { folded: folded ?? new Set(), excluded }',
      'applyFilter(cyRef.current, matchedIds, quickFilterText)',
    ]
    for (const marker of movers) {
      const markerAt = at(marker)
      expect(flush, `${marker} is declared above the view-switch flush`).toBeLessThan(markerAt)
      const opener = Math.max(
        SOURCE.lastIndexOf('useEffect(', markerAt),
        SOURCE.lastIndexOf('useLayoutEffect(', markerAt),
      )
      expect(SOURCE.slice(opener, opener + 10), `${marker} sits in a plain useEffect`).toBe('useEffect(')
    }
    // The one layout effect in the file is the unmount flush.
    expect(SOURCE.split('useLayoutEffect(').length - 1).toBe(1)
    // After the effect that hands the canvas the current `onSaveLayout`, so
    // the flush goes through this render's closure, not the last one's.
    expect(flush).toBeGreaterThan(at('onSaveLayoutRef.current = onSaveLayout'))
  })

  it('flushes on unmount from a layout effect, which cleans up before the session stops its host', () => {
    // On unmount React runs layout-effect cleanups first and passive ones
    // after, parent before child. The session lives in a parent and stops its
    // host in a passive cleanup, so a flush from the canvas's own passive
    // cleanup lands after the stop, where a host that drops sends once
    // stopped loses it. Measured in a browser: the passive form wrote nothing.
    expect(SOURCE).toMatch(
      /useLayoutEffect\(\s*\(\) => \(\) => \{\s*dragSaveHandleRef\.current\?\.flush\(\)\s*\},\s*\[\],?\s*\)/,
    )
    const mountCleanup = SOURCE.slice(
      at('dragSaveHandleRef.current?.dispose()') - 400,
      at('dragSaveHandleRef.current?.dispose()') + 100,
    )
    expect(mountCleanup).not.toContain('.flush()')
  })

  it("keeps the session's host open and stop in a plain useEffect, so the canvas's layout cleanup runs first", () => {
    // The mirror of the pin above. A `useLayoutEffect` here cleans up in the
    // layout phase too, and being the parent, before the canvas: `stop` and
    // then `send`, the #641 bug again, with every test green.
    const open = SESSION.indexOf('hostRef.current.open({')
    expect(open).toBeGreaterThan(-1)
    const declaration = SESSION.slice(SESSION.lastIndexOf('useEffect(', open) - 20, open)
    expect(declaration).toMatch(/\n\s*useEffect\(\(\) => \{\s*const stop = $/)
    expect(declaration).not.toContain('useLayoutEffect')
  })

  it('flushes in exactly those two places and once the host is back (#660), and a discard empties the record and forgets the save', () => {
    expect(SOURCE.split('dragSaveHandleRef.current?.flush()').length - 1).toBe(3)
    // The third: a save that went nowhere goes out only after the host has
    // shown its copies, and after a view that left has taken its save with it.
    const back = SOURCE.slice(at('if (!hostSpokeRef.current) return'), at('// Send a pending drag-save when the active view changes'))
    expect(back).toContain('if (!unsentRef.current) return')
    expect(back).toContain('dragSaveHandleRef.current?.flush()')
    expect(at('knownViewsRef.current = forgetViewsThatLeft(')).toBeLessThan(at('if (!hostSpokeRef.current) return'))
    const discard = SOURCE.slice(
      at('const discardSavedLayout = (): void => {'),
      at('const zoomStep = '),
    )
    expect(discard).toContain('arrangements.discard(view)')
    expect(discard).toContain('dragSaveHandleRef.current?.forget(view)')
    expect(discard).not.toContain('.flush()')
    // Emptied before the layout starts, so the layout has nothing to pin.
    expect(discard.indexOf('arrangements.discard(view)')).toBeLessThan(discard.indexOf('relayoutVisible('))
  })

  // #644 put four checks on the early send because a save read the canvas, and
  // the canvas could be something else by then. A save reads the record
  // (ADR 0170), so there is nothing to check and nothing that can stay "in
  // flight": the send is unconditional, and none of the state that fed the
  // checks exists any more.
  it('has no canvas check on the early send, and none of the state that fed them', () => {
    const register = SOURCE.slice(at('export function registerDragSave('), at('// What the canvas knows about its boxes'))
    const flush = register.slice(register.indexOf('const flush = () => {'), register.indexOf('const handler = '))
    expect(flush).not.toMatch(/inside\(\)|layoutSettled|viewSettled|dropGeneration|LAYOUT_GENERATION/)
    expect(SOURCE).not.toContain('layoutSettled')
    expect(SOURCE).not.toContain('SETTLED_GENERATION')
    expect(SOURCE).not.toContain('drawnViewIdRef')
    expect(SOURCE).not.toContain('viewSettled')
  })

  it('reads nothing off the canvas to build a save', () => {
    // The two things that fill the record read the canvas at the moment they
    // happen: the boxes a drop moved, and the boxes a layout placed. A save
    // reads the record, and the send is a callback into the shell.
    const register = SOURCE.slice(at('export function registerDragSave('), at('// What the canvas knows about its boxes'))
    expect(register).not.toContain('positionsOf(')
    expect(register).not.toContain('buildRouteMap(')
    expect(SOURCE).not.toContain('buildPositionMap')
    expect(APP).toContain('layoutPayloadFor(')
  })

  it('takes the picture when the matches land, and a layout takes its ticket when it starts', () => {
    const landed = SOURCE.slice(at('const matchedChanged = '), at('const quickFilterChanged = '))
    expect(landed).toContain('if (matchedChanged) pictureRef.current = picture')
    // The ticket is made with the call, so it names the picture then on screen;
    // it is not rebuilt where the run lands.
    expect(SOURCE).toContain('arrangementTicket(cy, arrangements, pictureRef.current, quickFilterTextForTicket())')
    const registration = SOURCE.slice(
      at('dragSaveHandleRef.current = registerDragSave('),
      at('// A dragged node\'s edges go back'),
    )
    expect(registration).toContain('pictureRef.current')
    expect(registration).not.toContain('activeViewIdRef.current')
  })

  it('clearing a filter lays an unlaid view out through the one decision, with the ticket and the record\'s answer (#662)', () => {
    const effect = SOURCE.slice(at('const quickBefore = '), at('// Discard the saved layout of the view on screen'))
    // The text before the change is read before it is overwritten.
    expect(effect.indexOf('const quickBefore = quickFilterTextRef.current')).toBeLessThan(
      effect.indexOf('quickFilterTextRef.current = quickFilterText'),
    )
    const branch = effect.slice(effect.indexOf('quickFilterChanged &&'), effect.indexOf('framingRef.current?.fitAndRemember()'))
    expect(branch).toContain('layOutOnFilterCleared(')
    expect(branch).toContain('arrangements.laid(pictureRef.current.viewId)')
    expect(branch).toContain('relayoutVisible(')
    expect(branch).toContain('ticketFor(cyRef.current)')
    // The ticket's own rule is the canvas's: a blank filter hides nothing.
    expect(SOURCE).toContain("const whole = picture.own && quickFilterText.trim() === ''")
  })

  it('applies the record\'s pins when a run lands and reports what it placed in a finally', () => {
    const run = SOURCE.slice(at('async function runLayout('), at('const nestedPairEdges = ('))
    // Pins are read after the awaited layout, not before it (rule 4).
    expect(run.indexOf('ticket?.pins()')).toBeGreaterThan(run.indexOf('await layoutWithElk('))
    const finallyAt = run.indexOf('} finally {')
    expect(finallyAt).toBeGreaterThan(-1)
    expect(run.slice(finallyAt)).toContain('ticket?.landed(forLayout, ids, released)')
    // The old pin on `layoutstop` is gone: pins come from the ticket alone.
    expect(SOURCE).not.toContain("cy.on('layoutstop'")
  })

  it('hands a read-only editor no record: it keeps no drops, so nothing is queued or saved', () => {
    expect(APP).toContain('keepsDrops={!readOnly}')
    expect(APP).not.toContain('readOnly ? () => undefined : onSaveLayout')
    const record = SOURCE.slice(at('export function recordDrop('), at('interface GraphCanvasProps {'))
    expect(record).toContain("if (picture.viewId === '' || !keepsDrops) return ''")
  })
})

// A fold keeps the toggled box under the reader's eye by moving the viewport,
// and reads where that box is on screen BEFORE the elements are rebuilt, because
// a rebuilt box has no place yet to be read from (#647, ADR 0170). Nothing
// mounts the canvas here, so the two halves are pinned in the source; the
// behaviour itself is in `visual-canvas-fit.test.ts`.
describe('a fold pans the viewport and never slides a box (#647)', () => {
  const fold = SOURCE.slice(
    SOURCE.indexOf('export async function relayoutAfterFold('),
    SOURCE.indexOf('function rescueIfOffScreen('),
  )
  it('moves the viewport and no node after the layout placed it', () => {
    expect(fold).toContain('cy.panBy({ x: dx, y: dy })')
    expect(fold).not.toContain('.position({')
    expect(fold).not.toMatch(/cy\.nodes\(\)\.forEach/)
  })

  it('reads the screen place before the rebuild and hands it on', () => {
    const effect = SOURCE.slice(
      SOURCE.indexOf('const previousFoldedRef = useRef'),
      SOURCE.indexOf('// Mark every subject a diagnostic named.'),
    )
    const read = effect.indexOf('touched.renderedPosition()')
    expect(read).toBeGreaterThan(-1)
    // The remove is `rebuildElements`'s (#726): the read comes before that call.
    expect(read).toBeLessThan(effect.indexOf('rebuildElements('))
    // The call ends with the screen place and then, for a fold with no anchor,
    // the answer a landing gives (#636).
    expect(effect).toContain('anchorScreen,\n      framesWhileOurs(framingRef),\n    )')
  })

  it('gives a fold of several boxes no anchor, and passes the one anchor it has to both reads', () => {
    const effect = SOURCE.slice(
      SOURCE.indexOf('const previousFoldedRef = useRef'),
      SOURCE.indexOf('// Mark every subject a diagnostic named.'),
    )
    // Exactly one box changed: that box. Fold every instance, Unfold everything
    // or a selection of several: none, so the layout frames the whole picture.
    expect(effect).toContain('const anchorId = changed.length === 1 ? changed[0]! : null')
    // The same id is read for its screen place and handed to the fold.
    expect(effect).toContain('anchorId === null ? null : cy.getElementById(anchorId)')
    expect(effect).toMatch(/showKindLabels,\s*anchorId,/)
  })

  it('leaves a run a newer layout superseded alone', () => {
    expect(fold).toContain('cy.scratch(LAYOUT_GENERATION) !== generation')
    expect(fold.indexOf('cy.scratch(LAYOUT_GENERATION) !== generation')).toBeLessThan(
      fold.indexOf('cy.panBy('),
    )
  })
})

// A filter answer repeats the query and not the Responsibility setting, so the
// editor remembers which setting each ask carried and hands it to the answer
// (ADR 0170, rule 1). The session hook is not mounted in a test, so the wiring
// is pinned here; the bookkeeping itself is `settleAsk`, tested in
// `visual-app-state.test.ts`.
describe('a filter answer is settled against the ask that carried its Responsibility setting (rule 1)', () => {
  const SESSION = readFileSync(
    new URL('../src/visual-app/session-client.tsx', import.meta.url),
    'utf8',
  )
  const APP = readFileSync(new URL('../src/visual-app/App.tsx', import.meta.url), 'utf8')

  it('records every ask, the re-ask a model frame causes included', () => {
    // The hook's `filter` asks through `askFilter` with its own refs (#670),
    // and `askFilter` records the ask: its setting, and the view it is for.
    // visual-session-frames.test.ts drives `askFilter` itself.
    expect(SESSION).toContain('{ origin: filterOriginRef, asks: asksRef, extras: filterExtrasRef, send }')
    expect(SESSION).toContain('stateRef.current.activeView,')
    expect(SESSION).toContain('{ query, showResponsibility, ...askedForView(origin, activeView) }')
    // The re-ask moved into `handleServerFrame` (#656); a behavioural test in
    // visual-session-frames.test.ts pins that it is recorded as well.
    expect(SESSION).toContain(
      'showResponsibility: env.extras.current.showResponsibility',
    )
  })

  it('settles the answer against its own ask, not against whatever was asked last', () => {
    expect(SESSION).toContain(
      'const settled = settleAsk(env.asks.current, frame.result.query, env.remembered.current)',
    )
    // The asks it passes over are kept for their late answers (#670).
    expect(SESSION).toContain('env.remembered.current = settled.remembered')
    expect(SESSION).toContain('showResponsibility: settled.showResponsibility')
    expect(SESSION).toContain('tie: settled.tie')
    expect(SESSION).toMatch(/visualAppActionsForFrame\(frame, env\.origin\.current, asked\)/)
  })

  it('the damage rule is told the memberships as well as the graph', () => {
    const call = SOURCE.slice(SOURCE.indexOf('boxes ??= containersUnderAnyNesting('))
    expect(call.slice(0, call.indexOf('})'))).toContain('memberships,')
  })

  it('forgets every waiting and every remembered ask when the connection goes, so a late answer is unasked', () => {
    const connected = SESSION.slice(SESSION.indexOf('connected: (up) => {'), SESSION.indexOf('session: () => ({'))
    expect(connected).toContain(
      'if (!up) {\n          asksRef.current = []\n          rememberedRef.current = []\n          layoutSavesRef.current?.gone()\n        }',
    )
    expect(connected).toContain(
      'lost: () => {\n        asksRef.current = []\n        rememberedRef.current = []\n        layoutSavesRef.current?.gone()',
    )
  })

  it('hands the canvas the picture the answer drew, and nothing before there is one', () => {
    expect(APP).toContain('picture={state.activeFilter?.picture ?? NO_PICTURE}')
  })
  // Slice 3 (#646): saved folds are read back. The suite has no DOM to mount
  // the shell in, so the wiring is pinned from the source and was proven in a
  // browser: the record's folds go into the view application, the folds of a
  // host copy that was news are reported after the render, and the person's
  // unsaved-fold flag is settled by a save, Discard and leaving every view.
  it('applies the record\'s folds when a view is applied, not the raw model frame', () => {
    expect(APP).toMatch(/presentationActionsFor\(\s*view\.presentation,\s*arrangements\.foldsOf\(view\.id\),\s*\)/)
    expect(APP).not.toContain('presentationActionsFor(view.presentation)')
  })

  it('reports the folds of a host copy the record took after the render, never from inside it', () => {
    expect(SOURCE).toContain('if (took && !tookCopyRef.current.includes(view)) tookCopyRef.current.push(view)')
    const drain = SOURCE.slice(SOURCE.indexOf('const views = tookCopyRef.current.splice(0)'))
    expect(drain.slice(0, 400)).toContain('if (arrangements.pins(view) === null) continue')
    expect(drain.slice(0, 400)).toContain('onHostFoldsRef.current?.(view, arrangements.foldsOf(view) ?? NO_HELD_FOLDS)')
    // The call sits in an effect, not in the render that took the copy.
    expect(SOURCE.slice(SOURCE.indexOf('onHostFoldsRef.current = onHostFolds'), SOURCE.indexOf('const views = tookCopyRef')))
      .toContain('useEffect(() => {')
  })

  it('applies a host copy\'s folds only through the shell\'s rule', () => {
    expect(APP).toContain('const action = foldActionFromHost(')
    expect(APP).toContain('if (action !== null) dispatchWorkspace(action)')
  })

  it('settles the person\'s unsaved folds when a save lands (or is sent, for a host not known to answer), on Discard and on leaving every view', () => {
    // #691: sent is not landed. The send settles them only for a host that is
    // not known to answer; an answer settles them for one that is, and a
    // refusal leaves them. The decisions are `foldActionOnSend` and
    // `foldActionAfterAnswer` (test/layout-save-folds.test.ts drives them).
    const save = APP.slice(APP.indexOf('const settleAtSend = foldActionOnSend('), APP.indexOf('const settleAtSend = foldActionOnSend(') + 400)
    expect(save).toContain('arrangements.answering()')
    expect(save).toContain('if (settleAtSend !== null) dispatchWorkspace(settleAtSend)')
    expect(APP).toContain('onDiscardLayout={() => dispatchWorkspace({ type: "fold.settled" })}')
    const leave = APP.slice(APP.indexOf('if (state.activeView === "") {'), APP.indexOf('if (state.activeView === "") {') + 400)
    expect(leave).toContain('dispatchWorkspace({ type: "fold.settled" })')
    // The canvas tells the shell when Discard is pressed.
    expect(SOURCE).toContain('onDiscardLayout?.()')
  })

  // #642: `saveLayout()` is a path no test of the pure pieces drives end to end,
  // so the seams are pinned here: handle, pointer, shell, canvas.
  it('hands the shell the canvas\'s save through the same send a drop uses, and the pointer asks it only while connected', () => {
    // The canvas offers it beside the fit, and it goes through the record.
    const offered = SOURCE.slice(SOURCE.indexOf('// `saveLayout()` (#642): through the same send'))
    expect(offered.slice(0, 700)).toContain('saveRecordNow(')
    expect(offered.slice(0, 700)).toContain('(view) => onSaveLayoutRef.current(view) === true')
    expect(offered.slice(0, 700)).toContain('pictureRef.current')
    expect(offered.slice(0, 700)).toContain('keepsDropsRef.current')
    expect(offered.slice(0, 700)).toContain('connected,')
    // What it answers is what the send answered, and the pinned view is redrawn.
    expect(offered.slice(0, 1100)).toContain('return sent')
    expect(offered.slice(0, 1100)).toContain('redraw((n) => n + 1)')
    // The shell keeps it for the pointer and answers false with the host away.
    expect(APP).toContain('canvasSaveRef.current = png === null ? null : (saveNow ?? null)')
    expect(APP).toContain('canvasSaveRef.current?.(connectedRef.current) ?? false')
    // The shell's callback tells the truth about whether a frame went out.
    const save = APP.slice(APP.indexOf('if (payload === null) return false;'))
    expect(save.slice(0, 900)).toContain('saveLayout(payload);')
    expect(save.slice(0, 1000)).toContain('return true;')
  })

  it('never asks the canvas whether it may save: no layout-running check on this path', () => {
    const fn = SOURCE.slice(SOURCE.indexOf('export function saveRecordNow('), SOURCE.indexOf('const NO_HELD_FOLDS'))
    expect(fn).not.toMatch(/running|isLaying|layoutBusy|pending/i)
    expect(fn).toContain('arrangements.pinWhole(view)')
    // The connection is asked before anything touches the record.
    expect(fn.indexOf('if (!connected) return false')).toBeGreaterThan(-1)
    expect(fn.indexOf('if (!connected) return false')).toBeLessThan(fn.indexOf('arrangements.pinWhole(view)'))
    // Forgotten only after the send is known to have gone.
    expect(fn.indexOf('send(view)')).toBeLessThan(fn.indexOf('handle.forget(view)'))
    // ...and only when it went: a send that did not go puts the record back first.
    expect(fn.indexOf('arrangements.restore(view, before)')).toBeLessThan(fn.indexOf('handle.forget(view)'))
    expect(fn.indexOf('arrangements.snapshot(view)')).toBeLessThan(fn.indexOf('arrangements.pinWhole(view)'))
  })
})

// #655: the hold, the reporter and the open-view rules are tested by behaviour
// in visual-open-view.test.ts. What cannot be had that way is the ORDER of two
// effects in the shell, which nothing mounts, so it is pinned here.
describe('the host is told which view is open from one effect, after the opening-view effect (#655)', () => {
  const APP = readFileSync(new URL('../src/visual-app/App.tsx', import.meta.url), 'utf8')

  it('declares the reporting effect after the effect that applies the host\'s opening view, and runs it every render', () => {
    const opening = APP.indexOf('holdOpening(viewReport, state, initialView);')
    const reporting = APP.indexOf('viewReport.see(openViewOf(state));')
    expect(opening).toBeGreaterThan(-1)
    expect(reporting).toBeGreaterThan(opening)
    // No dependency list: a title that changed under the same id must reach the
    // comparison too.
    expect(APP.slice(reporting, reporting + 80)).toContain('});')
    expect(APP).toContain('(error) => reportHostFailure(error)')
  })

  // #654: `view: null` skips the opening view's query for the one commit in
  // which the shell clears to All subjects. The skip is read by the effect that
  // applies a view, so the flag has to be set before the clear and read first.
  it('view: null holds, flags the skip, then clears; the view-applying effect reads the flag first', () => {
    const nullBranch = APP.slice(APP.indexOf('if (initialView === null) {'), APP.indexOf('if (state.views.some((view) => view.id === initialView)) {'))
    expect(nullBranch).toContain('holdOpening(viewReport, state, initialView);')
    expect(nullBranch).toContain('const opening = openingOnAllSubjects(state);')
    expect(nullBranch).toContain('if (opening.skipViewQuery) skipOpeningView.current = true;')
    expect(nullBranch).toContain('if (opening.clear) showAllSubjects();')
    expect(nullBranch.indexOf('skipOpeningView.current = true;')).toBeLessThan(nullBranch.indexOf('showAllSubjects();'))
    const applying = APP.slice(APP.indexOf('const appliedViewRef = useRef'))
    expect(applying.indexOf('if (skipOpeningView.current) {')).toBeLessThan(applying.indexOf('if (state.activeView === "") {'))
    expect(applying.slice(0, 260)).toContain('skipOpeningView.current = false;')
    // The skip effect comes after the one that sets it.
    expect(APP.indexOf('if (initialView === null) {')).toBeLessThan(APP.indexOf('const appliedViewRef = useRef'))
  })

  it('showView(null) reaches the reducer as the host\'s own clear, through the pointer the shell hands up', () => {
    const SESSION = readFileSync(new URL('../src/visual-app/session-client.tsx', import.meta.url), 'utf8')
    expect(SESSION).toContain("dispatch({ type: 'filter.cleared', toAll: true })")
    expect(SESSION).toContain('showAllSubjects,')
    const pointer = APP.slice(APP.indexOf('shellPointerFor('), APP.indexOf('}, [onReady, navigate, viewReport, showAllSubjects]);'))
    expect(pointer).toContain('() => viewReport.current(),\n        showAllSubjects,\n')
    // The row keeps the plain action: a focus's one escape.
    expect(APP).toContain('onClearView={clearFilter}')
  })

  it('hands the handle the reporter\'s own last value, so view() and the callback cannot disagree', () => {
    expect(APP).toContain('() => viewReport.current(),')
  })
})

// #668: the record and the queued save of a view that left the list are
// forgotten by an effect that must commit BEFORE the flush on a view switch,
// because the frame that removes the open view also moves `activeViewId`. The
// behaviour is tested in graph-canvas-record.test.ts; only the order is pinned.
describe('a view that left the list is forgotten before the flush on a view switch (#668)', () => {
  const APP = readFileSync(new URL('../src/visual-app/App.tsx', import.meta.url), 'utf8')

  it('forgets in an effect declared before the view-switch flush, and the shell hands the canvas the list', () => {
    const forgets = SOURCE.indexOf('knownViewsRef.current = forgetViewsThatLeft(')
    const flush = SOURCE.indexOf('dragSaveHandleRef.current?.flush()\n  }, [activeViewId])')
    expect(forgets).toBeGreaterThan(-1)
    expect(flush).toBeGreaterThan(forgets)
    // The effect is a real effect over the list, not a stub that returns: it
    // reads the list the shell hands in, passes it with the record and the
    // queue's handle, keeps what it returned for the next frame, and re-runs
    // when the list does.
    const effect = SOURCE.slice(SOURCE.lastIndexOf('useEffect(() => {', forgets), flush)
    expect(effect).toContain('if (listedViewIds === undefined) return')
    expect(effect).toContain(
      'forgetViewsThatLeft(\n      knownViewsRef.current,\n      listedViewIds,\n      arrangements,\n      dragSaveHandleRef.current,\n    ).known',
    )
    expect(effect).toContain('[listedViewIds, arrangements]')
    expect(APP).toContain('listedViewIds={listedViewIds}')
    // One array per list, so the effect runs once per list and not per render.
    expect(APP).toContain('state.views.map(({ id }) => id)')
  })
})

// #660: the shell sends nothing while the host is away, and says so, BEFORE the
// record is read: reading it for a save marks it sent. And every answer to a
// layout save reaches the record, which is what makes a drop written.
describe('a save that cannot reach the host leaves the record alone (#660)', () => {
  const APP = readFileSync(new URL('../src/visual-app/App.tsx', import.meta.url), 'utf8')
  const CLIENT = readFileSync(new URL('../src/visual-app/session-client.tsx', import.meta.url), 'utf8')

  it('the shell answers false while the connection is down, before it builds the payload', () => {
    const save = APP.slice(APP.indexOf('onSaveLayout={(viewId) => {'), APP.indexOf('onHostFolds={(viewId, folds) => {'))
    const refuses = save.indexOf('if (!connectedRef.current) return false;')
    expect(refuses).toBeGreaterThan(-1)
    expect(refuses).toBeLessThan(save.indexOf('layoutPayloadFor('))
  })

  it('the drag send goes through sendDragSave, and a save that did not go is remembered', () => {
    const wired = SOURCE.slice(
      SOURCE.indexOf('dragSaveHandleRef.current = registerDragSave('),
      SOURCE.indexOf('const disposeRoutes = registerRouteInvalidation(cy)'),
    )
    expect(wired).toContain('sendDragSave(arrangements, view, (id) => onSaveLayoutRef.current(id))')
    expect(wired).toContain('if (!sent) unsentRef.current = true')
    expect(wired).toContain('return sent')
  })

  it('every answer to a layout save reaches the record, and a lost connection counts them unwritten', () => {
    // The answer reaches the record, and then the folds it carried (#691).
    expect(APP).toContain('const answered = settleLayoutSave(arrangements, result);')
    expect(APP).toContain('declared: () => arrangements.declared(),')
    expect(APP).toContain('gone: () => arrangements.unanswered(),')
    expect(CLIENT).toContain("if (frame.kind === 'layout-save-result') {\n          layoutSavesRef.current?.result(frame.result)")
    // A host that declares it answers is trusted from its `ready`, and the
    // connection going is told where it happens, not on the next render, which
    // would clear a declaration made in the same tick as a mount.
    expect(CLIENT).toContain("frame.snapshot.capabilities.layoutSaveResults === true")
    expect(CLIENT).toContain('layoutSavesRef.current?.declared()')
    expect(CLIENT).toContain('layoutSavesRef.current?.gone()')
    expect(APP).not.toContain('arrangements.unanswered();')
  })
})

// #666: the band the "Saved layout in force" notice holds is measured from the
// notice itself and handed to the canvas when the notice comes or goes, as the
// toolbar's band is. The suite has no DOM to measure in, so the wiring is pinned
// here from the source; what a fit does with the band is in
// `visual-canvas-fit.test.ts`, and the browser pass is the proof of both.
describe('the saved-layout notice reserves its band (#666)', () => {
  const effect = (): string => {
    const close = SOURCE.indexOf('}, [savedLayoutShown])')
    expect(close, 'no effect depends on savedLayoutShown').toBeGreaterThan(-1)
    return SOURCE.slice(SOURCE.lastIndexOf('useEffect(() => {', close), close)
  }

  it('measures the notice it renders, not an assumed height', () => {
    expect(SOURCE).toContain('className="saved-layout-pill" role="status" ref={savedLayoutPillRef}')
    expect(effect()).toContain('savedLayoutPillRef.current')
    const hold = SOURCE.slice(SOURCE.indexOf('export function holdNoticeBand('))
    expect(hold.slice(0, hold.indexOf('\n}\n'))).toContain('noticeBand(container.bottom')
  })

  it('hands the band and the framing to holdNoticeBand, which decides whether anything is refitted', () => {
    const body = effect()
    expect(body).toContain('holdNoticeBand(')
    expect(body).toContain('framingRef.current')
    // The refit is not the effect's to make: only the function that knows what is under the notice makes it.
    expect(body).not.toContain('refitIfOurs')
    expect(body).toContain('pill === null ? null : pill.getBoundingClientRect()')
  })
})

// #636: which triggers keep a viewport the reviewer has moved and which frame.
// The effects run only in a browser, so the wiring is pinned here from the
// source; what a landing does with the answer it is given is in
// `visual-canvas-fit.test.ts`, and the browser pass is the proof of both.
describe('which layout triggers keep the reviewer\'s viewport (#636)', () => {
  const KEEPS = 'framesWhileOurs(framingRef)'
  /** The text of one `relayoutVisible(` or `runLayout(` call that starts at `from`. */
  const callAt = (from: number): string => {
    const open = SOURCE.indexOf('(', from)
    let depth = 0
    for (let at = open; at < SOURCE.length; at += 1) {
      if (SOURCE[at] === '(') depth += 1
      if (SOURCE[at] === ')' && (depth -= 1) === 0) return SOURCE.slice(from, at + 1)
    }
    throw new Error('unbalanced call')
  }

  // What each effect DECIDES is `decideLanding`'s, and test/visual-canvas-fit
  // runs the real sequences of events through it. What these pin is that both
  // effects ask it, and with the picture on screen and not with the view the
  // last graph rebuild happened to be for (#636, review B2).
  it('the graph effect and the filter effect both ask decideLanding, and stamp what it returns', () => {
    const graph = SOURCE.slice(SOURCE.indexOf("kind: 'graph',") - 80)
    expect(graph.slice(0, 220)).toContain('decideLanding(landingMemoryRef.current')
    expect(graph.slice(0, 260)).toContain('pictureView: pictureRef.current.viewId')
    const call = callAt(SOURCE.indexOf('void runLayout(', SOURCE.indexOf("kind: 'graph',")))
    expect(call).toContain(`landing.keeps ? ${KEEPS} : undefined`)
    const matched = SOURCE.slice(SOURCE.indexOf("kind: 'matched',") - 80)
    expect(matched.slice(0, 200)).toContain('decideLanding(landingMemoryRef.current')
    for (const field of ['pictureView: picture.viewId', 'previousPictureView', 'queryKey: matchedQueryKey', 'previousQueryKey', 'viewChanged']) {
      expect(matched.slice(0, 500)).toContain(field)
    }
    const relayout = callAt(SOURCE.indexOf('void relayoutVisible(', SOURCE.indexOf("kind: 'matched',")))
    expect(relayout).toContain(`landing.keeps ? ${KEEPS} : undefined`)
    expect(SOURCE.split('landingMemoryRef.current = landing.memory').length - 1).toBe(2)
    // No second memory of "the view": that was the defect.
    expect(SOURCE).not.toContain('graphViewRef')
  })

  it('Discard, Direction, Layout mode, a view switch and the #662 clear pass no answer, so they frame', () => {
    const discard = callAt(
      SOURCE.indexOf('void relayoutVisible(', SOURCE.indexOf('const discardSavedLayout')) - 0,
    )
    expect(discard).not.toContain('framesWhileOurs')
    const cleared = callAt(
      SOURCE.indexOf('void relayoutVisible(', SOURCE.indexOf('layOutOnFilterCleared(\n        quickBefore')),
    )
    expect(cleared).not.toContain('framesWhileOurs')
    // The only other users of the answer are the graph effect, the filter
    // effect's re-delivered answer and the fold: three, and the definition.
    expect(SOURCE.split(KEEPS).length - 1).toBe(3)
  })

  it('an anchored fold never fits, and a fold with no anchor frames only while the framing is ours', () => {
    const fold = SOURCE.slice(SOURCE.indexOf('export async function relayoutAfterFold('))
    const body = fold.slice(0, fold.indexOf('\n}\n'))
    expect(body).toContain("? () => 'keep'")
    expect(body).toContain(': mayFitUnanchored')
    const effect = SOURCE.slice(SOURCE.indexOf('void relayoutAfterFold('))
    expect(effect.slice(0, effect.indexOf('}, [folded, excluded])'))).toContain(KEEPS)
  })
})
