import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  conversationWidthBounds,
  createVisualWorkspaceState,
  openingWorkspaceState,
  PANES_STORAGE_PREFIX,
  panesOf,
  readStoredPanes,
  SESSION_PAGE_PANES_KEY,
  shellOpening,
  shellWatchers,
  visualWorkspaceReducer,
  type EditorPanes,
  type VisualWorkspaceAction,
  type VisualWorkspaceState,
} from '../src/visual-app/workspace-state.js'

/**
 * #619 item 1, ADR 0167: the editor keeps its panes under the key a host names.
 * Storage is a fake put where the browser's would be, as the style preset's
 * tests do, so every read and write is counted. The restore is the opening
 * state the handle and the shell both build; the write is the panes watcher's,
 * driven the way the shell drives it after each commit.
 */
const VIEWPORT = 1440
const defaults = panesOf(createVisualWorkspaceState(VIEWPORT, 900))
const bounds = conversationWidthBounds(VIEWPORT)
/** The defaults as they are kept: the width rounded (the default is 403.2). */
const rounded = { ...defaults, stackWidth: Math.round(defaults.stackWidth) }

interface FakeStorage {
  readonly held: Map<string, string>
  readonly reads: string[]
  readonly writes: Array<readonly [string, string]>
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const fakeStorage = (
  initial: Record<string, string> = {},
  refuse: { readonly read?: boolean; readonly write?: boolean } = {},
): FakeStorage => {
  const held = new Map(Object.entries(initial))
  const reads: string[] = []
  const writes: Array<readonly [string, string]> = []
  return {
    held,
    reads,
    writes,
    getItem: (key) => {
      // Only the panes' own keys: opening also reads the style preset's.
      if (key.startsWith(PANES_STORAGE_PREFIX)) reads.push(key)
      if (refuse.read === true) throw new Error('refused')
      return held.get(key) ?? null
    },
    setItem: (key, value) => {
      if (key.startsWith(PANES_STORAGE_PREFIX)) writes.push([key, value])
      if (refuse.write === true) throw new Error('QuotaExceededError')
      held.set(key, value)
    },
  }
}

const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
let storage: FakeStorage
const install = (fake: FakeStorage) => {
  storage = fake
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: fake,
  })
}
beforeEach(() => install(fakeStorage()))
afterEach(() => {
  if (previous === undefined) Reflect.deleteProperty(globalThis, 'localStorage')
  else Object.defineProperty(globalThis, 'localStorage', previous)
})

const keep = (key: string, value: unknown) =>
  storage.held.set(
    PANES_STORAGE_PREFIX + key,
    typeof value === 'string' ? value : JSON.stringify(value),
  )

const opening = (panes?: Partial<EditorPanes> | null, key?: string, width = VIEWPORT) =>
  panesOf(openingWorkspaceState(width, 900, panes, key))

/** A shell's watcher over the real reducer: each `act` is a commit. */
const watched = (key: string | undefined, start?: VisualWorkspaceState) => {
  let workspace = start ?? openingWorkspaceState(VIEWPORT, 900, undefined, key)
  const told: EditorPanes[] = []
  const watchers = shellWatchers(
    workspace,
    0,
    () => ({ onPanesChange: (panes) => told.push(panes) }),
    key,
  )
  const act = (action: VisualWorkspaceAction) => {
    workspace = visualWorkspaceReducer(workspace, action)
    watchers.observe(workspace, 0)
  }
  return { act, told, drag: watchers.dragging, panes: () => panesOf(workspace) }
}

describe('a mount opens on the panes kept under its key (#619)', () => {
  it('opens on what is kept when the host states nothing', () => {
    keep('canvas-tab', { tree: 'collapsed', stack: 'collapsed', stackWidth: 400 })
    expect(opening(undefined, 'canvas-tab')).toEqual({
      tree: 'collapsed',
      stack: 'collapsed',
      stackWidth: 400,
    })
    expect(storage.reads).toEqual([`${PANES_STORAGE_PREFIX}canvas-tab`])
  })

  it("lets the host's panes win key by key, and what is kept fill the rest", () => {
    keep('canvas-tab', { tree: 'collapsed', stack: 'collapsed', stackWidth: 400 })
    expect(opening({ stack: 'open' }, 'canvas-tab')).toEqual({
      tree: 'collapsed',
      stack: 'open',
      stackWidth: 400,
    })
    expect(opening({ stackWidth: 360 }, 'canvas-tab')).toEqual({
      tree: 'collapsed',
      stack: 'collapsed',
      stackWidth: 360,
    })
  })

  it.each([
    ['text that is not JSON', '{tree: collapsed'],
    ['null', 'null'],
    ['a number', '42'],
    ['a string', '"collapsed"'],
    ['an array', '["collapsed"]'],
    ['wrong types and spellings', { tree: 'Collapsed', stack: 5, stackWidth: '400' }],
    ['a null width', { stackWidth: null }],
    // Not a pane key at all: only what a pane can take is read, so a stored
    // action type cannot become one.
    ['a key that names an action', { type: 'rail.toggled' }],
  ])('opens on the defaults for %s, without throwing', (_, junk) => {
    keep('canvas-tab', junk)
    expect(opening(undefined, 'canvas-tab')).toEqual(defaults)
  })

  it('keeps the good keys of a value with some bad ones, and ignores extra keys', () => {
    keep('canvas-tab', { tree: 'collapsed', stack: 'sideways', stackWidth: 'wide', colour: 'red' })
    expect(opening(undefined, 'canvas-tab')).toEqual({ ...defaults, tree: 'collapsed' })
  })

  it('clamps a kept width to the window it opens in, and leaves the kept value alone', () => {
    keep('canvas-tab', { stackWidth: 5000 })
    expect(opening(undefined, 'canvas-tab').stackWidth).toBe(bounds.max)
    expect(opening(undefined, 'canvas-tab', 760).stackWidth).toBe(
      conversationWidthBounds(760).max,
    )
    expect(storage.held.get(`${PANES_STORAGE_PREFIX}canvas-tab`)).toBe('{"stackWidth":5000}')
    expect(storage.writes).toEqual([])
  })

  it('reads nothing without a key, or with an empty one', () => {
    keep('canvas-tab', { tree: 'collapsed' })
    expect(opening()).toEqual(defaults)
    expect(opening(undefined, '')).toEqual(defaults)
    expect(storage.reads).toEqual([])
  })

  it('opens on the defaults when storage refuses the read, or is not there', () => {
    install(fakeStorage({}, { read: true }))
    expect(() => opening(undefined, 'canvas-tab')).not.toThrow()
    expect(opening({ tree: 'collapsed' }, 'canvas-tab')).toEqual({ ...defaults, tree: 'collapsed' })
    // A sandboxed frame throws on reaching `localStorage` at all.
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => {
        throw new Error('SecurityError')
      },
    })
    expect(readStoredPanes('canvas-tab')).toBeUndefined()
    expect(opening(undefined, 'canvas-tab')).toEqual(defaults)
    Reflect.deleteProperty(globalThis, 'localStorage')
    expect(opening(undefined, 'canvas-tab')).toEqual(defaults)
  })
})

describe('a mount keeps its panes under its key as they settle (#619)', () => {
  const kept = (key: string) => {
    const raw = storage.held.get(PANES_STORAGE_PREFIX + key)
    return raw === undefined ? undefined : (JSON.parse(raw) as unknown)
  }

  it('writes once per settled change, nothing at mount, nothing for a change that changes nothing', () => {
    const { act } = watched('canvas-tab')
    expect(storage.writes).toEqual([])
    act({ type: 'rail.toggled' })
    expect(storage.writes).toHaveLength(1)
    // Only what was set: the tree.
    expect(kept('canvas-tab')).toEqual({ tree: 'collapsed' })
    act({ type: 'panes.set', tree: 'collapsed' })
    act({ type: 'panes.set' })
    expect(storage.writes).toHaveLength(1)
    act({ type: 'conversation.toggled' })
    expect(storage.writes).toHaveLength(2)
    expect(kept('canvas-tab')).toEqual({ tree: 'collapsed', stack: 'collapsed' })
  })

  it('writes nothing while a drag holds, and the width it lets go at once', () => {
    const { act, drag } = watched('canvas-tab')
    drag(true)
    for (const width of [380, 400, 420]) act({ type: 'conversation.resized', width })
    expect(storage.writes).toEqual([])
    drag(false)
    expect(storage.writes).toHaveLength(1)
    expect(kept('canvas-tab')).toMatchObject({ stackWidth: 420 })
  })

  it('writes when a stack hidden mid-drag releases the hold', () => {
    const { act, drag } = watched('canvas-tab')
    drag(true)
    act({ type: 'conversation.resized', width: 420 })
    act({ type: 'panes.set', stack: 'collapsed' })
    expect(storage.writes).toHaveLength(1)
    expect(kept('canvas-tab')).toMatchObject({ stack: 'collapsed', stackWidth: 420 })
  })

  it('opens on what it wrote, as a remount does, and writes nothing for having reopened', () => {
    const first = watched('canvas-tab')
    first.act({ type: 'panes.set', tree: 'collapsed', stackWidth: 410 })
    expect(opening(undefined, 'canvas-tab')).toEqual(first.panes())
    // A width kept rounded reopens as that whole number: not a change, so the
    // reopened shell neither writes nor tells.
    install(fakeStorage())
    const tab = watched('canvas-tab')
    tab.act({ type: 'panes.set', stackWidth: 410.4 })
    expect(storage.writes).toHaveLength(1)
    const reopened = watched('canvas-tab')
    expect(reopened.panes().stackWidth).toBe(410)
    reopened.act({ type: 'panes.set' })
    reopened.act({ type: 'viewport.resized', viewportWidth: VIEWPORT, viewportHeight: 900 })
    expect(storage.writes).toHaveLength(1)
    expect(reopened.told).toEqual([])
  })

  it('touches no storage at all without a key', () => {
    const { act, drag, told } = watched(undefined)
    act({ type: 'rail.toggled' })
    drag(true)
    act({ type: 'conversation.resized', width: 400 })
    drag(false)
    expect(told).toHaveLength(2)
    expect(storage.reads).toEqual([])
    expect(storage.writes).toEqual([])
  })

  it('keeps two keys apart', () => {
    const tab = watched('canvas-tab')
    const dialog = watched('publish-dialog')
    tab.act({ type: 'rail.toggled' })
    dialog.act({ type: 'conversation.toggled' })
    expect(kept('canvas-tab')).toEqual({ tree: 'collapsed' })
    expect(kept('publish-dialog')).toEqual({ stack: 'collapsed' })
    expect(opening(undefined, 'canvas-tab')).toEqual({ ...defaults, tree: 'collapsed' })
    expect(opening(undefined, 'publish-dialog')).toEqual({ ...defaults, stack: 'collapsed' })
  })

  it('still tells the host and holds the panes when storage refuses the write', () => {
    install(fakeStorage({}, { write: true }))
    const { act, told, panes } = watched('canvas-tab')
    expect(() => act({ type: 'rail.toggled' })).not.toThrow()
    expect(storage.writes).toHaveLength(1)
    expect(told).toEqual([panes()])
    expect(panes().tree).toBe('collapsed')
  })
})

describe("the session server's own page (#619)", () => {
  // The page's entry renders `App` with no DOM to test it in, so this pins the
  // text: the standalone editor names its own key, as it keeps its own style.
  it('keeps its panes under yarramate-visual.panes.session', () => {
    const entry = readFileSync(
      new URL('../src/visual-app/main.tsx', import.meta.url),
      'utf8',
    )
    expect(entry).toMatch(/<App\s[^>]*panesKey=\{SESSION_PAGE_PANES_KEY\}/)
    expect(PANES_STORAGE_PREFIX + SESSION_PAGE_PANES_KEY).toBe('yarramate-visual.panes.session')
  })
})

/**
 * The rule (ADR 0167): storage keeps what the reviewer or the host set, key by
 * key. The window's clamp changes what is drawn, never what is kept.
 */
describe('what is kept is what was set, not what the window clamped (#619)', () => {
  const kept = (key = 'canvas-tab') => {
    const raw = storage.held.get(PANES_STORAGE_PREFIX + key)
    return raw === undefined ? undefined : (JSON.parse(raw) as unknown)
  }
  const resize = (viewportWidth: number): VisualWorkspaceAction => ({
    type: 'viewport.resized',
    viewportWidth,
    viewportHeight: 900,
  })
  const narrowMax = Math.round(conversationWidthBounds(760).max)

  it('keeps a wide width through a narrow window, a change made there, and the way back', () => {
    keep('canvas-tab', { tree: 'open', stack: 'open', stackWidth: 600 })
    const { act, told, panes } = watched('canvas-tab')
    act(resize(760))
    // Drawn and told at the clamp, not kept.
    expect(panes().stackWidth).toBeCloseTo(conversationWidthBounds(760).max)
    expect(told).toHaveLength(1)
    expect(storage.writes).toEqual([])
    expect(kept()).toEqual({ tree: 'open', stack: 'open', stackWidth: 600 })
    act({ type: 'rail.toggled' })
    expect(kept()).toEqual({ tree: 'collapsed', stack: 'open', stackWidth: 600 })
    act(resize(1440))
    expect(opening(undefined, 'canvas-tab')).toEqual({ tree: 'collapsed', stack: 'open', stackWidth: 600 })
  })

  it('keeps a width the reviewer drags to on a narrow window', () => {
    keep('canvas-tab', { tree: 'open', stack: 'open', stackWidth: 600 })
    const narrow = openingWorkspaceState(760, 900, undefined, 'canvas-tab')
    expect(panesOf(narrow).stackWidth).toBeCloseTo(conversationWidthBounds(760).max)
    const { act, drag } = watched('canvas-tab', narrow)
    drag(true)
    act({ type: 'conversation.resized', width: 330 })
    drag(false)
    expect(kept()).toMatchObject({ stackWidth: 330 })
  })

  it('keeps a width dragged to exactly the narrow window’s bound, and not a clamp that lands there', () => {
    keep('canvas-tab', { tree: 'open', stack: 'open', stackWidth: 330 })
    const narrow = openingWorkspaceState(760, 900, undefined, 'canvas-tab')
    const { act } = watched('canvas-tab', narrow)
    act({ type: 'conversation.resized', width: 5000 })
    expect(kept()).toMatchObject({ stackWidth: narrowMax })
    // Now kept at the bound; a wide window and back draws the same and keeps it.
    act(resize(1440))
    act(resize(760))
    expect(storage.writes).toHaveLength(1)
  })

  it('writes nothing for a clamp when nothing is kept yet, and no width on the first real change', () => {
    const { act } = watched('canvas-tab')
    act(resize(760))
    expect(storage.writes).toEqual([])
    act({ type: 'conversation.toggled' })
    expect(kept()).toEqual({ stack: 'collapsed' })
  })

  it('keeps no width the window gave a mount opened narrow, so a wide visit opens on the default', () => {
    const { act } = watched('canvas-tab', openingWorkspaceState(760, 900, undefined, 'canvas-tab'))
    act({ type: 'rail.toggled' })
    expect(kept()).toEqual({ tree: 'collapsed' })
    expect(opening(undefined, 'canvas-tab')).toEqual({ ...defaults, tree: 'collapsed' })
  })

  it("does not keep panes the host forced, only what changed after", () => {
    const forced = openingWorkspaceState(VIEWPORT, 900, { tree: 'collapsed', stack: 'collapsed' }, 'canvas-tab')
    const { act } = watched('canvas-tab', forced)
    act({ type: 'panes.set', stackWidth: 500 })
    expect(kept()).toEqual({ stackWidth: 500 })
    expect(opening(undefined, 'canvas-tab')).toEqual({ ...defaults, stackWidth: 500 })
  })

  it('reopens a partial kept value with the defaults for the panes never set', () => {
    keep('canvas-tab', { stack: 'collapsed' })
    expect(opening(undefined, 'canvas-tab')).toEqual({ ...defaults, stack: 'collapsed' })
  })

  it('keeps a width chosen on a narrow window even where a wide kept width clamps to it', () => {
    // A narrow tab opened on 330; a wide tab then keeps 600. Dragging the
    // narrow one to its bound is a choice, though 600's clamp lands there too.
    keep('canvas-tab', { stackWidth: 330 })
    const { act } = watched('canvas-tab', openingWorkspaceState(760, 900, undefined, 'canvas-tab'))
    keep('canvas-tab', { stackWidth: 600 })
    act({ type: 'conversation.resized', width: 5000 })
    expect(kept()).toEqual({ stackWidth: narrowMax })
  })

  it('reads a fractional clamp as the window, comparing rounded with rounded', () => {
    // The bound at 1001 is 450.45, drawn as is and kept as 450: the window's.
    keep('canvas-tab', { tree: 'open', stack: 'open', stackWidth: 600 })
    const { act, panes } = watched('canvas-tab')
    act(resize(1001))
    expect(panes().stackWidth).toBeCloseTo(450.45)
    expect(storage.writes).toEqual([])
    expect(kept()).toMatchObject({ stackWidth: 600 })
  })

  it('writes only the changed key the first time, nothing kept', () => {
    const { act } = watched('canvas-tab')
    act({ type: 'rail.toggled' })
    expect(Object.keys(kept() as object)).toEqual(['tree'])
  })

  it('does not write again when a change leaves what is kept as it is', () => {
    // Two shells on one key make the same choice: the second finds it kept.
    const first = watched('canvas-tab')
    const second = watched('canvas-tab')
    first.act({ type: 'rail.toggled' })
    second.act({ type: 'rail.toggled' })
    expect(storage.writes).toHaveLength(1)
    expect(second.told).toHaveLength(1)
  })

  it('lets two shells on one key keep each one’s own change', () => {
    const first = watched('canvas-tab')
    const second = watched('canvas-tab')
    first.act({ type: 'rail.toggled' })
    second.act({ type: 'panes.set', stackWidth: 500 })
    expect(kept()).toEqual({ tree: 'collapsed', stackWidth: 500 })
    second.act({ type: 'conversation.toggled' })
    first.act({ type: 'panes.set', stackWidth: 450 })
    expect(kept()).toEqual({ tree: 'collapsed', stack: 'collapsed', stackWidth: 450 })
  })

  it('keeps the width rounded, and compares rounded with rounded', () => {
    const { act } = watched('canvas-tab')
    act({ type: 'panes.set', stackWidth: 412.6 })
    expect(kept()).toMatchObject({ stackWidth: 413 })
    // 412.6 kept as 413 is the same width: a clamp check against it must not
    // read the drawn 412.6 as a change of its own.
    act({ type: 'rail.toggled' })
    expect(storage.writes).toHaveLength(2)
    expect(kept()).toMatchObject({ tree: 'collapsed', stackWidth: 413 })
  })
})

describe('one opening for the state and the watchers (#619)', () => {
  it('gives the watchers the key it opened with', () => {
    keep('canvas-tab', { tree: 'collapsed' })
    const opened = shellOpening(VIEWPORT, 900, undefined, 'canvas-tab')
    expect(panesOf(opened.state).tree).toBe('collapsed')
    const watchers = opened.watchers(0, () => ({}))
    watchers.observe(visualWorkspaceReducer(opened.state, { type: 'conversation.toggled' }), 0)
    expect(storage.writes).toHaveLength(1)
    expect(storage.writes[0]?.[0]).toBe(`${PANES_STORAGE_PREFIX}canvas-tab`)
  })
})
