import type { VisualQuestionDelegatePayload } from '../adapters/visual/protocol-contract.js'
import { createRoot } from 'react-dom/client'
import { App } from './App.js'
import {
  createLocalHost,
  type LocalEditorHost,
  type LocalHostOptions,
  type RefreshOutcome,
} from './local-host.js'
import type { DecorationMap } from './graph-canvas.js'
import type { OpenView } from './state.js'
import type { EditorHost } from './editor-host.js'
import {
  installLayoutEngine,
  workerLayoutEngine,
  type LayoutWorker,
} from './elk-layout.js'
import {
  contentBoxOf,
  openingShellBox,
  shellOpening,
  windowBox,
  panesOf,
  RIGHT_SECTIONS,
  type EditorPanes,
  type EditorPointer,
  type RightSectionId,
} from './workspace-state.js'
import './styles.css'

/**
 * Mount the editor in someone else's product (#252).
 *
 * The tree, the canvas, the query panel and the section stack, in an element
 * the host owns, over a store the host owns. No Node process, no session
 * server, no websocket, no journal: `yarramate-visual` is one way to run this
 * and no longer the only one.
 *
 * ```ts
 * import { mountEditor } from 'yarramate/visual-app'
 * import 'yarramate/visual-app/styles.css'
 *
 * const editor = mountEditor(document.querySelector('#editor')!, {
 *   store,                              // read / writeAll (ADR 0100)
 *   workspace,                          // a resolved manifest
 *   sections: ['properties', 'changes'],
 * })
 * editor.select('app.checkout')       // as a canvas tap would (#297)
 * editor.openDraft({ kind: 'goal' })  // as a palette pick would
 * // later
 * editor.unmount()
 * ```
 *
 * `sections` is what the host wants shown. Chat is the one a product usually
 * leaves out: with no agent behind it there is nobody to talk to and nothing to
 * hand control back to, so the section and the session button go together.
 *
 * `readOnly: true` mounts a viewer (#298): the same canvas, tree, questions
 * and properties, with every staging and committing affordance absent.
 */
import type { Branding } from '../branding.js'
export type { Branding, BrandingLogo } from '../branding.js'

export interface MountOptions extends LocalHostOptions {
  /**
   * Which sections the right column carries, in the stack's own order however
   * they are written here. Defaults to all three - which only makes sense with
   * a host that has an agent, so a product supplying a store will almost always
   * name the two it wants.
   */
  readonly sections?: readonly RightSectionId[]
  /**
   * A viewer, not an author (#298, ADR 0117). Every affordance that stages or
   * commits a change is absent - not disabled - so a frozen snapshot renders
   * with the authoring surface's visual language and none of its pen. A UI
   * posture only: a host whose store also refuses writes has two independent
   * defenses, and this option is not the one that guards the data.
   */
  readonly readOnly?: boolean
  /**
   * The host's per-subject marks at mount time (#314, ADR 0119): subject id -
   * concept or relationship - to `'added' | 'removed' | 'changed'`, rendered
   * as class-based visual treatments the way faults are. This is the seam
   * that lets a host with its own comparison model use the one viewer for
   * decorated comparison: the SEMANTICS stay host-side - the viewer never
   * diffs, it renders the marks it is handed. An id the model does not name
   * is silently inert. This option is the initial map; a live comparison
   * replaces it wholesale through the handle's `setDecorations`.
   */
  readonly decorations?: DecorationMap
  /**
   * Runs the layout engine in a Web Worker the host constructs (#490). ELK
   * otherwise runs on the calling thread, and a routed layout of a large view
   * freezes the page for most of a second. The bundle cannot promise a worker
   * itself: an inline one needs a `blob:` allowance in the HOST's policy. A
   * host that can serve `elkjs/lib/elk-worker.min.js` from its own origin
   * passes `() => new Worker(thatUrl)`, and every layout runs there. One
   * engine per page: the mount that passed a factory owns the worker, and
   * unmounting it terminates the worker and restores the bundled engine.
   */
  readonly workerFactory?: () => LayoutWorker
  /**
   * Where a delegated question goes on a host with no agent on the socket
   * (#515, ADR 0151): a product with its own assistant routes it there. A host
   * that passes nothing gets "Copy for my assistant" on every row instead, so
   * the question still leaves the pane in a shape an assistant can answer.
   */
  readonly onDelegateQuestion?: (question: VisualQuestionDelegatePayload) => void
  /**
   * Called once, when the first model has landed (#532, ADR 0155): the moment
   * `select`, `startConnection` and `showView` start answering for a graph.
   * The handle's methods still answer false before it; a host that wants to
   * act as soon as it can waits on this rather than polling them.
   */
  readonly onFirstModel?: () => void
  /**
   * Told which view is open (#655): once, with the first view shown, then once
   * per change. `viewId` is a saved view's id, or `null` when no saved view is
   * open: "All subjects", a query an agent applied from the chat, or a view the
   * model no longer lists. A focus ("Focus on this") does not change it:
   * `viewId` keeps naming the view it came from and nothing is told for the
   * focus or for clearing it. Nor does editing the query in the Query tab: the
   * view is still the open one, though the canvas then draws the edited query,
   * and nothing is told. Once the editor has asked for its first view, a
   * filter answer the host pushes that the editor did not ask for is not
   * reported. `title` is the title the tree shows (the id
   * for a view with none), `"All subjects"` for `null`.
   *
   * Told when the view is SHOWN (its boxes are on the canvas; their positions
   * may still be settling), not when it is asked for: a view the host opened
   * with `showView` and one the reviewer picked are told alike, a view asked
   * for and then another before the first is drawn is told once, for the
   * second, and a rename of the open view is told. Never called after
   * `unmount`. The object is yours to keep. A callback that throws is reported
   * (`reportError`, else the console) and does not stop the editor.
   */
  readonly onViewChange?: (view: OpenView) => void
  /**
   * The view to open on once the model arrives (#523, ADR 0152): a projection
   * id from the workspace. Applied once, through the same navigation the rail
   * runs, so the host is told where the reviewer starts. An id the model
   * lists no view under is ignored and the editor opens where it always has.
   * A page deep-linking into the editor passes what its URL says here rather
   * than reaching for the rail.
   *
   * `null` opens on "All subjects" (#654); omitted keeps the opening view the
   * host chose. `onViewChange` is then told `{ viewId: null, title: "All
   * subjects" }` once, and not the view the session opened on first.
   */
  readonly view?: string | null
  /**
   * The host's branding (#546, ADR 0158): the product name in the authority
   * mark, a logo and short name beside the title, one accent colour for the
   * chrome, and the vendor line. Absent, the shell reads as it always has.
   * Presentation only: nothing on the wire and nothing in the record carries
   * it.
   */
  readonly branding?: Branding
  /**
   * The panes the editor opens with (#619, ADR 0166): the view tree, the
   * section stack, and the stack's width. Applied before the first paint, so
   * `{ tree: 'collapsed', stack: 'collapsed' }` mounts a canvas-only editor
   * that never shows either. A key left out takes the editor's default, and a
   * value that is not an object (`null` from a first visit's stored panes)
   * names none; the width goes through the clamp the separator drag uses.
   */
  readonly panes?: Partial<EditorPanes>
  /**
   * Where this mount keeps its panes between visits (#619, ADR 0167). Absent:
   * it keeps nothing. With `'canvas-tab'` the editor reads
   * `yarramate-visual.panes.canvas-tab` from the browser's storage when it
   * opens and, at the moments `onPanesChange` is told, writes the panes the
   * reviewer or the host changed; a window's clamp of the width is not kept,
   * and a pane never set opens on the default each time.
   * Opening, `panes` wins over what is kept, key by key. There is no default:
   * two mounts on one page share panes only when the host gives them one key.
   */
  readonly panesKey?: string
  /**
   * Told every time the panes settle on something new (#619): the reviewer's
   * hide and show, the end of their separator drag, an arrow-key resize, a
   * viewport change that clamps the width, and the host's own `setPanes`, so
   * one listener sees every change. Never for a change that changes nothing,
   * and not at mount.
   */
  readonly onPanesChange?: (panes: EditorPanes) => void
  /**
   * Told when the number of staged changes changes (#619): stage, unstage,
   * discard, undo, redo, commit. A refresh never moves it: a clean one keeps
   * the staged rows and one over moved content refuses. Never the same number
   * twice in a row, and nothing at mount. Read from state, so it holds with
   * the session panel hidden. A viewer never stages, so it is never called.
   */
  readonly onStagedChange?: (count: number) => void
}

/**
 * The handle a mount returns (#297, ADR 0118): the disposal it always had,
 * and three ways for the host to point at the canvas. Each method is the
 * programmatic twin of a gesture the surface already has - never a second
 * write path: nothing here commits, and anything the opened affordances stage
 * still goes through the changeset like every reviewer gesture.
 *
 * Every method answers with whether it acted. False means nothing moved: the
 * id named nothing in the current model, the model has not arrived yet - the
 * editor renders before its host's first frame lands - or the mount is a
 * viewer (`readOnly`, #298) and the gesture would have reached for the pen.
 */
export interface MountedEditor {
  /** Releases the host and takes the editor out of the element. */
  readonly unmount: () => void
  /**
   * Selects the subject - concept or relationship - on the canvas and in the
   * inspector, exactly as a tap on it would, which also scopes the Open
   * questions section to it.
   */
  readonly select: (subjectId: string) => boolean
  /**
   * Opens the Add-subject dialog, with the kind preselected when one is
   * given - the same seed a palette pick rides (#295). Without a kind, the
   * plain no-default form.
   */
  readonly openDraft: (options?: { readonly kind?: string }) => boolean
  /**
   * Arms the connection tool from the named subject, exactly as the
   * inspector's Connect does: the next selection becomes the target and the
   * kinds on offer are derived from the two endpoints.
   */
  readonly startConnection: (fromSubjectId: string) => boolean
  /**
   * Opens the named view exactly as picking it in the rail does (#523,
   * ADR 0152). Reading, so a viewer accepts it. False for an id the model
   * lists no view under, and before the model arrives - a host that wants
   * the opening view chosen for it passes `view` at mount instead.
   *
   * `null` opens "All subjects" (#654): the tree's row of that name, and the
   * value `view()` and `onViewChange` report for it, so a host can hand back
   * what it was told. `true` when it did; already on it, `true` and nothing
   * is told twice (as for the view already open). Unlike the row, a standing
   * focus is cleared to the whole model, not back to the view it narrowed:
   * the row's way back is the focus's one escape, which a host asking for the
   * whole model has not asked for. `''` is no view and answers `false`. A
   * viewer accepts it; before the first model, and after `unmount`, `false`.
   */
  readonly showView: (viewId: string | null) => boolean
  /**
   * Replaces the per-subject marks wholesale (#314, ADR 0119) - never a
   * merge: the map handed here is the map drawn, and `{}` clears every mark.
   * The one handle method that is not a gesture's twin, because no gesture
   * decorates: it is the live half of the `decorations` mount option, for a
   * comparison that moves under an open viewer. Decorating is reading, so it
   * works under `readOnly`, and unknown ids are silently inert - false is
   * only the shared not-there window: before the shell's first render, or
   * after unmount.
   */
  readonly setDecorations: (decorations: DecorationMap) => boolean
  /**
   * Re-reads the host's store and follows it, keeping staged work (#444).
   *
   * The answer to a model that moves under an open canvas - an agent writing
   * while a reviewer watches - where the only previous option was `unmount`
   * plus mounting again, which discards everything staged. A clean refresh
   * keeps the reviewer's staged rows, their zoom, their selection and their
   * filter: only the compilation is replaced. A pan or zoom they made stays
   * (#636); the drawing is re-framed only while the framing on screen is still
   * the one the canvas left, or when no box of it is left in view (what the
   * reviewer was looking at is gone, or they were zoomed into a gap). After a
   * fold the viewport is not the canvas's own, so a reviewer who never touched
   * it keeps the fold's pan across a refresh, until Direction, Layout mode,
   * Discard, a view switch, Fit or `fit()`.
   *
   * It hands the store no bytes. The host already owns the store and the
   * editor reads through it (ADR 0100), so this asks for a re-read rather
   * than introducing a second way in.
   *
   * It takes in the whole store (#656): documents, profiles, the list of
   * views and each view's saved layout (#665). A layout file another writer
   * changed is shown under the boxes the reviewer has dropped and not yet
   * saved; one they deleted leaves the host's copy, while the screen keeps what
   * it shows and the next save writes it back; a refresh right after your own
   * save changes nothing on screen. A changed or deleted view is re-read by
   * every refresh; a view or
   * document ADDED by another writer is found only through the host's
   * `resolveWorkspace` option, which says where to look. If the open view is
   * gone from what it finds, the editor falls back to "All subjects". It is
   * all or nothing: a refresh that is refused leaves the editor exactly as it
   * was.
   *
   * Refuses rather than refreshing where staged operations pin content that
   * moved, naming those documents. That refusal is the point: refreshing
   * anyway would leave a reviewer editing against bytes nobody can see, to be
   * refused at commit by `YMVS312` after more work had gone in.
   *
   * A mount over a host the caller built (`mountEditorWith`) answers
   * `not-supported`: such a host already owns delivery and can push a model
   * frame whenever it likes, which is the same refresh by another route.
   */
  readonly refresh: () => MountRefreshOutcome
  /**
   * The panes as they stand (#619): the state, not what a breakpoint draws -
   * below 900px wide the editor stacks its panes in rows, and a collapsed
   * pane is still collapsed there. Before the shell's first render it answers
   * the panes the mount opens with; after `unmount`, the last ones it had.
   */
  readonly panes: () => EditorPanes
  /**
   * Sets the panes named and keeps the rest (#619). Like `setDecorations` it
   * needs no model and no pen, so a viewer accepts it and false is only the
   * not-there window: before the shell's first render, or after `unmount`. A
   * width set while the stack is collapsed is kept for when it reopens.
   * `onPanesChange` hears it, unless it changed nothing.
   */
  readonly setPanes: (panes: Partial<EditorPanes>) => boolean
  /**
   * The number the Changes heading shows, read from state whether or not the
   * session panel or the Changes section is on screen (#619). 0 in a viewer,
   * before the first render, and after `unmount`, when nothing is staged.
   */
  readonly stagedCount: () => number
  /**
   * Does what the canvas's "Fit diagram" button does (#619): frames what is
   * visible below the toolbar, with the margin a layout fits with, and lets a
   * later resize refit that framing. Reading, so a viewer accepts it. Nothing
   * happens before the canvas exists or after `unmount`; it returns nothing.
   */
  readonly fit: () => void
  /**
   * The view that is open, as `onViewChange` last told it (#655): the same
   * shape, a fresh object each call, so the two never disagree. `null` before
   * the first model is shown, and after `unmount`. Reading, so a viewer
   * answers it.
   */
  readonly view: () => OpenView | null
  /**
   * Saves the open view's arrangement (#642, ADR 0170), through the same
   * `layout.save` a drag's save goes through: the view's arrangement record,
   * every box in it, with the folds in force. A view nobody has dragged on is
   * saved as its last layout drew it, and from then on the whole view is
   * pinned ("Saved layout in force": Layout and Direction leave it where it is
   * until Discard). A drag save still waiting out its delay is sent by this
   * call and does not send again.
   *
   * `true` means a frame went to a connected host, never that the host
   * accepted it. `false`, writing nothing: before the shell's first render and
   * after `unmount`; in a viewer (`readOnly`); with no saved view open (the
   * unfiltered pseudo-view, a panel or chat filter); until a layout over the
   * view's whole own picture has landed in this editor, whatever a saved file
   * holds (so also for a view dropped on before any layout landed, and for the
   * layout Discard just asked for); and while the host connection is down.
   * A layout over a query edited in the panel, or under a quick filter, is not
   * the view's own: a view with no other layout yet answers `false` until the
   * view is opened again (or, for a quick filter, cleared and laid out again).
   * A `false` leaves everything the editor holds as it was before the call,
   * including a send that throws or goes nowhere: the pins, the boxes moved and
   * not yet written, and a queued drag save. Re-arms a discarded layout, as a
   * drag does.
   *
   * `true` is the host's receipt, not the file's. The local host can refuse a
   * save whose layout file another writer moved since it last read it (#665):
   * the answer was still `true`, and the refusal follows as the layout notice
   * (the boxes the save carried stay on screen, not yet saved, #660) and a `model` frame carrying the other
   * writer's arrangement.
   */
  readonly saveLayout: () => boolean
}

/** {@link RefreshOutcome}, plus the two ways a handle itself can decline. */
export type MountRefreshOutcome =
  | RefreshOutcome
  | {
      /** Before the shell's first render, or after `unmount`. */
      readonly applied: false
      readonly reason: 'not-mounted'
    }
  | {
      /**
       * The mount runs over a host the caller built, which owns its own
       * delivery. Push a `model` frame instead.
       */
      readonly applied: false
      readonly reason: 'not-supported'
    }

/**
 * The sections a read-only mount defaults to: the reading surfaces. No palette
 * and no changes tray - those exist only to stage - and no chat, because the
 * local host has no agent behind it. A host that wants a different reading set
 * still names its own `sections`.
 */
const READ_SECTIONS: readonly RightSectionId[] = ['properties', 'questions']

/**
 * What a mount over a caller-built host takes (#545, ADR 0157): every
 * `MountOptions` field that is not the local host's. The same names as
 * `mountEditor`, so a page that grows a server keeps its options and swaps
 * the host.
 */
export type MountWithOptions = Omit<MountOptions, keyof LocalHostOptions>

export const mountEditor = (
  element: Element,
  options: MountOptions,
): MountedEditor =>
  mountOver(element, createLocalHost(options), {
    ...options,
    sections:
      options.sections ??
      (options.readOnly === true ? READ_SECTIONS : RIGHT_SECTIONS),
  })

/**
 * The same editor over a host the caller built.
 *
 * Exported for the case `mountEditor` does not cover: a product that already
 * speaks the visual protocol - to its own server, over its own transport - and
 * wants the editor in front of it. The protocol is the contract (ADR 0081), so
 * anything that answers it is a host. `readOnly` composes: a custom host gets
 * the same viewer posture `mountEditor` offers, and stays free to refuse
 * writes on its own side of the seam as well.
 *
 * Two forms (#545). The options form takes every `MountOptions` field that
 * is not the local host's, `workerFactory` included, so a host-built mount
 * runs its layouts in a worker exactly as `mountEditor` does. The positional
 * form is the 1.1.0 signature and stands for its callers; it has no worker
 * slot, which is why the options form exists.
 */
export function mountEditorWith(
  element: Element,
  host: EditorHost,
  options?: MountWithOptions,
): MountedEditor
export function mountEditorWith(
  element: Element,
  host: EditorHost,
  sections?: readonly RightSectionId[],
  readOnly?: boolean,
  decorations?: DecorationMap,
  onDelegateQuestion?: (question: VisualQuestionDelegatePayload) => void,
  view?: string | null,
  onFirstModel?: () => void,
): MountedEditor
export function mountEditorWith(
  element: Element,
  host: EditorHost,
  third?: MountWithOptions | readonly RightSectionId[],
  readOnly = false,
  decorations?: DecorationMap,
  onDelegateQuestion?: (question: VisualQuestionDelegatePayload) => void,
  view?: string | null,
  onFirstModel?: () => void,
): MountedEditor {
  if (third !== undefined && !Array.isArray(third)) {
    return mountOver(element, host, third as MountWithOptions)
  }
  return mountOver(element, host, {
    sections: (third as readonly RightSectionId[] | undefined) ?? RIGHT_SECTIONS,
    readOnly,
    decorations,
    onDelegateQuestion,
    view,
    onFirstModel,
  })
}

/**
 * The one mount both entry points run: the worker, when the host wants one
 * (#490), then the shell over the host. One engine per page: the mount that
 * passed a factory owns the worker, and unmounting it terminates the worker
 * and restores the bundled engine.
 */
const mountOver = (
  element: Element,
  host: EditorHost,
  options: MountWithOptions,
): MountedEditor => {
  const engine =
    options.workerFactory === undefined
      ? undefined
      : workerLayoutEngine(options.workerFactory)
  if (engine !== undefined) installLayoutEngine(engine)
  const mounted = renderShell(
    element,
    host,
    options.sections ?? RIGHT_SECTIONS,
    options.readOnly ?? false,
    options.decorations,
    options.onDelegateQuestion,
    options.view,
    options.onFirstModel,
    options.branding,
    {
      panes: options.panes,
      panesKey: options.panesKey,
      onPanesChange: options.onPanesChange,
      onStagedChange: options.onStagedChange,
      onViewChange: options.onViewChange,
    },
  )
  if (engine === undefined) return mounted
  return {
    ...mounted,
    unmount: () => {
      mounted.unmount()
      engine.terminate?.()
      installLayoutEngine(undefined)
    },
  }
}

const renderShell = (
  element: Element,
  host: EditorHost,
  sections: readonly RightSectionId[],
  readOnly: boolean,
  decorations?: DecorationMap,
  onDelegateQuestion?: (question: VisualQuestionDelegatePayload) => void,
  view?: string | null,
  onFirstModel?: () => void,
  branding?: Branding,
  panes: Pick<
    MountOptions,
    'panes' | 'panesKey' | 'onPanesChange' | 'onStagedChange' | 'onViewChange'
  > = {},
): MountedEditor => {
  // What `panes()` answers before the shell has rendered: the state it opens
  // in, built the way the shell builds it. Replaced by the last real panes at
  // unmount.
  // The shell's opening size (#627): the host's content box where it has one,
  // the window's where not. Measured once and handed to the shell, so the
  // handle's opening panes and the shell's first render use the same box.
  const openingBox = openingShellBox(contentBoxOf(element), windowBox())
  let lastPanes = panesOf(
    shellOpening(
      openingBox.width,
      openingBox.height,
      panes.panes,
      panes.panesKey,
    ).state,
  )
  // No StrictMode: its double mount would open the host twice, and a host with
  // a socket behind it would open two.
  const root = createRoot(element)
  // The bridge the imperative methods delegate through (#297, ADR 0118). The
  // shell hands its pointer up after its first render; until then - and after
  // disposal - every method answers false rather than throwing, because "not
  // ready" and "that id names nothing" are the same fact to a caller: nothing
  // moved.
  const bridge: { current: EditorPointer | null } = { current: null }
  root.render(
    <App
      host={host}
      sections={sections}
      readOnly={readOnly}
      decorations={decorations}
      onDelegateQuestion={onDelegateQuestion}
      initialView={view}
      onFirstModel={onFirstModel}
      onViewChange={panes.onViewChange}
      branding={branding}
      initialPanes={panes.panes}
      panesKey={panes.panesKey}
      openingBox={openingBox}
      onPanesChange={panes.onPanesChange}
      onStagedChange={panes.onStagedChange}
      onReady={(pointer) => {
        bridge.current = pointer
      }}
    />,
  )
  return {
    unmount: () => {
      lastPanes = bridge.current?.panes() ?? lastPanes
      root.unmount()
      bridge.current = null
    },
    panes: () => bridge.current?.panes() ?? lastPanes,
    setPanes: (next) => bridge.current?.setPanes(next) ?? false,
    stagedCount: () => bridge.current?.stagedCount() ?? 0,
    fit: () => {
      bridge.current?.fit()
    },
    saveLayout: () => bridge.current?.saveLayout() ?? false,
    view: () => bridge.current?.view() ?? null,
    select: (subjectId) => bridge.current?.select(subjectId) ?? false,
    openDraft: (options) => bridge.current?.openDraft(options) ?? false,
    startConnection: (fromSubjectId) =>
      bridge.current?.startConnection(fromSubjectId) ?? false,
    showView: (viewId) => bridge.current?.showView(viewId) ?? false,
    setDecorations: (decorations) =>
      bridge.current?.setDecorations(decorations) ?? false,
    refresh: () => {
      const pointer = bridge.current
      if (pointer === null) return { applied: false, reason: 'not-mounted' }
      // Only a host that owns a store can re-read one. A caller-built host is
      // already on the delivering side of the protocol.
      if (!isLocalHost(host)) return { applied: false, reason: 'not-supported' }
      // The pins go host-side unread: the handle reports what is staged and
      // the store that minted those revisions decides what they mean
      // (ADR 0100).
      return host.refresh(pointer.stagedPins())
    },
  }
}

const isLocalHost = (host: EditorHost): host is LocalEditorHost =>
  typeof (host as Partial<LocalEditorHost>).refresh === 'function'

export type { EditorHost, EditorHostEvents } from './editor-host.js'
export type { DecorationMap, DecorationMark } from './graph-canvas.js'
export type { OpenView } from './state.js'
export type {
  LocalEditorHost,
  LocalHostOptions,
  RefreshOutcome,
} from './local-host.js'
export { createLocalHost } from './local-host.js'
// The published socket host, parameterised (ADR 0156): a page that mounts
// over its own server's routes keeps the protocol and changes the URLs.
export { createSocketHost, type SocketHostOptions } from './socket-host.js'
export {
  RIGHT_SECTIONS,
  type EditorPanes,
  type PaneState,
  type RightSectionId,
} from './workspace-state.js'
// What an edge says, for anyone drawing the canvas's picture somewhere else
// (#576). `edgeLabelText` is the one place that decides it (ADR 0147), and it
// was already pure; it was simply not reachable from here, so a consumer
// publishing figures from a saved canvas had to restate the whole chain -
// named edge, kind labels off, the edge's own reading, the subkind, the
// reversed form, the table - and then guess at the mode list to know when the
// reversed form applies. The rule travels; the reading tables it consults stay
// inside, because a table cannot carry the conditions that pick between them.
//
// `LAYOUT_MODES` travels with it so a consumer can fail a test when the list
// grows rather than silently mislabel every serving edge it draws.
export { edgeLabelText, type EdgeLabelData } from './elk-layout.js'
export {
  DEFAULT_LAYOUT,
  LAYOUT_MODES,
  type LayoutMode,
} from '../layout-mode.js'
