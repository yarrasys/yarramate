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
  const open = SOURCE.lastIndexOf('export function GraphCanvas({', start)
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
  const callEnd = SOURCE.indexOf('cyRef.current.elements().remove()', at)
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
    // The early send reads the canvas again, so it has to run while the canvas
    // still draws the view that was dragged. Same-phase effects commit in
    // source order, so it is declared above every one that moves the canvas.
    // And they must be plain `useEffect`s: a `useLayoutEffect` runs before
    // every `useEffect` wherever it is written, so the order alone proves
    // nothing for one (the reviewer's mutation went unseen by a position check).
    const flush = at(FLUSH_ON_VIEW)
    const movers = [
      'activeViewIdRef.current = activeViewId',
      'const elements = graphToElements(',
      'previousFoldedRef.current = folded ?? new Set()',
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

  it('flushes in exactly those two places, and a discard still cancels', () => {
    expect(SOURCE.split('dragSaveHandleRef.current?.flush()').length - 1).toBe(2)
    const discard = SOURCE.slice(
      at('const discardSavedLayout = (): void => {'),
      at('const zoomStep = '),
    )
    expect(discard).toContain('dragSaveHandleRef.current?.cancelPending()')
    expect(discard).not.toContain('.flush()')
  })

  // Nothing about "unsettled" may stop a drop being queued: the delay saves as
  // it always did. The checks are on the early send alone, so a condition that
  // never clears costs that send and nothing more.
  it('checks the canvas on the early send only, and in the save only to say whether the editor may keep it', () => {
    const register = SOURCE.slice(at('export function registerDragSave('), at('interface GraphCanvasProps {'))
    const flush = register.slice(register.indexOf('const flush = () => {'), register.indexOf('const handler = (event'))
    expect(flush).toContain('layoutSettled(cy)')
    expect(flush).toContain('viewSettled()')
    expect(flush).toContain('dropGeneration === cy.scratch(LAYOUT_GENERATION)')
    // The drop reads the canvas too, to refuse an early send later; it never
    // decides whether the save is queued.
    const handler = register.slice(register.indexOf('const handler = (event'), register.indexOf("cy.on('dragfree'"))
    expect(handler).toContain('layoutSettled(cy) ? cy.scratch(LAYOUT_GENERATION) : NaN')
    expect(handler).toContain('timer = setTimeout(send, DRAG_SAVE_DEBOUNCE_MS)')
    expect(handler).not.toMatch(/if \(/)
    const rest = register.replace(flush, '').replace(handler, '')
    // The save asks the same two questions, for `drawn` and for nothing else:
    // the write itself is never conditional on them (#645).
    const drawn = rest.slice(rest.indexOf('const drawn ='), rest.indexOf('try {'))
    expect(drawn).toContain('layoutSettled(cy)')
    expect(drawn).toContain('viewSettled()')
    expect(drawn).toContain('scratch(PLACED) === true')
    expect(rest.replace(drawn, '')).not.toContain('layoutSettled(cy)')
    expect(rest.replace(drawn, '')).not.toContain('viewSettled()')
    const send = rest.slice(rest.indexOf('const send = () => {'), rest.indexOf('const flush = () => {') )
    expect(send).not.toMatch(/if \([^)]*drawn/)
    expect(send).toContain('        drawn,\n      )')
  })

  it('marks a node placed only where a layout ran, and only after the layout was applied', () => {
    const run = SOURCE.slice(at('async function runLayout('), at('const nestedPairEdges = ('))
    expect(run.indexOf('.run()')).toBeGreaterThan(-1)
    expect(run.indexOf('node.scratch(PLACED, true)')).toBeGreaterThan(run.indexOf('.run()'))
    expect(run.indexOf('if (cy.destroyed() || cy.scratch(LAYOUT_GENERATION) !== generation) return')).toBeLessThan(
      run.indexOf('node.scratch(PLACED, true)'),
    )
    // Cleared from every node as the FIRST thing a run does, before the empty
    // check and before anything that can fail or be superseded: the mark means
    // "placed by the latest layout asked for", so a run that ends early leaves
    // none. Marking stays after the run was applied.
    const clear = run.indexOf('node.removeScratch(PLACED)')
    expect(clear).toBeGreaterThan(-1)
    expect(clear).toBeLessThan(run.indexOf('if (collection.nodes().empty()) return'))
    expect(clear).toBeLessThan(run.indexOf('cy.scratch(LAYOUT_GENERATION, generation)'))
    expect(clear).toBeLessThan(run.indexOf('await layoutWithElk('))
    expect(run.slice(Math.max(0, clear - 40), clear)).toContain('cy.nodes().forEach')
    expect(run.split('removeScratch(PLACED)').length - 1).toBe(1)
    // Nothing else stamps it: a rebuild, a pin and a drag leave it as it was.
    expect(SOURCE.split('scratch(PLACED, true)').length - 1).toBe(1)
  })

  it('lets go of the dropped box at the save and at a cancel, and reads it before cancelling', () => {
    const register = SOURCE.slice(at('export function registerDragSave('), at('interface GraphCanvasProps {'))
    const cancel = register.slice(register.indexOf('const cancelPending = () => {'), register.indexOf('const send = () => {'))
    expect(cancel).toContain('dropped = null')
    const send = register.slice(register.indexOf('const send = () => {'), register.indexOf('const flush = () => {'))
    expect(send).toContain('dropped = null')
    const flush = register.slice(register.indexOf('const flush = () => {'), register.indexOf('const handler = ')
    )
    expect(flush.indexOf('const box = dropped')).toBeGreaterThan(-1)
    expect(flush.indexOf('const box = dropped')).toBeLessThan(flush.indexOf('cancelPending()'))
  })

  it('settles a layout in a finally, so one failed run cannot leave the canvas in flight', () => {
    const run = SOURCE.slice(at('async function runLayout('), at('const nestedPairEdges = ('))
    const finallyAt = run.indexOf('} finally {')
    expect(finallyAt).toBeGreaterThan(-1)
    expect(run.slice(finallyAt)).toContain('cy.scratch(SETTLED_GENERATION, Math.max(settled, generation))')
  })

  it('compares the active view with the view whose matches were drawn, not a flag', () => {
    expect(SOURCE).not.toContain('viewMatchesPendingRef')
    expect(SOURCE).toContain("const drawnViewIdRef = useRef(matchedIds === null ? '' : activeViewId)")
    const landed = SOURCE.slice(at('const matchedChanged = '), at('const quickFilterChanged = '))
    expect(landed).toContain('if (matchedChanged) drawnViewIdRef.current = activeViewId')
    const registration = SOURCE.slice(
      at('dragSaveHandleRef.current = registerDragSave('),
      at('// A dragged node\'s edges go back'),
    )
    expect(registration).toContain('() => drawnViewIdRef.current === activeViewIdRef.current')
  })

  it('hands a read-only editor a save that writes nothing, flushed or not', () => {
    // Every save, the flushed ones included, leaves the canvas through this
    // one prop, so a viewer's is the no-op.
    expect(APP).toContain('onSaveLayout={readOnly ? () => undefined : onSaveLayout}')
  })
})
