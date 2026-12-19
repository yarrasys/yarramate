import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const root = vi.hoisted(() => ({
  render: vi.fn(),
  unmount: vi.fn(),
}))
const createRoot = vi.hoisted(() => vi.fn(() => root))

vi.mock('react-dom/client', () => ({ createRoot }))
import {
  mountEditor,
  mountEditorWith,
  RIGHT_SECTIONS,
  type DecorationMap,
  type EditorHost,
  type RightSectionId,
} from '../src/visual-app/mount.js'
import { layoutWithElk } from '../src/visual-app/elk-layout.js'
import type { SourceStore } from '../src/source-store.js'
import type { ResolvedWorkspace } from '../src/workspace.js'
import {
  conversationWidthBounds,
  createVisualWorkspaceState,
  editorPointerFor,
  openingWorkspaceState,
  panesOf,
  shellPointerFor,
  shellWatchers,
  stagedCountOf,
  visualWorkspaceReducer,
  type EditorPanes,
  normalizeSelectedElement,
  normalizeSelectedRelationship,
  type EditorPointer,
  type EditorPointerContext,
  type VisualWorkspaceAction,
} from '../src/visual-app/workspace-state.js'
import {
  initialVisualAppState,
  visualAppReducer,
  type VisualAppAction,
  type VisualAppState,
} from '../src/visual-app/state.js'
import type { YarramateOperation } from '../src/operations.js'
import type {
  CanvasEdge,
  CanvasGraph,
  CanvasNode,
} from '../src/graph-projection.js'

const host: EditorHost = {
  open: () => () => undefined,
  send: () => undefined,
}

const sections: readonly RightSectionId[] = ['properties', 'changes']

const PANES = { tree: 'open', stack: 'open', stackWidth: 358 } as const

/** The pane and staged-count half of a pointer context (#619). */
const REST = { workspace: createVisualWorkspaceState(1280, 800), stagedCount: 0 }

/** The `onReady` seam the mounted `App` element carries (#297). */
const onReadyOf = (
  call: readonly unknown[],
): ((pointer: EditorPointer) => void) =>
  (call[0] as { props: { onReady: (pointer: EditorPointer) => void } }).props
    .onReady

describe('mountEditorWith', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders into the host element and unmounts its rendered root', () => {
    const element = {} as Element

    const editor = mountEditorWith(element, host, sections)

    expect(createRoot).toHaveBeenCalledWith(element)
    expect(root.render).toHaveBeenCalledOnce()

    editor.unmount()

    expect(root.unmount).toHaveBeenCalledOnce()
  })

  it('mounts an author unless told otherwise, and threads the read-only posture (#298)', () => {
    mountEditorWith({} as Element, host, sections)
    mountEditorWith({} as Element, host, sections, true)

    const [authoring, reading] = root.render.mock.calls.map(
      ([element]) => (element as { props: { readOnly: boolean } }).props,
    )
    expect(authoring?.readOnly).toBe(false)
    expect(reading?.readOnly).toBe(true)
  })

  it('threads the initial decorations to the shell (#314)', () => {
    // The static option is the mount-time map; everything after it travels
    // through the handle's setDecorations instead.
    mountEditorWith({} as Element, host, sections, false, {
      'app.checkout': 'added',
      'checkout-serves-ledger': 'changed',
    })

    const rendered = (
      root.render.mock.calls[0]![0] as {
        props: { decorations: Record<string, string> }
      }
    ).props
    expect(rendered.decorations).toEqual({
      'app.checkout': 'added',
      'checkout-serves-ledger': 'changed',
    })
  })

  it('answers false, without throwing, before the shell hands its pointer up (#297)', () => {
    // The mocked render never runs `App`, so `onReady` never fires: exactly
    // the window between mounting and the shell's first render.
    const editor = mountEditorWith({} as Element, host, sections)

    expect(editor.select('app.checkout')).toBe(false)
    expect(editor.openDraft({ kind: 'goal' })).toBe(false)
    expect(editor.startConnection('app.checkout')).toBe(false)
    expect(editor.showView('current-state')).toBe(false)
    expect(editor.setDecorations({ 'app.checkout': 'added' })).toBe(false)
    expect(editor.refresh()).toEqual({
      applied: false,
      reason: 'not-mounted',
    })
  })

  it('threads the first-model callback to the shell (#532)', () => {
    const onFirstModel = vi.fn()
    mountEditorWith({} as Element, host, sections, false, undefined, undefined, undefined, onFirstModel)
    const rendered = root.render.mock.calls[0]![0] as { props: { onFirstModel?: () => void } }
    expect(rendered.props.onFirstModel).toBe(onFirstModel)
    // Threaded, not called: the shell calls it when the first model lands.
    expect(onFirstModel).not.toHaveBeenCalled()
  })

  it('threads the opening view to the shell, and nothing when none is asked for (#523)', () => {
    mountEditorWith({} as Element, host, sections, false, undefined, undefined, 'current-state')
    const opened = root.render.mock.calls[0]![0] as { props: { initialView?: string } }
    expect(opened.props.initialView).toBe('current-state')

    mountEditorWith({} as Element, host, sections)
    const plain = root.render.mock.calls[1]![0] as { props: { initialView?: string } }
    expect(plain.props.initialView).toBeUndefined()
  })

  /**
   * A caller-built host already owns delivery (#444): it speaks the protocol
   * and can push a `model` frame whenever it likes, which is the same refresh
   * by another route. Saying so is better than a bare false, which would read
   * as "nothing to refresh" and send a host looking for a bug.
   */
  it('declines to refresh a host it did not build, and says which it is', () => {
    const editor = mountEditorWith({} as Element, host, sections)
    const pointer = {
      select: vi.fn(() => true),
      openDraft: vi.fn(() => true),
      startConnection: vi.fn(() => true),
      showView: vi.fn(() => true),
      setDecorations: vi.fn(() => true),
      stagedPins: vi.fn(() => ({})),
      panes: vi.fn(() => PANES),
      setPanes: vi.fn(() => true),
      stagedCount: vi.fn(() => 0),
      fit: vi.fn(),
      saveLayout: vi.fn(() => true),
      view: vi.fn(() => null),
    }
    onReadyOf(root.render.mock.calls[0]!)(pointer)

    expect(editor.refresh()).toEqual({
      applied: false,
      reason: 'not-supported',
    })
    // Nothing was asked of the pointer: there is no store behind this host to
    // compare pins against.
    expect(pointer.stagedPins).not.toHaveBeenCalled()
  })

  /**
   * The pins go across unread. The handle reports what is staged and the store
   * that minted those revisions decides what they mean (ADR 0100), so this
   * asserts the handoff rather than any comparison.
   */
  it('hands the staged pins to a store-owning host and returns its verdict', () => {
    const refresh = vi.fn(() => ({ applied: true }) as const)
    const storeHost = { ...host, refresh }
    const editor = mountEditorWith({} as Element, storeHost, sections)
    const pins = { 'architecture/main.yaml': '3' }
    const pointer = {
      select: vi.fn(() => true),
      openDraft: vi.fn(() => true),
      startConnection: vi.fn(() => true),
      showView: vi.fn(() => true),
      setDecorations: vi.fn(() => true),
      stagedPins: vi.fn(() => pins),
      panes: vi.fn(() => PANES),
      setPanes: vi.fn(() => true),
      stagedCount: vi.fn(() => 0),
      fit: vi.fn(),
      saveLayout: vi.fn(() => true),
      view: vi.fn(() => null),
    }
    onReadyOf(root.render.mock.calls[0]!)(pointer)

    expect(editor.refresh()).toEqual({ applied: true })
    expect(refresh).toHaveBeenCalledWith(pins)
  })

  it('passes a refusal back to the host unchanged, naming the documents', () => {
    const refused = {
      applied: false,
      reason: 'staged-against-changed-documents',
      documents: ['architecture/main.yaml'],
    } as const
    const storeHost = { ...host, refresh: vi.fn(() => refused) }
    const editor = mountEditorWith({} as Element, storeHost, sections)
    onReadyOf(root.render.mock.calls[0]!)({
      select: vi.fn(() => true),
      openDraft: vi.fn(() => true),
      startConnection: vi.fn(() => true),
      showView: vi.fn(() => true),
      setDecorations: vi.fn(() => true),
      stagedPins: vi.fn(() => ({ 'architecture/main.yaml': '1' })),
      panes: vi.fn(() => PANES),
      setPanes: vi.fn(() => true),
      stagedCount: vi.fn(() => 0),
      fit: vi.fn(),
      saveLayout: vi.fn(() => true),
      view: vi.fn(() => null),
    })

    // The named documents are what a host puts in front of a reviewer, so
    // they have to survive the trip rather than collapse to a boolean.
    expect(editor.refresh()).toEqual(refused)
  })

  it('delegates each method to the pointer the shell hands up (#297)', () => {
    const editor = mountEditorWith({} as Element, host, sections)
    const pointer = {
      select: vi.fn(() => true),
      openDraft: vi.fn(() => true),
      startConnection: vi.fn(() => false),
      showView: vi.fn(() => true),
      setDecorations: vi.fn(() => true),
      stagedPins: vi.fn(() => ({})),
      panes: vi.fn(() => PANES),
      setPanes: vi.fn(() => true),
      stagedCount: vi.fn(() => 0),
      fit: vi.fn(),
      saveLayout: vi.fn(() => true),
      view: vi.fn(() => null),
    }
    onReadyOf(root.render.mock.calls[0]!)(pointer)

    expect(editor.select('app.checkout')).toBe(true)
    expect(pointer.select).toHaveBeenCalledWith('app.checkout')
    expect(editor.openDraft({ kind: 'goal' })).toBe(true)
    expect(pointer.openDraft).toHaveBeenCalledWith({ kind: 'goal' })
    // The pointer's own refusal travels back unchanged.
    expect(editor.startConnection('app.ledger')).toBe(false)
    expect(pointer.startConnection).toHaveBeenCalledWith('app.ledger')
    expect(editor.showView('current-state')).toBe(true)
    expect(pointer.showView).toHaveBeenCalledWith('current-state')
    // The whole map travels, replacement being the map's own contract (#314).
    expect(editor.setDecorations({ 'app.ledger': 'removed' })).toBe(true)
    expect(pointer.setDecorations).toHaveBeenCalledWith({
      'app.ledger': 'removed',
    })
  })

  it('still unmounts, and a disposed handle answers false again (#297)', () => {
    const editor = mountEditorWith({} as Element, host, sections)
    const pointer = {
      select: vi.fn(() => true),
      openDraft: vi.fn(() => true),
      startConnection: vi.fn(() => true),
      showView: vi.fn(() => true),
      setDecorations: vi.fn(() => true),
      stagedPins: vi.fn(() => ({})),
      panes: vi.fn(() => PANES),
      setPanes: vi.fn(() => true),
      stagedCount: vi.fn(() => 0),
      fit: vi.fn(),
      saveLayout: vi.fn(() => true),
      view: vi.fn(() => null),
    }
    onReadyOf(root.render.mock.calls[0]!)(pointer)

    editor.unmount()

    expect(root.unmount).toHaveBeenCalledOnce()
    expect(editor.select('app.checkout')).toBe(false)
    expect(pointer.select).not.toHaveBeenCalled()
    expect(editor.setDecorations({})).toBe(false)
    expect(pointer.setDecorations).not.toHaveBeenCalled()
  })

  it('saves the layout through the pointer, and answers false before the shell and after unmount (#642)', () => {
    const editor = mountEditorWith({} as Element, host, sections)
    // Before the shell's first render there is no pointer: nothing was saved.
    expect(editor.saveLayout()).toBe(false)
    const pointer = {
      select: vi.fn(() => true),
      openDraft: vi.fn(() => true),
      startConnection: vi.fn(() => true),
      showView: vi.fn(() => true),
      setDecorations: vi.fn(() => true),
      stagedPins: vi.fn(() => ({})),
      panes: vi.fn(() => PANES),
      setPanes: vi.fn(() => true),
      stagedCount: vi.fn(() => 0),
      fit: vi.fn(),
      saveLayout: vi.fn(() => true),
      view: vi.fn(() => null),
    }
    onReadyOf(root.render.mock.calls[0]!)(pointer)
    expect(editor.saveLayout()).toBe(true)
    expect(pointer.saveLayout).toHaveBeenCalledOnce()
    // The pointer's answer is the answer: a save that went nowhere is false.
    pointer.saveLayout.mockReturnValueOnce(false)
    expect(editor.saveLayout()).toBe(false)
    editor.unmount()
    expect(editor.saveLayout()).toBe(false)
    expect(pointer.saveLayout).toHaveBeenCalledTimes(2)
  })

  it('fits through the pointer, and is a quiet no-op before the shell and after unmount (#619)', () => {
    const editor = mountEditorWith({} as Element, host, sections)
    // Before the shell's first render there is no pointer: nothing throws,
    // nothing is returned.
    expect(editor.fit()).toBeUndefined()
    const pointer = {
      select: vi.fn(() => true),
      openDraft: vi.fn(() => true),
      startConnection: vi.fn(() => true),
      showView: vi.fn(() => true),
      setDecorations: vi.fn(() => true),
      stagedPins: vi.fn(() => ({})),
      panes: vi.fn(() => PANES),
      setPanes: vi.fn(() => true),
      stagedCount: vi.fn(() => 0),
      fit: vi.fn(() => 'leaked' as unknown as void),
      saveLayout: vi.fn(() => true),
      view: vi.fn(() => null),
    }
    onReadyOf(root.render.mock.calls[0]!)(pointer)

    // Returns nothing even where the pointer's fit answers something.
    expect(editor.fit()).toBeUndefined()
    expect(pointer.fit).toHaveBeenCalledOnce()

    editor.unmount()
    expect(editor.fit()).toBeUndefined()
    expect(pointer.fit).toHaveBeenCalledOnce()
  })
})

const node = (id: string, name: string): CanvasNode => ({
  id,
  localId: id.split('.').at(-1) ?? id,
  document: 'architecture/main.yaml',
  kind: 'yarramate/core@0.1#applicationComponent',
  kindLabel: 'applicationComponent',
  coreKindLabel: 'applicationComponent',
  portKinds: [],
  layer: 'application',
  aspect: 'active-structure',
  name,
  description: null,
  aka: [],
  status: null,
  owner: null,
  folder: null,
  distinctFrom: [],
  supersedes: [],
  constraints: [],
  references: [],
  presentIn: [],
  attestations: [],
})

const edge = (id: string, from: string, to: string): CanvasEdge => ({
  id,
  localId: id,
  document: 'architecture/main.yaml',
  kind: 'yarramate/core@0.1#serving',
  kindLabel: 'serving',
  coreKindLabel: 'serving',
  from,
  to,
  name: null,
  description: null,
  mode: null,
  content: null,
  status: null,
  references: [],
  presentIn: [],
})

const graph: CanvasGraph = {
  nodes: [node('app.checkout', 'Checkout'), node('app.ledger', 'Ledger')],
  edges: [edge('checkout-serves-ledger', 'app.checkout', 'app.ledger')],
}

/**
 * The pointer itself (#297, ADR 0118): the pure factory the shell binds to
 * its reducer. Each method dispatches the same action its on-screen twin
 * dispatches - asserted against the same normalizers the tap handlers run -
 * and answers false where nothing moved.
 */
describe('editorPointerFor', () => {
  const pointerOver = (
    given: Omit<EditorPointerContext, 'workspace' | 'stagedCount'>,
  ) => {
    const context: EditorPointerContext = {
      ...given,
      workspace: createVisualWorkspaceState(1280, 800),
      stagedCount: 0,
    }
    const dispatched: VisualWorkspaceAction[] = []
    const seeded: (string | undefined)[] = []
    const decorated: DecorationMap[] = []
    const navigated: string[] = []
    const pointer = editorPointerFor(
      () => context,
      (action) => dispatched.push(action),
      (kind) => seeded.push(kind),
      (decorations) => decorated.push(decorations),
      (viewId) => navigated.push(viewId),
    )
    return { pointer, dispatched, seeded, decorated, navigated }
  }

  it('saves through the canvas, never in a viewer, and answers false with no canvas (#642)', () => {
    const context: EditorPointerContext = {
      graph, readOnly: false, stagedPins: {}, views: [],
      workspace: createVisualWorkspaceState(1280, 800), stagedCount: 0,
    }
    const save = vi.fn(() => true)
    const pointer = editorPointerFor(() => context, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), save)
    expect(pointer.saveLayout()).toBe(true)
    expect(save).toHaveBeenCalledOnce()
    // No canvas save handed in: nothing was saved.
    expect(editorPointerFor(() => context, vi.fn(), vi.fn(), vi.fn(), vi.fn()).saveLayout()).toBe(false)
    // A viewer never writes, and does not even ask the canvas.
    const viewer = { ...context, readOnly: true }
    const reading = editorPointerFor(() => viewer, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), save)
    expect(reading.saveLayout()).toBe(false)
    expect(save).toHaveBeenCalledOnce()
  })

  it('reads the open view from the shell, a viewer too, and answers null with none (#655)', () => {
    const context: EditorPointerContext = {
      graph, readOnly: true, stagedPins: {}, views: [],
      workspace: createVisualWorkspaceState(1280, 800), stagedCount: 0,
    }
    const open = { viewId: 'apps', title: 'Applications' }
    const pointer = editorPointerFor(() => context, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), () => open)
    expect(pointer.view()).toEqual(open)
    expect(editorPointerFor(() => context, vi.fn(), vi.fn(), vi.fn(), vi.fn()).view()).toBeNull()
  })

  it("fits through the canvas's own fit, in a viewer too, and does nothing with none (#619)", () => {
    const context: EditorPointerContext = {
      graph, readOnly: true, stagedPins: {}, views: [],
      workspace: createVisualWorkspaceState(1280, 800), stagedCount: 0,
    }
    const fit = vi.fn()
    const pointer = editorPointerFor(() => context, vi.fn(), vi.fn(), vi.fn(), vi.fn(), fit)
    expect(pointer.fit()).toBeUndefined()
    expect(fit).toHaveBeenCalledOnce()
    // No canvas fit handed in: a no-op, not a throw.
    const bare = editorPointerFor(() => context, vi.fn(), vi.fn(), vi.fn(), vi.fn())
    expect(() => bare.fit()).not.toThrow()
  })

  const views = [{ id: 'landscape' }, { id: 'current-state' }]

  it('shows a view the model lists through the same navigation the rail runs (#523)', () => {
    const { pointer, dispatched, navigated } = pointerOver({ graph, readOnly: false, stagedPins: {}, views })

    expect(pointer.showView('current-state')).toBe(true)
    // The rail's function does both halves - the local move and the word to
    // the host - so nothing goes through the workspace dispatcher directly.
    expect(navigated).toEqual(['current-state'])
    expect(dispatched).toEqual([])
  })

  it('shows a view under a read-only mount, because reading is allowed a viewer (#523)', () => {
    const { pointer, navigated } = pointerOver({ graph, readOnly: true, stagedPins: {}, views })

    expect(pointer.showView('landscape')).toBe(true)
    expect(navigated).toEqual(['landscape'])
  })

  describe('showView(null) opens All subjects (#654)', () => {
    const over = (given: Omit<EditorPointerContext, 'workspace' | 'stagedCount'>) => {
      const context: EditorPointerContext = {
        ...given,
        workspace: createVisualWorkspaceState(1280, 800),
        stagedCount: 0,
      }
      const shown: string[] = []
      const navigated: string[] = []
      const dispatched: unknown[] = []
      const pointer = editorPointerFor(
        () => context,
        (action) => dispatched.push(action),
        vi.fn(),
        vi.fn(),
        (id) => navigated.push(id),
        vi.fn(),
        () => false,
        () => null,
        () => shown.push('all'),
      )
      return { pointer, shown, navigated, dispatched }
    }

    it('does what the rail row does: one clear, no view navigation, and answers true', () => {
      const { pointer, shown, navigated, dispatched } = over({ graph, readOnly: false, stagedPins: {}, views })
      expect(pointer.showView(null)).toBe(true)
      expect(shown).toEqual(['all'])
      expect(navigated).toEqual([])
      expect(dispatched).toEqual([])
    })

    it('a viewer accepts it', () => {
      const { pointer, shown } = over({ graph, readOnly: true, stagedPins: {}, views })
      expect(pointer.showView(null)).toBe(true)
      expect(shown).toEqual(['all'])
    })

    it('says false and moves nothing before the model arrives', () => {
      const { pointer, shown } = over({ graph: null, readOnly: false, stagedPins: {}, views: [] })
      expect(pointer.showView(null)).toBe(false)
      expect(shown).toEqual([])
    })

    it('the empty string is no view: still false, and not All subjects', () => {
      const { pointer, shown, navigated } = over({ graph, readOnly: false, stagedPins: {}, views })
      expect(pointer.showView('')).toBe(false)
      expect(shown).toEqual([])
      expect(navigated).toEqual([])
    })

    it('an unknown id is still false', () => {
      const { pointer, shown } = over({ graph, readOnly: false, stagedPins: {}, views })
      expect(pointer.showView('motivation')).toBe(false)
      expect(shown).toEqual([])
    })
  })

  it('moves nothing for a view the model does not list, or before the model arrives (#523)', () => {
    const listed = pointerOver({ graph, readOnly: false, stagedPins: {}, views })
    expect(listed.pointer.showView('motivation')).toBe(false)
    expect(listed.navigated).toEqual([])

    const early = pointerOver({ graph: null, readOnly: false, stagedPins: {}, views: [] })
    expect(early.pointer.showView('landscape')).toBe(false)
    expect(early.navigated).toEqual([])
  })

  it('selects a concept exactly as a canvas tap would', () => {
    const { pointer, dispatched } = pointerOver({ graph, readOnly: false, stagedPins: {}, views: [] })

    expect(pointer.select('app.checkout')).toBe(true)
    expect(dispatched).toEqual([
      {
        type: 'subject.selected',
        subject: normalizeSelectedElement(graph.nodes[0]!),
      },
    ])
  })

  it('selects a relationship with its endpoint titles resolved', () => {
    const { pointer, dispatched } = pointerOver({ graph, readOnly: false, stagedPins: {}, views: [] })

    expect(pointer.select('checkout-serves-ledger')).toBe(true)
    expect(dispatched).toEqual([
      {
        type: 'subject.selected',
        subject: normalizeSelectedRelationship(
          graph.edges[0]!,
          new Map([
            ['app.checkout', 'Checkout'],
            ['app.ledger', 'Ledger'],
          ]),
        ),
      },
    ])
  })

  it('still selects under a read-only mount, because selecting is reading', () => {
    const { pointer, dispatched } = pointerOver({ graph, readOnly: true, stagedPins: {}, views: [] })

    expect(pointer.select('app.checkout')).toBe(true)
    expect(dispatched).toHaveLength(1)
  })

  it('moves nothing for an id the model does not name', () => {
    const { pointer, dispatched } = pointerOver({ graph, readOnly: false, stagedPins: {}, views: [] })

    expect(pointer.select('app.gone')).toBe(false)
    expect(dispatched).toEqual([])
  })

  it('opens the draft with the kind seeded, the same seed a palette pick rides (#295)', () => {
    const { pointer, dispatched, seeded } = pointerOver({
      graph,
      readOnly: false,
      stagedPins: {},
      views: [],
    })

    expect(pointer.openDraft({ kind: 'goal' })).toBe(true)
    expect(seeded).toEqual(['goal'])
    expect(dispatched).toEqual([{ type: 'subject.draft.opened' }])
  })

  it('opens a plain draft with no kind, clearing any earlier seed (ADR 0116)', () => {
    const { pointer, seeded } = pointerOver({ graph, readOnly: false, stagedPins: {}, views: [] })

    expect(pointer.openDraft()).toBe(true)
    expect(seeded).toEqual([undefined])
  })

  it('refuses the draft in a viewer, where creation is withdrawn (#298)', () => {
    const { pointer, dispatched, seeded } = pointerOver({
      graph,
      readOnly: true,
      stagedPins: {},
      views: [],
    })

    expect(pointer.openDraft({ kind: 'goal' })).toBe(false)
    expect(seeded).toEqual([])
    expect(dispatched).toEqual([])
  })

  it('arms the connection tool from a subject, as Connect does', () => {
    const { pointer, dispatched } = pointerOver({ graph, readOnly: false, stagedPins: {}, views: [] })

    expect(pointer.startConnection('app.checkout')).toBe(true)
    expect(dispatched).toEqual([
      { type: 'connection.started', from: 'app.checkout' },
    ])
  })

  it('refuses a source that is unknown, or not a concept at all', () => {
    const { pointer, dispatched } = pointerOver({ graph, readOnly: false, stagedPins: {}, views: [] })

    expect(pointer.startConnection('app.gone')).toBe(false)
    // A relationship has no endpoint to draw from.
    expect(pointer.startConnection('checkout-serves-ledger')).toBe(false)
    expect(dispatched).toEqual([])
  })

  it('refuses to arm the connection tool in a viewer (#298)', () => {
    const { pointer, dispatched } = pointerOver({ graph, readOnly: true, stagedPins: {}, views: [] })

    expect(pointer.startConnection('app.checkout')).toBe(false)
    expect(dispatched).toEqual([])
  })

  it('replaces the marks wholesale, dispatching nothing (#314)', () => {
    // The map is the unit of exchange: each hand-over is the whole picture,
    // never a merge into the last one - and no workspace action moves,
    // because a mark is rendering state, not a gesture.
    const { pointer, dispatched, decorated } = pointerOver({
      graph,
      readOnly: false,
      stagedPins: {},
      views: [],
    })

    expect(pointer.setDecorations({ 'app.checkout': 'added' })).toBe(true)
    expect(pointer.setDecorations({ 'app.ledger': 'changed' })).toBe(true)
    expect(decorated).toEqual([
      { 'app.checkout': 'added' },
      { 'app.ledger': 'changed' },
    ])
    expect(dispatched).toEqual([])
  })

  it('accepts marks before the model arrives and in a viewer (#314)', () => {
    // Unlike its siblings, no graph gate: the marks are client state, drawn
    // the moment a model is on screen - a host hands the map with the mount,
    // not after the first frame. And decorating is reading (#298), so the
    // read-only posture refuses nothing here.
    const early = pointerOver({ graph: null, readOnly: false, stagedPins: {}, views: [] })
    expect(early.pointer.setDecorations({ 'app.checkout': 'removed' })).toBe(
      true,
    )
    expect(early.decorated).toEqual([{ 'app.checkout': 'removed' }])

    const viewer = pointerOver({ graph, readOnly: true, stagedPins: {}, views: [] })
    expect(viewer.pointer.setDecorations({})).toBe(true)
    expect(viewer.decorated).toEqual([{}])
  })

  it('reads the model at call time, so the methods answer for the graph on screen', () => {
    // Before the host's first frame there is nothing to point at; the same
    // pointer starts answering true once the model arrives, with no re-bind.
    let context: EditorPointerContext = { graph: null, readOnly: false, stagedPins: {}, views: [], ...REST }
    const dispatched: VisualWorkspaceAction[] = []
    const pointer = editorPointerFor(
      () => context,
      (action) => dispatched.push(action),
      () => undefined,
      () => undefined,
      () => undefined,
    )

    expect(pointer.select('app.checkout')).toBe(false)
    expect(pointer.openDraft()).toBe(false)
    expect(pointer.startConnection('app.checkout')).toBe(false)
    expect(dispatched).toEqual([])

    context = { graph, readOnly: false, stagedPins: {}, views: [], ...REST }
    expect(pointer.select('app.checkout')).toBe(true)
    expect(pointer.openDraft()).toBe(true)
    expect(pointer.startConnection('app.checkout')).toBe(true)
  })
})

// A host that can serve the worker file hands `mountEditor` a factory (#490):
// every layout then runs in that worker, and unmounting lets it go.
describe('mountEditor with a workerFactory', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const emptyWorkspace: ResolvedWorkspace = {
    id: 'embedded',
    documents: [],
    profiles: [],
    projections: [],
    adapterMappings: [],
    patterns: [],
    evidence: [],
    contracts: [],
  }
  // Enough of a store to construct a host over: nothing to list, nothing
  // to read, and no write ever reaches it because `App` is never rendered.
  const store: SourceStore = {
    list: () => [],
    read: () => undefined,
    writeAll: () => ({ ok: true, revisions: new Map() }),
  }

  it('constructs the worker once, lays out through it, and terminates it on unmount', async () => {
    const posted: { id: number; cmd: string }[] = []
    let terminated = 0
    const worker = {
      onmessage: null as ((event: { readonly data: unknown }) => void) | null,
      postMessage(message: unknown) {
        const sent = message as { id: number; cmd: string; graph?: unknown }
        posted.push(sent)
        queueMicrotask(() =>
          this.onmessage?.({ data: { id: sent.id, data: sent.cmd === 'layout' ? sent.graph : [] } }),
        )
      },
      terminate() {
        terminated += 1
      },
    }
    const workerFactory = vi.fn(() => worker)

    const editor = mountEditor({} as Element, { store, workspace: emptyWorkspace, workerFactory })
    expect(workerFactory).toHaveBeenCalledOnce()
    const laid = await layoutWithElk({ id: 'root' })
    expect(laid).toEqual({ id: 'root' })
    expect(posted.at(-1)?.cmd).toBe('layout')

    editor.unmount()
    expect(root.unmount).toHaveBeenCalledOnce()
    expect(terminated).toBe(1)
    // Back on the bundled engine: the worker sees no further layout.
    const before = posted.length
    await layoutWithElk({ id: 'root', children: [{ id: 'n', width: 170, height: 50 }] })
    expect(posted.length).toBe(before)
  })

  it('leaves the bundled engine in place when no factory is given', () => {
    const editor = mountEditor({} as Element, { store, workspace: emptyWorkspace })
    expect(root.render).toHaveBeenCalledOnce()
    editor.unmount()
    expect(root.unmount).toHaveBeenCalledOnce()
  })
})

// A host-built mount takes the same options (#545, ADR 0157): the page that
// runs its engine on a server had no worker slot and laid out on the main
// thread, the freeze #490 removed for the store-backed mount.
describe('mountEditorWith, options form', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('threads every option to the shell as mountEditor does', () => {
    const onFirstModel = vi.fn()
    const onDelegateQuestion = vi.fn()
    mountEditorWith({} as Element, host, {
      sections: ['properties'],
      readOnly: true,
      decorations: { 'app.checkout': 'added' },
      view: 'current-state',
      onFirstModel,
      onDelegateQuestion,
    })
    const rendered = (
      root.render.mock.calls[0]![0] as {
        props: {
          sections: readonly string[]
          readOnly: boolean
          decorations: Record<string, string>
          initialView?: string
          onFirstModel?: () => void
          onDelegateQuestion?: () => void
        }
      }
    ).props
    expect(rendered.sections).toEqual(['properties'])
    expect(rendered.readOnly).toBe(true)
    expect(rendered.decorations).toEqual({ 'app.checkout': 'added' })
    expect(rendered.initialView).toBe('current-state')
    expect(rendered.onFirstModel).toBe(onFirstModel)
    expect(rendered.onDelegateQuestion).toBe(onDelegateQuestion)
  })

  it('defaults to every section and an author, like the positional form with no arguments', () => {
    mountEditorWith({} as Element, host, {})
    mountEditorWith({} as Element, host)
    for (const call of root.render.mock.calls) {
      const rendered = (call[0] as { props: { sections: readonly string[]; readOnly: boolean } }).props
      expect(rendered.sections).toEqual(RIGHT_SECTIONS)
      expect(rendered.readOnly).toBe(false)
    }
  })

  it('constructs the worker once, lays out through it, and terminates it on unmount', async () => {
    const posted: { id: number; cmd: string }[] = []
    let terminated = 0
    const worker = {
      onmessage: null as ((event: { readonly data: unknown }) => void) | null,
      postMessage(message: unknown) {
        const sent = message as { id: number; cmd: string; graph?: unknown }
        posted.push(sent)
        queueMicrotask(() =>
          this.onmessage?.({ data: { id: sent.id, data: sent.cmd === 'layout' ? sent.graph : [] } }),
        )
      },
      terminate() {
        terminated += 1
      },
    }
    const workerFactory = vi.fn(() => worker)

    const editor = mountEditorWith({} as Element, host, { workerFactory })
    expect(workerFactory).toHaveBeenCalledOnce()
    const laid = await layoutWithElk({ id: 'root' })
    expect(laid).toEqual({ id: 'root' })
    expect(posted.at(-1)?.cmd).toBe('layout')

    editor.unmount()
    expect(root.unmount).toHaveBeenCalledOnce()
    expect(terminated).toBe(1)
    const before = posted.length
    await layoutWithElk({ id: 'root', children: [{ id: 'n', width: 170, height: 50 }] })
    expect(posted.length).toBe(before)
  })
})

/**
 * #619: a host states the panes and reads what is staged, through the handle.
 *
 * The shell's own wiring is driven here, not a copy of it: `shellPointerFor`
 * is the pointer `App` hands its host and `shellWatchers` is what `App`
 * observes after every commit, over the real workspace reducer and the real
 * session reducer. React's part is modelled as it behaves: a dispatch only
 * queues, and nothing is rendered or observed until `render()`. What is not
 * here is a DOM: the repository has no DOM test environment, so that the
 * shell's buttons dispatch these actions and that its layout effect calls
 * `observe` is the browser pass's to show.
 */
describe('panes and the staged count, through the shell wiring (#619)', () => {
  const VIEWPORT = 1440

  const shell = (options: { readonly readOnly?: boolean } = {}) => {
    const readOnly = options.readOnly ?? false
    let workspace = createVisualWorkspaceState(VIEWPORT, 900)
    let session: VisualAppState = initialVisualAppState
    const queued: VisualWorkspaceAction[] = []
    const told: EditorPanes[] = []
    const counted: number[] = []
    const stagedNow = () =>
      readOnly ? 0 : stagedCountOf(session.pendingChangeset)
    const context = {
      current: {
        graph: null,
        readOnly,
        stagedPins: {},
        views: [],
        workspace,
        stagedCount: stagedNow(),
      } as EditorPointerContext,
    }
    const listeners = { onPanesChange: (panes: EditorPanes) => told.push(panes), onStagedChange: (count: number) => counted.push(count) }
    const watchers = shellWatchers(workspace, stagedNow(), () => listeners)
    // A commit: the reducer catches up, the context is refreshed, the layout
    // effect observes.
    const render = () => {
      for (const action of queued.splice(0)) {
        workspace = visualWorkspaceReducer(workspace, action)
      }
      context.current = { ...context.current, workspace, stagedCount: stagedNow() }
      watchers.observe(workspace, stagedNow())
    }
    const pointer = shellPointerFor(
      context,
      (action) => queued.push(action),
      () => undefined,
      () => undefined,
      () => undefined,
    )
    // The reviewer's own click: a dispatch, then a render.
    const click = (action: VisualWorkspaceAction) => {
      queued.push(action)
      render()
    }
    const session_ = (action: VisualAppAction) => {
      session = visualAppReducer(session, action)
      render()
    }
    let next = 0
    const stage = () =>
      session_({
        type: 'changeset.staged',
        operation: {
          op: 'add-concept',
          document: 'architecture/main.yaml',
          concept: { id: `goal-${(next += 1)}`, kind: 'goal', name: 'Goal' },
        } as YarramateOperation,
      })
    return { pointer, render, click, told, counted, stage, session: session_, drag: watchers.dragging }
  }

  const bounds = conversationWidthBounds(VIEWPORT)

  it('reads back what setPanes set before the shell has rendered it', () => {
    const { pointer, told } = shell()
    expect(pointer.setPanes({ tree: 'collapsed', stack: 'collapsed', stackWidth: 400 })).toBe(true)
    expect(pointer.panes()).toEqual({ tree: 'collapsed', stack: 'collapsed', stackWidth: 400 })
    expect(told).toEqual([])
  })

  it('merges: a pane left out keeps its value', () => {
    const { pointer } = shell()
    pointer.setPanes({ tree: 'collapsed', stack: 'collapsed', stackWidth: 400 })
    pointer.setPanes({ stack: 'open' })
    expect(pointer.panes()).toEqual({ tree: 'collapsed', stack: 'open', stackWidth: 400 })
    pointer.setPanes({ stackWidth: 360 })
    expect(pointer.panes()).toEqual({ tree: 'collapsed', stack: 'open', stackWidth: 360 })
  })

  it('clamps a width the way the separator drag does, and reports the clamped one', () => {
    const { pointer } = shell()
    pointer.setPanes({ stackWidth: 5000 })
    expect(pointer.panes().stackWidth).toBe(bounds.max)
    pointer.setPanes({ stackWidth: 10 })
    expect(pointer.panes().stackWidth).toBe(bounds.min)
  })

  it('keeps a width set while the stack is collapsed for the reopen', () => {
    const { pointer, render, click } = shell()
    pointer.setPanes({ stack: 'collapsed' })
    pointer.setPanes({ stackWidth: 500 })
    render()
    expect(pointer.panes().stackWidth).toBe(500)
    // The drag's own guard still drops a resize against a hidden column.
    click({ type: 'conversation.resized', width: 340 })
    expect(pointer.panes().stackWidth).toBe(500)
    pointer.setPanes({ stack: 'open' })
    expect(pointer.panes()).toMatchObject({ stack: 'open', stackWidth: 500 })
  })

  it('names no panes for null, undefined or a non-object, and changes nothing', () => {
    const { pointer, render, told } = shell()
    const before = pointer.panes()
    for (const junk of [null, undefined, 'x', 42]) {
      expect(pointer.setPanes(junk as unknown as Partial<EditorPanes>)).toBe(true)
      render()
    }
    expect(pointer.panes()).toEqual(before)
    expect(told).toEqual([])
  })

  it("follows the reviewer's own hide and show, and tells the host once each", () => {
    const { pointer, click, told } = shell()
    click({ type: 'rail.toggled' })
    expect(pointer.panes().tree).toBe('collapsed')
    click({ type: 'conversation.toggled' })
    expect(pointer.panes().stack).toBe('collapsed')
    click({ type: 'conversation.toggled' })
    expect(told.map(({ tree, stack }) => `${tree}/${stack}`)).toEqual([
      'collapsed/open',
      'collapsed/collapsed',
      'collapsed/open',
    ])
  })

  it('tells the host of its own setPanes once rendered, and not of one that changes nothing', () => {
    const { pointer, render, told } = shell()
    pointer.setPanes({ tree: 'collapsed' })
    render()
    pointer.setPanes({ tree: 'collapsed' })
    render()
    pointer.setPanes({})
    render()
    expect(told).toEqual([pointer.panes()])
  })

  it('tells the host the width a drag settles on, once, when it lets go', () => {
    const { pointer, click, told, drag } = shell()
    drag(true)
    for (const width of [380, 400, 420, 440]) {
      click({ type: 'conversation.resized', width })
    }
    expect(told).toEqual([])
    drag(false)
    expect(told).toEqual([pointer.panes()])
    expect(told[0]?.stackWidth).toBe(440)
  })

  it('is not silenced by a drag that never lets go once the stack hides', () => {
    // The separator unmounts with the stack, so its pointerup never comes.
    const { pointer, render, click, told, drag } = shell()
    drag(true)
    click({ type: 'conversation.resized', width: 420 })
    pointer.setPanes({ stack: 'collapsed' })
    render()
    expect(told.at(-1)).toMatchObject({ stack: 'collapsed', stackWidth: 420 })
    click({ type: 'rail.toggled' })
    expect(told.at(-1)).toMatchObject({ tree: 'collapsed' })
    expect(told).toHaveLength(2)
  })

  it('tells the host nothing at mount', () => {
    const { render, told, counted } = shell()
    render()
    expect(told).toEqual([])
    expect(counted).toEqual([])
  })

  it('counts what is staged with the stack hidden, across stage, discard, undo, redo, clear and commit, once per change', () => {
    const { pointer, stage, session, counted } = shell()
    pointer.setPanes({ stack: 'collapsed' })
    expect(pointer.stagedCount()).toBe(0)
    stage()
    stage()
    expect(pointer.stagedCount()).toBe(2)
    session({ type: 'changeset.discarded', index: 1 })
    expect(pointer.stagedCount()).toBe(1)
    session({ type: 'changeset.undone' })
    expect(pointer.stagedCount()).toBe(2)
    session({ type: 'changeset.redone' })
    expect(pointer.stagedCount()).toBe(1)
    session({ type: 'changeset.cleared' })
    session({ type: 'changeset.undone' })
    expect(pointer.stagedCount()).toBe(1)
    session({ type: 'changeset.committed', documents: ['architecture/main.yaml'] })
    session({ type: 'changeset.committed', documents: [] })
    expect(pointer.stagedCount()).toBe(0)
    expect(counted).toEqual([1, 2, 1, 2, 1, 0, 1, 0])
    expect(pointer.panes().stack).toBe('collapsed')
  })

  it('counts nothing in a viewer, and its panes work the same', () => {
    const { pointer, stage, counted } = shell({ readOnly: true })
    stage()
    expect(pointer.stagedCount()).toBe(0)
    expect(counted).toEqual([])
    expect(pointer.setPanes({ tree: 'collapsed' })).toBe(true)
    expect(pointer.panes().tree).toBe('collapsed')
  })
})

describe('the opening panes, whatever a host stored (#619)', () => {
  it('opens with defaults for null, undefined or a non-object, and does not throw', () => {
    const defaults = panesOf(createVisualWorkspaceState(1440, 900))
    for (const junk of [null, undefined, 'x', 42]) {
      expect(
        panesOf(openingWorkspaceState(1440, 900, junk as unknown as Partial<EditorPanes>)),
      ).toEqual(defaults)
    }
  })

  it('mounts with panes: null, as JSON.parse of a key a first visit has not written gives', () => {
    const editor = mountEditorWith({} as Element, host, {
      panes: JSON.parse('null') as Partial<EditorPanes>,
    })
    expect(editor.panes()).toMatchObject({ tree: 'open', stack: 'open' })
  })
})

describe('the pane and staged half of the handle (#619)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const appProps = (index: number) =>
    (
      root.render.mock.calls[index]![0] as {
        props: {
          initialPanes?: Partial<EditorPanes>
          onPanesChange?: (panes: EditorPanes) => void
          onStagedChange?: (count: number) => void
          onViewChange?: (view: { viewId: string | null; title: string }) => void
        }
      }
    ).props

  const pointerWith = (panes: EditorPanes, staged = 0) => ({
    select: vi.fn(() => true),
    openDraft: vi.fn(() => true),
    startConnection: vi.fn(() => true),
    showView: vi.fn(() => true),
    setDecorations: vi.fn(() => true),
    stagedPins: vi.fn(() => ({})),
    panes: vi.fn(() => panes),
    setPanes: vi.fn(() => true),
    stagedCount: vi.fn(() => staged),
    fit: vi.fn(),
    saveLayout: vi.fn(() => true),
    view: vi.fn(() => null),
  })

  it('threads the panes and both callbacks to the shell, from either options form', () => {
    const onPanesChange = vi.fn()
    const onStagedChange = vi.fn()
    const panes = { tree: 'collapsed', stack: 'collapsed' } as const
    mountEditorWith({} as Element, host, { panes, onPanesChange, onStagedChange })
    mountEditor({} as Element, {
      store: { read: () => undefined, writeAll: () => ({ ok: true, revisions: new Map() }) } as unknown as SourceStore,
      workspace: { id: 'w', documents: [], profiles: [], projections: [], adapterMappings: [], patterns: [], evidence: [], contracts: [] } as unknown as ResolvedWorkspace,
      panes,
      onPanesChange,
      onStagedChange,
    })
    for (const index of [0, 1]) {
      expect(appProps(index).initialPanes).toEqual(panes)
      expect(appProps(index).onPanesChange).toBe(onPanesChange)
      expect(appProps(index).onStagedChange).toBe(onStagedChange)
    }
  })

  it('threads onViewChange to the shell, from either options form (#655)', () => {
    const onViewChange = vi.fn()
    mountEditorWith({} as Element, host, { onViewChange })
    mountEditor({} as Element, {
      store: { read: () => undefined, writeAll: () => ({ ok: true, revisions: new Map() }) } as unknown as SourceStore,
      workspace: { id: 'w', documents: [], profiles: [], projections: [], adapterMappings: [], patterns: [], evidence: [], contracts: [] } as unknown as ResolvedWorkspace,
      onViewChange,
    })
    for (const index of [0, 1]) {
      expect(appProps(index).onViewChange).toBe(onViewChange)
    }
  })

  it('reads the open view through the pointer, null before the shell and after unmount, a fresh object each time (#655)', () => {
    const editor = mountEditorWith({} as Element, host, sections)
    expect(editor.view()).toBeNull()
    const open = { viewId: 'apps', title: 'Applications' }
    const pointer = {
      select: vi.fn(() => true),
      openDraft: vi.fn(() => true),
      startConnection: vi.fn(() => true),
      showView: vi.fn(() => true),
      setDecorations: vi.fn(() => true),
      stagedPins: vi.fn(() => ({})),
      panes: vi.fn(() => PANES),
      setPanes: vi.fn(() => true),
      stagedCount: vi.fn(() => 0),
      fit: vi.fn(),
      saveLayout: vi.fn(() => true),
      view: vi.fn(() => ({ ...open })),
    }
    onReadyOf(root.render.mock.calls[0]!)(pointer)
    expect(editor.view()).toEqual(open)
    expect(editor.view()).not.toBe(editor.view())
    editor.unmount()
    expect(editor.view()).toBeNull()
    expect(pointer.view).toHaveBeenCalledTimes(3)
  })

  it('answers the opening panes and nothing staged before the shell is ready', () => {
    const editor = mountEditorWith({} as Element, host, {
      panes: { tree: 'collapsed', stack: 'collapsed' },
    })
    expect(editor.panes()).toMatchObject({ tree: 'collapsed', stack: 'collapsed' })
    expect(editor.stagedCount()).toBe(0)
    // The not-there window `setDecorations` answers false in.
    expect(editor.setPanes({ tree: 'open' })).toBe(false)
  })

  it('delegates to the pointer once ready, and after unmount keeps the last panes', () => {
    const editor = mountEditorWith({} as Element, host, sections)
    const last: EditorPanes = { tree: 'open', stack: 'collapsed', stackWidth: 420 }
    const pointer = pointerWith(last, 3)
    onReadyOf(root.render.mock.calls[0]!)(pointer)

    expect(editor.setPanes({ stack: 'collapsed' })).toBe(true)
    expect(pointer.setPanes).toHaveBeenCalledWith({ stack: 'collapsed' })
    expect(editor.panes()).toEqual(last)
    expect(editor.stagedCount()).toBe(3)

    editor.unmount()
    expect(editor.panes()).toEqual(last)
    expect(editor.setPanes({ tree: 'collapsed' })).toBe(false)
    expect(editor.stagedCount()).toBe(0)
  })

  it('gives two mounts on one page panes of their own', () => {
    const first = mountEditorWith({} as Element, host, { panes: { tree: 'collapsed' } })
    const second = mountEditorWith({} as Element, host, { panes: { stack: 'collapsed' } })
    expect(appProps(0).initialPanes).toEqual({ tree: 'collapsed' })
    expect(appProps(1).initialPanes).toEqual({ stack: 'collapsed' })
    expect(first.panes()).toMatchObject({ tree: 'collapsed', stack: 'open' })
    expect(second.panes()).toMatchObject({ tree: 'open', stack: 'collapsed' })

    const one = pointerWith({ tree: 'collapsed', stack: 'open', stackWidth: 400 })
    const two = pointerWith({ tree: 'open', stack: 'collapsed', stackWidth: 400 })
    onReadyOf(root.render.mock.calls[0]!)(one)
    onReadyOf(root.render.mock.calls[1]!)(two)
    first.setPanes({ stackWidth: 380 })
    expect(one.setPanes).toHaveBeenCalledOnce()
    expect(two.setPanes).not.toHaveBeenCalled()
  })
})

// #619 item 1, ADR 0167: the handle's `panes()` before the first render is the
// opening state the shell will draw, kept panes included.
describe('a mount with a panesKey (#619)', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const held = new Map<string, string>()
  beforeEach(() => {
    vi.clearAllMocks()
    held.clear()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => held.get(key) ?? null,
        setItem: (key: string, value: string) => held.set(key, value),
      },
    })
  })
  afterAll(() => {
    if (previous === undefined) Reflect.deleteProperty(globalThis, 'localStorage')
    else Object.defineProperty(globalThis, 'localStorage', previous)
  })

  it('answers the kept panes, under the host’s own, before the shell has rendered', () => {
    held.set(
      'yarramate-visual.panes.canvas-tab',
      JSON.stringify({ tree: 'collapsed', stack: 'collapsed', stackWidth: 400 }),
    )
    const editor = mountEditorWith({} as Element, host, {
      panesKey: 'canvas-tab',
      panes: { stack: 'open' },
    })
    // No window here, so the width clamps to the floor: the tree is what was
    // kept, the stack what the host said.
    expect(editor.panes()).toMatchObject({ tree: 'collapsed', stack: 'open' })
    const props = (root.render.mock.calls[0]![0] as { props: { panesKey?: string } }).props
    expect(props.panesKey).toBe('canvas-tab')
  })

  it('answers the defaults with no key, whatever is kept', () => {
    held.set('yarramate-visual.panes.canvas-tab', JSON.stringify({ tree: 'collapsed' }))
    const editor = mountEditorWith({} as Element, host, {})
    expect(editor.panes()).toMatchObject({ tree: 'open', stack: 'open' })
  })
})
