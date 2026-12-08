import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const root = vi.hoisted(() => ({ render: vi.fn(), unmount: vi.fn() }))
const createRoot = vi.hoisted(() => vi.fn(() => root))
vi.mock('react-dom/client', () => ({ createRoot }))

import { mountEditorWith, type EditorHost } from '../src/visual-app/mount.js'
import {
  contentBoxOf,
  openingShellBox,
  panesOf,
  PANES_STORAGE_PREFIX,
  shellOpening,
  shellResized,
  visualWorkspaceReducer,
  windowBox,
  type EditorPanes,
} from '../src/visual-app/workspace-state.js'

/**
 * #627: the sizes inside the editor follow its shell, not the window. These
 * are the pure halves of that: the box a mount opens on, and the action a
 * measured shell dispatches. The browser pass under `.scratch/measure.html`
 * is the proof that the shell measures what these assume.
 */

const WINDOW = { width: 1440, height: 900 }

describe('openingShellBox', () => {
  it('opens on the host’s box where the host has one', () => {
    expect(openingShellBox({ width: 620, height: 700 }, WINDOW)).toEqual({
      width: 620,
      height: 700,
    })
  })

  it('falls back to the window’s height for a host with no height of its own', () => {
    // The session page's bare div, before the first render: 0 tall.
    expect(openingShellBox({ width: 1440, height: 0 }, WINDOW)).toEqual(WINDOW)
  })

  it('falls back to the window’s width for a host that measures 0 wide', () => {
    expect(openingShellBox({ width: 0, height: 500 }, WINDOW)).toEqual({
      width: 1440,
      height: 500,
    })
  })

  it('falls back to the window where nothing was measured', () => {
    expect(openingShellBox(null, WINDOW)).toEqual(WINDOW)
  })

  it('holds a host taller than the window to the window, as the shell’s 100dvh does', () => {
    expect(openingShellBox({ width: 800, height: 2000 }, WINDOW)).toEqual({
      width: 800,
      height: 900,
    })
  })
})

describe('contentBoxOf', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('answers nothing where there is no layout to ask', () => {
    vi.stubGlobal('getComputedStyle', undefined)
    expect(contentBoxOf({ clientWidth: 1, clientHeight: 1 })).toBeNull()
    vi.stubGlobal('getComputedStyle', () => ({}))
    expect(contentBoxOf({})).toBeNull()
    expect(contentBoxOf(null)).toBeNull()
  })

  it('takes the padding off the element’s client box (the border is already outside it)', () => {
    vi.stubGlobal('getComputedStyle', () => ({
      paddingLeft: '10px',
      paddingRight: '6px',
      paddingTop: '4px',
      paddingBottom: '',
      borderLeftWidth: '1px',
      borderTopWidth: '2px',
    }))
    expect(contentBoxOf({ clientWidth: 638, clientHeight: 516 })).toEqual({ width: 622, height: 512 })
  })

  it('reads the layout size, not the painted box, as the observer does (#627)', () => {
    // A host scaling in as a dialog opens paints at 80% of the size it lays
    // out at; the observer will report the layout size, so the opening must.
    vi.stubGlobal('getComputedStyle', () => ({}))
    const scaled = {
      clientWidth: 1000,
      clientHeight: 500,
      getBoundingClientRect: () => ({ width: 800, height: 400 }),
    }
    expect(contentBoxOf(scaled)).toEqual({ width: 1000, height: 500 })
  })
})

describe('windowBox', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reads the window, and nothing where there is none', () => {
    vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 720 })
    expect(windowBox()).toEqual({ width: 1280, height: 720 })
    vi.stubGlobal('window', undefined)
    expect(windowBox()).toEqual({ width: 0, height: 0 })
  })
})

describe('shellResized', () => {
  it('turns a measured shell into the resize the clamps read', () => {
    expect(shellResized({ width: 620, height: 500 })).toEqual({
      type: 'viewport.resized',
      viewportWidth: 620,
      viewportHeight: 500,
    })
  })

  it('says nothing for a shell with no size, so a hidden shell keeps its widths', () => {
    expect(shellResized({ width: 0, height: 500 })).toBeNull()
    expect(shellResized({ width: 620, height: 0 })).toBeNull()
  })

  it('clamps the stack and the sections against the shell, not the window', () => {
    const wide = shellOpening(1440, 900, { stackWidth: 600 }).state
    const narrowed = visualWorkspaceReducer(
      wide,
      shellResized({ width: 620, height: 400 })!,
    )
    expect(narrowed.viewportWidth).toBe(620)
    expect(narrowed.viewportHeight).toBe(400)
    // 45% of 620 is under the floor, so the floor.
    expect(narrowed.conversation.width).toBe(320)
    // 400 less the headroom.
    expect(narrowed.conversation.chatHeight).toBe(240)
  })
})

describe('a shell narrower than the window (#627)', () => {
  const held = new Map<string, string>()
  const host: EditorHost = { open: () => () => undefined, send: () => undefined }

  beforeEach(() => {
    vi.clearAllMocks()
    held.clear()
    vi.stubGlobal('window', { innerWidth: 1440, innerHeight: 900 })
    vi.stubGlobal('getComputedStyle', () => ({}))
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => held.set(key, value),
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const element = (width: number, height: number) =>
    ({ clientWidth: width, clientHeight: height }) as unknown as Element

  it('opens already clamped to its host, and hands the shell the box it opened on', () => {
    const editor = mountEditorWith(element(620, 700), host, {})
    // Against the window it would open at 28% of 1440, 403.
    expect(editor.panes().stackWidth).toBe(320)
    const props = (root.render.mock.calls[0]![0] as { props: { openingBox?: unknown } }).props
    expect(props.openingBox).toEqual({ width: 620, height: 700 })
  })

  it('opens on the window for a host with no height, as the session page does', () => {
    const editor = mountEditorWith(element(1440, 0), host, {})
    expect(Math.round(editor.panes().stackWidth)).toBe(403)
    const props = (root.render.mock.calls[0]![0] as { props: { openingBox?: unknown } }).props
    expect(props.openingBox).toEqual(WINDOW)
  })

  it('says nothing and keeps nothing when the first measurement finds the box it opened on', () => {
    const told: EditorPanes[] = []
    const opening = shellOpening(620, 700, null, 'tab')
    const watchers = opening.watchers(0, () => ({ onPanesChange: (panes) => told.push(panes) }))
    const measured = visualWorkspaceReducer(
      opening.state,
      shellResized({ width: 620, height: 700 })!,
    )
    expect(measured).toBe(opening.state)
    watchers.observe(measured, 0)
    expect(told).toEqual([])
    expect(held.size).toBe(0)
  })

  it('keeps the reviewer’s width when the shell, not the reviewer, narrows it (#630)', () => {
    held.set(`${PANES_STORAGE_PREFIX}tab`, JSON.stringify({ stackWidth: 560 }))
    const told: EditorPanes[] = []
    const opening = shellOpening(1440, 900, null, 'tab')
    expect(panesOf(opening.state).stackWidth).toBe(560)
    const watchers = opening.watchers(0, () => ({ onPanesChange: (panes) => told.push(panes) }))
    const narrowed = visualWorkspaceReducer(
      opening.state,
      shellResized({ width: 620, height: 700 })!,
    )
    watchers.observe(narrowed, 0)
    // Told what is drawn, but the kept width is still the reviewer's.
    expect(told.map((panes) => panes.stackWidth)).toEqual([320])
    expect(JSON.parse(held.get(`${PANES_STORAGE_PREFIX}tab`)!)).toEqual({ stackWidth: 560 })
  })
})
