import { VIEW_DELETE_NOTICE, type ViewEdit, type VisualAppState } from "./state.js";
import { emitYaml } from "../yaml-emission.js";
import { useLayoutEffect, useRef, useState } from "react";
import type { CanvasNode } from "../graph-projection.js";
import type {
  ConceptFacet,
  ProjectionDefinition,
  ProjectionExclusion,
  ProjectionQuery,
} from "../projection.js";
import type {
  VisualViewOperation,
  VisualViewSummary,
} from "../adapters/visual/protocol-contract.js";
import { composeProjection } from "../adapters/visual/view-identity.js";
import type { VisualNextQuestion } from "../adapters/visual/wire.js";
import { verbFor, type QuestionVerb } from "./question-verbs.js";
import type { ActiveFilter } from "./state.js";
import {
  EMPTY_FIELDS,
  PresentationToggles,
  QueryFacets,
  composeQuery,
  queryToFields,
  useEditedFields,
  type PresentationFlag,
  type QueryFields,
} from "./query-fields.js";

/**
 * The collapsible tabbed panel along the foot of the canvas column, and its
 * first tab: the view's query (#248).
 *
 * It spans the CANVAS COLUMN rather than the window - the right column runs
 * full height and its own foot is chat - so it is mounted inside the diagram
 * workspace and not beside it.
 *
 * The tab is the query editor the facets never quite were. A filter panel could
 * compose a query and narrow the diagram, but it opened OVER the canvas it was
 * narrowing and it could only report what matched. Three things move the
 * editing here: a live match count, so a query that selects nothing is visible
 * before it is saved; the subjects the query drops with the facet that dropped
 * each one; and the projection document the query resolves to, serialised by
 * the same `yaml` the runtime writes it with, so what the reviewer reads is
 * what a commit would put on disk.
 *
 * An edit STAGES rather than saves. A query edit is a change to a view like any
 * other change, so it joins the changeset and lands with everything else.
 */

/** How long the reviewer must pause before an edit becomes a live query. */
export const APPLY_DEBOUNCE_MS = 300;

/** How many subjects one exclusion group shows before it counts the rest. */
export const EXCLUSION_PREVIEW = 12;

export const BOTTOM_PANEL_TABS = [
  // First, because it is what a reader meets first (#534): the panel opens
  // shut, and the strip says which question the interview would ask next.
  { id: "next-question", label: "Next question" },
  { id: "view-query", label: "View query" },
] as const;

export type BottomPanelTabId = (typeof BOTTOM_PANEL_TABS)[number]["id"];

/**
 * Whether two queries say the same thing, key order aside.
 *
 * A query seeded from a YAML document and a query composed by the form hold
 * the same fields in whatever order each was written, so `JSON.stringify` on
 * its own would report every view's own query as an unapplied edit the moment
 * the panel opened.
 */
const canonical = (value: object | undefined): string =>
  JSON.stringify(
    Object.entries((value ?? {}) as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : 1,
    ),
  );

export const sameQuery = (
  left: ProjectionQuery,
  right: ProjectionQuery,
): boolean => canonical(left) === canonical(right);

/**
 * Why a subject the canvas does not draw is not drawn.
 *
 * A facet is the answer `explainProjection` gives. `isolatedConcepts` is the
 * only other way a concept leaves the drawn set - `relationships`/
 * `isolatedConcepts` run AFTER the facets, and dropping an unconnected concept
 * is the one thing they do that no facet reports. `unreported` is a chat
 * filter, whose answer carries no reasons at all: saying nothing is the honest
 * reading, and claiming a facet would be an invention.
 */
export type ExclusionReason = ConceptFacet | "isolatedConcepts" | "unreported";

export const EXCLUSION_LABELS: {
  readonly [Reason in ExclusionReason]: string;
} = {
  // Ordered the way `explainProjection` reaches them, so a reader meets the
  // reasons in the order the query applies them - the explicit exception
  // first, because it outranks every rule (#267).
  exclude: "Taken out of this view",
  states: "States",
  subjects: "Subjects",
  instances: "Not inside a named instance",
  documents: "Documents",
  kinds: "Kinds",
  layers: "Layers",
  statuses: "Statuses",
  excludeStatuses: "Excluded statuses",
  owners: "Owners",
  constraints: "Constraints",
  isolatedConcepts: "Isolated concepts",
  unreported: "Not reported",
};

const REASON_ORDER = Object.keys(EXCLUSION_LABELS) as readonly ExclusionReason[];

export interface ExclusionGroup {
  readonly reason: ExclusionReason;
  readonly label: string;
  readonly subjects: readonly { readonly id: string; readonly title: string }[];
}

/**
 * The subjects the query drops, grouped by the facet that dropped each one.
 *
 * The SET comes from `matchedIds` and the REASON from `excluded`, deliberately:
 * `matchedIds` is what the canvas draws, so a list built from it can never
 * disagree with the diagram beside it. The exclusions answer a different
 * question - which facet rejected a concept - and a concept a facet rejected
 * can still be drawn, because `relationships: connected` pulls in the other end
 * of a relationship whatever the facets said about it.
 */
export const exclusionGroups = (
  nodes: readonly CanvasNode[],
  matchedIds: readonly string[] | null,
  excluded: readonly ProjectionExclusion[] | null,
): readonly ExclusionGroup[] => {
  if (matchedIds === null) return [];
  const drawn = new Set(matchedIds);
  const facetOf =
    excluded === null
      ? null
      : new Map(excluded.map(({ id, facet }) => [id, facet] as const));
  const grouped = new Map<
    ExclusionReason,
    { readonly id: string; readonly title: string }[]
  >();
  for (const node of nodes) {
    if (drawn.has(node.id)) continue;
    const reason: ExclusionReason =
      facetOf === null
        ? "unreported"
        : (facetOf.get(node.id) ?? "isolatedConcepts");
    const subjects = grouped.get(reason) ?? [];
    subjects.push({ id: node.id, title: node.name });
    grouped.set(reason, subjects);
  }
  return REASON_ORDER.flatMap((reason) => {
    const subjects = grouped.get(reason);
    return subjects === undefined
      ? []
      : [{ reason, label: EXCLUSION_LABELS[reason], subjects }];
  });
};

/**
 * How many SUBJECTS the query matches, which is not the size of the match set:
 * `matchedIds` names concepts and relationships together, so counting it whole
 * reports five for a view over three components with two relationships between
 * them, and the reviewer counting boxes finds three.
 */
export const matchedSubjectCount = (
  nodes: readonly CanvasNode[],
  matchedIds: readonly string[] | null,
): number => {
  if (matchedIds === null) return nodes.length;
  const drawn = new Set(matchedIds);
  return nodes.filter((node) => drawn.has(node.id)).length;
};

/**
 * Subjects a facet rejected that the canvas draws anyway. Not a contradiction:
 * `relationships: connected` selects a relationship on one endpoint and takes
 * the other endpoint with it. Reported because a query whose facets say one
 * thing and whose canvas shows another is worth one line of explanation.
 */
export const pulledBackIn = (
  matchedIds: readonly string[] | null,
  excluded: readonly ProjectionExclusion[] | null,
): number => {
  if (matchedIds === null || excluded === null) return 0;
  const drawn = new Set(matchedIds);
  return excluded.filter(({ id }) => drawn.has(id)).length;
};

/** The presentation a reviewer can change from this tab: the three badge
 * toggles and the kind-label toggle (ADR 0147). */
export interface BadgeChoices {
  readonly showLifecycle: boolean;
  readonly showEvidence: boolean;
  readonly showOwnership: boolean;
  readonly showResponsibility: boolean;
  readonly showKindLabels: boolean;
}

export interface ViewDocumentInput {
  readonly view: VisualViewSummary;
  readonly query: ProjectionQuery;
  /** What the canvas is showing now. */
  readonly badges: BadgeChoices;
  /**
   * What it was showing when this view was opened.
   *
   * Without it, a flag the view never declared gets written anyway: not one
   * projection in this repository declares `showOwnership`, so staging a query
   * edit would quietly add three presentation fields the author never wrote and
   * the reviewer never chose. A flag is written when the view already declares
   * it, or when the reviewer has actually moved it.
   */
  readonly opened: BadgeChoices;
  /** Present in the panel: only actual toggle edits may overwrite its base. */
  readonly editedBadges?: Partial<BadgeChoices>;
}

const badgePresentation = (
  view: VisualViewSummary,
  badges: BadgeChoices,
  opened: BadgeChoices,
): ProjectionDefinition["presentation"] => {
  const declared = view.presentation ?? {};
  const write = <Key extends keyof BadgeChoices>(
    key: Key,
  ): Partial<BadgeChoices> =>
    declared[key] !== undefined || badges[key] !== opened[key]
      ? { [key]: badges[key] }
      : {};
  return {
    // Every field the view declared, carried rather than restated: the
    // direction it runs and the nesting vocabulary it draws are both dropped
    // by a document that composes only what this tab can edit.
    ...declared,
    ...write("showLifecycle"),
    ...write("showEvidence"),
    ...write("showOwnership"),
    ...write("showResponsibility"),
    ...write("showKindLabels"),
  };
};

/**
 * The projection document this query resolves to, for the view being edited.
 */
export const viewDocument = ({
  view,
  query,
  badges,
  opened,
  editedBadges,
}: ViewDocumentInput): ProjectionDefinition =>
  composeProjection({
    id: view.id,
    title: view.title,
    description: view.description,
    query,
    presentation: editedBadges === undefined ? badgePresentation(view, badges, opened) : { ...view.presentation, ...editedBadges },
  });

/** The staged write this tab's Stage button issues. Nothing reaches disk until
 * the changeset is committed (ADR 0103). */
export const stagedViewEdit = (
  input: ViewDocumentInput,
): VisualViewOperation => ({
  op: "write-view",
  path: input.view.path,
  projection: viewDocument(input),
});

/**
 * Whether staging would change the view's document at all.
 *
 * Compared field by field rather than as serialised text: a query read back off
 * a YAML document holds its fields in whatever order the author wrote them, and
 * the form composes its own order, so comparing the two documents as strings
 * reports every view as edited the moment it is opened.
 */
export const documentChanged = (input: ViewDocumentInput): boolean => {
  const edited = viewDocument(input);
  const saved = composeProjection({
    id: input.view.id,
    title: input.view.title,
    description: input.view.description,
    query: input.view.query,
    presentation: input.view.presentation,
  });
  return (
    canonical(edited.query) !== canonical(saved.query) ||
    canonical(edited.presentation) !== canonical(saved.presentation)
  );
};

export interface QueryPanelProps {
  readonly onAppliedFields?: (read: (() => Partial<QueryFields>) | null) => void;
  readonly stagingNotice?: VisualAppState["stagingNoticeTarget"];
  readonly pendingView?: ProjectionDefinition;
  /** Every concept the workspace declares, not the ones on screen: the
   * excluded list is the difference between the two. */
  readonly nodes: readonly CanvasNode[];
  readonly activeFilter: ActiveFilter | null;
  /** The view a staged edit would write, or null when no view is active. */
  readonly view: VisualViewSummary | null;
  readonly open: boolean;
  readonly tab: BottomPanelTabId;
  readonly showLifecycle: boolean;
  readonly showEvidence: boolean;
  readonly showOwnership: boolean;
  readonly showResponsibility: boolean;
  readonly showKindLabels: boolean;
  readonly showNudges: boolean;
  readonly onTogglePresentation: (
    flag: PresentationFlag,
    value: boolean,
  ) => void;
  readonly onToggleOpen: () => void;
  readonly onSelectTab: (tab: BottomPanelTabId) => void;
  /** Applies the edited query to the canvas. Live, debounced, and never a
   * write: what is on screen is what the reviewer is composing. */
  readonly onApply: (query: ProjectionQuery) => void;
  readonly onStage: (operation: VisualViewOperation, edit?: ViewEdit) => boolean | void;
  /**
   * A viewer, not an author (#298): the fields still narrow the canvas - a
   * live filter writes nothing - but the affordance that stages the edit as a
   * view change is absent. The document still shows, because it is a fact.
   */
  readonly readOnly?: boolean;
  /**
   * The next load-bearing open question (#534, ADR 0154), from the overlay.
   * Absent, the Next question tab is not offered and the panel is the query
   * panel it was. Present, the collapsed strip says the question and the tab
   * carries it with the same verb and assistant door the questions pane
   * draws, plus a way to go to its subject.
   */
  readonly next?: VisualNextQuestion;
  readonly delegateLabel?: string;
  readonly onNextVerb?: (verb: QuestionVerb, subjectId: string | null) => void;
  readonly onNextDelegate?: (next: VisualNextQuestion) => void;
  readonly onNextGo?: (next: VisualNextQuestion) => void;
}

/**
 * The next question, as a tab (#534). Reading first: the question, where it
 * is open, why it matters and what would close it; then the three doors a
 * questions row has - go there, do the verb, hand it over - each absent when
 * this mount has no such door.
 */
const NextQuestionTab = ({
  next,
  readOnly,
  delegateLabel,
  onVerb,
  onDelegate,
  onGo,
}: {
  readonly next: VisualNextQuestion;
  readonly readOnly: boolean;
  readonly delegateLabel: string | undefined;
  readonly onVerb: QueryPanelProps["onNextVerb"];
  readonly onDelegate: QueryPanelProps["onNextDelegate"];
  readonly onGo: QueryPanelProps["onNextGo"];
}) => {
  const verb = readOnly || onVerb === undefined ? null : verbFor(next);
  const where =
    next.subjectId === undefined ? null : (next.subjectName ?? next.subjectId);
  return (
    <div className="next-question-tab">
      <p className="next-question-eyebrow">
        Next question · {next.wave} ·{" "}
        {where === null ? "the whole record" : `about ${where}`}
      </p>
      <h3 className="next-question-text">{next.question}</h3>
      {next.materiality === undefined ? null : (
        <p className="next-question-why">{next.materiality}</p>
      )}
      {next.resolution === undefined ? null : (
        <p className="next-question-how">{next.resolution}</p>
      )}
      <div className="next-question-actions">
        {onGo === undefined ? null : (
          <button
            type="button"
            className="question-verb question-verb-go"
            onClick={() => onGo(next)}
          >
            {where === null ? "Open the questions" : `Go to ${where}`}
          </button>
        )}
        {verb === null ? null : (
          <button
            type="button"
            className={`question-verb question-verb-${verb.kind}`}
            onClick={() => onVerb?.(verb, next.subjectId ?? null)}
          >
            {verb.label}
          </button>
        )}
        {readOnly || onDelegate === undefined ? null : (
          <button
            type="button"
            className="question-verb question-verb-delegate"
            onClick={() => onDelegate(next)}
          >
            {delegateLabel ?? "Answer via agent"}
          </button>
        )}
      </div>
    </div>
  );
};

export function QueryPanel({
  onAppliedFields,
  stagingNotice,
  pendingView,
  nodes,
  activeFilter,
  view,
  open,
  tab,
  showLifecycle,
  showEvidence,
  showOwnership,
  showResponsibility,
  showKindLabels,
  showNudges,
  onTogglePresentation,
  onToggleOpen,
  onSelectTab,
  onApply,
  onStage,
  readOnly = false,
  next,
  delegateLabel,
  onNextVerb,
  onNextDelegate,
  onNextGo,
}: QueryPanelProps) {
  // A remembered tab that this model cannot show falls back to the query,
  // so a panel never opens on nothing.
  const shown: BottomPanelTabId =
    tab === "next-question" && next === undefined ? "view-query" : tab;
  const tabs = BOTTOM_PANEL_TABS.filter(
    (entry) => entry.id !== "next-question" || next !== undefined,
  );
  const debounceHandle = useRef<number | null>(null);
  // The VIEW's own query first, and the standing filter only when no view is
  // active. A session opens its first view before that view's filter has been
  // answered, so seeding from the filter alone starts the tab empty and leaves
  // it empty: the fields say nothing, the document says `query: {}`, and
  // staging that would overwrite the view's query with nothing.
  const query = view?.query ?? activeFilter?.query ?? null;
  const badges: BadgeChoices = { showLifecycle, showEvidence, showOwnership, showResponsibility, showKindLabels };
  const declaredBadges = (base: VisualViewSummary | null): Partial<BadgeChoices> =>
    Object.fromEntries(Object.keys(badges).filter(key => Object.hasOwn(base?.presentation ?? {}, key))
      .map(key => [key, base!.presentation![key as keyof BadgeChoices]]));
  // Persisted data acknowledges ownership; the pending document only supplies
  // the unowned controls. Query fields and badge toggles share the one map.
  const { owned, read: readFields, edit, markApplied, readApplied } = useEditedFields<QueryFields & Partial<BadgeChoices>>(
    { ...queryToFields(query), ...declaredBadges(view) }, view, view?.id,
  );
  const baseView = view === null || pendingView === undefined ? view : {
    ...view, query: pendingView.query, presentation: pendingView.presentation,
    title: pendingView.presentation?.title ?? view.title,
    description: pendingView.presentation?.description ?? "",
  };
  const baseQuery = baseView?.query ?? query;
  const fields = readFields({ ...queryToFields(baseQuery), ...badges, ...declaredBadges(baseView) });
  const editedBadges = Object.fromEntries(Object.entries(owned).filter(([key]) =>
    Object.hasOwn(badges, key))) as Partial<BadgeChoices>;
  const [staged, setStaged] = useState(false);
  const stagedWrite = useRef<ProjectionDefinition | undefined>(undefined);
  const statusRef = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    if (stagingNotice != null) statusRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [stagingNotice]);
  useLayoutEffect(() => {
    if (!staged) return;
    if (pendingView === undefined) setStaged(false);
    else if (stagedWrite.current === undefined) stagedWrite.current = pendingView;
    else if (stagedWrite.current !== pendingView) setStaged(false);
  }, [staged, pendingView]);
  useLayoutEffect(() => {
    onAppliedFields?.(() => Object.fromEntries(Object.entries(readApplied()).filter(([key]) => Object.hasOwn(EMPTY_FIELDS, key))));
    return () => onAppliedFields?.(null);
  }, [onAppliedFields, readApplied]);
  // Captured once, when this view was opened: the panel is keyed on the active
  // view, so navigating remounts it and takes a fresh reading.
  const [opened] = useState<BadgeChoices>(() => ({
    showLifecycle,
    showEvidence,
    showOwnership,
    showResponsibility,
    showKindLabels,
  }));

  // An edit belongs to this panel's view, but unedited controls and hidden
  // dimensions can change before the debounce fires (a commit or refresh).
  // Read the latest saved query and callback, with current ownership.
  // Pending membership belongs to the form and Stage, never a canvas preview.
  const latestApply = useRef({ query, onApply, viewId: view?.id });
  useLayoutEffect(() => {
    latestApply.current = { query, onApply, viewId: view?.id };
  });
  // Synchronous cleanup also covers unmount before passive effects run and
  // StrictMode's setup/cleanup cycle. A preserved panel cancels on owner change.
  useLayoutEffect(() => () => {
    if (debounceHandle.current !== null)
      window.clearTimeout(debounceHandle.current);
    debounceHandle.current = null;
  }, [view?.id]);

  const scheduleApply = () => {
    if (debounceHandle.current !== null)
      window.clearTimeout(debounceHandle.current);
    const owner = view?.id;
    const handle = window.setTimeout(() => {
      if (debounceHandle.current !== handle) return;
      debounceHandle.current = null;
      const latest = latestApply.current;
      if (latest.viewId !== owner) return;
      markApplied();
      latest.onApply(composeQuery(readFields({ ...queryToFields(latest.query), ...badges }), latest.query));
    }, APPLY_DEBOUNCE_MS);
    debounceHandle.current = handle;
  };

  const update = <K extends keyof QueryFields>(
    key: K,
    value: QueryFields[K],
  ) => {
    setStaged(false);
    edit(key, value);
    scheduleApply();
  };

  const composed = composeQuery(fields, baseQuery);
  const matchedIds = activeFilter?.matchedIds ?? null;
  const count = matchedSubjectCount(nodes, matchedIds);
  const groups = exclusionGroups(nodes, matchedIds, activeFilter?.excluded ?? null);
  const pulled = pulledBackIn(matchedIds, activeFilter?.excluded ?? null);
  // The outcome describes the query the canvas is showing. Until a pause has
  // passed and the answer has come back, that is not the query in the fields,
  // and a count labelled as if it were would be the one number in the tab that
  // could be wrong.
  const resolved =
    activeFilter === null
      ? Object.keys(composed).length === 0
      : sameQuery(composed, activeFilter.query);
  const documentInput: ViewDocumentInput | null =
    view === null
      ? null
      : {
          view: baseView!,
          query: composed,
          badges,
          opened,
          editedBadges,
        };

  return (
    <section className="bottom-panel" aria-label="Canvas panels">
      <div className="bottom-panel-tabs">
        {/* Only the tabs sit in the tablist (#529): the status line and the
            collapse control are beside it, not among its children. */}
        <div className="bottom-panel-tablist" role="tablist" aria-label="Canvas panels">
          {tabs.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              id={`bottom-tab-${entry.id}`}
              className="bottom-panel-tab"
              aria-selected={open && shown === entry.id}
              aria-controls={`bottom-panel-${entry.id}`}
              onClick={() => {
                if (open && shown === entry.id) {
                  onToggleOpen();
                  return;
                }
                onSelectTab(entry.id);
              }}
            >
              {entry.label}
            </button>
          ))}
        </div>
        {/* A collapsed panel still answers the question it was opened for. */}
        {shown === "next-question" && next !== undefined ? (
          <span
            className="bottom-panel-summary bottom-panel-summary-next"
            role="status"
            title={next.materiality}
          >
            {next.question}
          </span>
        ) : (
          <span className="bottom-panel-summary" role="status">
            {count} {count === 1 ? "subject" : "subjects"}
            {groups.length === 0
              ? ""
              : ` · ${groups.reduce(
                  (total, group) => total + group.subjects.length,
                  0,
                )} excluded`}
          </span>
        )}
        <button
          type="button"
          className="bottom-panel-collapse"
          aria-expanded={open}
          aria-controls={`bottom-panel-${shown}`}
          aria-label={open ? "Collapse panel" : "Expand panel"}
          onClick={onToggleOpen}
        >
          {open ? "▾" : "▴"}
        </button>
      </div>
      {!open ? null : shown === "next-question" && next !== undefined ? (
        <div
          className="bottom-panel-body"
          id="bottom-panel-next-question"
          role="tabpanel"
          aria-labelledby="bottom-tab-next-question"
        >
          <NextQuestionTab
            next={next}
            readOnly={readOnly}
            delegateLabel={delegateLabel}
            onVerb={onNextVerb}
            onDelegate={onNextDelegate}
            onGo={onNextGo}
          />
        </div>
      ) : (
        <div
          className="bottom-panel-body"
          id={`bottom-panel-${shown}`}
          role="tabpanel"
          aria-labelledby={`bottom-tab-${shown}`}
        >
          <div className="query-tab">
            <div className="query-tab-fields">
              <QueryFacets fields={fields} onChange={update} />
              <PresentationToggles
                showLifecycle={fields.showLifecycle ?? showLifecycle}
                showEvidence={fields.showEvidence ?? showEvidence}
                showOwnership={fields.showOwnership ?? showOwnership}
                showResponsibility={fields.showResponsibility ?? showResponsibility}
                showKindLabels={fields.showKindLabels ?? showKindLabels}
                showNudges={showNudges}
                onTogglePresentation={(flag, value) => {
                  if (flag !== "showNudges") { edit(flag, value); setStaged(false); }
                  onTogglePresentation(flag, value);
                }}
              />
            </div>
            <div className="query-tab-outcome">
              <h3>Matches</h3>
              <p className="query-match-count">
                <strong>{count}</strong>{" "}
                {count === 1 ? "subject" : "subjects"} of {nodes.length}
              </p>
              {resolved ? null : (
                <p className="query-outcome-stale">
                  Describing the query on the canvas, not the edit in progress.
                </p>
              )}
              {count === 0 && matchedIds !== null ? (
                <p className="query-outcome-empty">
                  This query selects nothing.
                </p>
              ) : null}
              {pulled === 0 ? null : (
                <p className="query-outcome-note">
                  {pulled} a facet dropped {pulled === 1 ? "is" : "are"} drawn
                  anyway: <code>relationships: connected</code> takes the other
                  end of a relationship with it.
                </p>
              )}
              <h3>Excluded, and why</h3>
              {groups.length === 0 ? (
                <p className="query-outcome-note">
                  Nothing is left out of this view.
                </p>
              ) : (
                <ul className="query-exclusions">
                  {groups.map((group) => (
                    <li key={group.reason}>
                      <span className="query-exclusion-facet">
                        {group.label}
                      </span>{" "}
                      <span className="query-exclusion-count">
                        {group.subjects.length}
                      </span>
                      <ul>
                        {group.subjects
                          .slice(0, EXCLUSION_PREVIEW)
                          .map((subject) => (
                            <li key={subject.id} title={subject.id}>
                              {subject.title}
                            </li>
                          ))}
                        {group.subjects.length > EXCLUSION_PREVIEW ? (
                          <li className="query-exclusion-more">
                            and {group.subjects.length - EXCLUSION_PREVIEW} more
                          </li>
                        ) : null}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="query-tab-document">
              <h3>Document</h3>
              {documentInput === null ? (
                <p className="query-outcome-note">
                  {readOnly
                    ? "No view is active, so this query has no document. Pick one in the tree."
                    : "No view is active, so this query has no document yet. Pick one in the tree, or save this query as a new view."}
                </p>
              ) : (
                <>
                  <pre className="query-document">
                    {emitYaml(viewDocument(documentInput))}
                  </pre>
                  {readOnly ? null : (
                    <div className="query-tab-actions">
                      <button
                        type="button"
                        disabled={!documentChanged(documentInput)}
                        onClick={() => {
                          const accepted = onStage(stagedViewEdit(documentInput), base => viewDocument({
                            ...documentInput,
                            view: { ...documentInput.view, query: base.query, presentation: base.presentation,
                              title: base.presentation?.title ?? documentInput.view.title,
                              description: base.presentation?.description ?? "" },
                            query: composeQuery({ ...queryToFields(base.query), ...owned }, base.query),
                          }));
                          stagedWrite.current = undefined;
                          setStaged(accepted !== false);
                        }}
                      >
                        Stage view change
                      </button>
                      <span role="status" className="query-stage-status" ref={statusRef}>
                        {stagingNotice != null ? VIEW_DELETE_NOTICE : (staged
                          ? "Staged. It lands when the changeset is committed."
                          : "")}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
