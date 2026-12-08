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
    const { act, panes } = watched('canvas-tab')
    expect(storage.writes).toEqual([])
    act({ type: 'rail.toggled' })
    expect(storage.writes).toHaveLength(1)
    expect(kept('canvas-tab')).toEqual(panes())
    act({ type: 'panes.set', tree: 'collapsed' })
    act({ type: 'panes.set' })
    expect(storage.writes).toHaveLength(1)
    act({ type: 'conversation.toggled' })
    expect(storage.writes).toHaveLength(2)
    expect(kept('canvas-tab')).toEqual({ ...defaults, tree: 'collapsed', stack: 'collapsed' })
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

  it('opens on what it wrote, as a remount does', () => {
    const first = watched('canvas-tab')
    first.act({ type: 'panes.set', tree: 'collapsed', stackWidth: 410 })
    expect(opening(undefined, 'canvas-tab')).toEqual(first.panes())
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
    expect(kept('canvas-tab')).toEqual({ ...defaults, tree: 'collapsed' })
    expect(kept('publish-dialog')).toEqual({ ...defaults, stack: 'collapsed' })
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
