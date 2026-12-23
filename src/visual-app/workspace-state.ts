import type {
  CanvasEdge,
  CanvasGraph,
  CanvasNode,
} from "../graph-projection.js";
import { DEFAULT_NESTING, type NestingKind } from "../nesting.js";
import { DEFAULT_FOLD, type FoldMode } from "../fold-tree.js";
import {
  DEFAULT_DIRECTION,
  type LayoutDirection,
} from "../layout-direction.js";
import { DEFAULT_LAYOUT, type LayoutMode } from "../layout-mode.js";
import { readStoredStylePreset, type StylePresetId } from "./style-presets.js";
import type { DecorationMap } from "./graph-canvas.js";
import { operationGroups, type OpenView } from "./state.js";
import type { YarramateOperation } from "../operations.js";
import type { ContextMenuTarget } from "./context-menu-model.js";
import type { BottomPanelTabId } from "./query-panel.js";

export interface SelectedElement {
  readonly type: "element";
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly description: string | null;
}

export interface SelectedRelationship {
  readonly type: "relationship";
  readonly id: string;
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly targetId: string;
  readonly targetTitle: string;
  readonly label: string | null;
  readonly description: string | null;
  readonly kind: string;
}

export type SelectedDiagramSubject = SelectedElement | SelectedRelationship;

/**
 * A relationship being drawn. The source is chosen first and the target
 * second, rather than dragged, so every step is a state transition a test can
 * make and a keyboard can reach.
 *
 * The kinds on offer are NOT held here: they are a function of the two
 * endpoints and the ArchiMate table, so they are derived on render by
 * `connectableKinds`. Storing them would let a stale palette outlive the model
 * frame it was computed from.
 */
export interface ConnectionDraft {
  readonly from: string;
  readonly to: string | null;
  /**
   * A question's answer shape, when the tool was armed from one (#515):
   * the relationship kinds the trigger names, qualified, narrowing what the
   * panel offers first; and which end the subject is. `incoming` means the
   * drawn relationship runs from the target TO `from`, because the question
   * asked what realizes, influences or serves this subject, not what it
   * reaches. Absent on a tool armed by hand, which offers everything the
   * table permits, from `from` to the target.
   */
  readonly kinds?: readonly string[];
  readonly direction?: "outgoing" | "incoming";
}

const optionalText = (value: string | null | undefined): string | null => {
  const text = value?.trim() ?? "";
  return text === "" ? null : text;
};

export const normalizeSelectedElement = (
  node: CanvasNode,
): SelectedElement => ({
  type: "element",
  id: node.id,
  title: node.name,
  kind: node.kindLabel,
  description: optionalText(node.description),
});

export const normalizeSelectedRelationship = (
  edge: CanvasEdge,
  nodeTitles: ReadonlyMap<string, string>,
): SelectedRelationship => {
  const sourceId = edge.from;
  const targetId = edge.to;
  return {
    type: "relationship",
    id: edge.id,
    sourceId,
    sourceTitle: nodeTitles.get(sourceId) ?? sourceId,
    targetId,
    targetTitle: nodeTitles.get(targetId) ?? targetId,
    label: optionalText(edge.name),
    description: optionalText(edge.description),
    kind: edge.kindLabel,
  };
};

const nodeTitlesOf = (graph: CanvasGraph): ReadonlyMap<string, string> =>
  new Map(graph.nodes.map((node) => [node.id, node.name] as const));

const nextElement = (
  graph: CanvasGraph,
  id: string,
): SelectedElement | null => {
  const node = graph.nodes.find((candidate) => candidate.id === id);
  return node === undefined ? null : normalizeSelectedElement(node);
};

const nextRelationship = (
  graph: CanvasGraph,
  id: string,
): SelectedRelationship | null => {
  const edge = graph.edges.find((candidate) => candidate.id === id);
  return edge === undefined
    ? null
    : normalizeSelectedRelationship(edge, nodeTitlesOf(graph));
};

/**
 * What the imperative methods read at the moment they are called (#297,
 * ADR 0118). A getter rather than a captured value, because the pointer is
 * handed up once and the graph changes under it with every commit - a method
 * bound to the model that existed at mount time would answer for a model
 * that is gone.
 */
export interface EditorPointerContext {
  readonly graph: CanvasGraph | null;
  readonly readOnly: boolean;
  /**
   * The workspace state as it stands, for the panes a host reads and sets
   * (#619). Current as of the last dispatch through the pointer, not only the
   * last render, so `setPanes` then `panes()` reads back what was set.
   */
  readonly workspace: VisualWorkspaceState;
  /** What the Changes heading counts, read from state (#619). */
  readonly stagedCount: number;
  /**
   * What the staged changeset pinned: path -> the revision that path held when
   * the first edit against it was staged (#444). Empty when nothing is staged.
   *
   * The pointer only reports these; it never compares them. A revision is
   * opaque and only the store that minted it may compare two (ADR 0100), so
   * the staleness question is answered host-side.
   */
  readonly stagedPins: Readonly<Record<string, string>>;
  /**
   * The views the model lists (#523, ADR 0152), so `showView` can refuse an
   * id that names none of them the way `select` refuses an unknown subject.
   * Empty until the model arrives.
   */
  readonly views: readonly { readonly id: string }[];
}

/**
 * The host's way of pointing at the canvas (#297, ADR 0118): three methods,
 * each the programmatic twin of a gesture the surface already has - a canvas
 * tap, a palette pick, the inspector's Connect. Every method answers with
 * whether it acted; false means nothing moved - the id named nothing, the
 * model has not arrived, or the mount is a viewer (#298) and the gesture
 * would have reached for the pen.
 */
export interface EditorPointer {
  /**
   * The view that is open, as the shell last told the host (#655), or null
   * before the first model is shown. A fresh object each call.
   */
  readonly view: () => OpenView | null;
  readonly select: (subjectId: string) => boolean;
  readonly openDraft: (options?: { readonly kind?: string }) => boolean;
  readonly startConnection: (fromSubjectId: string) => boolean;
  /**
   * Opens the named view exactly as picking it in the rail does (#523,
   * ADR 0152): the local navigation and the word to the host, together.
   * Reading, so a viewer accepts it. False for an id the model lists no view
   * under, and before the model arrives.
   *
   * `null` opens "All subjects" (#654), the value `view()` and `onViewChange`
   * report for it: the rail's own row, except that a standing focus is cleared
   * to the whole model rather than back to the view it narrowed, since the
   * host asked for the whole model. `""` is no view and stays false.
   */
  readonly showView: (viewId: string | null) => boolean;
  /**
   * Replaces the host's per-subject marks wholesale (#314, ADR 0119) - the
   * map is the unit of exchange, never merged into what stood. Unlike its
   * siblings this one needs no model and no pen: the marks are client state
   * drawn when the graph (or its successor) is on screen, and decorating is
   * reading, so a viewer accepts them too. It answers false only where every
   * method does - a handle before the shell's first render or after disposal.
   */
  readonly setDecorations: (decorations: DecorationMap) => boolean;
  /**
   * The staged changeset's pins, for a host about to refresh the canvas
   * (#444). Reported, never interpreted: the host owns the store that minted
   * these revisions and is the only party that may compare them (ADR 0100).
   */
  readonly stagedPins: () => Readonly<Record<string, string>>;
  /** The panes as they stand (#619): state, not what a breakpoint draws. */
  readonly panes: () => EditorPanes;
  /**
   * Sets the panes the host names and keeps the rest (#619). Like
   * `setDecorations` it needs no model and no pen, so it answers false only
   * where every method does: before the shell's first render or after
   * disposal.
   */
  readonly setPanes: (panes: Partial<EditorPanes>) => boolean;
  /** The number the Changes heading shows; always 0 in a viewer (#619). */
  readonly stagedCount: () => number;
  /**
   * Does what the canvas's Fit button does (#619): frames what is visible.
   * Reading, so a viewer accepts it; nothing happens while there is no canvas.
   */
  readonly fit: () => void;
  /**
   * Saves what the open view shows, as a drop's save would (#642, ADR 0170):
   * true when a frame was handed to a connected host, which is not the host
   * accepting it. False before the first render and after disposal, in a
   * viewer, with no saved view open, with nothing to save yet, and while the
   * host connection is down.
   */
  readonly saveLayout: () => boolean;
}

/**
 * Builds the pointer over the shell's own dispatchers. Nothing here is a
 * second write path: every method dispatches the same workspace action its
 * on-screen twin dispatches, so what a host can reach is exactly what a
 * reviewer can reach, and anything staged still lands through the changeset.
 */
export const editorPointerFor = (
  context: () => EditorPointerContext,
  dispatch: (action: VisualWorkspaceAction) => void,
  seedDraftKind: (kind: string | undefined) => void,
  replaceDecorations: (decorations: DecorationMap) => void,
  navigate: (viewId: string) => void,
  fit: () => void = () => undefined,
  saveNow: () => boolean = () => false,
  openView: () => OpenView | null = () => null,
  showAll: () => void = () => undefined,
): EditorPointer => ({
  view: () => openView(),
  fit: () => {
    fit();
  },
  saveLayout: () => {
    // A viewer writes nothing, whatever the canvas would say.
    if (context().readOnly) return false;
    return saveNow();
  },
  showView: (viewId) => {
    const { views, graph } = context();
    if (viewId === null) {
      // The rail's "All subjects" row, for a host (#654): nothing to show
      // before the model arrives. Already on it, this is a no-op the way
      // showing the view already open is, and the host hears nothing twice.
      if (graph === null) return false;
      showAll();
      return true;
    }
    // The rail offers only the views the model lists, so the twin does too.
    if (!views.some((view) => view.id === viewId)) return false;
    // The rail's own move: navigate locally and tell the host where the
    // reviewer went, in that order, through the one function the rail calls.
    navigate(viewId);
    return true;
  },
  select: (subjectId) => {
    const { graph } = context();
    if (graph === null) return false;
    // The same lookup and normalization a canvas tap runs: a node becomes a
    // selected element, an edge a selected relationship with its endpoint
    // titles resolved, and an id that names neither moves nothing.
    const subject =
      nextElement(graph, subjectId) ?? nextRelationship(graph, subjectId);
    if (subject === null) return false;
    dispatch({ type: "subject.selected", subject });
    return true;
  },
  openDraft: (options) => {
    const { graph, readOnly } = context();
    // A viewer has no pen (#298, ADR 0117), and before the model arrives
    // there is no vocabulary to compile the Kind select from.
    if (readOnly || graph === null) return false;
    // The kind rides the same seed a palette pick rides (#295, ADR 0116):
    // into the form's own state, cleared by a plain call, so a host opening
    // the draft with no kind gets the no-default form every plain opener gets.
    seedDraftKind(options?.kind);
    dispatch({ type: "subject.draft.opened" });
    return true;
  },
  startConnection: (fromSubjectId) => {
    const { graph, readOnly } = context();
    if (readOnly || graph === null) return false;
    // Only a node can be a source: the connection tool draws from a subject,
    // and an edge or an unknown id has no endpoint to draw from.
    if (!graph.nodes.some((node) => node.id === fromSubjectId)) return false;
    dispatch({ type: "connection.started", from: fromSubjectId });
    return true;
  },
  stagedPins: () => context().stagedPins,
  panes: () => panesOf(context().workspace),
  setPanes: (panes) => {
    dispatch(panesAction(panes));
    return true;
  },
  stagedCount: () => {
    const { readOnly, stagedCount } = context();
    return readOnly ? 0 : stagedCount;
  },
  setDecorations: (decorations) => {
    // No graph gate and no read-only gate, deliberately (#314, ADR 0119):
    // the marks are held client-side and rendered when a model is on screen,
    // so handing them before the host's first frame is not "nothing moved" -
    // the map landed, and the canvas draws it the moment there is one. And
    // decorating is reading: the primary consumer decorates frozen snapshots
    // under a read-only mount (#298).
    replaceDecorations(decorations);
    return true;
  },
});

/**
 * The right column's sections, in the order they stack (#249, ADR-free: the
 * design settles the order and nothing derives it).
 *
 * The palette leads (#295): it is the tool that makes subjects, and tools
 * read above inspection - a reviewer reaches for what to add before what is
 * selected. Chat is last because it is pinned at the foot and owns the
 * session's own control - the reviewer ends the conversation beside the
 * conversation, not from a strip that carries identity and nothing else.
 */
export const RIGHT_SECTIONS = [
  "palette",
  "properties",
  "questions",
  "changes",
  "chat",
] as const;

export type RightSectionId = (typeof RIGHT_SECTIONS)[number];

/** How short a section may be dragged before it is just a header. */
export const SECTION_MIN_HEIGHT = 96;
/** Room the sections above one must keep, however far it is dragged. */
export const SECTION_HEADROOM = 160;

export const sectionHeightBounds = (viewportHeight: number) => ({
  min: SECTION_MIN_HEIGHT,
  max: Math.max(SECTION_MIN_HEIGHT, viewportHeight - SECTION_HEADROOM),
});

export const clampSectionHeight = (
  height: number,
  viewportHeight: number,
): number => {
  const { min, max } = sectionHeightBounds(viewportHeight);
  return Math.min(max, Math.max(min, height));
};

export const CONVERSATION_MIN_WIDTH = 320;
export const CONVERSATION_MAX_WIDTH = 640;
/** The share of the viewport the approved design lets the conversation take. */
const CONVERSATION_MAX_VIEWPORT_SHARE = 0.45;

export interface VisualWorkspaceState {
  /**
   * The right column: one width, whether the reviewer has put the whole
   * column away, and the sections stacked inside it.
   *
   * The sections are collapsible one by one, and a reviewer who wants room
   * shuts sections rather than the column - shut headers say what is behind
   * them (#249). `hidden` is the further step for the moments that want the
   * whole canvas - presenting, a projector, a laptop - and the reopen strip
   * that stands in for the column carries what a shut header would have
   * said: the unread count and a waiting choice (#294).
   */
  /**
   * Whether the reviewer has put the left rail away (#294's shape, applied to
   * the other side of the workspace).
   *
   * A boolean and not a width, because the rail is a FIXED column rather than
   * a dragged one: it holds names at one size, so there is no dragged width to
   * restore and nothing for a mode-beside-width to protect. The branches
   * inside it already collapse one by one; this is the further step for the
   * moments that want the whole canvas.
   */
  readonly railHidden: boolean;
  readonly conversation: {
    readonly width: number;
    /**
     * Whether the reviewer has put the whole column away (#294). A mode
     * beside the width rather than a zero width, so the width stays what it
     * was and reopening restores it - sections and splitters intact. The
     * presenting moments are exactly when this is used, and presentation
     * must not cost the reviewer their layout.
     */
    readonly hidden: boolean;
    readonly unread: number;
    /** The sections the reviewer has shut. Held as what is CLOSED so a
     * section added later arrives open rather than hidden behind a default
     * nobody chose - the same rule the rail's branches follow. */
    readonly collapsed: readonly RightSectionId[];
    /** Heights for the two sections that have one; properties takes the rest. */
    readonly changesHeight: number;
    readonly chatHeight: number;
  };
  /**
   * The SHELL's width this state was last clamped against (#627): the name is
   * older than the shell being able to be narrower than the window, and is
   * kept. Presentation reads its resize bounds from here rather than from
   * `window`, so every change of the shell's size reaches the separator's
   * reported minimum and maximum.
   */
  readonly viewportWidth: number;
  /** The SHELL's height the section heights are clamped against (#627), held
   * for the same reason the width is: a shorter shell changes what a splitter
   * may be dragged to, and a render that read a live global would only say so
   * by accident. */
  readonly viewportHeight: number;
  readonly selectedSubject: SelectedDiagramSubject | null;
  /** The relationship being drawn, or null when the tool is not in use. */
  readonly connection: ConnectionDraft | null;
  /**
   * Whether the add-a-subject form is open. Only the openness lives here: the
   * fields belong to the form while it is on screen, and a half-typed name is
   * not workspace state anyone else needs.
   */
  readonly draftingSubject: boolean;
  /**
   * The subject or relationship a deletion has been asked for, held until the
   * reviewer confirms. Deleting is the one motion that removes authored text,
   * so it is the one that asks first.
   */
  readonly pendingDeletion: string | null;
  /**
   * The view a deletion has been asked for, held until the reviewer confirms.
   * Separate from `pendingDeletion` because the two ask different questions: a
   * subject's deletion is described against the graph and takes relationships
   * with it, a view's removes one projection document and touches no subject.
   */
  readonly pendingViewDeletion: string | null;
  /**
   * The view being retitled, held while the reviewer types. Only the id: the
   * half-typed name belongs to the dialog while it is on screen.
   */
  readonly pendingViewRename: string | null;
  readonly descriptionExpanded: boolean;
  readonly detailsOpen: boolean;
  /**
   * The canvas column's foot panel: whether it is open, and which tab it shows.
   *
   * Collapsed at rest, because the canvas keeps the room until the reviewer
   * asks for it. The tab is remembered while it is shut, so re-opening returns
   * to the tab that was last read rather than to the first one.
   */
  readonly bottomPanel: {
    readonly open: boolean;
    readonly tab: BottomPanelTabId;
  };
  /**
   * The left rail's own state. The text narrows the rail and nothing else —
   * `quickFilterText` still narrows the canvas — and `collapsed` holds only
   * the branches the reviewer shut, so a folder or layer that appears later
   * arrives open rather than hidden behind a default nobody chose.
   */
  readonly tree: {
    readonly filterText: string;
    readonly collapsed: readonly string[];
  };
  /**
   * The open context menu: what was right-clicked and where the pointer was,
   * or null. The menu's CONTENTS are not held here — `contextMenuFor` derives
   * them from the model on every render, so a commit that lands while a menu
   * is open redraws it instead of leaving stale items over a subject that is
   * no longer there.
   */
  readonly contextMenu: {
    readonly target: ContextMenuTarget;
    readonly x: number;
    readonly y: number;
  } | null;
  /**
   * What draws as nesting in the active view, in precedence order (ADR 0101).
   * A view that says nothing keeps `DEFAULT_NESTING`, which is composition
   * alone - the behaviour that shipped before a view could say.
   */
  readonly nesting: readonly NestingKind[];
  /**
   * Whether the active view folds pattern instances by default (#473), and the
   * two sets that override it: boxes the reader shut beyond the default, and
   * boxes the reader OPENED against it.
   *
   * Two sets rather than one flag, because `fold.set` restates the view's
   * default on every view switch and a reader who opened a box must not have it
   * shut again the moment that default is read back. An instance draws folded
   * when the mode says so and it is not in `unfolded`, or when it is in
   * `folded` outright.
   */
  readonly foldMode: FoldMode;
  readonly folded: readonly string[];
  readonly unfolded: readonly string[];
  /**
   * True once the person has folded or unfolded something in the active view
   * (a toggle, Fold all, Unfold everything) and that change has not been
   * applied over, saved or left behind. While it stands, a copy of the view's
   * sidecar that the host sends does not take their folds away: an unsaved
   * fold change is the person's latest word, as an unsent drop is for
   * positions (ADR 0170, slice 3). Cleared by `fold.set` (a view applied, or a
   * host copy taken), by `fold.settled` (a save, Discard, leaving the view).
   * The view's own default applied on open is not a touch.
   */
  readonly foldsTouched: boolean;
  /**
   * Which way the active view runs its layers (#274, ADR 0121). A view that
   * says nothing runs `DEFAULT_DIRECTION`, the same rule `nesting` follows:
   * silence restores the default rather than carrying the previous view's
   * answer across.
   */
  readonly direction: LayoutDirection;
  /**
   * How the active view arranges itself (ADR 0147). A view that says nothing
   * lays out `DEFAULT_LAYOUT`, the rule `direction` follows; a reviewer picks
   * another on the canvas, and a save writes what is in force.
   */
  readonly layout: LayoutMode;
  readonly showLifecycle: boolean;
  readonly showEvidence: boolean;
  readonly showOwnership: boolean;
  /** Whether responsibility edges draw on the canvas (#557, ADR 0159). */
  readonly showResponsibility: boolean;
  /** Whether an unnamed relationship is labelled with its reading (ADR 0147). */
  readonly showKindLabels: boolean;
  readonly showNudges: boolean;
  /**
   * The dress the canvas wears (ADR 0148). The reviewer's own: remembered by
   * the browser, never written into a view, untouched by a view switch.
   */
  readonly stylePreset: StylePresetId;
}

export type VisualWorkspaceAction =
  | {
      readonly type: "section.toggled";
      readonly section: RightSectionId;
    }
  | {
      readonly type: "section.resized";
      readonly section: "changes" | "chat";
      readonly height: number;
    }
  | { readonly type: "conversation.resized"; readonly width: number }
  | { readonly type: "conversation.toggled" }
  | { readonly type: "rail.toggled" }
  | {
      /**
       * A host stating the panes (#619). Its own action rather than the
       * toggles and the drag's resize: it states an outcome rather than
       * flipping one, and a width it sets while the stack is collapsed is kept
       * for the reopen, where the drag's guard drops a resize against a hidden
       * column as a stray.
       */
      readonly type: "panes.set";
      readonly tree?: PaneState;
      readonly stack?: PaneState;
      readonly stackWidth?: number;
    }
  | {
      readonly type: "viewport.resized";
      readonly viewportWidth: number;
      readonly viewportHeight?: number;
    }
  | { readonly type: "attention.received" }
  | {
      readonly type: "connection.started";
      readonly from: string;
      readonly kinds?: readonly string[];
      readonly direction?: "outgoing" | "incoming";
    }
  | {
      readonly type: "connection.targeted";
      readonly to: string;
    }
  | { readonly type: "connection.cancelled" }
  | { readonly type: "subject.draft.opened" }
  | { readonly type: "subject.draft.closed" }
  | { readonly type: "deletion.asked"; readonly id: string }
  | { readonly type: "deletion.dismissed" }
  | { readonly type: "viewDeletion.asked"; readonly id: string }
  | { readonly type: "viewDeletion.dismissed" }
  | { readonly type: "viewRename.asked"; readonly id: string }
  | { readonly type: "viewRename.dismissed" }
  | {
      readonly type: "subject.selected";
      readonly subject: SelectedDiagramSubject;
    }
  | { readonly type: "subject.cleared" }
  | { readonly type: "description.toggled" }
  | { readonly type: "details.toggled" }
  | { readonly type: "bottomPanel.toggled" }
  | {
      readonly type: "bottomPanel.tabSelected";
      readonly tab: BottomPanelTabId;
    }
  | {
      readonly type: "menu.opened";
      readonly target: ContextMenuTarget;
      readonly x: number;
      readonly y: number;
    }
  | { readonly type: "menu.dismissed" }
  | { readonly type: "tree.filtered"; readonly filterText: string }
  | { readonly type: "tree.toggled"; readonly key: string }
  | {
      readonly type: "nesting.set";
      readonly nesting: readonly NestingKind[];
    }
  | {
      /**
       * The view's fold default plus whatever the sidecar saved, restated on
       * every view switch (#473) — the rule `nesting.set` follows.
       */
      readonly type: "fold.set";
      readonly mode: FoldMode;
      readonly folded: readonly string[];
      readonly unfolded: readonly string[];
    }
  | {
      /**
       * The person's fold change is no longer unsaved: it was sent in a save,
       * Discard was pressed, or the view was left. Folds themselves stay.
       */
      readonly type: "fold.settled";
    }
  | {
      /** One box opened or shut by a reader. */
      readonly type: "fold.toggled";
      readonly id: string;
    }
  | {
      /** Only this surviving subtree, leaving other fold preferences alone. */
      readonly type: "fold.inside";
      readonly folded: boolean;
      readonly ids: readonly string[];
    }
  | {
      /** Every instance at once, from the canvas menu. */
      readonly type: "fold.all";
      readonly folded: boolean;
      readonly ids: readonly string[];
    }
  | {
      readonly type: "direction.set";
      readonly direction: LayoutDirection;
    }
  | {
      readonly type: "layout.set";
      readonly layout: LayoutMode;
    }
  | {
      readonly type: "style.set";
      readonly preset: StylePresetId;
    }
  | {
      readonly type: "presentation.toggled";
      readonly flag:
        | "showLifecycle"
        | "showEvidence"
        | "showOwnership"
        | "showResponsibility"
        | "showKindLabels"
        | "showNudges";
      readonly value: boolean;
    }
  | {
      readonly type: "model.replaced";
      /** The graph that replaced it, so a subject that survived the commit can
       * be re-read from it instead of being dropped along with the old model. */
      readonly graph: CanvasGraph | null;
    };

// A view switch adopts the view's own presentation: a field the view
// declares replaces whatever the workspace currently shows; a field it
// leaves unset keeps the workspace's current value untouched. Returns the
// actions to dispatch, in declaration order, so App.tsx has nothing left to
// decide - it only has to dispatch what comes back.
/** Order-insensitive set equality over subject ids (#473). */
const sameIds = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length &&
  new Set([...left, ...right]).size === new Set(left).size

const sameNesting = (
  left: readonly NestingKind[],
  right: readonly NestingKind[],
): boolean =>
  left.length === right.length &&
  left.every((kind, index) => kind === right[index]);

/**
 * What a copy of a view's sidecar that was news does to the folds on screen
 * (ADR 0170, slice 3): the folds it holds are applied, but only to the view on
 * screen and only where the person has not changed folds since they were last
 * applied or saved. Their unsaved change is their latest word; it goes out with
 * the next save and the host's positions are still taken either way.
 */
export const foldActionFromHost = (
  workspace: Pick<VisualWorkspaceState, "foldMode" | "foldsTouched">,
  activeView: string,
  view: string,
  folds: {
    readonly folded: readonly string[];
    readonly unfolded: readonly string[];
  },
): VisualWorkspaceAction | null =>
  view !== activeView || workspace.foldsTouched
    ? null
    : {
        type: "fold.set",
        mode: workspace.foldMode,
        folded: [...folds.folded],
        unfolded: [...folds.unfolded],
      };

/**
 * Whether the answer to a layout save settles the folds on screen (#691): the
 * save landed, it is the last one of the view still unanswered, and the folds
 * the reviewer has now are the ones it carried. A fold made since it was sent,
 * or a later save still on its way, keeps them unsettled, and so does a
 * refusal (which never reaches here): an unsettled fold is the reviewer's
 * latest word, and the next save carries it over the other writer's.
 */
export const foldActionAfterAnswer = (
  workspace: Pick<VisualWorkspaceState, "folded" | "unfolded">,
  activeView: string,
  answer: {
    readonly ok: boolean;
    /** What the answer settled in the record: the view and the folds its save carried. */
    readonly settled:
      | {
          readonly view: string;
          readonly folds: {
            readonly folded: readonly string[];
            readonly unfolded: readonly string[];
          } | null;
        }
      | undefined;
    /** Whether a later save of that view is still unanswered. */
    readonly laterSaveStillOut: boolean;
  },
): VisualWorkspaceAction | null =>
  answer.ok &&
  answer.settled !== undefined &&
  answer.settled.view === activeView &&
  answer.settled.folds !== null &&
  !answer.laterSaveStillOut &&
  sameIds(workspace.folded, answer.settled.folds.folded) &&
  sameIds(workspace.unfolded, answer.settled.folds.unfolded)
    ? { type: "fold.settled" }
    : null;

/**
 * What sending a layout save does to the folds it carries (#691). A host that
 * answers settles them with the answer; one not known to answer has always had
 * them settled when the save is sent, because no answer will say.
 */
export const foldActionOnSend = (
  hostAnswers: boolean,
  activeView: string,
  savedView: string,
): VisualWorkspaceAction | null =>
  !hostAnswers && savedView === activeView ? { type: "fold.settled" } : null;

export const presentationActionsFor = (
  presentation:
    | {
        readonly layout?: LayoutMode;
        readonly nesting?: readonly NestingKind[];
        readonly fold?: FoldMode;
        readonly direction?: LayoutDirection;
        readonly showLifecycle?: boolean;
        readonly showEvidence?: boolean;
        readonly showOwnership?: boolean;
        readonly showResponsibility?: boolean;
        readonly showKindLabels?: boolean;
      }
    | undefined,
  /**
   * What the view was saved with: the arrangement record's folds for it, or
   * null when the record holds none. They are the two override sets laid over
   * the view's own default (ADR 0143), so a view saved with one box opened by
   * hand reopens with that box open and the rest as the default says.
   */
  saved: {
    readonly folded: readonly string[];
    readonly unfolded: readonly string[];
  } | null = null,
): readonly VisualWorkspaceAction[] => {
  const actions: VisualWorkspaceAction[] = [];
  // Unconditional, the rule `direction.set` follows (ADR 0147): a view that
  // omits `layout` runs the default, and must not inherit the mode the
  // reviewer picked for the view they came from.
  actions.push({
    type: "layout.set",
    layout: presentation?.layout ?? DEFAULT_LAYOUT,
  });
  // A view that omits `nesting` is restored to the default rather than left
  // holding the previous view's vocabulary: switching views must not carry a
  // containment meaning across into one that never asked for it.
  actions.push({
    type: "nesting.set",
    nesting: presentation?.nesting ?? DEFAULT_NESTING,
  });
  // Unconditional for the same reason as nesting: a view that omits `fold`
  // folds NOTHING, and must not inherit the folded state of the view the
  // reviewer came from. The saved lists, if the view has any, are the
  // overrides over that default; with none, both sets start empty.
  actions.push({
    type: "fold.set",
    mode: presentation?.fold ?? DEFAULT_FOLD,
    folded: [...(saved?.folded ?? [])],
    unfolded: [...(saved?.unfolded ?? [])],
  });
  // Unconditional for the same reason as nesting above: a view that omits
  // `direction` runs top-down, and must not inherit the left-right run of the
  // view the reviewer came from.
  actions.push({
    type: "direction.set",
    direction: presentation?.direction ?? DEFAULT_DIRECTION,
  });
  if (presentation?.showLifecycle !== undefined) {
    actions.push({
      type: "presentation.toggled",
      flag: "showLifecycle",
      value: presentation.showLifecycle,
    });
  }
  if (presentation?.showEvidence !== undefined) {
    actions.push({
      type: "presentation.toggled",
      flag: "showEvidence",
      value: presentation.showEvidence,
    });
  }
  if (presentation?.showOwnership !== undefined) {
    actions.push({
      type: "presentation.toggled",
      flag: "showOwnership",
      value: presentation.showOwnership,
    });
  }
  if (presentation?.showResponsibility !== undefined) {
    actions.push({
      type: "presentation.toggled",
      flag: "showResponsibility",
      value: presentation.showResponsibility,
    });
  }
  if (presentation?.showKindLabels !== undefined) {
    actions.push({
      type: "presentation.toggled",
      flag: "showKindLabels",
      value: presentation.showKindLabels,
    });
  }
  return actions;
};

// Which view still needs its query and presentation applied. A view reaches
// the canvas two ways - the reviewer picks one, or the session opens on the
// one the server named (`initialView`, also what a reload restores) - and
// only the first ever ran through the tree's handler, so a session opened
// on a view rendered the whole graph under workspace defaults and ignored
// the presentation that view declares. Both routes move the
// same `activeView` field, so the decision belongs here, keyed on what has
// actually been applied rather than on where the id came from. A view's query
// travels over the socket, but the opening snapshot arrives over HTTP before
// that socket is open, and a send on a closed socket is dropped - so an
// unconnected wire is "nothing to do yet" rather than "applied". Returns
// `null` when there is nothing to do: no wire, no active view (the reviewer
// cleared back to "All"), the active view is already applied, or its summary
// has not arrived with the model yet.
export const viewNeedingApplication = <View extends { readonly id: string }>(
  activeView: string,
  views: readonly View[],
  applied: string | null,
  connected: boolean,
): View | null => {
  if (!connected || activeView === "" || activeView === applied) return null;
  return views.find((view) => view.id === activeView) ?? null;
};

// `min(45vw, 640px)`, never below the 320px floor the panel is usable at.
export const conversationWidthBounds = (viewportWidth: number) => ({
  min: CONVERSATION_MIN_WIDTH,
  max: Math.max(
    CONVERSATION_MIN_WIDTH,
    Math.min(
      CONVERSATION_MAX_WIDTH,
      viewportWidth * CONVERSATION_MAX_VIEWPORT_SHARE,
    ),
  ),
});

const clampConversationWidth = (width: number, viewportWidth: number) => {
  const { min, max } = conversationWidthBounds(viewportWidth);
  return Math.min(max, Math.max(min, width));
};

// Initial width follows `clamp(320px, 28vw, 480px)` per the approved design;
// only a manual drag may widen the panel up to CONVERSATION_MAX_WIDTH (640).
const CONVERSATION_DEFAULT_MAX_WIDTH = 480;

const clampInitialConversationWidth = (
  width: number,
  viewportWidth: number,
) => {
  const { min, max } = conversationWidthBounds(viewportWidth);
  return Math.min(
    Math.min(max, CONVERSATION_DEFAULT_MAX_WIDTH),
    Math.max(min, width),
  );
};

/** Open or collapsed: the two states a pane has, in a host's words (#619). */
export type PaneState = "open" | "collapsed";

/**
 * The editor's two side panes as a host sees them (#619): the view tree on the
 * left and the section stack on the right. "tree" and "stack" are the host's
 * words; the state underneath is `railHidden` and `conversation`.
 */
export interface EditorPanes {
  readonly tree: PaneState;
  readonly stack: PaneState;
  /** The stack's width in CSS pixels, as the reviewer last dragged it. */
  readonly stackWidth: number;
}

export const panesOf = (state: VisualWorkspaceState): EditorPanes => ({
  tree: state.railHidden ? "collapsed" : "open",
  stack: state.conversation.hidden ? "collapsed" : "open",
  stackWidth: state.conversation.width,
});

export const samePanes = (left: EditorPanes, right: EditorPanes) =>
  left.tree === right.tree &&
  left.stack === right.stack &&
  left.stackWidth === right.stackWidth;

/**
 * A host's partial panes as the action that sets them. Only the values a pane
 * can take travel: anything else a caller passes at runtime is left out, which
 * keeps that pane as it is. Anything that is not an object at all - `null`
 * from `JSON.parse` of a key a first visit has not written, `undefined` - names
 * no panes, and so changes none.
 */
export const panesAction = (panes: unknown): VisualWorkspaceAction => {
  if (panes === null || typeof panes !== "object") return { type: "panes.set" };
  return namedPanesAction(panes as Partial<EditorPanes>);
};

const namedPanesAction = (
  panes: Partial<EditorPanes>,
): VisualWorkspaceAction => ({
  type: "panes.set",
  ...(panes.tree === "open" || panes.tree === "collapsed"
    ? { tree: panes.tree }
    : {}),
  ...(panes.stack === "open" || panes.stack === "collapsed"
    ? { stack: panes.stack }
    : {}),
  ...(typeof panes.stackWidth === "number"
    ? { stackWidth: panes.stackWidth }
    : {}),
});

/**
 * Where the browser keeps a mount's panes (#619, ADR 0167): this prefix and
 * the key the host names. A pane is the reviewer's, like the style preset, so
 * it lives with the browser; but a page can hold two editors, so there is no
 * default key, and a mount without one keeps nothing.
 */
export const PANES_STORAGE_PREFIX = "yarramate-visual.panes.";

/** The key the session server's own page keeps its panes under (#619). */
export const SESSION_PAGE_PANES_KEY = "session";

const panesStorageKey = (key: string | undefined) =>
  typeof key === "string" && key !== "" ? PANES_STORAGE_PREFIX + key : null;

/**
 * What the browser holds under a mount's key, parsed and nothing more: it is
 * read through `panesAction` like any host input, so junk is dropped there key
 * by key. No key, no storage, a refused read or text that is not JSON all
 * answer `undefined`, which names no panes.
 */
export const readStoredPanes = (key: string | undefined): unknown => {
  const storageKey = panesStorageKey(key);
  if (storageKey === null) return undefined;
  try {
    const held = globalThis.localStorage?.getItem(storageKey);
    return typeof held === "string" ? (JSON.parse(held) as unknown) : undefined;
  } catch {
    return undefined;
  }
};

/** What is kept, validated as host input: only the panes it names (ADR 0167). */
export const keptPanesOf = (raw: unknown): Partial<EditorPanes> => {
  const action = panesAction(raw) as Partial<EditorPanes>;
  return {
    ...(action.tree === undefined ? {} : { tree: action.tree }),
    ...(action.stack === undefined ? {} : { stack: action.stack }),
    ...(action.stackWidth !== undefined && Number.isFinite(action.stackWidth)
      ? { stackWidth: action.stackWidth }
      : {}),
  };
};

const samePartialPanes = (
  left: Partial<EditorPanes>,
  right: Partial<EditorPanes>,
) =>
  left.tree === right.tree &&
  left.stack === right.stack &&
  left.stackWidth === right.stackWidth;

/**
 * What is kept once the panes settle from `previous` to `next` (#619, ADR
 * 0167), or `null` when that changes nothing kept. Storage keeps what the
 * reviewer or the host set, key by key; the window's clamp changes what is
 * drawn, never what is kept. So only the panes that changed are written over
 * what is kept now - a second tab on the same key keeps its own choices - and a
 * width the window's clamp of the width before explains is not a change.
 * Widths are kept rounded and compared rounded on both sides. With nothing
 * kept the first write is as partial as the change: a pane never set is never
 * kept, and opens on the editor's default each time.
 */
export const keptAfter = (
  kept: Partial<EditorPanes>,
  previous: EditorPanes,
  next: EditorPanes,
  viewportWidth: number,
): Partial<EditorPanes> | null => {
  const changed: { -readonly [K in keyof EditorPanes]?: EditorPanes[K] } = {};
  if (next.tree !== previous.tree) changed.tree = next.tree;
  if (next.stack !== previous.stack) changed.stack = next.stack;
  const width = Math.round(next.stackWidth);
  const clamped = (value: number) =>
    Math.round(clampConversationWidth(value, viewportWidth));
  const fromWindow = clamped(previous.stackWidth) === width;
  if (width !== Math.round(previous.stackWidth) && !fromWindow) {
    changed.stackWidth = width;
  }
  if (Object.keys(changed).length === 0) return null;
  const after = { ...kept, ...changed };
  return samePartialPanes(after, kept) ? null : after;
};

/**
 * Keeps what changed under a mount's key: reads what is kept now, through the
 * same guarded read and validation as opening, and writes only if `keptAfter`
 * says something changed. No key touches nothing; a refusal keeps nothing.
 */
const keepPanes = (
  key: string | undefined,
  previous: EditorPanes,
  next: EditorPanes,
  viewportWidth: number,
) => {
  const storageKey = panesStorageKey(key);
  if (storageKey === null) return;
  const after = keptAfter(
    keptPanesOf(readStoredPanes(key)),
    previous,
    next,
    viewportWidth,
  );
  if (after === null) return;
  try {
    globalThis.localStorage?.setItem(
      storageKey,
      JSON.stringify({
        tree: after.tree,
        stack: after.stack,
        stackWidth: after.stackWidth,
      }),
    );
  } catch {
    // Private mode, a sandbox, a full quota: the panes hold for this visit.
  }
};

/**
 * The state a mount opens in, with its panes already applied (#619): built
 * before the first render, so a canvas-only viewer never draws the tree and the
 * stack for a frame first. Key by key, the editor's defaults, then what the
 * browser kept under `panesKey`, then the host's `panes`. The handle's
 * `panes()` before the first render and the shell's initializer both call
 * this, so they cannot disagree; `create` lets the shell pass its own import.
 */
export const openingWorkspaceState = (
  viewportWidth: number,
  viewportHeight: number,
  panes?: Partial<EditorPanes> | null,
  panesKey?: string,
  create: typeof createVisualWorkspaceState = createVisualWorkspaceState,
): VisualWorkspaceState =>
  visualWorkspaceReducer(
    visualWorkspaceReducer(
      create(viewportWidth, viewportHeight),
      panesAction(readStoredPanes(panesKey)),
    ),
    panesAction(panes),
  );

/**
 * What the Changes heading counts: model rows plus view rows (#619). A list
 * edit that rewrote a field is two operations and one row (#697), and is counted
 * once, as the tray shows it.
 */
export const stagedCountOf = (changeset: {
  readonly operations: readonly YarramateOperation[];
  readonly viewOperations: readonly unknown[];
}): number =>
  operationGroups(changeset.operations).length + changeset.viewOperations.length;

/**
 * Tells a host about a value only when it settles on a new one (#619): never
 * the same value twice in a row, never the value it started at, and nothing
 * while held. A drag holds it, so a host hears the width the reviewer let go
 * at rather than every pointer move on the way there.
 */
export const changeWatcher = <T>(
  initial: T,
  same: (left: T, right: T) => boolean,
  emit: (value: T) => void,
) => {
  let told = initial;
  let latest = initial;
  let held = false;
  const flush = () => {
    if (same(told, latest)) return;
    told = latest;
    emit(latest);
  };
  return {
    observe: (value: T) => {
      latest = value;
      if (!held) flush();
    },
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      flush();
    },
  };
};

/**
 * The pointer the shell hands its host (#619), over a context the shell
 * refreshes every render. What the pointer dispatches is also reduced into
 * that context at once, so a host's `setPanes` then `panes()` reads back what
 * it set before React has rendered it; the next render overwrites the context
 * with the reducer's own state, which is the same state.
 */
export const shellPointerFor = (
  context: { current: EditorPointerContext },
  dispatch: (action: VisualWorkspaceAction) => void,
  seedDraftKind: (kind: string | undefined) => void,
  replaceDecorations: (decorations: DecorationMap) => void,
  navigate: (viewId: string) => void,
  fit?: () => void,
  saveNow?: () => boolean,
  openView?: () => OpenView | null,
  showAll?: () => void,
): EditorPointer =>
  editorPointerFor(
    () => context.current,
    (action) => {
      context.current = {
        ...context.current,
        workspace: visualWorkspaceReducer(context.current.workspace, action),
      };
      dispatch(action);
    },
    seedDraftKind,
    replaceDecorations,
    navigate,
    fit,
    saveNow,
    openView,
    showAll,
  );

/** The two callbacks a host passes to hear the shell (#619). */
export interface ShellListeners {
  readonly onPanesChange?: (panes: EditorPanes) => void;
  readonly onStagedChange?: (count: number) => void;
}

/**
 * What tells a host about the panes and the staged count (#619). The shell
 * calls `observe` after every render it commits, and `dragging` from the
 * separator. The listeners are read at call time, so a host that passes new
 * callbacks is heard through the new ones.
 *
 * A drag holds the pane watcher, so a host hears the width the reviewer let go
 * at. A hidden stack cannot be dragged, so a stack that hides releases any
 * hold, which a host's `setPanes({ stack: 'collapsed' })` mid-drag would
 * otherwise have left on for good. One edge stays: a move React has not yet
 * rendered when the pointer lets go is told as a second event after the first.
 */
export const shellWatchers = (
  opening: VisualWorkspaceState,
  openingStaged: number,
  listeners: () => ShellListeners,
  panesKey?: string,
) => {
  // Kept and told at the same moments (ADR 0167): once per settled change,
  // nothing at mount, nothing while a drag holds. Told what is drawn; kept
  // only what the reviewer or the host changed.
  let told = panesOf(opening);
  let viewportWidth = opening.viewportWidth;
  const panesWatch = changeWatcher(told, samePanes, (panes) => {
    keepPanes(panesKey, told, panes, viewportWidth);
    told = panes;
    listeners().onPanesChange?.(panes);
  });
  const stagedWatch = changeWatcher(openingStaged, Object.is, (count) =>
    listeners().onStagedChange?.(count),
  );
  return {
    observe: (workspace: VisualWorkspaceState, stagedCount: number) => {
      viewportWidth = workspace.viewportWidth;
      panesWatch.observe(panesOf(workspace));
      if (workspace.conversation.hidden) panesWatch.release();
      stagedWatch.observe(stagedCount);
    },
    dragging: (on: boolean) => {
      if (on) panesWatch.hold();
      else panesWatch.release();
    },
  };
};

/** A shell's size, as the clamps read it (#627). */
export interface ShellBox {
  readonly width: number;
  readonly height: number;
}

/**
 * The size a shell will have, known before it renders (#627): its host's
 * content box where the host gives one, the window's otherwise. A host with
 * no definite height measures 0 tall before the first render, and its shell is
 * then the window's height, which is what the shell's `100dvh` draws; a host
 * taller than the window still caps the shell at the window's height. Both
 * openings - the handle's `panes()` before the first render and the shell's
 * own - start from the one box the mount measured, so they agree, and the
 * first measurement of the rendered shell finds nothing to clamp.
 */
export const openingShellBox = (
  host: ShellBox | null,
  window: ShellBox,
): ShellBox => ({
  width: host !== null && host.width > 0 ? host.width : window.width,
  height:
    host !== null && host.height > 0
      ? Math.min(host.height, window.height)
      : window.height,
});

/**
 * A host element's content box, the space its shell will fill, or `null`
 * where there is no layout to ask (no DOM, or an object that is not an
 * element, as in a test).
 *
 * Its layout size, not its painted box (#627): `clientWidth`/`clientHeight`
 * (inside the border, outside any scrollbar) less the padding, which is what
 * the shell's `ResizeObserver` reports as `contentRect`. A host under a
 * transform, such as a dialog scaling in as it opens, paints smaller than it
 * lays out; measured by its painted box it would open clamped to a size the
 * observer never confirms, and a clamp does not come back.
 */
export const contentBoxOf = (element: unknown): ShellBox | null => {
  const host = element as { clientWidth?: unknown; clientHeight?: unknown } | null;
  if (
    typeof globalThis.getComputedStyle !== "function" ||
    typeof host?.clientWidth !== "number" ||
    typeof host.clientHeight !== "number"
  ) {
    return null;
  }
  const style = globalThis.getComputedStyle(element as Element);
  const px = (value: string | undefined) => Number.parseFloat(value ?? "") || 0;
  return {
    width: host.clientWidth - px(style.paddingLeft) - px(style.paddingRight),
    height: host.clientHeight - px(style.paddingTop) - px(style.paddingBottom),
  };
};

/**
 * Where the editor stacks (#637): a shell under this many pixels wide lays out
 * as the stacked column, tree above canvas above the sections. It was the
 * window's width (a media query), which gave a 700px host in a 1440px window
 * the wide layout and a canvas 6px across.
 */
export const STACKED_BELOW = 900;

/**
 * The layout a shell of this width gets: its own border box, scrollbars
 * included, so a scrollbar appearing does not flip the layout. A shell that is
 * not laid out (no width) says nothing and keeps what it has.
 */
export const layoutFor = (shellWidth: number): "stacked" | "wide" | null =>
  shellWidth > 0 ? (shellWidth < STACKED_BELOW ? "stacked" : "wide") : null;

/** What the layout settling needs of a shell: its attribute, width and host. */
export interface LayoutShell {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  readonly offsetWidth: number;
  readonly style: { width: string };
  /** The element the shell was mounted into: the host. */
  readonly parentElement: ProbedHost | null;
  /** Everything in the shell: the scroll positions inside it are kept too. */
  getElementsByTagName(name: string): ArrayLike<ScrollBox>;
}

/** An element with a scroll position to keep. */
export interface ScrollBox {
  readonly scrollTop: number;
  readonly scrollLeft: number;
  scrollTo(options: ScrollToOptions): void;
}

/** The host and what is above it: widths to read, scroll positions to keep. */
export interface ProbedHost extends ScrollBox {
  readonly offsetWidth: number;
  /** Inside the border and outside a scrollbar: the content box with its padding. */
  readonly clientWidth?: number;
  readonly parentElement: ProbedHost | null;
}

/** A shell's layout, as written on it, and whether its width follows it. */
export interface SettledLayout {
  readonly layout: "stacked" | "wide" | null;
  /**
   * True where the shell's width is a result of its content: a host that sizes
   * to it (inline-block, a table cell, an absolute or flex child that does not
   * grow). The shell is then 600 to 701px stacked and as wide as the room
   * wide, so there is no width of its own to decide from.
   */
  readonly followsContent: boolean;
}

/**
 * What a read of the host says (#639): whether it sizes to the shell, and
 * whether that answer came from the second read, a host at the floor that kept
 * its width when the shell was widened. Such a host is told apart from a
 * content-sized one with a width floor of its own (a `min-width`, a card with a
 * header) only by where it sits, so the answer is kept only while it sits there.
 */
export interface HostRead {
  readonly follows: boolean;
  readonly heldAtFloor: boolean;
}

/** How wide the shell is made for the probe: narrower than any host's content. */
const PROBE_WIDTH = "1px";

/**
 * The second read, for a host at the editor's floor (#639): wider than any
 * share a host could have there that is worth the name, narrower than the floor
 * so the shell is still the one that is squeezed.
 */
const PROBE_WIDTH_WIDER = "41px";

/** The least width the editor lays out for: `--editor-floor` in the stylesheet. */
export const EDITOR_FLOOR = 600;

/**
 * How far above the floor a host can sit and still be there for the second read:
 * a classic scrollbar (15px) makes a host at the floor wider than it.
 */
export const FLOOR_SLACK = 20;

/**
 * Whether the host sizes to the shell: the shell is made 1px wide for one read
 * and the host measured before and after. A host with a definite width (a
 * block, a grid track, a `flex: 1` item with room, a `min-width: auto` item,
 * whose minimum is the shell's 1px) does not move. One that sizes to its
 * content (inline-block, a table cell, an absolute or shrink-to-fit flex child,
 * capped or not) shrinks.
 *
 * The read is made in the wide layout, whatever layout the shell is in: the
 * stacked shell is only 600 to 701px, so a content-sized host with a
 * `min-width` of its own (800px) sits at that minimum and does not shrink for
 * the read, and is taken for one with a width of its own, while in the wide
 * layout it is as wide as the room and does shrink. A probe that answers by the
 * layout it finds leaves a host stuck in the layout it chose. The attribute is
 * taken off for the read and put back with the width, so nothing paints between
 * the writes and no observer is called. The shell's own inline `width` is put
 * back too.
 *
 * A host that shrank and sits at the floor (its content box, the room the shell
 * has, within `FLOOR_SLACK` of it) is read once more with the shell at 41px
 * (#639). A `flex: 1` item, a `1fr` track or a
 * grid item with a share under the floor shrinks for the first read only because
 * the floor was its automatic minimum, and stays at its share for the second: it
 * has a width of its own, and the shell, at the floor, is stacked. One that sizes
 * to the shell follows it. A host that shrank from well above the floor is not
 * read again.
 *
 * Scroll positions change for the read, in both engines, and are put back with
 * `behavior: "instant"` (assigning `scrollTop` follows `scroll-behavior:
 * smooth` and glides). A host that shrinks can make the page around it shorter
 * (text that wraps beside an inline-block), and the wide layout gives the
 * editor's own scrollers (the scroll area, the tree, the section stack) little
 * or no range, so an engine clamps the position of the page, of a box above the
 * host, and of every scroller inside a stacked shell, and keeps the clamp. Only
 * a stacked shell has positions to lose inside it; in the wide layout nothing
 * is taken off. A smooth scroll that was running can be cancelled by the
 * clamp; it is not resumed.
 */
export const hostFollowsContent = (shell: LayoutShell): boolean =>
  readHost(shell).follows;

/** `hostFollowsContent`, and whether the second read decided it (#639). */
export const readHost = (shell: LayoutShell): HostRead => {
  const host = shell.parentElement;
  if (host === null) return { follows: false, heldAtFloor: false };
  const scrolls: [ScrollBox, number, number][] = [];
  for (let up: ProbedHost | null = host; up !== null; up = up.parentElement) {
    scrolls.push([up, up.scrollTop, up.scrollLeft]);
  }
  const layout = shell.getAttribute("data-layout");
  if (layout !== null) {
    const inside = shell.getElementsByTagName("*");
    for (let i = 0; i < inside.length; i++) {
      const box = inside[i]!;
      if (box.scrollTop !== 0 || box.scrollLeft !== 0) {
        scrolls.push([box, box.scrollTop, box.scrollLeft]);
      }
    }
  }
  const had = shell.style.width;
  if (layout !== null) shell.removeAttribute("data-layout");
  const before = host.offsetWidth;
  // The band is the host's content box, the room the shell has: a host's own
  // padding, border and scrollbar (a share of 500 beside a sidebar, 628 at the
  // floor with 12px of padding a side) are not the shell's to count (#639).
  const room = hostRoom(host, before);
  shell.style.width = PROBE_WIDTH;
  const after = host.offsetWidth;
  let follows = after < before;
  // A host that shrank sizes to the shell, or only had the shell's floor for its
  // automatic minimum (#639): a `flex: 1` item, a `1fr` track, a grid item whose
  // share is under the floor. Where it sits at the floor, read once more with the
  // shell a little wider: one that sizes to the shell follows it, the other
  // stays at its share. That one has a width of its own, so the layout is
  // decided from the shell as it stands (the floor, so stacked) and not from the
  // window. A host that shrank from well above the floor is content-sized.
  let heldAtFloor = false;
  if (follows && room <= EDITOR_FLOOR + FLOOR_SLACK) {
    shell.style.width = PROBE_WIDTH_WIDER;
    follows = host.offsetWidth > after;
    heldAtFloor = !follows;
  }
  shell.style.width = had;
  if (layout !== null) shell.setAttribute("data-layout", layout);
  void host.offsetWidth;
  for (const [up, top, left] of scrolls) {
    if (up.scrollTop !== top || up.scrollLeft !== left) {
      up.scrollTo({ top, left, behavior: "instant" });
    }
  }
  return { follows, heldAtFloor };
};

/**
 * The width the host gives the shell: its border box less padding, border and
 * scrollbar, where there is a layout to ask. A host with no `clientWidth` or a
 * page with no `getComputedStyle` (a test's fake) gives its border box.
 */
const hostRoom = (host: ProbedHost, borderBox: number): number => {
  const box = contentBoxOf(host);
  return box === null || box.width <= 0 ? borderBox : box.width;
};

/**
 * Writes the layout on the shell. Only the stacked layout is an attribute: the
 * wide one is the shell without it, as it was before #637. Writing
 * `data-layout="wide"` made WebKit keep the width it had measured for a
 * table-cell host before the model arrived (926px for 1268px), where without it
 * the host grows with its content.
 */
const writeLayout = (shell: LayoutShell, layout: "stacked" | "wide"): void => {
  if (layout === "stacked") {
    if (shell.getAttribute("data-layout") !== "stacked") {
      shell.setAttribute("data-layout", "stacked");
    }
  } else if (shell.getAttribute("data-layout") !== null) {
    shell.removeAttribute("data-layout");
  }
};

/**
 * Settles a shell's layout (#637) and says whether its width follows its
 * content. Call it from the window's resize and when the shell mounts, never
 * from a resize observer's callback: it resizes the shell to measure the host,
 * and a size changed inside the callback of the observer that watches it is the
 * "ResizeObserver loop completed with undelivered notifications" error, a
 * window `error` event.
 *
 * - The host's width does not depend on the shell (a definite width): the
 *   layout follows the shell, as it was measured, so a 700px host in a 1440px
 *   window is stacked.
 * - It does (a host that sizes to its content): there is no width of the
 *   shell's own to decide from, so the layout follows the window, the rule the
 *   media query had: stacked under 900px, wide from 900px. Nothing but the
 *   window moves it, so it cannot cycle.
 * - The shell has no width (hidden): it keeps the layout it has.
 *
 * `known` is the class from an earlier read at this same window width: the
 * probe is skipped and the layout is decided as above from it. `onRead` is told
 * what a probe made here found, which the layout alone does not say.
 */
export const settleLayout = (
  shell: LayoutShell,
  windowWidth: number,
  known?: boolean,
  onRead?: (read: HostRead) => void,
): SettledLayout => {
  const had = shell.getAttribute("data-layout");
  const width = shell.offsetWidth;
  const kept = had === "stacked" ? had : null;
  if (width <= 0) return { layout: kept, followsContent: false };
  let followsContent = known;
  if (followsContent === undefined) {
    const read = readHost(shell);
    onRead?.(read);
    followsContent = read.follows;
  }
  const layout = layoutFor(followsContent ? windowWidth : width);
  if (layout === null) return { layout: kept, followsContent };
  writeLayout(shell, layout);
  return { layout, followsContent };
};

/**
 * The layout settling for a resize observer's callback (#637): only for a shell
 * whose width does not follow its content, where changing the layout leaves the
 * shell's own box alone and so cannot raise the loop error. It reads the shell
 * as it stands, with no probe, and flips before the frame paints. For a shell
 * whose width follows its content it does nothing: the window decides there.
 * Returns whether it wrote a layout.
 */
export const settleInObserver = (
  shell: LayoutShell,
  followsContent: boolean,
): boolean => {
  if (followsContent) return false;
  const next = layoutFor(shell.offsetWidth);
  if (next === null) return false;
  const had = shell.getAttribute("data-layout") === "stacked" ? "stacked" : "wide";
  if (next === had) return false;
  writeLayout(shell, next);
  return true;
};

/**
 * What the editor remembers between settles (#637): the host's class, the
 * window width it was read at, and whether the shell has ever been laid out.
 *
 * A height-only resize (a phone's toolbar, a keyboard) cannot change the class
 * of a host: the layout is decided as ever, from what was read at that width,
 * and the shell is not probed. The probe runs for the first settle, for a
 * window width not read yet (an iframe's own window counts as any other), and
 * for a shell that was hidden when it was last settled (no width, no class).
 * A shell hidden for a resize keeps the class it had, and one shown at a window
 * width it was not classed at (the window moved while it was hidden) is read
 * again on the next frame, which decides its layout from the window.
 *
 * A class the second read decided (#639) is kept only while the shell sits at
 * the floor. A content-sized host with a width floor of its own, mounted or
 * shown in a room of 620px or less, reads there as a share host; it is stacked,
 * which is right for that room, and when the room grows its shell leaves the
 * band and the class is forgotten, so the next frame reads the host again, in a
 * room where it can be told: a share host reads as one, and this one follows.
 * The read is a frame later and never inside the observer's callback.
 */
export const createLayoutSettler = (shell: LayoutShell) => {
  let followsContent = false;
  let heldAtFloor = false;
  let classifiedAt: number | null = null;
  let unsettled = true;
  const leftTheFloor = () =>
    heldAtFloor && shell.offsetWidth > EDITOR_FLOOR + FLOOR_SLACK;
  return {
    /** The window's resize, a frame later, and the mount. */
    settle(windowWidth: number): void {
      const measured = shell.offsetWidth > 0;
      const known =
        classifiedAt === windowWidth && !leftTheFloor() ? followsContent : undefined;
      const settled = settleLayout(shell, windowWidth, known, (read) => {
        heldAtFloor = read.heldAtFloor;
      });
      // A hidden shell has no class to say: the last one stands.
      if (measured) {
        followsContent = settled.followsContent;
        classifiedAt = windowWidth;
      }
      unsettled = settled.layout === null;
    },
    /**
     * A resize observer's callback. Returns whether a frame should settle
     * next: a shell hidden at mount and shown now is classified here (the probe
     * leaves it as it was) and written for a host that does not follow its
     * content; the frame decides the rest. A shell that is shown at a window
     * width it was not classed at asks for a frame too: the observer writes
     * nothing for a host that follows its content.
     */
    observe(windowWidth: number): boolean {
      let later = false;
      if (unsettled) {
        if (shell.offsetWidth <= 0) return false;
        const read = readHost(shell);
        followsContent = read.follows;
        heldAtFloor = read.heldAtFloor;
        classifiedAt = windowWidth;
        unsettled = false;
        later = true;
      }
      settleInObserver(shell, followsContent);
      // The room grew past the floor: what a read at the floor could not tell
      // is read again, a frame later (the width it was classed at is gone, which
      // asks for one just below).
      if (leftTheFloor()) {
        classifiedAt = null;
      }
      // Shown again at a window width it was not classed at (hidden for a resize).
      if (classifiedAt !== windowWidth) later = true;
      return later;
    },
  };
};

/** The window's size, or nothing where there is no window. */
export const windowBox = (): ShellBox =>
  typeof window === "undefined"
    ? { width: 0, height: 0 }
    : { width: window.innerWidth, height: window.innerHeight };

/**
 * The action a measured shell dispatches (#627), or `null` for a box with no
 * size - a shell that is not laid out (hidden, detached) says nothing about
 * what fits, and clamping to zero would throw the reviewer's widths away.
 */
export const shellResized = (box: ShellBox): VisualWorkspaceAction | null =>
  box.width > 0 && box.height > 0
    ? {
        type: "viewport.resized",
        viewportWidth: box.width,
        viewportHeight: box.height,
      }
    : null;

/**
 * A shell's opening, in one value (#619, ADR 0167): the state its first render
 * draws and the watchers that keep and tell its panes, both under the one key
 * given here, so the key cannot reach the one and miss the other. The handle's
 * `panes()` before the first render reads `state` from the same function.
 */
export const shellOpening = (
  viewportWidth: number,
  viewportHeight: number,
  panes?: Partial<EditorPanes> | null,
  panesKey?: string,
  create: typeof createVisualWorkspaceState = createVisualWorkspaceState,
) => {
  const state = openingWorkspaceState(
    viewportWidth,
    viewportHeight,
    panes,
    panesKey,
    create,
  );
  return {
    state,
    watchers: (openingStaged: number, listeners: () => ShellListeners) =>
      shellWatchers(state, openingStaged, listeners, panesKey),
  };
};

export const createVisualWorkspaceState = (
  viewportWidth: number,
  viewportHeight = 0,
): VisualWorkspaceState => ({
  railHidden: false,
  conversation: {
    width: clampInitialConversationWidth(viewportWidth * 0.28, viewportWidth),
    // On screen: hiding the column is a presenting gesture the reviewer
    // makes, never a resting state a session opens into.
    hidden: false,
    unread: 0,
    // Every section open: the reviewer has not shut anything yet, and a stack
    // that opened closed would say nothing about what is in it.
    collapsed: [],
    changesHeight: 200,
    // Measured rather than taken from the design's 246: the composer, its
    // status row and the session's own button come to about 180, and a chat
    // section that fits them with no room left for the transcript pushes
    // `Return to agent` under the fold at rest.
    chatHeight: 300,
  },
  viewportWidth,
  viewportHeight,
  selectedSubject: null,
  descriptionExpanded: false,
  detailsOpen: false,
  // Shut, on the next question (#534): the strip says it without the panel
  // taking any room, and a model with nothing open falls back to the query.
  bottomPanel: { open: false, tab: "next-question" },
  tree: { filterText: "", collapsed: [] },
  connection: null,
  draftingSubject: false,
  pendingDeletion: null,
  pendingViewDeletion: null,
  pendingViewRename: null,
  contextMenu: null,
  nesting: DEFAULT_NESTING,
  foldMode: DEFAULT_FOLD,
  folded: [],
  unfolded: [],
  foldsTouched: false,
  direction: DEFAULT_DIRECTION,
  layout: DEFAULT_LAYOUT,
  showLifecycle: true,
  showEvidence: true,
  // On: an unnamed relationship says what it is. The line style and arrowhead
  // say it too, which is why a reviewer may turn the words off (ADR 0147).
  showKindLabels: true,
  // This repo declares exactly one owner across all 102
  // `yarramate/ownership/owner` claims, so every chip would render
  // identically - uniform noise until real ownership diversity exists.
  showOwnership: false,
  // Off by default (#557, ADR 0159): a role responsible for eight applications
  // is eight lines out of one box, and the subject's properties read the
  // letters either way.
  showResponsibility: false,
  // On by default: the chip is the canvas half of the interview (#292), and
  // it only draws where a count is non-zero, so a finished model stays calm.
  showNudges: true,
  // Whatever this browser remembered; `current` on a fresh one.
  stylePreset: readStoredStylePreset(),
});

export const visualWorkspaceReducer = (
  state: VisualWorkspaceState,
  action: VisualWorkspaceAction,
): VisualWorkspaceState => {
  switch (action.type) {
    case "section.toggled": {
      const shut = state.conversation.collapsed.includes(action.section);
      return {
        ...state,
        conversation: {
          ...state.conversation,
          collapsed: shut
            ? state.conversation.collapsed.filter(
                (section) => section !== action.section,
              )
            : [...state.conversation.collapsed, action.section],
          // Opening chat is reading it, so the count it carried goes with the
          // reason it was there.
          unread:
            action.section === "chat" && shut ? 0 : state.conversation.unread,
        },
      };
    }
    case "section.resized": {
      const height = clampSectionHeight(action.height, state.viewportHeight);
      const key = action.section === "chat" ? "chatHeight" : "changesHeight";
      return state.conversation[key] === height
        ? state
        : {
            ...state,
            conversation: { ...state.conversation, [key]: height },
          };
    }
    case "conversation.resized": {
      // No separator is drawn against a hidden column, so a resize arriving
      // while hidden is a stray - and honouring it would make reopening
      // restore a width the reviewer never dragged to.
      if (state.conversation.hidden) return state;
      const width = clampConversationWidth(action.width, state.viewportWidth);
      return width === state.conversation.width
        ? state
        : { ...state, conversation: { ...state.conversation, width } };
    }
    case "rail.toggled":
      // Nothing to preserve on the way out and nothing to restore on the way
      // back: the rail is one fixed width, so hiding it is the whole state.
      return { ...state, railHidden: !state.railHidden };
    case "panes.set": {
      const railHidden =
        action.tree === undefined
          ? state.railHidden
          : action.tree === "collapsed";
      const hidden =
        action.stack === undefined
          ? state.conversation.hidden
          : action.stack === "collapsed";
      // The drag's clamp, so a host can set no width a reviewer could not
      // drag to - and no guard on `hidden`, because this is not a stray.
      const width =
        action.stackWidth === undefined || !Number.isFinite(action.stackWidth)
          ? state.conversation.width
          : clampConversationWidth(action.stackWidth, state.viewportWidth);
      if (
        railHidden === state.railHidden &&
        hidden === state.conversation.hidden &&
        width === state.conversation.width
      ) {
        return state;
      }
      return {
        ...state,
        railHidden,
        conversation: {
          ...state.conversation,
          hidden,
          width,
          // Reopening clears the unread count the way the reviewer's own
          // reopen does, unless chat itself is shut.
          unread:
            state.conversation.hidden &&
            !hidden &&
            !state.conversation.collapsed.includes("chat")
              ? 0
              : state.conversation.unread,
        },
      };
    }
    case "conversation.toggled": {
      const hidden = !state.conversation.hidden;
      return {
        ...state,
        conversation: {
          ...state.conversation,
          hidden,
          // Reopening puts chat back in front of the reviewer, so the count
          // goes the way it goes when the section itself is opened - unless
          // they had shut the section, where the arrival is still out of
          // sight and the count moves to the chat header instead.
          unread:
            !hidden && !state.conversation.collapsed.includes("chat")
              ? 0
              : state.conversation.unread,
        },
      };
    }
    case "viewport.resized": {
      const width = clampConversationWidth(
        state.conversation.width,
        action.viewportWidth,
      );
      const viewportHeight = action.viewportHeight ?? state.viewportHeight;
      const changesHeight = clampSectionHeight(
        state.conversation.changesHeight,
        viewportHeight,
      );
      const chatHeight = clampSectionHeight(
        state.conversation.chatHeight,
        viewportHeight,
      );
      return width === state.conversation.width &&
        changesHeight === state.conversation.changesHeight &&
        chatHeight === state.conversation.chatHeight &&
        action.viewportWidth === state.viewportWidth &&
        viewportHeight === state.viewportHeight
        ? state
        : {
            ...state,
            conversation: {
              ...state.conversation,
              width,
              changesHeight,
              chatHeight,
            },
            viewportWidth: action.viewportWidth,
            viewportHeight,
          };
    }
    case "attention.received":
      // Chat is on screen unless the reviewer shut it, so an arriving reply
      // needs no count to stand in for it. A shut section - or the whole
      // column hidden (#294) - is where something happened out of sight.
      return state.conversation.hidden ||
        state.conversation.collapsed.includes("chat")
        ? {
            ...state,
            conversation: {
              ...state.conversation,
              unread: state.conversation.unread + 1,
            },
          }
        : state;
    // A menu is dismissed by everything it can lead to, and by the commit that
    // can take its target away, rather than by a blanket rule over every
    // action: a reviewer who right-clicks and then reads an agent's reply
    // should still find the menu where they left it.
    case "menu.opened":
      return {
        ...state,
        contextMenu: { target: action.target, x: action.x, y: action.y },
      };
    case "menu.dismissed":
      return state.contextMenu === null
        ? state
        : { ...state, contextMenu: null };
    case "connection.started":
      return {
        ...state,
        connection: {
          from: action.from,
          to: null,
          ...(action.kinds === undefined ? {} : { kinds: action.kinds }),
          ...(action.direction === undefined
            ? {}
            : { direction: action.direction }),
        },
        draftingSubject: false,
        contextMenu: null,
      };
    case "connection.targeted":
      if (state.connection === null) return state;
      // Naming the source again means "not that after all". A subject related
      // to itself is a mis-click far more often than an intention, and the
      // table would offer `association` for it regardless, so the gesture is
      // better spent on the way out.
      return action.to === state.connection.from
        ? { ...state, connection: null }
        : { ...state, connection: { ...state.connection, to: action.to } };
    case "connection.cancelled":
      return state.connection === null ? state : { ...state, connection: null };
    case "subject.draft.opened":
      // The two tools are alternatives, not layers: opening one puts the other
      // away rather than leaving two half-finished drafts on screen.
      return {
        ...state,
        draftingSubject: true,
        connection: null,
        contextMenu: null,
      };
    case "subject.draft.closed":
      return state.draftingSubject ? { ...state, draftingSubject: false } : state;
    case "deletion.asked":
      // Asking puts the other tools away: a confirmation is the only thing
      // that should be able to take the next click.
      return {
        ...state,
        pendingDeletion: action.id,
        connection: null,
        draftingSubject: false,
        contextMenu: null,
      };
    case "deletion.dismissed":
      return state.pendingDeletion === null
        ? state
        : { ...state, pendingDeletion: null };
    case "viewDeletion.asked":
      return { ...state, pendingViewDeletion: action.id, contextMenu: null };
    case "viewDeletion.dismissed":
      return state.pendingViewDeletion === null
        ? state
        : { ...state, pendingViewDeletion: null };
    case "viewRename.asked":
      return { ...state, pendingViewRename: action.id, contextMenu: null };
    case "viewRename.dismissed":
      return state.pendingViewRename === null
        ? state
        : { ...state, pendingViewRename: null };
    case "subject.selected":
      return {
        ...state,
        // Selecting a subject opens the section that describes it, because
        // that is what the selection was for. Nothing else about the stack
        // moves - a reviewer who shut Changes did not ask for it back.
        conversation: {
          ...state.conversation,
          collapsed: state.conversation.collapsed.filter(
            (section) => section !== "properties",
          ),
        },
        selectedSubject: action.subject,
        descriptionExpanded: false,
        contextMenu: null,
      };
    case "subject.cleared":
      return state.selectedSubject === null
        ? state
        : { ...state, selectedSubject: null, descriptionExpanded: false };
    case "description.toggled":
      return state.selectedSubject === null
        ? state
        : { ...state, descriptionExpanded: !state.descriptionExpanded };
    case "details.toggled":
      return { ...state, detailsOpen: !state.detailsOpen };
    case "bottomPanel.toggled":
      return {
        ...state,
        bottomPanel: { ...state.bottomPanel, open: !state.bottomPanel.open },
      };
    case "bottomPanel.tabSelected":
      // Choosing a tab opens the panel: a reviewer who names a tab has asked
      // to read it, and a selection that left the panel shut would be a click
      // with nothing to show for it.
      return state.bottomPanel.open && state.bottomPanel.tab === action.tab
        ? state
        : { ...state, bottomPanel: { open: true, tab: action.tab } };
    case "tree.filtered":
      return state.tree.filterText === action.filterText
        ? state
        : { ...state, tree: { ...state.tree, filterText: action.filterText } };
    case "tree.toggled": {
      const shut = state.tree.collapsed.includes(action.key);
      return {
        ...state,
        tree: {
          ...state.tree,
          collapsed: shut
            ? state.tree.collapsed.filter((key) => key !== action.key)
            : [...state.tree.collapsed, action.key],
        },
      };
    }
    case "nesting.set":
      // Restating the same vocabulary is not a change. Every view states one,
      // so without this a view switch would produce a new state object each
      // time and every identity-based memo downstream would miss.
      return sameNesting(state.nesting, action.nesting)
        ? state
        : { ...state, nesting: action.nesting };
    case "fold.set": {
      // Same rule as `nesting.set`: restating what is already true must not
      // mint a new state object, or every identity memo downstream misses on
      // every view switch.
      const unchanged =
        state.foldMode === action.mode &&
        sameIds(state.folded, action.folded) &&
        sameIds(state.unfolded, action.unfolded);
      // A `fold.set` is the view's folds being applied, so whatever the person
      // had touched is settled by it, even when the lists come out the same.
      if (unchanged) {
        return state.foldsTouched ? { ...state, foldsTouched: false } : state;
      }
      return {
        ...state,
        foldMode: action.mode,
        folded: action.folded,
        unfolded: action.unfolded,
        foldsTouched: false,
      };
    }
    case "fold.settled":
      return state.foldsTouched ? { ...state, foldsTouched: false } : state;
    case "fold.toggled": {
      // A toggle MOVES the id between the two sets rather than flipping one
      // flag, because "the reader opened this" has to survive the view's
      // default being restated on the next view switch.
      const shut =
        state.folded.includes(action.id) ||
        (state.foldMode === "instances" && !state.unfolded.includes(action.id));
      return {
        ...state,
        folded: shut
          ? state.folded.filter((id) => id !== action.id)
          : [...state.folded.filter((id) => id !== action.id), action.id],
        unfolded: shut
          ? [...state.unfolded.filter((id) => id !== action.id), action.id]
          : state.unfolded.filter((id) => id !== action.id),
        foldsTouched: true,
      };
    }
    case "fold.inside": {
      const inside = new Set(action.ids);
      const folded = state.folded.filter((id) => !inside.has(id));
      const unfolded = state.unfolded.filter((id) => !inside.has(id));
      return {
        ...state,
        folded: action.folded ? [...folded, ...inside] : folded,
        unfolded: action.folded ? unfolded : [...unfolded, ...inside],
        foldsTouched: true,
      };
    }
    case "fold.all":
      // A statement about the whole view, so nothing may be left holding an
      // opinion from before it.
      return action.folded
        ? { ...state, folded: [...action.ids], unfolded: [], foldsTouched: true }
        : { ...state, folded: [], unfolded: [...action.ids], foldsTouched: true };
    case "direction.set":
      // Restating the same direction is not a change, the rule `nesting.set`
      // states above: every view declares one, so without this a view switch
      // would mint a new state object and every identity memo downstream would
      // miss.
      return state.direction === action.direction
        ? state
        : { ...state, direction: action.direction };
    case "layout.set":
      // Restating the mode in force is not a change, for the reason
      // `direction.set` gives: every view switch states one.
      return state.layout === action.layout
        ? state
        : { ...state, layout: action.layout };
    case "presentation.toggled":
      return { ...state, [action.flag]: action.value };
    case "style.set":
      return state.stylePreset === action.preset
        ? state
        : { ...state, stylePreset: action.preset };
    case "model.replaced": {
      // A menu is anchored to a pointer position over a subject that may not
      // have survived the commit. `contextMenuFor` would return an empty menu
      // for a target that is gone, so nothing stale is ever drawn — but a menu
      // floating over a canvas that just redrew under it is its own confusion.
      const base =
        state.contextMenu === null ? state : { ...state, contextMenu: null };
      const held = base.selectedSubject;
      if (held === null) return base;
      const graph = action.graph;
      const survivor =
        graph === null
          ? null
          : held.type === "element"
            ? nextElement(graph, held.id)
            : nextRelationship(graph, held.id);
      // A commit rewrites the whole model, but the reviewer's subject usually
      // survives it - re-read the same id rather than closing the inspector
      // under them. Only a subject the commit actually removed is dropped.
      return survivor === null
        ? { ...base, selectedSubject: null, descriptionExpanded: false }
        : { ...base, selectedSubject: survivor };
    }
  }
};

export const formatContextualQuestion = (
  question: string,
  subject: SelectedDiagramSubject | null,
): string => {
  const text = question.trim();
  if (subject === null) return text;
  if (subject.type === "element") {
    return `About element “${subject.title}” (${subject.id}): ${text}`;
  }
  const route = `${subject.sourceTitle} → ${subject.targetTitle}`;
  const name = subject.label === null ? route : `${route} — ${subject.label}`;
  return `About relationship “${name}”: ${text}`;
};
