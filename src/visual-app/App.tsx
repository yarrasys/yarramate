import type { QueryFields } from "./query-fields.js";
import { pendingViewOf, type ViewEdit } from "./state.js";
import {
  filteredSubjectCount,
  GraphCanvas,
  reportHostFailure,
  type DecorationMap,
} from "./graph-canvas.js";
import {
  createArrangements,
  layoutPayloadFor,
  touchedFolds,
  settleLayoutSave,
  NO_PICTURE,
  type Arrangements,
  type Folds,
} from "./arrangements.js";
import {
  resolveBranding,
  type Branding,
  type ResolvedBranding,
} from "../branding.js";
import type { PresentationFlag } from "./query-fields.js";
import { QueryPanel, type BottomPanelTabId } from "./query-panel.js";
import type { VisualNextQuestion } from "../adapters/visual/wire.js";
import { QuickFilterBox } from "./quick-filter.js";
import { ViewTree } from "./view-tree.js";
import { SaveViewDialog } from "./save-view.js";
import { describeQuery } from "./describe-query.js";
import {
  focusNeighbourhood,
  focusRelationshipNeighbourhood,
} from "./focus-neighbourhood.js";
import { ChangesetTray } from "./changeset-tray.js";
import {
  ConceptFacts,
  ConceptForm,
  RelationshipFacts,
  RelationshipForm,
} from "./subject-form.js";
import { OpenQuestions } from "./open-questions.js";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { NestingKind } from "../nesting.js";
import type { PatternMembership } from "../compiler.js";
import { canvasSceneInput } from "../canvas-scene.js";
import type { LayoutDirection } from "../layout-direction.js";
import type { LayoutMode } from "../layout-mode.js";
import { LayoutControls } from "./layout-controls.js";
import { storeStylePreset, type StylePresetId } from "./style-presets.js";
import type { ProjectionQuery } from "../projection.js";
import type { VisualRenderedModel } from "../adapters/visual/wire.js";
import type { YarramateOperation } from "../operations.js";
import type {
  VisualChoicePresentPayload,
  VisualDiagnostic,
  VisualLayoutRoutes,
  VisualPatternOption,
  VisualViewOperation,
  VisualViewSummary,
} from "../adapters/visual/protocol-contract.js";
import type { EditorHost } from "./editor-host.js";
import { Section, SectionSplitter, stackRows } from "./section-stack.js";
import { useVisualSession } from "./session-client.js";
import { assistantBrief, type QuestionVerb } from "./question-verbs.js";
import type { VisualQuestionDelegatePayload } from "../adapters/visual/protocol-contract.js";
import {
  activeViewMembership,
  focusReturnLabelOf,
  holdOpening,
  openingOnAllSubjects,
  openViewOf,
  viewReporter,
} from "./state.js";
import type { ListEditScope, OpenView } from "./state.js";
import type { VisualAppRecord, VisualAppState } from "./state.js";
import {
  conversationWidthBounds,
  createVisualWorkspaceState,
  openingShellBox,
  shellOpening,
  createLayoutSettler,
  shellResized,
  windowBox,
  type ShellBox,
  shellPointerFor,
  type ShellListeners,
  stagedCountOf,
  type EditorPanes,
  formatContextualQuestion,
  normalizeSelectedElement,
  normalizeSelectedRelationship,
  presentationActionsFor,
  foldActionFromHost,
  foldActionAfterAnswer,
  foldActionOnSend,
  viewNeedingApplication,
  visualWorkspaceReducer,
  type ConnectionDraft,
  type EditorPointer,
  type EditorPointerContext,
  RIGHT_SECTIONS,
  type RightSectionId,
  type SelectedDiagramSubject,
} from "./workspace-state.js";
import { ConnectionPanel } from "./connection-panel.js";
import { faultedSubjects } from "./faults.js";
import { KindPalette } from "./kind-palette.js";
import { InstanceDraftPanel } from "./instance-draft-panel.js";
import { SubjectDraftPanel } from "./subject-draft-panel.js";
import { ConfirmDialog } from "./confirm-dialog.js";
import { PromptDialog } from "./prompt-dialog.js";
import {
  declaredFolder,
  duplicateView,
  renameView,
} from "../adapters/visual/view-identity.js";
import { ContextMenu } from "./context-menu.js";
import {
  contextMenuFor,
  type ContextMenuIntent,
  type ContextMenuTarget,
} from "./context-menu-model.js";
import { stageRelationshipScalarChange } from "./subject-form.js";
import { slotsSectionFor, slotRowLabel } from "./slots-model.js";
import { describeDeletion, draftDeletion } from "../deletion-drafting.js";
import { stagedSubjectIds } from "../relationship-drafting.js";
import { draftSlotBinding } from "../concept-drafting.js";
import type { CanvasGraph } from "../graph-projection.js";

/**
 * A drawing board, not a document: the diagram holds the workspace, one compact
 * strip carries the facts and the controls above it, and the conversation is a
 * panel the reviewer sizes or puts away without losing what it holds.
 */

// Stable empties, so a model frame without routes or folds does not look like a
// new copy to the canvas on every render.
const NO_ROUTES: Readonly<Record<string, VisualLayoutRoutes>> = {};
const NO_FOLDS: Readonly<Record<string, Folds>> = {};

const SPEAKERS: Readonly<Record<VisualAppRecord["speaker"], string>> = {
  reviewer: "You",
  agent: "Agent",
  session: "Session",
};

const STATUS_WORDS: Readonly<
  Record<"thinking" | "compiling" | "waiting" | "idle", string>
> = {
  thinking: "Agent is thinking",
  compiling: "Agent is compiling the model",
  waiting: "Agent is waiting",
  idle: "Agent is idle",
};

const connectionOf = (state: VisualAppState, connected: boolean): string => {
  switch (state.lifecycle) {
    case "connecting":
      return "Opening";
    case "active":
      return connected ? "Live" : "Reconnecting";
    case "ending":
      return "Ending";
    case "disconnected":
      return "Reconnecting";
    case "closed":
      return "Closed";
  }
};

const endTransitionStatus = (state: VisualAppState): string => {
  if (state.lifecycle === "closed") {
    // The host's own sentence when the closing frame carried one (#545);
    // the session server's sessions end into an agent, so that stays the
    // default.
    return (
      state.closedMessage ??
      "Visual conversation ended. Continue in the main agent."
    );
  }
  if (state.lifecycle !== "ending") return "";
  if (state.handoff !== null) {
    return "Handoff ready — returning control to the main agent.";
  }
  return "Ending conversation — preparing a handoff for the main agent.";
};

/**
 * Identity, and nothing else (#249).
 *
 * Every control the strip used to carry has gone to the thing it acts on: the
 * quick filter to the canvas it narrows, saving a view to the rail that lists
 * views, ending the session to the chat section that owns the conversation. A
 * strip that carried them put the session's most consequential button as far
 * from the conversation as the window allows.
 *
 * The description sits here rather than behind a `Details` disclosure. It is
 * one line about what this session IS, which is identity - and a button that
 * only ever revealed a sentence was a control the strip had no reason to keep.
 */
/**
 * The host's mark (#546, ADR 0158): logo and short name, a link when the host
 * gave the mark somewhere to go. The SVG form is the host's own markup,
 * rendered as written; a host that would rather not trust its own string
 * passes a URL. A wordmark that already says the name passes
 * `shortName: null` and gets the logo alone; the mark's accessible name is
 * the product's either way. Drawn only when a host set branding, so an
 * unbranded strip is byte for byte what it was.
 */
const BrandMark = ({ brand }: { readonly brand: ResolvedBranding }) => {
  if (brand.logo === undefined && brand.shortName === null) return null;
  const logo =
    brand.logo === undefined ? null : "url" in brand.logo ? (
      <img className="brand-logo" src={brand.logo.url} alt="" />
    ) : (
      <span
        className="brand-logo"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: brand.logo.svg }}
      />
    );
  const body = (
    <>
      {logo}
      {brand.shortName === null ? null : (
        <span className="brand-name">{brand.shortName}</span>
      )}
    </>
  );
  return brand.docsUrl === undefined ? (
    <span className="brand" aria-label={brand.productName}>
      {body}
    </span>
  ) : (
    <a
      className="brand"
      href={brand.docsUrl}
      target="_blank"
      rel="noreferrer"
      aria-label={brand.productName}
    >
      {body}
    </a>
  );
};

const CommandStrip = ({
  state,
  connection,
  brand,
}: {
  readonly state: VisualAppState;
  readonly connection: string;
  readonly brand: ResolvedBranding;
}) => (
  <header className="command-strip">
    <div className="command-identity">
      {brand.branded ? <BrandMark brand={brand} /> : null}
      <h1>{state.title === "" ? "Opening the session" : state.title}</h1>
      <span className="beta-badge">Beta</span>
      <span className="authority">
        {`Checked ${brand.shortName ?? brand.productName} model`}
      </span>
      <span className="connection-state" role="status">
        {connection}
      </span>
    </div>
    {state.description === "" ? null : (
      <p className="session-description" title={state.description}>
        {state.description}
      </p>
    )}
    {brand.vendorLine === null ? null : (
      <span className="vendor-line">{brand.vendorLine}</span>
    )}
  </header>
);


const Choices = ({
  choices,
  disabled,
  onChoice,
}: {
  readonly choices: VisualChoicePresentPayload;
  readonly disabled: boolean;
  readonly onChoice: (optionId: string) => void;
}) => (
  <div className="choices">
    <p className="question">{choices.question}</p>
    <ul>
      {choices.options.map((option) => (
        <li key={option.id}>
          <button
            type="button"
            onClick={() => onChoice(option.id)}
            disabled={disabled}
          >
            <span className="label">{option.label}</span>
            {option.description === undefined ? null : (
              <span className="detail">{option.description}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  </div>
);
/**
 * The server's own refusals of a browser frame (`YMVS...`), and the compiler's
 * diagnostics when a recompile fails (ADR 0126). These are about the frame or
 * the workspace rather than about a subject, so they mostly carry no
 * `subjects` and there is nothing on the diagram to mark. A refused COMMIT is
 * a different thing and lands in the changeset tray, where what it names is
 * counted and marked (ADR 0102).
 *
 * Drawn OVER the canvas, once. It used to sit in the conversation column,
 * which a reviewer studying the diagram has no reason to look at to learn
 * that what they are looking at is stale - and the sentence it renders is
 * about the diagram, not about the conversation.
 */
const Faults = ({
  diagnostics,
}: {
  readonly diagnostics: readonly VisualDiagnostic[];
}) =>
  diagnostics.length === 0 ? null : (
    <div className="faults" role="alert">
      <p className="faults-title">
        The workspace did not compile. The diagram still shows the model that
        did.
      </p>
      <ul>
        {diagnostics.map((diagnostic) => (
          <li key={`${diagnostic.code}-${diagnostic.pointer}`}>
            <span className="code">{diagnostic.code}</span> {diagnostic.message}
            <span className="where">
              {diagnostic.path}:{diagnostic.line}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );

const DiagramWorkspace = ({
  state,
  selectedId,
  waiting,
  layout,
  nesting,
  folded,
  memberships,
  direction,
  onLayoutChange,
  onDirectionChange,
  stylePreset,
  onStyleChange,
  showLifecycle,
  showEvidence,
  showOwnership,
  showResponsibility,
  showKindLabels,
  showNudges,
  openQuestionCounts,
  nextQuestionSubjectId,
  nextQuestion,
  delegateLabel,
  onNextVerb,
  onNextDelegate,
  onNextGo,
  decorations,
  connection,
  onConnectTarget,
  onConnectCancel,
  onConnectStage,
  onDraftStage,
  draftingSubject,
  draftInitialKind,
  draftPattern,
  onKindDrop,
  onDraftSubject,
  onDraftSubjectClose,
  pendingDeletion,
  onDeletionDismiss,
  onSelect,
  onCanvasMenu,
  onClearFilter,
  arrangements,
  onSaveLayout,
  onHostFolds,
  onDiscardLayout,
  onCanvasReady,
  onQuickFilterChange,
  view,
  bottomPanel,
  onTogglePresentation,
  onToggleBottomPanel,
  onSelectBottomTab,
  onApplyFilter,
  onAppliedFields,
  onStageView,
  onDismissStagingNotice,
  readOnly,
  paletteReachable,
}: {
  readonly state: VisualAppState;
  readonly selectedId: string | null;
  readonly waiting: string | null;
  /** How the active view arranges itself (ADR 0147). */
  readonly layout: LayoutMode;
  readonly nesting: readonly NestingKind[];
  /**
   * Which instances draw folded, resolved from the view's default and the
   * reader's own toggles (#473), and the memberships that tell the canvas what
   * is inside them.
   */
  readonly folded: ReadonlySet<string>;
  readonly memberships?: readonly PatternMembership[];
  /** Which way the active view runs its layers (#274, ADR 0121). */
  readonly direction: LayoutDirection;
  /** The reviewer's picks from the canvas selects (ADR 0147). */
  readonly onLayoutChange: (layout: LayoutMode) => void;
  readonly onDirectionChange: (direction: LayoutDirection) => void;
  /** The dress the canvas wears (ADR 0148). */
  readonly stylePreset: StylePresetId;
  readonly onStyleChange: (preset: StylePresetId) => void;
  readonly showLifecycle: boolean;
  readonly showEvidence: boolean;
  readonly showOwnership: boolean;
  readonly showResponsibility: boolean;
  readonly showKindLabels: boolean;
  readonly showNudges: boolean;
  readonly openQuestionCounts: ReadonlyMap<string, number>;
  /** The subject the next question is open for (#534), for the canvas. */
  readonly nextQuestionSubjectId: string | null;
  /** The next question itself (#534), for the bottom panel. */
  readonly nextQuestion: VisualNextQuestion | undefined;
  readonly delegateLabel: string;
  readonly onNextVerb: (verb: QuestionVerb, subjectId: string | null) => void;
  readonly onNextDelegate: (next: VisualNextQuestion) => void;
  readonly onNextGo: (next: VisualNextQuestion) => void;
  /** The host's per-subject marks (#314, ADR 0119), for the canvas. */
  readonly decorations: DecorationMap;
  readonly connection: ConnectionDraft | null;
  readonly onConnectTarget: (id: string) => void;
  readonly onConnectCancel: () => void;
  readonly onConnectStage: (operation: YarramateOperation) => void;
  /**
   * Staging for a subject the reviewer is CREATING, which is not the same
   * motion as staging a relationship or a deletion: a created subject also
   * joins the view that created it (#255).
   */
  readonly onDraftStage: (operation: YarramateOperation) => void;
  readonly draftingSubject: boolean;
  /** The kind the open draft was seeded with - a palette pick (#295) - or
   * undefined for a draft opened plain. */
  readonly draftInitialKind: string | undefined;
  /**
   * The pattern the drafted kind IS, when it is one (#473 phase 4). Present
   * means the instance form opens instead of the subject form: they ask
   * different questions, and a pattern drafted as a bare subject would mint an
   * instance with every slot empty.
   */
  readonly draftPattern: VisualPatternOption | undefined;
  /** A kind dropped from the palette onto the canvas (#295). */
  readonly onKindDrop: (
    kindLabel: string,
    position: { readonly x: number; readonly y: number },
  ) => void;
  readonly onDraftSubject: () => void;
  readonly onDraftSubjectClose: () => void;
  readonly pendingDeletion: string | null;
  readonly onDeletionDismiss: () => void;
  readonly onSelect: (subject: SelectedDiagramSubject) => void;
  readonly onCanvasMenu: (
    target: {
      readonly type: "node" | "edge" | "canvas";
      readonly id: string | null;
    },
    position: { readonly x: number; readonly y: number },
  ) => void;
  readonly onClearFilter: () => void;
  /** The arrangement record every view keeps (ADR 0170), one per editor. */
  readonly arrangements: Arrangements;
  /** Writes one view's record. Nothing about the canvas goes into it. */
  readonly onSaveLayout: (viewId: string) => boolean;
  readonly onHostFolds: (viewId: string, folds: Folds) => void;
  readonly onDiscardLayout: () => void;
  readonly onCanvasReady: (
    png: (() => string | null) | null,
    fit?: () => void,
    saveNow?: (connected: boolean) => boolean,
  ) => void;
  readonly onQuickFilterChange: (text: string) => void;
  readonly view: VisualViewSummary | null;
  readonly bottomPanel: {
    readonly open: boolean;
    readonly tab: BottomPanelTabId;
  };
  readonly onTogglePresentation: (
    flag: PresentationFlag,
    value: boolean,
  ) => void;
  readonly onToggleBottomPanel: () => void;
  readonly onSelectBottomTab: (tab: BottomPanelTabId) => void;
  readonly onApplyFilter: (query: ProjectionQuery) => void;
  readonly onAppliedFields: (read: (() => Partial<QueryFields>) | null) => void;
  readonly onStageView: (operation: VisualViewOperation, edit?: ViewEdit) => boolean;
  readonly onDismissStagingNotice: () => void;
  /**
   * A viewer, not an author (#298, ADR 0117). The canvas still selects,
   * filters and navigates; everything that stages - the Add-subject opener,
   * the palette drop, the stage-view-change affordance - is absent, and a
   * drag still moves a node transiently but writes no layout.
   */
  readonly readOnly: boolean;
  /** Whether the kind palette section is offered on this mount: when it is,
   * the canvas strip's Add-subject button stands down. */
  readonly paletteReachable: boolean;
}) => {
  // The toolbar's band, measured rather than assumed (#533): the canvas keeps
  // every fit below the controls' lower edge, whatever the controls are made
  // of. Re-measured when they resize, which is when the band could change.
  const controlsRef = useRef<HTMLDivElement>(null);
  const [reservedTop, setReservedTop] = useState(0);
  const controlsMounted = state.model !== null;
  useEffect(() => {
    const controls = controlsRef.current;
    if (controls === null) return;
    const measure = () => {
      const parent = controls.parentElement;
      const bottom =
        parent === null
          ? controls.getBoundingClientRect().bottom
          : controls.getBoundingClientRect().bottom - parent.getBoundingClientRect().top;
      setReservedTop(Math.max(0, Math.round(bottom + 8)));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(controls);
    return () => observer.disconnect();
  }, [controlsMounted]);
  // An edge names its endpoints by node id; the reviewer reads titles. The
  // rendering model the renderer itself draws answers that, so nothing here
  // reaches into the compiled document.
  // The ids of the views the model lists, for the canvas to know which left
  // (#668). One array per list, so the canvas's effect runs once per list.
  const listedViewIds = useMemo(
    () => state.views.map(({ id }) => id),
    [state.views],
  );
  const nodeTitles = useMemo(
    () =>
      new Map(
        (state.model?.graph.nodes ?? []).map(
          (node) => [node.id, node.name] as const,
        ),
      ),
    [state.model],
  );

  // A filter that leaves nothing visible blanks the canvas, and a blank
  // canvas does not say why (#307): at register scale the very same blank is
  // what an off-viewport survivor looks like, so absence has to be stated,
  // never inferred. Counted with the exact narrowing the canvas applies
  // (`filteredSubjectCount` restates `applyFilter`), and attributed to what
  // caused it: the standing query when its own match set draws no subject,
  // the quick filter's text when subjects would otherwise be drawn. A model
  // with no subjects earns no pill, because nothing was hidden.
  const graphNodes = state.model?.graph.nodes ?? [];
  // Where clearing a focus goes, named. `undefined` when it goes to
  // everything, which is also what the menu reads to keep its own label
  // honest (#407). A view the tree no longer lists falls back to the plain
  // "Show all" rather than naming something the reviewer cannot see.
  const focusReturnLabel = focusReturnLabelOf(state);

  const structuralMatchedIds = state.activeFilter?.matchedIds ?? null;
  const filterEmptiedCanvas =
    graphNodes.length > 0 &&
    (state.activeFilter !== null || state.quickFilterText.trim() !== "") &&
    filteredSubjectCount(
      graphNodes,
      structuralMatchedIds,
      state.quickFilterText,
    ) === 0;
  const structuralFilterEmptied =
    state.activeFilter !== null &&
    filteredSubjectCount(graphNodes, structuralMatchedIds, "") === 0;

  return (
    <section className="diagram-workspace" aria-label="Architecture diagram">
      {/*
       * A view's own query is named by the tree, so a pill would repeat it,
       * and that holds while the reviewer edits it: the query tab is showing
       * the edit and the tree is still naming the view. Every other standing
       * filter has nothing else naming it - the tab can be collapsed and chat
       * can be scrolled away - so the canvas would show a subset while every
       * control claimed the whole model.
       */}
      {state.activeFilter !== null &&
      state.activeFilter.source !== "view" &&
      state.activeFilter.source !== "editor" ? (
        <div className="filter-pill" role="status">
          <span>
            Filtered by {state.activeFilter.source}:{" "}
            <code>{describeQuery(state.activeFilter.query)}</code>
          </span>
          <button type="button" onClick={onClearFilter}>
            {focusReturnLabel === undefined
              ? "Show all"
              : `Back to ${focusReturnLabel}`}
          </button>
        </div>
      ) : null}
      <div className="canvas">
        {state.model === null ? null : (
          // On the canvas, because the canvas is what it narrows. It used to
          // sit in the command strip, as far from the diagram as the window
          // allows, next to controls that had nothing to do with it (#249).
          <div className="canvas-controls" ref={controlsRef}>
            <QuickFilterBox
              value={state.quickFilterText}
              onChange={onQuickFilterChange}
            />
            {/* Layout and direction, beside the filter and for the same reason:
              * they change the drawing, so they sit with it (ADR 0147). */}
            <LayoutControls
              layout={layout}
              direction={direction}
              onLayoutChange={onLayoutChange}
              onDirectionChange={onDirectionChange}
              stylePreset={stylePreset}
              onStyleChange={onStyleChange}
            />
            {/* The palette is the authoring entry when it is reachable; this
              * button is the FALLBACK for a host that mounts without the
              * palette section (#295's sections opt-in), not a duplicate
              * beside it. */}
            {readOnly || paletteReachable ? null : (
              <button
                type="button"
                className="subject-draft-open"
                onClick={onDraftSubject}
              >
                Add subject
              </button>
            )}
          </div>
        )}
        {!draftingSubject || state.model === null || draftPattern === undefined ? null : (
          <InstanceDraftPanel
            // Keyed like the subject form: picking another pattern while this
            // one is open is a fresh draft, not a silent no-op (ADR 0116).
            key={`pattern:${draftPattern.kind}`}
            graph={state.model.graph}
            pattern={draftPattern}
            kinds={state.model.vocabulary.conceptKinds}
            documents={state.model.documents}
            reservedIds={stagedSubjectIds(state.pendingChangeset.operations)}
            selectedDocument={
              state.model.graph.nodes.find((node) => node.id === selectedId)
                ?.document
            }
            defaultDocument={state.model.defaultDocument}
            // The same handlers the subject form uses: staging an instance is
            // staging concepts, and a second path would be a second grammar.
            onStage={onDraftStage}
            onCancel={onDraftSubjectClose}
          />
        )}
        {!draftingSubject || state.model === null || draftPattern !== undefined ? null : (
          <SubjectDraftPanel
            // Keyed on the seed: a kind picked up while the form is already
            // open is a fresh draft, re-seeded, rather than a pick that
            // silently changes nothing (ADR 0116).
            key={draftInitialKind ?? ""}
            initialKind={draftInitialKind}
            graph={state.model.graph}
            kinds={state.model.vocabulary.conceptKinds}
            documents={state.model.documents}
            // What is staged but not landed: the graph cannot know these ids,
            // and without them a second subject slugging to the same id
            // collides with the first and is silently swallowed (#315).
            reservedIds={stagedSubjectIds(state.pendingChangeset.operations)}
            selectedDocument={
              state.model.graph.nodes.find((node) => node.id === selectedId)
                ?.document
            }
            defaultDocument={state.model.defaultDocument}
            onStage={onDraftStage}
            onCancel={onDraftSubjectClose}
          />
        )}
        {pendingDeletion === null || state.model === null ? null : (
          <ConfirmDialog
            title="Delete"
            message={
              describeDeletion(state.model.graph, pendingDeletion) ??
              "That subject is no longer on the diagram."
            }
            confirmLabel="Delete"
            cancelLabel="Keep"
            onConfirm={() => {
              // One batch: a subject and the relationships naming it have to
              // go together or `apply` refuses the lot (ADR 0069).
              for (const operation of draftDeletion(
                state.model!.graph,
                pendingDeletion,
              )) {
                onConnectStage(operation);
              }
              onDeletionDismiss();
            }}
            onCancel={onDeletionDismiss}
          />
        )}
        {connection === null || state.model === null ? null : (
          <ConnectionPanel
            draft={connection}
            graph={state.model.graph}
            // What is staged but not landed: the graph cannot know these ids,
            // and without them a second relationship between the same pair
            // collides with the first and is silently swallowed (#306).
            reservedIds={stagedSubjectIds(state.pendingChangeset.operations)}
            onTarget={onConnectTarget}
            onStage={onConnectStage}
            onCancel={onConnectCancel}
          />
        )}
        {state.model === null ? null : (
          <GraphCanvas
            graph={state.model.graph}
            selectedId={selectedId}
            onSelect={(id, type) => {
              const graph = state.model!.graph;
              if (type === "node") {
                // While a relationship is being drawn, naming a subject means
                // "connect to that", not "inspect that". Selection resumes as
                // soon as the draft is resolved or cancelled.
                if (connection !== null) {
                  onConnectTarget(id);
                  return;
                }
                const node = graph.nodes.find((n) => n.id === id);
                if (node !== undefined)
                  onSelect(normalizeSelectedElement(node));
              } else {
                const edge = graph.edges.find((e) => e.id === id);
                if (edge !== undefined)
                  onSelect(normalizeSelectedRelationship(edge, nodeTitles));
              }
            }}
            onContextMenu={onCanvasMenu}
            matchedIds={state.activeFilter?.matchedIds ?? null}
            excludedIds={state.activeFilter?.query.exclude}
            matchedQueryKey={
              state.activeFilter === null
                ? undefined
                : JSON.stringify(state.activeFilter.query)
            }
            quickFilterText={state.quickFilterText}
            nesting={nesting}
            folded={folded}
            memberships={memberships}
            faultedIds={faultedSubjects(state.commitDiagnostics ?? [])}
            decorations={decorations}
            showLifecycle={showLifecycle}
            showEvidence={showEvidence}
            showOwnership={showOwnership}
            showResponsibility={showResponsibility}
            showNudges={showNudges}
            openQuestionCounts={openQuestionCounts}
            nextQuestionSubjectId={nextQuestionSubjectId}
            reservedTop={reservedTop}
            activeViewId={state.activeView}
            direction={direction}
            layout={layout}
            showKindLabels={showKindLabels}
            stylePreset={stylePreset}
            arrangements={arrangements}
            listedViewIds={listedViewIds}
            hostedLayouts={state.model.layouts}
            hostedRoutes={state.model.routes ?? NO_ROUTES}
            hostedFolds={state.model.folds ?? NO_FOLDS}
            picture={state.activeFilter?.picture ?? NO_PICTURE}
            // A read-only drag still moves the node - arranging what is on
            // screen is reading - but it records nothing and saves nothing:
            // nothing a viewer does may write. The saved-layout pill keeps
            // working either way; Discard is session-local.
            keepsDrops={!readOnly}
            onSaveLayout={onSaveLayout}
            onHostFolds={onHostFolds}
            onDiscardLayout={onDiscardLayout}
            // No palette in a read-only mount, so nothing honest could drop:
            // an undefined handler makes the canvas refuse the drag itself.
            onKindDrop={readOnly ? undefined : onKindDrop}
            onCanvasReady={onCanvasReady}
          />
        )}
        {/*
         * The canvas is blank because of a filter, not because the model is
         * empty (#307): say so where the subjects would be, and hand back the
         * way out. Attribution decides the escape offered: a standing query
         * that itself matches no subject gets the pill's own Show all, while
         * a quick filter that zeroed an otherwise drawn set gets its text
         * named and cleared, leaving the standing filter standing.
         */}
        {!filterEmptiedCanvas ? null : (
          <div className="filter-empty-pill" role="status">
            {structuralFilterEmptied && state.activeFilter !== null ? (
              <>
                <span>
                  Nothing matches this filter:{" "}
                  <code>{describeQuery(state.activeFilter.query)}</code>
                </span>
                <button type="button" onClick={onClearFilter}>
                  Show all
                </button>
              </>
            ) : (
              <>
                <span>
                  Nothing matches “{state.quickFilterText.trim()}”
                </span>
                <button type="button" onClick={() => onQuickFilterChange("")}>
                  Clear filter
                </button>
              </>
            )}
          </div>
        )}
        {state.layoutNotice === null ? null : (
          <div className="layout-notice-pill" role="status">
            <span>{state.layoutNotice}</span>
          </div>
        )}
        {state.stagingNoticeTarget?.surface === "menu" && state.stagingNoticeTarget.path === view?.path ? (
          <div role="status" className="view-staging-notice">
            <span>{state.stagingNotice}</span>
            <button type="button" onClick={onDismissStagingNotice}>Dismiss</button>
          </div>
        ) : null}
        {waiting === null ? null : <p className="waiting">{waiting}</p>}
      </div>
      <QueryPanel
        stagingNotice={state.stagingNoticeTarget?.surface === "panel" && state.stagingNoticeTarget.path === view?.path ? state.stagingNoticeTarget : null}
        onAppliedFields={onAppliedFields}
        // Re-seeded when the reviewer moves to another view, and not when they
        // edit the one they are on: an `editor` filter leaves `activeView`
        // standing, so the fields survive every keystroke and are replaced
        // only by a navigation that means "edit a different view".
        key={state.activeView}
        nodes={state.model?.graph.nodes ?? []}
        activeFilter={state.activeFilter}
        view={view}
        pendingView={pendingViewOf(state.pendingChangeset.viewOperations, view?.path)}
        open={bottomPanel.open}
        tab={bottomPanel.tab}
        showLifecycle={showLifecycle}
        showEvidence={showEvidence}
        showOwnership={showOwnership}
        showResponsibility={showResponsibility}
        showKindLabels={showKindLabels}
        showNudges={showNudges}
        onTogglePresentation={onTogglePresentation}
        onToggleOpen={onToggleBottomPanel}
        onSelectTab={onSelectBottomTab}
        next={nextQuestion}
        delegateLabel={delegateLabel}
        onNextVerb={onNextVerb}
        onNextDelegate={onNextDelegate}
        onNextGo={onNextGo}
        onApply={onApplyFilter}
        onStage={onStageView}
        readOnly={readOnly}
      />
      {/*
       * Over the drawing, not only beside it. A failed recompile leaves the
       * canvas showing the last model that did compile, and a reviewer looking
       * at the diagram has no reason to glance at the conversation column to
       * find out that what they are looking at is stale (#349). The
       * `.diagram-workspace > .faults` rule this lands in was written for
       * exactly this and had nothing rendering into it.
       */}
      <Faults diagnostics={state.diagnostics} />
    </section>
  );
};

/**
 * A description is worth reading in full and worth not burying the rest of the
 * panel under. Three lines are the default; the disclosure appears only when
 * the browser actually clipped something, measured rather than guessed, because
 * panel width and font metrics both move.
 */
const ExpandableDescription = ({
  text,
  expanded,
  onToggle,
}: {
  readonly text: string | null;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) => {
  const description = text ?? "No description declared in this model";
  const body = useRef<HTMLParagraphElement>(null);
  const [canExpand, setCanExpand] = useState(false);

  useLayoutEffect(() => {
    const element = body.current;
    if (element === null || expanded) return;
    const measure = () =>
      setCanExpand(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [description, expanded]);

  return (
    <div className="subject-description">
      <p
        ref={body}
        className={expanded ? "description-expanded" : "description-clamped"}
      >
        {description}
      </p>
      {canExpand || expanded ? (
        <button type="button" aria-expanded={expanded} onClick={onToggle}>
          {expanded ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
};

/**
 * What the reviewer clicked, said back to them in the model's own words: the
 * facts the diagram cannot fit, and nothing the renderer would have to be
 * trusted to render.
 */
const SelectedSubjectInspector = ({
  subject,
  model,
  operations,
  expanded,
  onToggleDescription,
  onClear,
  onConnect,
  onDelete,
  onStageChange,
  onStageList,
  readOnly,
}: {
  readonly subject: SelectedDiagramSubject;
  readonly model: VisualRenderedModel;
  readonly operations: readonly YarramateOperation[];
  readonly expanded: boolean;
  readonly onToggleDescription: () => void;
  readonly onClear: () => void;
  readonly onConnect: (from: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onStageChange: (operation: YarramateOperation) => void;
  readonly onStageList: (
    scope: ListEditScope,
    operations: readonly YarramateOperation[],
  ) => void;
  /**
   * A viewer, not an author (#298): Connect and Delete are absent and the
   * facts render as values rather than as the editable forms. Clear stays -
   * putting a selection down is reading.
   */
  readonly readOnly: boolean;
}) => {
  const node =
    subject.type === "element"
      ? model.graph.nodes.find((candidate) => candidate.id === subject.id)
      : undefined;
  const edge =
    subject.type === "relationship"
      ? model.graph.edges.find((candidate) => candidate.id === subject.id)
      : undefined;

  return (
    <section className="subject-inspector" aria-labelledby="subject-heading">
      <div className="subject-heading-row">
        <div>
          <p className="subject-type">
            {subject.type === "element"
              ? "Selected element"
              : "Selected relationship"}
          </p>
          <h2 id="subject-heading">
            {subject.type === "element"
              ? subject.title
              : `${subject.sourceTitle} → ${subject.targetTitle}`}
          </h2>
        </div>
        {subject.type === "element" && !readOnly ? (
          <button
            type="button"
            className="subject-connect"
            onClick={() => onConnect(subject.id)}
          >
            Connect
          </button>
        ) : null}
        {readOnly ? null : (
          <button
            type="button"
            className="subject-delete"
            onClick={() => onDelete(subject.id)}
          >
            Delete
          </button>
        )}
        <button type="button" className="subject-clear" onClick={onClear}>
          Clear
        </button>
      </div>

      {node !== undefined ? (
        readOnly ? (
          <ConceptFacts node={node} model={model} />
        ) : (
          <ConceptForm
            node={node}
            model={model}
            operations={operations}
            onStageChange={onStageChange}
            onStageList={onStageList}
          />
        )
      ) : null}
      {edge !== undefined ? (
        readOnly ? (
          <RelationshipFacts edge={edge} model={model} />
        ) : (
          <RelationshipForm
            edge={edge}
            model={model}
            operations={operations}
            onStageChange={onStageChange}
            onStageList={onStageList}
          />
        )
      ) : null}

      {node === undefined ? null : (
        <SlotsSection
          id={node.id}
          model={model}
          operations={operations}
          // From the pending changeset, the same reading every other drafting
          // surface takes: the graph knows only what has landed (#315).
          reservedIds={stagedSubjectIds(operations)}
          onStage={onStageChange}
          readOnly={readOnly}
        />
      )}

      <ExpandableDescription
        text={subject.description}
        expanded={expanded}
        onToggle={onToggleDescription}
      />
    </section>
  );
};

/**
 * What a pattern instance holds, and what it has not decided (#473).
 *
 * READ-ONLY, and deliberately: binding a part is a model edit `apply` already
 * performs through `update-concept` with `parts` (#448), and a second way in
 * would be a second spelling of one operation. This says what is there and
 * leaves the deciding to the surface that already does it.
 *
 * Draws NOTHING for a subject that is not a pattern instance — an empty
 * "Slots" heading would claim "this has no parts", which is a different and
 * wrong thing to say.
 */
/**
 * One empty slot, offered to be filled (#473 phase 4, ADR 0146).
 *
 * The picker is narrowed to what the slot ADMITS, which the frame resolved:
 * offering everything and letting the compiler refuse it would teach the reader
 * the pattern's rules one diagnostic at a time.
 */
const SlotFiller = ({
  graph,
  instance,
  slot,
  document,
  admits,
  reservedIds,
  onStage,
  fallback,
}: {
  readonly graph: CanvasGraph;
  readonly instance: string;
  readonly slot: string;
  readonly document: string;
  readonly admits: readonly string[];
  readonly reservedIds: readonly string[];
  readonly onStage: (operation: YarramateOperation) => void;
  /** What the row says when the slot admits nothing this workspace has. */
  readonly fallback: string;
}) => {
  const [minting, setMinting] = useState(false);
  const [name, setName] = useState("");
  const candidates = graph.nodes.filter((candidate) =>
    admits.includes(candidate.kindLabel),
  );
  if (admits.length === 0) return <>{fallback}</>;

  const stage = (binding: Parameters<typeof draftSlotBinding>[2]) => {
    const operations = draftSlotBinding(
      graph,
      { instance, slot, document, admits },
      binding,
      reservedIds,
    );
    if (operations === null) return;
    for (const operation of operations) onStage(operation);
    setMinting(false);
    setName("");
  };

  return (
    <span className="subject-slot-filler">
      <select
        aria-label={`Fill ${slot}`}
        value=""
        onChange={(event) => {
          const chosen = event.target.value;
          if (chosen === "") return;
          if (chosen === "__new__") return setMinting(true);
          stage({ mode: "existing", subject: chosen });
        }}
      >
        <option value="">to decide</option>
        {candidates.map((node) => (
          <option key={node.id} value={node.id}>
            {node.name}
          </option>
        ))}
        <option value="__new__">New…</option>
      </select>
      {!minting ? null : (
        <>
          <input
            aria-label={`New ${slot} name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button
            type="button"
            disabled={name.trim() === ""}
            onClick={() =>
              stage({ mode: "new", name, kind: admits[0] ?? "" })
            }
          >
            Add
          </button>
        </>
      )}
    </span>
  );
};

const SlotsSection = ({
  id,
  model,
  operations,
  reservedIds,
  onStage,
  readOnly,
}: {
  readonly id: string;
  readonly model: VisualRenderedModel;
  /** The pending changeset, so a staged binding shows on its row. */
  readonly operations: readonly YarramateOperation[];
  readonly reservedIds: readonly string[];
  readonly onStage: (operation: YarramateOperation) => void;
  /** A viewer reads the slots and fills none (#298, ADR 0117). */
  readonly readOnly: boolean;
}) => {
  // The pending changeset too, so a staged binding shows on the row where it
  // was made. Without it the row snapped back to "to decide" and the only
  // evidence of the pick was a count in another section.
  const slots = slotsSectionFor(
    id,
    model.memberships,
    model.vacancies,
    operations,
  );
  if (slots === null) return null;
  const node = model.graph.nodes.find((candidate) => candidate.id === id);
  // The pattern this instance IS, which is what says what each slot admits.
  // Without it the rows stay read-only rather than offering a picker that
  // cannot know what it may offer.
  const pattern = (model.vocabulary.patterns ?? []).find(
    (option) => option.kind === node?.kind,
  );
  return (
    <section className="subject-slots" aria-labelledby="slots-heading">
      <h3 id="slots-heading" className="subject-slots-heading">
        Slots
        <span className="tree-count">
          {slots.vacantCount === 0
            ? `${slots.boundCount}`
            : `${slots.boundCount} of ${slots.boundCount + slots.vacantCount}`}
        </span>
      </h3>
      <dl className="subject-slots-list">
        {slots.rows.map((row) => (
          <div key={row.slot} className="subject-slot-row">
            <dt className="subject-slot-name">{row.slot}</dt>
            <dd
              className={
                row.member === null
                  ? "subject-slot-value subject-slot-vacant"
                  : "subject-slot-value"
              }
            >
              {row.member !== null ||
              readOnly ||
              pattern === undefined ||
              node === undefined ? (
                slotRowLabel(row)
              ) : (
                <SlotFiller
                  graph={model.graph}
                  instance={id}
                  slot={row.slot}
                  document={node.document}
                  admits={
                    pattern.slots.find((slot) => slot.name === row.slot)
                      ?.admits ?? []
                  }
                  reservedIds={reservedIds}
                  onStage={onStage}
                  fallback={slotRowLabel(row)}
                />
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
};

/**
 * The chat section: the transcript, the composer, and the session's own
 * control (#249).
 *
 * `Return to agent` lives HERE, beside the conversation it ends, rather than in
 * a strip that carries identity and nothing else. It is one button and it does
 * what it always did - hand control back to the main agent, which is what the
 * notice it writes has always said. The design draws a second, `End session`,
 * for a handback that leaves the session live; nothing can do that yet, and a
 * button that claimed to would be lying about the lifecycle.
 */
/**
 * What the Chat header says while it is shut, which is whose turn it is. A
 * count belongs there only when something arrived unread; the rest of the time
 * the useful word is what the agent is doing.
 */
const chatMeta = (state: VisualAppState): string =>
  state.lifecycle !== "active"
    ? "closed"
    : state.awaitingAgent
      ? (STATUS_WORDS[state.agentStatus?.state ?? "thinking"] ?? "working")
      : "agent idle";

const ChatSection = ({
  state,
  disabled,
  selectedSubject,
  onSend,
  onChoice,
  onClearSubject,
  onEnd,
}: {
  readonly state: VisualAppState;
  readonly disabled: boolean;
  readonly selectedSubject: SelectedDiagramSubject | null;
  readonly onSend: (text: string) => void;
  readonly onChoice: (optionId: string) => void;
  readonly onClearSubject: () => void;
  readonly onEnd: () => void;
}) => {
  const [draft, setDraft] = useState("");
  const agentWaiting = state.lifecycle === "active" && state.awaitingAgent;
  const visibleAgentStatus =
    state.lifecycle === "active" ? state.agentStatus : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (text === "" || disabled) return;
    onSend(text);
    setDraft("");
  };

  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  };

  return (
    <div className="talk">
      <div className="conversation-scroll">
        <ol className="ledger" role="log" aria-live="polite">
          {state.transcript.length === 0 ? (
            <li className="empty">
              <p>Nothing asked yet. Question anything on the diagram.</p>
            </li>
          ) : (
            state.transcript.map((record) => (
              <li key={record.id} className={`said said-${record.speaker}`}>
                <p className="who">{SPEAKERS[record.speaker]}</p>
                <p className="words">{record.text}</p>
              </li>
            ))
          )}
        </ol>

        {state.choices === null ? null : (
          <Choices
            choices={state.choices}
            disabled={disabled}
            onChoice={onChoice}
          />
        )}
      </div>

      <form className="composer" onSubmit={submit}>
        {selectedSubject === null ? null : (
          <div className="subject-chip">
            <span>
              {selectedSubject.type === "element"
                ? selectedSubject.title
                : `${selectedSubject.sourceTitle} → ${selectedSubject.targetTitle}`}
            </span>
            <button
              type="button"
              aria-label="Remove selected diagram context"
              onClick={onClearSubject}
            >
              Remove
            </button>
          </div>
        )}
        <label className="offscreen" htmlFor="composer-text">
          Ask about this design
        </label>
        <textarea
          id="composer-text"
          name="question"
          rows={3}
          value={draft}
          disabled={disabled}
          placeholder={
            !state.chatEnabled
              ? "This session is read-only"
              : selectedSubject?.type === "element"
                ? "Ask about this element"
                : selectedSubject?.type === "relationship"
                  ? "Ask about this relationship"
                  : "Ask about this design"
          }
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={keyDown}
        />
        <div className="composer-foot">
          <p
            className="agent-status"
            role="status"
            aria-live="polite"
            aria-busy={agentWaiting}
          >
            {agentWaiting ? (
              <span className="agent-spinner" aria-hidden="true" />
            ) : null}
            <span>
              {visibleAgentStatus === null
                ? agentWaiting
                  ? "Awaiting agent response"
                  : "\u00a0"
                : (STATUS_WORDS[visibleAgentStatus.state] ?? "\u00a0")}
            </span>
          </p>
          <button type="submit" disabled={disabled || draft.trim() === ""}>
            Send
          </button>
        </div>
        <div className="session-foot">
          <span
            className="end-transition-status"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {endTransitionStatus(state)}
          </span>
          <button
            type="button"
            className="end-session"
            onClick={onEnd}
            disabled={state.lifecycle !== "active"}
          >
            {state.lifecycle === "ending" || state.lifecycle === "closed"
              ? "Returning…"
              : "Return to agent"}
          </button>
        </div>
      </form>
    </div>
  );
};

const ConversationSeparator = ({
  width,
  viewportWidth,
  onResize,
  onDrag,
}: {
  readonly width: number;
  readonly viewportWidth: number;
  readonly onResize: (width: number) => void;
  /** True when a pointer drag starts and false when it lets go (#619). */
  readonly onDrag?: (dragging: boolean) => void;
}) => {
  // From the state the reducer clamped against, never from `window`: a resize
  // that leaves the panel width alone still changes what this may be dragged
  // to, and a render that read the live global would only say so by accident.
  const bounds = conversationWidthBounds(viewportWidth);
  const drag = useRef<{
    readonly pointerId: number;
    readonly startX: number;
    readonly startWidth: number;
  } | null>(null);
  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (active?.pointerId !== event.pointerId) return;
    onResize(active.startWidth + active.startX - event.clientX);
  };
  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: width,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    onDrag?.(true);
  };
  const pointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    onDrag?.(false);
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.shiftKey ? 32 : 8;
    onResize(width + (event.key === "ArrowLeft" ? step : -step));
  };
  return (
    <div
      className="conversation-separator"
      role="separator"
      aria-label="Resize conversation"
      aria-orientation="vertical"
      aria-valuemin={bounds.min}
      aria-valuemax={bounds.max}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={pointerUp}
      // A capture lost with no pointerup ends the drag as one would (#619).
      onLostPointerCapture={pointerUp}
      onKeyDown={keyDown}
    />
  );
};

/**
 * The editor.
 *
 * It takes a HOST rather than opening a session of its own (#252): the same
 * component runs against the session server over a websocket and against an
 * embedder's own store with no server at all. `sections` is what the host
 * wants shown - a product with no agent behind it leaves `chat` out, and the
 * section and the session button go with it.
 *
 * `readOnly` is one flag, threaded once (#298, ADR 0117): a viewer keeps
 * everything that reads - the canvas, the tree, the query fields, the facts,
 * the questions - and every affordance that stages or commits is absent
 * rather than disabled. A UI posture only: whatever this shell draws, the
 * host still answers for its own store.
 */
export const App = ({
  host,
  sections = RIGHT_SECTIONS,
  readOnly = false,
  decorations: initialDecorations,
  onDelegateQuestion,
  onReady,
  initialView,
  onFirstModel,
  onViewChange,
  branding,
  initialPanes,
  panesKey,
  openingBox,
  onPanesChange,
  onStagedChange,
}: {
  readonly host: EditorHost;
  /**
   * The panes the editor opens with (#619): applied to the state the first
   * render draws, so a canvas-only mount never shows the tree or the stack.
   */
  readonly initialPanes?: Partial<EditorPanes>;
  /**
   * Where the browser keeps this editor's panes between visits (#619, ADR
   * 0167). Read when the editor opens; absent, nothing is kept.
   */
  readonly panesKey?: string;
  /**
   * The size the shell will open at, measured from its host before the first
   * render (#627); absent, the window's. The mount measures it once so the
   * handle's `panes()` before the first render opens on the same box.
   */
  readonly openingBox?: ShellBox;
  /** Told every pane change, the reviewer's and the host's (#619). */
  readonly onPanesChange?: (panes: EditorPanes) => void;
  /** Told when the staged count changes (#619). */
  readonly onStagedChange?: (count: number) => void;
  readonly sections?: readonly RightSectionId[];
  readonly readOnly?: boolean;
  /** The host's branding (#546, ADR 0158). See `MountOptions.branding`. */
  readonly branding?: Branding;
  /**
   * The view to open on once the model arrives (#523, ADR 0152): applied
   * once, through the same navigation the rail runs, and ignored when the
   * model lists no such view - the editor then opens where it always has.
   */
  /** A view id, or `null` for "All subjects" (#654); omitted keeps the host's own. */
  readonly initialView?: string | null;
  /** Called once when the first model lands (#532, ADR 0155). */
  readonly onFirstModel?: () => void;
  /**
   * Told which view is open (#655): once the first is shown, then once per
   * change. See `MountOptions.onViewChange`.
   */
  readonly onViewChange?: (view: OpenView) => void;
  /**
   * Where a delegated question goes when the host has no agent on the socket
   * (#515, ADR 0151). See `MountOptions.onDelegateQuestion`.
   */
  readonly onDelegateQuestion?: (question: VisualQuestionDelegatePayload) => void;
  /**
   * The host's per-subject marks at mount time (#314, ADR 0119) - the
   * initial value only, the way React means an initial value: later
   * hand-overs travel through the pointer's `setDecorations`, each one
   * replacing the map wholesale. Client state like selection, so it rides a
   * prop rather than the `EditorHost` seam.
   */
  readonly decorations?: DecorationMap;
  /**
   * How the mount layer's handle reaches this shell's reducer (#297,
   * ADR 0118). Called once, after the first render, with the pointer the
   * handle delegates to - which is what makes the handle's pre-ready
   * false-return window real. Selection and dialog state are client state,
   * so this rides a prop rather than the `EditorHost` seam: the protocol
   * carries documents, not gestures.
   */
  readonly onReady?: (pointer: EditorPointer) => void;
}) => {
  // One arrangement record per editor (ADR 0170). Held here, above the canvas,
  // so it outlives a canvas that is remounted and is the one thing a save reads.
  const [arrangements] = useState(createArrangements);
  const appliedFields = useRef<{ view: string | null; read: () => Partial<QueryFields> } | null>(null);
  const {
    state,
    connected,
    ask,
    choose,
    delegate,
    navigate,
    filter,
    clearFilter,
    showAllSubjects,
    setQuickFilterText,
    stageViewChange,
    stageViewMembership,
    dismissStagingNotice,
    saveLayout,
    discardChange,
    stageChange,
    stageList,
    clearChangeset,
    undoChangeset,
    redoChangeset,
    commitChangeset,
    end,
  } = useVisualSession(host, {
    result: (result) => {
      const answered = settleLayoutSave(arrangements, result);
      // A save that landed settles the folds it carried, if nothing has
      // changed them since (#691). A refused one leaves them as the
      // reviewer's latest word.
      const settle = foldActionAfterAnswer(
        workspaceRef.current,
        activeViewRef.current,
        {
          ok: result.ok,
          settled: answered,
          laterSaveStillOut:
            answered !== undefined && arrangements.flying().includes(answered.view),
        },
      );
      if (settle !== null) dispatchWorkspaceRef.current(settle);
    },
    declared: () => arrangements.declared(),
    gone: () => arrangements.unanswered(),
  });

  // Resolved once per mount: the strip reads the names, the shell style the
  // accent. A blank name or an unpublishable prefix throws here, at mount,
  // which is where a host's configuration error belongs.
  const brand = useMemo(() => resolveBranding(branding), [branding]);

  // The opening, once: the state the first render draws, with the kept and
  // the host's panes applied (#619), and the watchers that keep them, both
  // under the one key. Both dimensions: the column's width is clamped against
  // one and the sections' heights against the other, and a stack seeded with
  // no height clamps every splitter to its floor (#249). This module's own
  // `createVisualWorkspaceState` is passed in, so the opening state stays the
  // seam the render tests bend. The size is the shell's, not the window's
  // (#627): the box the mount measured its host at, or the window where
  // nobody measured.
  const [opening] = useState(() => {
    const box = openingBox ?? openingShellBox(null, windowBox());
    return shellOpening(
      box.width,
      box.height,
      initialPanes,
      panesKey,
      createVisualWorkspaceState,
    );
  });
  const [workspace, dispatchWorkspace] = useReducer(
    visualWorkspaceReducer,
    opening.state,
  );
  // What the answer to a layout save reads (#691): the listener that hears it
  // is made before the workspace state exists.
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const dispatchWorkspaceRef = useRef(dispatchWorkspace);
  dispatchWorkspaceRef.current = dispatchWorkspace;
  const activeViewRef = useRef(state.activeView);
  activeViewRef.current = state.activeView;

  const [layoutWaiting, setLayoutWaiting] = useState<string | null>(null);
  // The save-view form has several openers - the rail's new-view button and
  // three context-menu items - and none of them is the form, so the shell owns
  // whether it is open.
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const openSaveView = () => { dismissStagingNotice(); setSaveViewOpen(true); };
  // Which folder a new view is saved into. Set by "New view in this folder…"
  // and cleared by every other opener, so the default directory is what a
  // plain "New view…" gets.
  // Whether the reviewer is naming a brand new folder. Only the openness: the
  // half-typed name belongs to the dialog while it is on screen.
  const [namingFolder, setNamingFolder] = useState(false);
  const [saveViewFolder, setSaveViewFolder] = useState<
    string | undefined
  >(undefined);
  // The kind a palette gesture picked up, seeding the Add-subject dialog it
  // opens (#295). Shell state like `saveViewFolder`, not workspace state: it
  // is the gesture's payload on its way to the form, not a fact about the
  // workspace - the reducer keeps only that the draft is open. A plain opener
  // clears it, so "Add subject" still starts with no kind chosen (ADR 0116).
  const [draftKind, setDraftKind] = useState<string | undefined>(undefined);
  // The host's marks (#314, ADR 0119). Shell state seeded from the mount
  // option and thereafter owned by the pointer's `setDecorations`, which
  // replaces the whole map: rendering is the canvas's job, the comparison
  // that produced the marks stays on the host's side of the seam.
  const [decorations, setDecorations] = useState<DecorationMap>(
    initialDecorations ?? {},
  );
  // A way to photograph the canvas, handed up by `GraphCanvas` while one
  // exists. A ref rather than state: nothing renders differently because of
  // it, and a menu item reads it at the moment it is chosen.
  const canvasPngRef = useRef<(() => string | null) | null>(null);
  // The Fit button's fit, handed up beside the picture, for a host's `fit()`
  // (#619). Null while there is no canvas, so the host's call does nothing.
  const canvasFitRef = useRef<(() => void) | null>(null);
  // What the host is told about the open view, and what `view()` reads (#655).
  const viewCallback = useRef(onViewChange);
  viewCallback.current = onViewChange;
  const [viewReport] = useState(() =>
    viewReporter(
      (view) => viewCallback.current?.(view),
      (error) => reportHostFailure(error),
    ),
  );
  // `saveLayout()`'s save, handed up the same way (#642). Null while there is
  // no canvas, so the host's call answers false.
  const canvasSaveRef = useRef<((connected: boolean) => boolean) | null>(null);
  // Whether the host connection is up, read when the host asks to save and
  // handed to the canvas, which refuses before it touches the record: a frame
  // sent into a dropped socket goes nowhere, and the method says so.
  const connectedRef = useRef(connected);
  connectedRef.current = connected;

  // What the host's pointer reads at call time (#297, ADR 0118). Refreshed
  // every render rather than captured when the pointer was handed up, so a
  // method called after a commit answers for the graph that is on screen.
  const stagedCount = readOnly ? 0 : stagedCountOf(state.pendingChangeset);
  const pointerContext = useRef<EditorPointerContext>({
    graph: null,
    readOnly,
    stagedPins: {},
    views: [],
    workspace,
    stagedCount: 0,
  });
  pointerContext.current = {
    graph: state.model?.graph ?? null,
    readOnly,
    // Read at call time like the graph is, so a host asking just before a
    // refresh sees what is staged now rather than at mount (#444).
    stagedPins: state.pendingChangeset.sourceDigests,
    views: state.views,
    workspace,
    stagedCount,
  };
  // What the pointer dispatches also lands in its context at once, so a
  // host's `setPanes` then `panes()` reads back before a render (#619).
  useEffect(() => {
    onReady?.(
      shellPointerFor(
        pointerContext,
        dispatchWorkspace,
        setDraftKind,
        setDecorations,
        navigate,
        () => canvasFitRef.current?.(),
        () => canvasSaveRef.current?.(connectedRef.current) ?? false,
        () => viewReport.current(),
        showAllSubjects,
      ),
    );
  }, [onReady, navigate, viewReport, showAllSubjects]);

  // The host hears every settled pane change and every new staged count
  // (#619), through the latest callbacks it passed. A layout effect, so a
  // pointerup cannot land between a render's commit and its observation.
  const hostCallbacks = useRef<ShellListeners>({ onPanesChange, onStagedChange });
  hostCallbacks.current = { onPanesChange, onStagedChange };
  const [watchers] = useState(() =>
    opening.watchers(stagedCount, () => hostCallbacks.current),
  );
  useLayoutEffect(() => {
    watchers.observe(workspace, stagedCount);
  }, [watchers, workspace, stagedCount]);

  // The first model, signalled once (#532, ADR 0155). Declared before the
  // opening view's effect so it runs first in the same commit; the view is
  // applied in the same tick, so a host reading the view in the callback on
  // the next frame reads the opened one.
  const firstModelSignalled = useRef(false);
  useEffect(() => {
    if (firstModelSignalled.current || state.model === null) return;
    firstModelSignalled.current = true;
    onFirstModel?.();
  }, [state.model, onFirstModel]);

  // The host's opening view (#523, ADR 0152): once, when the first model
  // lands, and only if the model lists it. The same navigation the rail runs,
  // so the host is told where the reviewer starts as it is told where they go.
  const initialViewApplied = useRef(false);
  // Set by the effect below when the host opens on "All subjects" over a view
  // the session opened on: that view's query is not asked (#654).
  const skipOpeningView = useRef(false);
  useEffect(() => {
    if (initialViewApplied.current || initialView === undefined) return;
    if (state.model === null) return;
    initialViewApplied.current = true;
    if (initialView === null) {
      // "All subjects" (#654). The view the session opened on is not asked for,
      // let alone told, on its way out: the commit that still shows it is held
      // and the view-applying effect below skips this one commit.
      holdOpening(viewReport, state, initialView);
      const opening = openingOnAllSubjects(state);
      if (opening.skipViewQuery) skipOpeningView.current = true;
      if (opening.clear) showAllSubjects();
      return;
    }
    if (state.views.some((view) => view.id === initialView)) {
      // The first report waits the one commit this navigation takes (#655).
      holdOpening(viewReport, state, initialView);
      navigate(initialView);
    }
  }, [initialView, state.model, state.views, state.activeView, navigate, showAllSubjects]);

  // Which view is open, told to the host (#655). The value is derived from
  // state (`openViewOf`: what is SHOWN, never what is asked for), compared with
  // what was last told, and told once per change; the handle's `view()` reads
  // the same last value. Declared after the opening-view effect, which runs
  // first in the same commit: when it is about to move the open view, the
  // reporter drops this commit's value, and the next one tells the first view
  // shown.
  useEffect(() => {
    viewReport.see(openViewOf(state));
  });

  // The clamps follow the shell's own box (#627): a host shorter or narrower
  // than the window bounds the sections and the stack, not the window. The
  // shell's height is explicit (`100dvh`, capped at its host's), never what
  // it holds, so the sizes this feeds cannot feed back into what it measures.
  // The height is also written straight onto the shell as `--shell-height`,
  // the length the panels and the narrow rows are shares of: in the observer's
  // callback, so it lands before the frame paints rather than a render later.
  // A layout effect, not an effect, and the shell's own height written once
  // before anything paints: the opening box is the host's, and a host that
  // sizes to its content (a "Loading" line, a min-height) measures shorter
  // than the shell it then holds. The shell's height is explicit, so its own
  // box is right from the first layout. Where there is no ResizeObserver, the
  // window stands in, as it always did.
  const shellRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (shell !== null && shell.clientHeight > 0) {
      shell.style.setProperty("--shell-height", `${shell.clientHeight}px`);
    }
    // The layout (#637) is settled here, on mount, and on the window's resize,
    // never inside the observer for a shell whose width follows its layout (a
    // host that sizes to its content): it is decided from the window there, as
    // the media query decided it, and a layout change inside the callback of
    // the observer watching the shell is a window error. For a host with a
    // definite width the layout follows the shell, and the observer writes it
    // before the frame paints. See `settleLayout`.
    const settler = shell === null ? null : createLayoutSettler(shell);
    const settle = () => settler?.settle(window.innerWidth);
    settle();
    // A host hidden at mount has no width to settle from; the observer writes
    // what it can on the frame it is shown, and the next frame classifies it.
    // The window's resize is asked for at most once a frame.
    let frame = 0;
    const settleLater = () => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        settle();
      });
    };
    const settleOnObserve = () => {
      if (settler?.observe(window.innerWidth) === true) settleLater();
    };
    const dispatchBox = (box: ShellBox, settleOn: () => void) => {
      const action = shellResized(box);
      if (action === null) return;
      shell?.style.setProperty("--shell-height", `${box.height}px`);
      settleOn();
      dispatchWorkspace(action);
    };
    if (shell === null || typeof ResizeObserver === "undefined") {
      const resized = () => {
        const box = windowBox();
        dispatchBox(box, settle);
      };
      window.addEventListener("resize", resized);
      return () => window.removeEventListener("resize", resized);
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries.at(-1);
      if (entry === undefined) return;
      dispatchBox(
        { width: entry.contentRect.width, height: entry.contentRect.height },
        settleOnObserve,
      );
    });
    observer.observe(shell);
    window.addEventListener("resize", settleLater);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", settleLater);
      cancelAnimationFrame(frame);
    };
  }, []);

  // Applying a view is one job with two triggers - the tree, and the view
  // the session opens on - so it runs here rather than in the tree's
  // handler, which the server-chosen opening never passes through. The ref
  // records what has already landed, so a reviewer-driven navigate (which
  // moves `activeView` synchronously) is applied exactly once, and clearing
  // back to "All" re-arms the view the reviewer left.
  const appliedViewRef = useRef<string | null>(null);
  useEffect(() => {
    if (skipOpeningView.current) {
      skipOpeningView.current = false;
      return;
    }
    if (state.activeView === "") {
      appliedViewRef.current = null;
      // Leaving every view: what the person changed in the folds was never
      // saved and is not waiting for anything.
      dispatchWorkspace({ type: "fold.settled" });
      return;
    }
    const view = viewNeedingApplication(
      state.activeView,
      state.views,
      appliedViewRef.current,
      connected,
    );
    if (view === null) return;
    appliedViewRef.current = view.id;
    filter(
      view.query,
      "view",
      view.presentation?.nesting,
      view.presentation?.showResponsibility,
    );
    // The folds the view was saved with come from the arrangement record, the
    // one place a Discard also empties (ADR 0170, slice 3).
    for (const action of presentationActionsFor(
      view.presentation,
      arrangements.foldsOf(view.id),
    )) {
      dispatchWorkspace(action);
    }
  }, [state.activeView, state.views, connected, filter, arrangements]);

  // A fold the reviewer changes after a refused save handed its folds back is
  // their latest word, and replaces them (#700): otherwise the next return to
  // the view would bring back the older ones, and the next save would write
  // them. Keyed to the folds changing, not to the view, so a view switch (which
  // re-applies the new view's folds) never writes one view's folds to another.
  const activeViewForFolds = useRef(state.activeView);
  activeViewForFolds.current = state.activeView;
  useEffect(() => {
    const folds = touchedFolds(workspace);
    if (folds !== null) arrangements.foldsChanged(activeViewForFolds.current, folds);
  }, [workspace.folded, workspace.unfolded, workspace.foldsTouched, arrangements]);

  // Only what arrived from the agent counts as attention: everything the
  // reviewer did themselves is already in front of them.
  const attention = useRef({
    transcriptLength: state.transcript.length,
    choices: state.choices,
    diagnostics: state.diagnostics,
  });

  useEffect(() => {
    const previous = attention.current;
    let receivedTranscript = false;
    for (
      let index = previous.transcriptLength;
      index < state.transcript.length;
      index += 1
    ) {
      if (state.transcript[index]?.speaker === "agent") {
        receivedTranscript = true;
        break;
      }
    }
    const received =
      receivedTranscript ||
      (state.choices !== null && state.choices !== previous.choices) ||
      (state.diagnostics.length > 0 &&
        state.diagnostics !== previous.diagnostics);
    attention.current = {
      transcriptLength: state.transcript.length,
      choices: state.choices,
      diagnostics: state.diagnostics,
    };
    if (received) dispatchWorkspace({ type: "attention.received" });
  }, [state.transcript.length, state.choices, state.diagnostics]);

  // A commit or a promotion replaces the whole model. The workspace re-reads the
  // held subject from the new graph rather than assuming it is gone; views and
  // lifecycle change under the same model and must leave the selection alone.
  const activeCandidate = useRef(state.model);
  useEffect(() => {
    if (state.model !== activeCandidate.current) {
      activeCandidate.current = state.model;
      dispatchWorkspace({
        type: "model.replaced",
        graph: state.model?.graph ?? null,
      });
    }
  }, [state.model]);

  // "No model to draw" is only true before anything has arrived; once a
  // model exists, `waiting` reflects the canvas's own busy state (e.g. a
  // `force` layout's two-pass run) instead of always being null.
  const waiting =
    state.model !== null
      ? layoutWaiting
      : state.lifecycle === "connecting"
        ? "Reading the session"
        : "No model to draw";

  const sectionOpen = (section: RightSectionId) =>
    !workspace.conversation.collapsed.includes(section);
  // The interrogation overlay rides the model frame (#292); both change
  // identity together, which is what keeps the chips and the graph telling
  // one story. A host that ships no overlay hides the whole surface -
  // chips, section, and all - rather than drawing zeros it cannot stand
  // behind.
  const interrogation = state.model?.interrogation;
  const openQuestionCounts = useMemo(
    () =>
      new Map(
        Object.entries(interrogation?.subjects ?? {}).map(
          ([id, questions]) => [id, questions.length] as const,
        ),
      ),
    [interrogation],
  );
  // The next question rides the same frame (#534): one subject wears the
  // ringed chip, and the bottom panel says the question.
  const nextQuestionSubjectId = interrogation?.next?.subjectId ?? null;
  // What contains what, and therefore which boxes CAN fold and what is inside
  // each (#473). Derived here, once, from the same frame the canvas and the
  // rail both read.
  const containment = useMemo(() => {
    const graph = state.model?.graph;
    if (graph === undefined) {
      return {
        folded: new Set<string>(),
        insideCounts: new Map<string, number>(),
        insideIds: new Map<string, string[]>(),
        globalIds: new Set<string>(),
      };
    }
    const modelScene = canvasSceneInput(graph, workspace.nesting, {
      memberships: state.model?.memberships ?? [],
    });
    const excluded = state.activeFilter?.query.exclude;
    const scene = excluded === undefined || excluded.length === 0
      ? modelScene
      : canvasSceneInput(graph, workspace.nesting, {
          memberships: state.model?.memberships ?? [],
          excluded: new Set(excluded),
        });
    const tree = scene.tree;
    // Global commands retain their whole-model reach. Local commands and the
    // rail read the same cut tree as the canvas, including detached branches.
    const globalIds = new Set<string>();
    for (const id of modelScene.tree.parentOf.keys()) {
      let ancestor = modelScene.tree.parentOf.get(id);
      const seen = new Set<string>([id]);
      while (ancestor !== undefined && !seen.has(ancestor)) {
        seen.add(ancestor);
        globalIds.add(ancestor);
        ancestor = modelScene.tree.parentOf.get(ancestor);
      }
    }
    const insideCounts = new Map<string, number>();
    const insideIds = new Map<string, string[]>();
    for (const id of tree.parentOf.keys()) {
      let ancestor = tree.parentOf.get(id);
      const seen = new Set<string>([id]);
      while (ancestor !== undefined && !seen.has(ancestor)) {
        seen.add(ancestor);
        insideCounts.set(ancestor, (insideCounts.get(ancestor) ?? 0) + 1);
        const held = insideIds.get(ancestor);
        if (held === undefined) insideIds.set(ancestor, [id]);
        else held.push(id);
        ancestor = tree.parentOf.get(ancestor);
      }
    }
    // Shut when the view's default says so and the reader has not opened it,
    // or when the reader shut it outright. Only ever a subject that HOLDS
    // something: folding a leaf would draw a box over nothing.
    const folded = new Set<string>();
    for (const id of insideCounts.keys()) {
      const shutByReader = workspace.folded.includes(id);
      const openedByReader = workspace.unfolded.includes(id);
      if (shutByReader || (workspace.foldMode === "instances" && !openedByReader)) {
        folded.add(id);
      }
    }
    return { folded, insideCounts, insideIds, globalIds };
  }, [
    state.model,
    state.activeFilter?.query.exclude,
    workspace.nesting,
    workspace.foldMode,
    workspace.folded,
    workspace.unfolded,
  ]);
  const foldedIds = containment.folded;

  // Read-only strips the sections that exist only to stage (#298, ADR 0117):
  // a palette that cannot create and a changes tray that cannot commit are
  // not "sections the host wants shown", whatever the list says. The filter
  // sits beside the questions gate because both answer the same question -
  // which sections have anything true to draw.
  const offeredSections = readOnly
    ? sections.filter(
        (section) => section !== "palette" && section !== "changes",
      )
    : sections;
  const visibleSections =
    interrogation === undefined
      ? offeredSections.filter((section) => section !== "questions")
      : offeredSections;
  const selectedElementId =
    workspace.selectedSubject?.type === "element"
      ? workspace.selectedSubject.id
      : null;
  const openQuestionMeta =
    interrogation === undefined
      ? undefined
      : selectedElementId === null
        ? interrogation.workspace.length
        : (openQuestionCounts.get(selectedElementId) ?? 0);
  // The palette's rows are the model frame's own vocabulary (#295) - the same
  // list the Add-subject dialog compiles its Kind select from, so the two can
  // never disagree about what a workspace may contain.
  const paletteKinds = state.model?.vocabulary.conceptKinds ?? [];
  // The patterns the workspace declares, where the frame carried any (#473
  // phase 4). Absent means no patterns, and the palette simply has no band.
  const palettePatterns = state.model?.vocabulary.patterns;
  const treeCollapsed = useMemo(
    () => new Set(workspace.tree.collapsed),
    [workspace.tree.collapsed],
  );
  const conversationHidden = workspace.conversation.hidden;
  const shellStyle = {
    // The shell's height, as the lengths inside it read it (#627): the opening
    // box's on the first render, then what the observer measured. With none
    // (no window to measure), the sheet falls back to the viewport's.
    ...(workspace.viewportHeight > 0
      ? { "--shell-height": `${workspace.viewportHeight}px` }
      : {}),
    // A hidden column gives its grid track back to the canvas; the dragged
    // width stays in state, waiting for the reopen (#294).
    "--conversation-width": conversationHidden
      ? "0px"
      : `${workspace.conversation.width}px`,
    // The two sections that have a height of their own; properties takes what
    // is left. A shut section is its header and nothing more, so the height it
    // was dragged to waits for it to open again.
    "--changes-height": sectionOpen("changes")
      ? `${workspace.conversation.changesHeight}px`
      : "auto",
    "--chat-height": sectionOpen("chat")
      ? `${workspace.conversation.chatHeight}px`
      : "auto",
    // The host's one colour for the chrome (#546); the notation never reads it.
    ...(brand.accent === undefined ? {} : { "--accent": brand.accent }),
  } as CSSProperties;

  // Every palette gesture ends here (#295): the kind rides along to seed the
  // form, and the same Add-subject dialog opens - a drop is not a shortcut
  // past the name and the document, it is a shortcut past the Kind select.
  // The drop's position is deliberately NOT taken further: placement belongs
  // to the layout system, so a dropped kind lands where elk puts it, and the
  // canvas hands the position up only so a future layout integration has the
  // seam already cut (ADR 0116).
  const draftWithKind = (kindLabel: string) => {
    setDraftKind(kindLabel);
    dispatchWorkspace({ type: "subject.draft.opened" });
  };

  const openMenu = (
    target: ContextMenuTarget,
    position: { readonly x: number; readonly y: number },
  ) =>
    dispatchWorkspace({
      type: "menu.opened",
      target,
      x: position.x,
      y: position.y,
    });

  // The menu is rebuilt from the live model on every render rather than
  // captured when it opened, so a commit landing underneath it cannot leave
  // items pointing at a subject that has gone.
  // Named for the reopen strip, so a put-away rail still says what the canvas
  // is showing rather than being an anonymous edge.
  const activeViewTitle = state.views.find(
    ({ id }) => id === state.activeView,
  )?.title;

  // Three doors for "answer via agent" (ADR 0151), one label each: the agent
  // on the socket, the host's own assistant, or the clipboard.
  const delegateLabel = state.chatEnabled
    ? "Answer via agent"
    : onDelegateQuestion !== undefined
      ? "Answer via assistant"
      : "Copy for my assistant";

  const menuGroups =
    workspace.contextMenu === null
      ? []
      : contextMenuFor(workspace.contextMenu.target, {
          graph: state.model?.graph ?? null,
          relationshipKinds: state.model?.vocabulary.relationshipKinds ?? [],
          activeViewId: state.activeView,
          filtered: state.activeFilter !== null,
          membership: activeViewMembership(state),
          // What can fold, what is folded, and what the reader has selected
          // (#473). Without these the menu offers folding on subjects that
          // hold nothing, and offers "Fold" on a box already shut.
          folded: foldedIds,
          containerIds: new Set(containment.insideCounts.keys()),
          globalContainerIds: containment.globalIds,
          // Which subjects the model knows as instances, which is not the same
          // question as which ones contain something: a component with a
          // composition contains, and has no parts to focus on.
          instanceIds: new Set(
            (state.model?.memberships ?? []).map(({ instance }) => instance),
          ),
          selectedIds:
            workspace.selectedSubject === null
              ? []
              : [workspace.selectedSubject.id],
          ...(focusReturnLabelOf(state) === undefined
            ? {}
            : { focusReturnLabel: focusReturnLabelOf(state)! }),
          readOnly,
          // The interview, where the right-click happens (#516).
          ...(interrogation === undefined ? {} : { questions: interrogation }),
          delegateLabel,
        });

  /**
   * A question's verb, run (#515, ADR 0150). Shared by the Open questions
   * pane and the context menu, so both doors reach exactly the gestures a
   * reviewer reaches by hand and neither is a second write path.
   */
  const runQuestionVerb = (verb: QuestionVerb | null, subjectId: string | null) => {
    if (verb?.kind === "connect" && subjectId !== null) {
      dispatchWorkspace({
        type: "connection.started",
        from: subjectId,
        kinds: verb.kinds,
        direction: verb.direction,
      });
      return;
    }
    if (verb?.kind === "add") {
      setDraftKind(verb.subjectKind);
      dispatchWorkspace({ type: "subject.draft.opened" });
      return;
    }
    // Describe, or no verb at all: the subject's properties, in front.
    if (subjectId !== null) {
      const node = state.model?.graph.nodes.find((candidate) => candidate.id === subjectId);
      if (node !== undefined) {
        dispatchWorkspace({ type: "subject.selected", subject: normalizeSelectedElement(node) });
      }
    }
    if (!sectionOpen("properties")) {
      dispatchWorkspace({ type: "section.toggled", section: "properties" });
    }
  };

  /**
   * Go to where the next question is open (#534): the subject selected as a
   * tap would select it, so the questions section scopes to it; or, for a
   * whole-record question, the selection cleared so the section lists the
   * whole-record rows. Either way the section is opened.
   */
  const goToQuestion = (next: VisualNextQuestion) => {
    if (next.subjectId === undefined) {
      dispatchWorkspace({ type: "subject.cleared" });
    } else {
      const node = state.model?.graph.nodes.find((candidate) => candidate.id === next.subjectId);
      if (node !== undefined) {
        dispatchWorkspace({ type: "subject.selected", subject: normalizeSelectedElement(node) });
      }
    }
    if (!sectionOpen("questions")) {
      dispatchWorkspace({ type: "section.toggled", section: "questions" });
    }
  };

  /** The delegate door, by whichever route this host has (ADR 0151). */
  const delegateQuestion = (payload: VisualQuestionDelegatePayload, subjectName: string | null) => {
    if (state.chatEnabled) {
      delegate(payload);
      return;
    }
    if (onDelegateQuestion !== undefined) {
      onDelegateQuestion(payload);
      return;
    }
    const entry = (
      payload.subjectId === null
        ? interrogation?.workspace
        : interrogation?.subjects[payload.subjectId]
    )?.find((candidate) => candidate.questionId === payload.questionId);
    const subject =
      payload.subjectId === null
        ? null
        : { id: payload.subjectId, name: subjectName ?? payload.subjectId };
    void navigator.clipboard?.writeText(
      assistantBrief(entry ?? { questionId: payload.questionId, question: payload.question, authority: "human" }, subject),
    );
  };

  /**
   * Every menu item ends here. The menu itself decides nothing about what an
   * item does; it names an intent, and this is the single place that turns one
   * into the dispatch, filter or staged operation it already had a name for.
   */
  const runIntent = (intent: ContextMenuIntent) => {
    const graph = state.model?.graph ?? null;
    switch (intent.type) {
      case "question.answer":
        runQuestionVerb(intent.verb, intent.subjectId);
        return;
      case "question.delegate": {
        const node = graph?.nodes.find((candidate) => candidate.id === intent.subjectId);
        delegateQuestion(
          { questionId: intent.questionId, subjectId: intent.subjectId, question: intent.question },
          node?.name ?? null,
        );
        return;
      }
      case "subject.inspect": {
        const node = graph?.nodes.find(
          (candidate) => candidate.id === intent.id,
        );
        if (node === undefined) return;
        dispatchWorkspace({
          type: "subject.selected",
          subject: normalizeSelectedElement(node),
        });
        return;
      }
      case "relationship.inspect": {
        const edge = graph?.edges.find(
          (candidate) => candidate.id === intent.id,
        );
        if (edge === undefined || graph === null) return;
        dispatchWorkspace({
          type: "subject.selected",
          subject: normalizeSelectedRelationship(
            edge,
            new Map(graph.nodes.map((node) => [node.id, node.name] as const)),
          ),
        });
        return;
      }
      case "subject.connect":
        dispatchWorkspace({ type: "connection.started", from: intent.from });
        return;
      case "subject.delete":
      case "relationship.delete":
        // Both go through the same confirmation the side panel already uses:
        // `draftDeletion` composes the batch and knows an edge from a node.
        dispatchWorkspace({ type: "deletion.asked", id: intent.id });
        return;
      case "relationship.retype": {
        const edge = graph?.edges.find(
          (candidate) => candidate.id === intent.id,
        );
        if (edge === undefined) return;
        for (const operation of stageRelationshipScalarChange(
          edge.document,
          edge.localId,
          "kind",
          edge.kindLabel,
          intent.kind,
        )) {
          stageChange(operation);
        }
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      }
      case "canvas.draft-subject":
        // A plain opener: no kind arrives with the gesture, so none is left
        // over from an earlier palette pick.
        setDraftKind(undefined);
        dispatchWorkspace({ type: "subject.draft.opened" });
        return;
      case "view.add-subject":
      case "view.remove-subject":
        // Always the ACTIVE view: the menu only offers these where that view
        // can be told what it holds, and `activeViewMembership` is what
        // decided which of the two it offered. Which document field moves is
        // the view's own business - a list for a view that enumerates, the
        // `exclude` exception for one that describes (#267, ADR 0122) - and
        // `withMembership` decides it from the query it is handed.
        stageViewMembership(
          state.activeView,
          intent.id,
          intent.type === "view.add-subject" ? "add" : "remove",
        );
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      case "view.open":
        navigate(intent.id);
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      case "view.clear":
        clearFilter();
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      // Focus narrows whatever is showing, through the same server-evaluated
      // filter seam every other narrowing uses, so there is one notion of "the
      // canvas is narrowed" and one way out (#407). `between` rather than
      // `connected`: the subjects ARE the neighbourhood, and connected would
      // expand from each of them again and make it two hops.
      // Folding is a way of LOOKING: it writes to the layout sidecar, which is
      // adapter-owned presentation state (ADR 0023), never to the model. So
      // these dispatch and dismiss, and a read-only reviewer keeps them (#473).
      case "subject.fold":
      case "subject.unfold": {
        dispatchWorkspace({ type: "fold.toggled", id: intent.id });
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      }
      case "subject.unfold-all": {
        // The whole subtree, for a reader who wants the detail now: every
        // folded box under this one opens with it, not just this one.
        const inside = containment.insideIds.get(intent.id) ?? [];
        dispatchWorkspace({
          type: "fold.inside",
          folded: false,
          ids: [intent.id, ...inside],
        });
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      }
      case "selection.fold":
      case "selection.unfold": {
        for (const id of intent.ids) {
          const shut = foldedIds.has(id);
          if (shut !== (intent.type === "selection.fold")) {
            dispatchWorkspace({ type: "fold.toggled", id });
          }
        }
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      }
      case "canvas.fold-all":
      case "canvas.unfold-all": {
        dispatchWorkspace({
          type: "fold.all",
          folded: intent.type === "canvas.fold-all",
          ids: [...containment.globalIds],
        });
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      }
      case "subject.focus-instance": {
        // The query says `instances`, so the SERVER resolves the closure
        // against the pattern (ADR 0144). Composing the member list here
        // instead would freeze it at the moment of the click and would be a
        // second answer to "what is inside this box".
        filter(
          { instances: [intent.id], relationships: "between" },
          "focus",
          workspace.nesting,
          workspace.showResponsibility,
        );
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      }
      case "subject.focus":
      case "relationship.focus": {
        const graph = state.model?.graph ?? null;
        if (graph === null) {
          dispatchWorkspace({ type: "menu.dismissed" });
          return;
        }
        const subjects =
          intent.type === "subject.focus"
            ? focusNeighbourhood(graph, intent.id)
            : focusRelationshipNeighbourhood(graph, intent.id);
        // A subject the canvas cannot find yields nothing, and narrowing to
        // nothing would empty the canvas and read as a bug. Leave it alone.
        if (subjects.length === 0) {
          dispatchWorkspace({ type: "menu.dismissed" });
          return;
        }
        filter(
          { subjects: [...subjects], relationships: "between" },
          "focus",
          workspace.nesting,
          workspace.showResponsibility,
        );
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      }
      case "view.new":
        // Same motion the rail's own new-view button makes, and seeded the
        // same way: from the query on the canvas, because that is what a
        // reviewer reaching for "new view" is usually keeping (#249).
        setSaveViewFolder(undefined);
        openSaveView();
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      case "view.delete":
        dismissStagingNotice();
        // Asked, not done: removing a projection is the one view operation
        // that destroys authored text, so it goes through the same
        // confirm-then-stage shape a subject deletion does.
        dispatchWorkspace({ type: "viewDeletion.asked", id: intent.id });
        return;
      case "view.rename":
        dismissStagingNotice();
        dispatchWorkspace({ type: "viewRename.asked", id: intent.id });
        return;
      case "view.new-folder":
        dismissStagingNotice();
        // A folder is a label on a document, so an empty one cannot persist:
        // naming a folder and putting the first view in it are one motion.
        setNamingFolder(true);
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      case "view.duplicate": {
        const view = state.views.find((candidate) => candidate.id === intent.id);
        if (view === undefined) return;
        const copy = duplicateView(
          view,
          new Set(state.views.map((candidate) => candidate.id)),
        );
        stageViewChange({ op: "write-view", ...copy });
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      }
      case "view.new-in-folder": {
        const view = state.views.find((candidate) => candidate.id === intent.id);
        if (view === undefined) return;
        // The new view declares the folder this one declares. Nothing about
        // the filesystem is involved: both documents sit beside every other
        // projection and say which folder they belong to (ADR 0104).
        setSaveViewFolder(declaredFolder(view));
        openSaveView();
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      }
      case "view.copy-path": {
        const view = state.views.find((candidate) => candidate.id === intent.id);
        if (view === undefined) return;
        void navigator.clipboard?.writeText(view.path);
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      }
      case "canvas.export-png": {
        const png = canvasPngRef.current;
        if (png === null) return;
        const href = png();
        // Nothing is drawn yet: no file, rather than a 0-byte one.
        if (href === null) {
          dispatchWorkspace({ type: "menu.dismissed" });
          return;
        }
        // A local page, so an anchor with a data: href is the whole download.
        const link = document.createElement("a");
        link.href = href;
        link.download = `${state.activeView === "" ? "all-subjects" : state.activeView}.png`;
        link.click();
        dispatchWorkspace({ type: "menu.dismissed" });
        return;
      }
    }
  };

  const pendingViewDelete =
    workspace.pendingViewDeletion === null
      ? null
      : (state.views.find(
          (view) => view.id === workspace.pendingViewDeletion,
        ) ?? null);

  const pendingViewRename =
    workspace.pendingViewRename === null
      ? null
      : (state.views.find((view) => view.id === workspace.pendingViewRename) ??
        null);

  // The reopen strip's accessible name says what the hidden column is
  // holding back: a reader who cannot see the badges gets the same facts.
  const reopenLabel = [
    "Show the session panel",
    ...(workspace.conversation.unread === 0
      ? []
      : [`${workspace.conversation.unread} unread`]),
    ...(state.choices === null ? [] : ["the agent is waiting on a choice"]),
  ].join(", ");

  return (
    <main className="visual-shell" style={shellStyle} ref={shellRef}>
      {/* The scroller (#637): the editor's own, inside the shell, so the shell
          keeps its cap and its clip as it was. A scroll container with a
          percentage max-height collapsed to nothing in a table cell in WebKit,
          so the shell cannot be it. Not re-indented, to keep the diff to what
          changed. */}
      <div className="shell-scroll">
      <CommandStrip
        state={state}
        connection={connectionOf(state, connected)}
        brand={brand}
      />
      <div
        className="workspace"
        data-rail={workspace.railHidden ? "hidden" : undefined}
      >
        {workspace.railHidden ? (
          // The rail's own way back, in its place, mirroring the session
          // panel's strip. It names the view still on the canvas, so putting
          // the tree away never costs the reviewer their place.
          <button
            type="button"
            className="rail-reopen"
            title="Show the view tree"
            aria-label={
              activeViewTitle === undefined
                ? "Show the view tree"
                : `Show the view tree, showing ${activeViewTitle}`
            }
            onClick={() => dispatchWorkspace({ type: "rail.toggled" })}
          >
            <span aria-hidden="true">»</span>
          </button>
        ) : (
        <ViewTree
          views={state.views}
          // Landed truth plus the reviewer's own staged intent (#299): the
          // tree merges these over `state.views`, so a staged view — and the
          // folder it declares — is visible, marked, before commit. Read off
          // the changeset, never stored: discarding the row is the revert.
          stagedViewOperations={state.pendingChangeset.viewOperations}
          activeViewId={state.activeView}
          nodes={state.model?.graph.nodes ?? []}
          // The rail is where a reader looks when the canvas has hidden
          // something, so it is told the same fold the canvas was (#473),
          // from the SAME derivation - two derivations would be two answers
          // to one question.
          folded={foldedIds}
          insideCounts={containment.insideCounts}
          // What the canvas is drawing, which is the graph narrowed by the
          // standing filter's match set — never `state.model.graph`, which
          // holds every subject the workspace declares whatever is on screen.
          inViewIds={
            state.activeFilter === null
              ? null
              : new Set(state.activeFilter.matchedIds)
          }
          filterText={workspace.tree.filterText}
          collapsed={treeCollapsed}
          onFilterChange={(filterText) =>
            dispatchWorkspace({ type: "tree.filtered", filterText })
          }
          onToggle={(key) => dispatchWorkspace({ type: "tree.toggled", key })}
          onSelectView={(id) => navigate(id)}
          onClearView={clearFilter}
          onNewView={() => {
            // Seeded from what is on the canvas, not from a blank model. The
            // strip's `Save view` button was how a reviewer kept the query they
            // were looking at, and the strip carries identity only now (#249) -
            // so this is that motion, and clearing the filter first would throw
            // away the thing being saved. It reverses the call #245 made when
            // this item was the only way to reach the form.
            setSaveViewFolder(undefined);
            openSaveView();
          }}
          onSelectSubject={(id) => {
            const node = state.model?.graph.nodes.find(
              (candidate) => candidate.id === id,
            );
            if (node === undefined) return;
            dispatchWorkspace({
              type: "subject.selected",
              subject: normalizeSelectedElement(node),
            });
          }}
          onRowMenu={(row, position) =>
            openMenu(
              row.kind === "view"
                ? { kind: "view-row", id: row.id }
                : { kind: "model-row", id: row.id },
              position,
            )
          }
          readOnly={readOnly}
          onHide={() => dispatchWorkspace({ type: "rail.toggled" })}
        />
        )}
        <DiagramWorkspace
          state={state}
          selectedId={workspace.selectedSubject?.id ?? null}
          waiting={waiting}
          layout={workspace.layout}
          nesting={workspace.nesting}
          folded={foldedIds}
          memberships={state.model?.memberships}
          direction={workspace.direction}
          onLayoutChange={(layout) =>
            dispatchWorkspace({ type: "layout.set", layout })
          }
          onDirectionChange={(direction) =>
            dispatchWorkspace({ type: "direction.set", direction })
          }
          stylePreset={workspace.stylePreset}
          onStyleChange={(preset) => {
            // Remembered by the browser before it is drawn: a style is the
            // reviewer's, and a reload should open on it (ADR 0148).
            storeStylePreset(preset);
            dispatchWorkspace({ type: "style.set", preset });
          }}
          decorations={decorations}
          connection={workspace.connection}
          onConnectTarget={(id) =>
            dispatchWorkspace({ type: "connection.targeted", to: id })
          }
          onConnectCancel={() =>
            dispatchWorkspace({ type: "connection.cancelled" })
          }
          onConnectStage={stageChange}
          onDraftStage={(operation) => {
            stageChange(operation);
            // A view that LISTS its subjects cannot match one that did not
            // exist when the list was written, so it has to be told. A view
            // that describes them with facets already knows, and the reducer
            // is what decides which this is - the shell states the intent and
            // holds no copy of the rule.
            if (operation.op === "add-concept") {
              stageViewMembership(
                state.activeView,
                operation.concept.id,
                "add",
              );
            }
          }}
          draftingSubject={workspace.draftingSubject}
          draftInitialKind={draftKind}
          // Resolved from the frame's own vocabulary rather than guessed from
          // the label: a kind is a pattern because the workspace says so.
          draftPattern={(state.model?.vocabulary.patterns ?? []).find(
            (option) => option.label === draftKind,
          )}
          onKindDrop={(kindLabel) => draftWithKind(kindLabel)}
          onDraftSubject={() => {
            // The plain opener starts with no kind chosen, whatever a palette
            // gesture seeded last time (ADR 0116).
            setDraftKind(undefined);
            dispatchWorkspace({ type: "subject.draft.opened" });
          }}
          onDraftSubjectClose={() =>
            dispatchWorkspace({ type: "subject.draft.closed" })
          }
          pendingDeletion={workspace.pendingDeletion}
          onDeletionDismiss={() =>
            dispatchWorkspace({ type: "deletion.dismissed" })
          }
          showLifecycle={workspace.showLifecycle}
          showEvidence={workspace.showEvidence}
          showOwnership={workspace.showOwnership}
          showResponsibility={workspace.showResponsibility}
          showKindLabels={workspace.showKindLabels}
          showNudges={workspace.showNudges}
          openQuestionCounts={openQuestionCounts}
          onSelect={(subject) =>
            dispatchWorkspace({ type: "subject.selected", subject })
          }
          onCanvasMenu={(target, position) =>
            openMenu(
              target.type === "node"
                ? { kind: "subject", id: target.id ?? "" }
                : target.type === "edge"
                  ? { kind: "relationship", id: target.id ?? "" }
                  : { kind: "canvas" },
              position,
            )
          }
          onClearFilter={clearFilter}
          arrangements={arrangements}
          onSaveLayout={(viewId) => {
            // A frame sent while the host is away goes nowhere (#660), so
            // nothing is sent and the record is left as it is: the drops in it
            // are still unwritten, and the canvas sends them once the host is
            // back and has shown its copies.
            if (!connectedRef.current) return false;
            // A save writes the view's arrangement record (ADR 0170), never a
            // reading of the canvas. The reader's fold overrides ride with
            // every save, in full, the way the sidecar is documented to hold
            // them (#473): which boxes the reader opened or shut is workspace
            // state, so it joins here.
            // It also says whether the folds are ones the reviewer changed and
            // had not had settled (#700): only those are handed back if the
            // host refuses the save, never the view's own.
            const payload = layoutPayloadFor(
              arrangements,
              viewId,
              state.model?.graph.nodes.map((node) => node.id) ?? [],
              workspace,
            );
            if (payload === null) return false;
            // A host that answers says whether this save landed, and its folds
            // are settled by that answer (#691): settled now, a refused save
            // would let the other writer's folds replace them. A host not known
            // to answer has always had them settled when the save is sent.
            const settleAtSend = foldActionOnSend(
              arrangements.answering(),
              state.activeView,
              viewId,
            );
            saveLayout(payload);
            if (settleAtSend !== null) dispatchWorkspace(settleAtSend);
            return true;
          }}
          onHostFolds={(viewId, folds) => {
            const action = foldActionFromHost(
              workspace,
              state.activeView,
              viewId,
              folds,
            );
            if (action !== null) dispatchWorkspace(action);
          }}
          onDiscardLayout={() => dispatchWorkspace({ type: "fold.settled" })}
          onCanvasReady={(png, fit, saveNow) => {
            canvasPngRef.current = png;
            canvasFitRef.current = png === null ? null : (fit ?? null);
            canvasSaveRef.current = png === null ? null : (saveNow ?? null);
          }}
          onQuickFilterChange={setQuickFilterText}
          view={
            state.views.find((candidate) => candidate.id === state.activeView) ??
            null
          }
          nextQuestionSubjectId={nextQuestionSubjectId}
          nextQuestion={interrogation?.next}
          delegateLabel={delegateLabel}
          onNextVerb={(verb, subjectId) => runQuestionVerb(verb, subjectId)}
          onNextDelegate={(next) =>
            delegateQuestion(
              { questionId: next.questionId, subjectId: next.subjectId ?? null, question: next.question },
              next.subjectName ?? null,
            )
          }
          onNextGo={goToQuestion}
          bottomPanel={workspace.bottomPanel}
          onTogglePresentation={(flag, value) => {
            dispatchWorkspace({ type: "presentation.toggled", flag, value });
            // The `connected` walk reads this flag (#563, ADR 0161), so the
            // standing filter is asked again under the new value: switching
            // the edges on brings in the people they lead to, switching them
            // off takes those people out with them.
            if (flag === "showResponsibility" && state.activeFilter !== null) {
              filter(
                state.activeFilter.query,
                state.activeFilter.source,
                workspace.nesting,
                value,
              );
            }
          }}
          onToggleBottomPanel={() =>
            dispatchWorkspace({ type: "bottomPanel.toggled" })
          }
          onSelectBottomTab={(tab) =>
            dispatchWorkspace({ type: "bottomPanel.tabSelected", tab })
          }
          // An edit of the active view's query is still that view, so it is
          // filtered as `editor` and the tree goes on naming what is drawn.
          onApplyFilter={(query) =>
            filter(query, "editor", workspace.nesting, workspace.showResponsibility)
          }
          onAppliedFields={read => { appliedFields.current = read === null ? null : { view: state.activeView, read }; }}
          onStageView={stageViewChange}
          onDismissStagingNotice={dismissStagingNotice}
          readOnly={readOnly}
          paletteReachable={offeredSections.includes("palette")}
        />
        {conversationHidden ? (
          // The way back stands where the column stood: a thin strip, not a
          // memory test, and it carries what the hidden column would have
          // shown - the unread count and a waiting choice - so presenting
          // never means missing the agent (#294).
          <button
            type="button"
            className="conversation-reopen"
            title="Show the session panel"
            aria-label={reopenLabel}
            onClick={() => dispatchWorkspace({ type: "conversation.toggled" })}
          >
            <span className="reopen-chevron" aria-hidden="true">
              «
            </span>
            {workspace.conversation.unread === 0 ? null : (
              <span className="attention-count">
                {workspace.conversation.unread}
              </span>
            )}
            {state.choices === null ? null : (
              <span
                className="attention-choice"
                title="The agent is waiting on a choice"
              >
                ?
              </span>
            )}
          </button>
        ) : (
          <>
            {/* Never against a hidden column: the separator resizes what is
                on screen, and the reopen strip is not a thing to drag. */}
            <ConversationSeparator
              width={workspace.conversation.width}
              viewportWidth={workspace.viewportWidth}
              onResize={(width) =>
                dispatchWorkspace({ type: "conversation.resized", width })
              }
              // Held while the pointer is down, so a host hears the width the
              // reviewer let go at, not every move on the way (#619).
              onDrag={watchers.dragging}
            />
            <aside className="section-stack" aria-label="Session">
              <div className="stack-rim">
                <button
                  type="button"
                  className="conversation-hide"
                  title="Hide the session panel"
                  aria-label="Hide the session panel"
                  onClick={() =>
                    dispatchWorkspace({ type: "conversation.toggled" })
                  }
                >
                  »
                </button>
              </div>
              {stackRows(
                visibleSections,
                {
                  palette: (
                    <Section
                      id="palette"
                      label="Kind palette"
                      meta={
                        paletteKinds.length === 0
                          ? undefined
                          : paletteKinds.length === 1
                            ? "1 kind"
                            : `${paletteKinds.length} kinds`
                      }
                      open={sectionOpen("palette")}
                      onToggle={() =>
                        dispatchWorkspace({ type: "section.toggled", section: "palette" })
                      }
                    >
                      {paletteKinds.length === 0 ? (
                        <p className="section-empty">
                          No model yet. The kinds arrive with it.
                        </p>
                      ) : (
                        <KindPalette
                          kinds={paletteKinds}
                          patterns={palettePatterns}
                          onPick={draftWithKind}
                        />
                      )}
                    </Section>
                  ),
                  properties: (
                    <Section
                      id="properties"
                      label="Element properties"
                      meta={workspace.selectedSubject?.id}
                      open={sectionOpen("properties")}
                      onToggle={() =>
                        dispatchWorkspace({ type: "section.toggled", section: "properties" })
                      }
                    >
                      {workspace.selectedSubject === null || state.model === null ? (
                        <p className="section-empty">
                          Nothing selected. Pick a subject on the canvas or in the rail.
                        </p>
                      ) : (
                        <SelectedSubjectInspector
                          subject={workspace.selectedSubject}
                          model={state.model}
                          operations={state.pendingChangeset.operations}
                          expanded={workspace.descriptionExpanded}
                          onToggleDescription={() =>
                            dispatchWorkspace({ type: "description.toggled" })
                          }
                          onClear={() => dispatchWorkspace({ type: "subject.cleared" })}
                          onConnect={(from) =>
                            dispatchWorkspace({ type: "connection.started", from })
                          }
                          onDelete={(id) =>
                            dispatchWorkspace({ type: "deletion.asked", id })
                          }
                          onStageChange={stageChange}
                          onStageList={stageList}
                          readOnly={readOnly}
                        />
                      )}
                    </Section>
                  ),
                  questions: (
                    <Section
                      id="questions"
                      label="Open questions"
                      meta={
                        openQuestionMeta === undefined
                          ? undefined
                          : openQuestionMeta === 0
                            ? "nothing open"
                            : `${openQuestionMeta} open`
                      }
                      open={sectionOpen("questions")}
                      onToggle={() =>
                        dispatchWorkspace({ type: "section.toggled", section: "questions" })
                      }
                    >
                      {interrogation === undefined ? null : (
                        <OpenQuestions
                          overlay={interrogation}
                          selectedId={selectedElementId}
                          readOnly={readOnly}
                          onVerb={(_entry, verb, subjectId) => runQuestionVerb(verb, subjectId)}
                          delegateLabel={delegateLabel}
                          onDelegate={(entry, subjectId) =>
                            delegateQuestion(
                              { questionId: entry.questionId, subjectId, question: entry.question },
                              workspace.selectedSubject?.type === "element"
                                ? workspace.selectedSubject.title
                                : null,
                            )
                          }
                        />
                      )}
                    </Section>
                  ),
                  changes: (
                    <Section
                      id="changes"
                      label="Changes"
                      meta={stagedCount === 0 ? "nothing staged" : `${stagedCount} staged`}
                      open={sectionOpen("changes")}
                      onToggle={() =>
                        dispatchWorkspace({ type: "section.toggled", section: "changes" })
                      }
                    >
                      <ChangesetTray
                        state={state}
                        onDiscardChange={discardChange}
                        onClearChangeset={clearChangeset}
                        onUndoChangeset={undoChangeset}
                        onRedoChangeset={redoChangeset}
                        onCommitChangeset={commitChangeset}
                      />
                    </Section>
                  ),
                  chat: (
                    <Section
                      id="chat"
                      label="Chat"
                      meta={
                        workspace.conversation.unread === 0 ? (
                          chatMeta(state)
                        ) : (
                          <span className="attention-count">
                            {workspace.conversation.unread}
                          </span>
                        )
                      }
                      open={sectionOpen("chat")}
                      onToggle={() =>
                        dispatchWorkspace({ type: "section.toggled", section: "chat" })
                      }
                    >
                      <ChatSection
                        state={state}
                        disabled={!state.composerEnabled}
                        selectedSubject={workspace.selectedSubject}
                        onSend={(text) =>
                          ask(formatContextualQuestion(text, workspace.selectedSubject))
                        }
                        onChoice={choose}
                        onClearSubject={() =>
                          dispatchWorkspace({ type: "subject.cleared" })
                        }
                        onEnd={end}
                      />
                    </Section>
                  ),
                },
                {
                  changes: (
                    <SectionSplitter
                      label="Resize the changes section"
                      height={workspace.conversation.changesHeight}
                      viewportHeight={workspace.viewportHeight}
                      onResize={(height) =>
                        dispatchWorkspace({
                          type: "section.resized",
                          section: "changes",
                          height,
                        })
                      }
                    />
                  ),
                  chat: (
                    <SectionSplitter
                      label="Resize the chat section"
                      height={workspace.conversation.chatHeight}
                      viewportHeight={workspace.viewportHeight}
                      onResize={(height) =>
                        dispatchWorkspace({
                          type: "section.resized",
                          section: "chat",
                          height,
                        })
                      }
                    />
                  ),
                },
              )}
            </aside>
          </>
        )}
      </div>
      </div>
      {/* At the shell, not inside the canvas or the rail: a menu opened on the
          last row of the rail has to be able to hang past the rail's edge. */}
      {workspace.contextMenu === null ? null : (
        <ContextMenu
          groups={menuGroups}
          x={workspace.contextMenu.x}
          y={workspace.contextMenu.y}
          onChoose={runIntent}
          onDismiss={() => dispatchWorkspace({ type: "menu.dismissed" })}
        />
      )}
      <SaveViewDialog
        readAppliedFields={() => appliedFields.current?.view === state.activeView ? appliedFields.current.read() : {}}
        notice={state.stagingNoticeTarget?.surface === "save" && state.stagingNoticeTarget.path === state.views.find(view => view.id === state.activeView)?.path ? state.stagingNotice : null}
        views={state.views}
        activeViewId={state.activeView}
        // Seeded from what the canvas is drawing: saving a view is keeping the
        // query on screen, which is why nothing clears it on the way in.
        query={state.activeFilter?.query ?? null}
        layout={workspace.layout}
        direction={workspace.direction}
        showLifecycle={workspace.showLifecycle}
        showEvidence={workspace.showEvidence}
        showOwnership={workspace.showOwnership}
        showKindLabels={workspace.showKindLabels}
        open={saveViewOpen}
        folder={saveViewFolder}
        onClose={() => { setSaveViewOpen(false); dismissStagingNotice(); }}
        onStage={(operation, edit) => stageViewChange(operation, edit, "save")}
      />
      {!namingFolder ? null : (
        <PromptDialog
          title="New folder"
          label="Folder"
          initialValue=""
          confirmLabel="Continue"
          cancelLabel="Cancel"
          onConfirm={(folder) => {
            setNamingFolder(false);
            const named = folder.trim();
            if (named === "") return;
            // Straight into the save form with the folder filled in: a folder
            // with no view in it is a folder no document declares, and so not
            // a folder at all.
            setSaveViewFolder(named);
            openSaveView();
          }}
          onCancel={() => setNamingFolder(false)}
        />
      )}
      {pendingViewRename === null ? null : (
        <PromptDialog
          notice={state.stagingNoticeTarget?.surface === "rename" && state.stagingNoticeTarget.path === pendingViewRename.path ? state.stagingNotice : null}
          title="Rename view"
          label="Title"
          initialValue={pendingViewRename.title}
          confirmLabel="Rename"
          cancelLabel="Cancel"
          onConfirm={(title) => {
            const accepted = stageViewChange({
              op: "write-view",
              ...renameView(pendingViewRename, title),
            }, base => ({ ...base, presentation: { ...base.presentation, title } }), "rename");
            if (accepted) dispatchWorkspace({ type: "viewRename.dismissed" });
          }}
          onCancel={() => { dispatchWorkspace({ type: "viewRename.dismissed" }); dismissStagingNotice(); }}
        />
      )}
      {pendingViewDelete === null ? null : (
        <ConfirmDialog
          title="Delete view"
          message={`Stage the removal of "${pendingViewDelete.title}"? The projection document goes when the changeset is committed; no subject is touched.`}
          confirmLabel="Delete"
          cancelLabel="Keep"
          onConfirm={() => {
            stageViewChange({
              op: "delete-view",
              path: pendingViewDelete.path,
            });
            dispatchWorkspace({ type: "viewDeletion.dismissed" });
          }}
          onCancel={() => dispatchWorkspace({ type: "viewDeletion.dismissed" })}
        />
      )}
    </main>
  );
};
