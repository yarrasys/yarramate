import {
  VISUAL_LIMITS,
  type VisualAgentStatusPayload,
  type VisualAuthority,
  type VisualBrowserInput,
  type VisualChangesetCommitPayload,
  type VisualViewOperation,
  type VisualChoicePresentPayload,
  type VisualDiagnostic,
  type VisualHandoffSummary,
  type VisualLayoutSavePayload,
  type VisualQuestionDelegatePayload,
  type VisualLayoutSaveResultPayload,
  type VisualViewSummary,
} from "../adapters/visual/protocol-contract.js";

import {
  composeProjection,
  enumeratesSubjects,
  membershipDelta,
  sameDocument,
  withMembership,
} from "../adapters/visual/view-identity.js";
import {
  NO_PICTURE,
  stableText,
  viewsThatLeft,
  type Picture,
} from "./arrangements.js";
import type { YarramateOperation } from "../operations.js";
import type { NestingKind } from "../nesting.js";
import type {
  ProjectionDefinition,
  ProjectionExclusion,
  ProjectionQuery,
} from "../projection.js";
import type {
  VisualRenderedModel,
  VisualServerFrame,
  VisualSessionSnapshot,
  VisualTranscriptRecord,
} from "../adapters/visual/wire.js";

/**
 * Everything the browser knows about a visual session, and the only place it
 * is decided.
 *
 * The reducer is pure and total: every frame the server can send, and every
 * intent the reviewer can express, becomes one action, and nothing else in the
 * application may change what is on screen. Transcript records are plain text
 * and are rendered through React text nodes, never as markup.
 */

/** Private document edit, composed atomically against the pending version.
 * Without a pending write, base and saved are the same object. */
export type ViewEdit = (base: ProjectionDefinition, saved: ProjectionDefinition) => ProjectionDefinition;

export type ViewStagingSurface = "panel" | "save" | "rename" | "menu";

export const VIEW_DELETE_NOTICE = "This view is staged for deletion. Discard that change to edit the view. Nothing was staged.";

export const viewWriteRefused = (state: VisualAppState, path: string): boolean =>
  state.pendingChangeset.viewOperations.some(operation => operation.path === path && operation.op === "delete-view");

export const pendingViewOf = (operations: readonly VisualViewOperation[], path: string | undefined): ProjectionDefinition | undefined => {
  const pending = operations.find(operation => operation.path === path);
  return pending?.op === "write-view" ? pending.projection : undefined;
};

/**
 * Who asked for the filter that is standing.
 *
 * `view` is a named view being applied; `editor` is that view's own query
 * being edited in the canvas panel, which is still THAT view and so leaves its
 * name standing; `panel` is an ad-hoc query belonging to no view; `chat` is the
 * agent's.
 */
/**
 * `focus` is a fifth source rather than a reuse of `panel` (#407). Both
 * narrow without a named view behind them, so both fall the same side of the
 * only test anyone makes of this field — whether the view name still stands —
 * but "who asked" is the question the field answers, and a context menu is
 * not the filter panel.
 */
export type FilterSource = "view" | "editor" | "panel" | "chat" | "focus";

/** The standing filter: the query, what it matched, and who asked. */
export interface ActiveFilter {
  readonly query: ProjectionQuery;
  readonly matchedIds: readonly string[];
  /**
   * What the query dropped and why, or `null` when nobody reported it.
   *
   * A `filter-result` always carries the exclusions; a chat turn's
   * `appliedQuery` cannot - it is a schema-bound document requiring exactly
   * `query` and `matchedIds` (ADR 0090), and widening it would be a protocol
   * change to answer a question chat never asked. So `null` means unknown,
   * and the editor says nothing rather than reporting that a query dropped
   * nothing.
   */
  readonly excluded: readonly ProjectionExclusion[] | null;
  readonly source: FilterSource;
  /**
   * Whose picture this answer drew (ADR 0170): the view it belongs to and
   * whether it is that view's OWN, drawn with the view's own query and its
   * own Responsibility setting. What a layout places in a view's arrangement
   * record, and where a drop goes, is decided by this and nothing else.
   */
  readonly picture: Picture;
}

/** How long after losing the socket the server still holds this session. */
export const RECONNECT_WINDOW_MS = VISUAL_LIMITS.reconnectMs;

/** Shown the moment End is requested, and kept in the record. */
export const VISUAL_END_NOTICE = "Returning control to the main agent";

export type VisualAppLifecycle =
  "connecting" | "active" | "ending" | "disconnected" | "closed";

/**
 * The session speaks too: it is the browser, not the agent, that tells the
 * reviewer control is going back.
 */
export type VisualAppSpeaker = VisualTranscriptRecord["speaker"] | "session";

export interface VisualAppRecord extends Omit<
  VisualTranscriptRecord,
  "speaker"
> {
  readonly speaker: VisualAppSpeaker;
}

/** The part of the server snapshot that decides what the browser renders. */
export interface VisualAppSnapshot {
  readonly authority: VisualAuthority;
  readonly title: string;
  readonly description: string;
  readonly chatEnabled: boolean;
  readonly model: VisualRenderedModel;
  readonly transcript: readonly VisualTranscriptRecord[];
  readonly agentTurnOpen: boolean;
  readonly choices: VisualChoicePresentPayload | null;
  readonly styleNonce: string;
  readonly lastSequence: number;
  readonly frozen: boolean;
  readonly views: readonly VisualViewSummary[];
}

export interface VisualAppState {
  readonly lifecycle: VisualAppLifecycle;
  readonly authority: VisualAuthority;
  readonly title: string;
  readonly description: string;
  readonly chatEnabled: boolean;
  /** Last model that compiled. A failed candidate never replaces it. */
  readonly model: VisualRenderedModel | null;
  readonly styleNonce: string;
  readonly activeView: string;
  readonly transcript: readonly VisualAppRecord[];
  readonly views: readonly VisualViewSummary[];
  readonly choices: VisualChoicePresentPayload | null;
  readonly agentStatus: VisualAgentStatusPayload | null;
  readonly diagnostics: readonly VisualDiagnostic[];
  readonly handoff: VisualHandoffSummary | null;
  readonly composerEnabled: boolean;
  readonly awaitingAgent: boolean;
  /** Records this browser has written itself, so a key is never reused. */
  readonly localRecords: number;
  readonly lastSequence: number;
  readonly frozen: boolean;
  /** The last query the reviewer applied, and what it matched. `null` = unfiltered. */
  readonly activeFilter: ActiveFilter | null;
  /**
   * What the canvas was showing when a focus narrowed it, so clearing the
   * focus returns there instead of to everything (#407).
   *
   * This is one level, not a history stack. Focusing again while already
   * focused keeps the original anchor, so "back" always means "back to what I
   * was working in" rather than back one step through a trail nobody was
   * keeping. Navigating, or any other filter, is a deliberate move away and
   * drops the anchor.
   */
  readonly focusReturn: {
    readonly activeView: string;
    readonly activeFilter: ActiveFilter | null;
  } | null;
  /** Client-side substring narrowing layered on top of `activeFilter`. */
  readonly quickFilterText: string;
  readonly closedReason: string | null;
  /**
   * What the host said when it ended the session for good, or null for the
   * shell's own sentence (#545). A hosted workspace refusing a ninth window,
   * a member removed while connected, a deleted workspace: the reader sees
   * the reason, not a fixed line about an agent that is not there.
   */
  readonly closedMessage: string | null;
  /**
   * Operations staged for commit; replaces on same-field re-edit. Typed as the
   * commit payload itself, so the tray holds exactly what the wire takes and
   * `sourceDigests` cannot drift from the rows it vouches for: each row pins the
   * digest of the document it targets as it is staged, and the pin is never
   * refreshed while the row is staged - a pin that followed the newest model
   * frame would agree with disk and let the overwrite through (ADR 0093).
   */
  readonly pendingChangeset: VisualChangesetCommitPayload;
  /** Prior `pendingChangeset` values, oldest first, for ordered undo. Whole
   * snapshots rather than inverse operations: staging replaces on the same
   * `(target, field)` key, so a re-edit destroys the value an inverse
   * operation would need to restore. The pins travel inside the snapshot, so an
   * undone row is restored still vouching for what it was staged against. Local
   * only - never on the wire, never persisted, and cleared once a batch lands,
   * because a landed batch is reverted with `git revert`, not from the browser. */
  readonly undoStack: readonly VisualChangesetCommitPayload[];
  /** Values taken off `undoStack`, most recently undone last. Any fresh
   * staging, discard or clear drops it: the reviewer took a new branch. */
  readonly redoStack: readonly VisualChangesetCommitPayload[];
  /** Idle when no commit in flight; committing while waiting for apply-result. */
  readonly commitStatus: "idle" | "committing";
  /** Diagnostics from the most recent failed commit; null when idle or on success. */
  readonly commitDiagnostics: readonly VisualDiagnostic[] | null;
  /** The document list the server reported for the last successful commit -
   * never an optimistic local guess. Cleared when a fresh edit is staged. */
  readonly commitNotice: readonly string[] | null;
  /**
   * The files the last commit wrote, kept until the next model frame (#701).
   * A new view staged in the gap between a commit landing and the model frame
   * that lists its file has no pin; when that frame lists a file this session
   * just wrote, the file is ours and the view is pinned to it, rather than
   * flagged as created by someone else.
   */
  readonly landedViews: readonly string[];
  /** Transient notice from layout.save success/failure, cleared on next save. */
  readonly layoutNotice: string | null;
  /** A local staging refusal, never a commit result. */
  readonly stagingNotice: string | null;
  readonly stagingNoticeTarget: { readonly path: string; readonly surface: ViewStagingSurface } | null;
}

export type VisualAppAction =
  | { readonly type: "changeset.noticeDismissed" }
  | { readonly type: "session.loaded"; readonly snapshot: VisualAppSnapshot }
  | {
      readonly type: "model.received";
      readonly model: VisualRenderedModel;
      /** Recounted against the graph that came with them. */
      readonly views: readonly VisualViewSummary[];
    }
  | {
      readonly type: "diagnostic.received";
      readonly diagnostics: readonly VisualDiagnostic[];
    }
  | { readonly type: "chat.sent"; readonly text: string }
  | {
      readonly type: "chat.received";
      readonly id: string;
      readonly text: string;
    }
  | {
      readonly type: "status.received";
      readonly status: VisualAgentStatusPayload;
    }
  | {
      readonly type: "choice.presented";
      readonly choice: VisualChoicePresentPayload;
    }
  | { readonly type: "choice.sent"; readonly optionId: string }
  | { readonly type: "view.navigated"; readonly viewId: string }
  | {
      readonly type: "filter.applied";
      readonly query: ProjectionQuery;
      readonly matchedIds: readonly string[];
      /** `null` where the answer did not carry them, never `[]`. */
      readonly excluded: readonly ProjectionExclusion[] | null;
      readonly source: FilterSource;
      /**
       * The Responsibility setting this answer was ASKED with, which only the
       * browser knows: the answer repeats the query and not the setting
       * (ADR 0170, rule 1). Absent where the browser cannot say.
       */
      readonly showResponsibility?: boolean;
      /** Set where the answer could not be tied to a single ask (see `settleAsk`). */
      readonly tie?: AskTie;
      /**
       * The view that was open when this answer was asked for, `""` for none,
       * where the ask was a view's query or an edit of it (#670). Absent where
       * the answer is tied to no such ask.
       */
      readonly askedFor?: string;
    }
  | {
      readonly type: "filter.cleared";
      /**
       * A host asked for "All subjects" itself (#654): clear a standing focus
       * to the whole model rather than back to the view it narrowed. The
       * tree's row sends the plain action, which is the focus's one escape.
       */
      readonly toAll?: boolean;
    }
  | { readonly type: "quickFilter.changed"; readonly text: string }
  | {
      readonly type: "changeset.staged";
      readonly operation: YarramateOperation;
    }
  /**
   * One edit to a list field, stated whole (#697, #698): what the field's pending
   * operations now come to, replacing whatever was staged for that field. One
   * undo step, however many operations it carries, and none at all when the
   * list is back to what the model holds.
   */
  | {
      readonly type: "changeset.listStaged";
      readonly scope: ListEditScope;
      readonly operations: readonly YarramateOperation[];
    }
  | {
      readonly type: "changeset.viewStaged";
      readonly operation: VisualViewOperation;
      readonly edit?: ViewEdit;
      readonly surface?: ViewStagingSurface;
    }
  /**
   * One subject into or out of one view's own membership list.
   *
   * Not a `write-view` composed by the caller, because a second membership
   * edit has to be composed on top of the first: rows replace by path, so a
   * caller that composed from the SAVED document would silently drop the
   * subject it staged a moment ago. The reducer holds both the saved views and
   * the pending rows, so composing here is the only place it cannot be
   * forgotten.
   */
  | {
      readonly type: "changeset.viewMembership";
      readonly viewId: string;
      readonly subjectId: string;
      readonly membership: "add" | "remove";
    }
  | { readonly type: "changeset.discarded"; readonly index: number }
  | { readonly type: "changeset.cleared" }
  | { readonly type: "changeset.undone" }
  | { readonly type: "changeset.redone" }
  | { readonly type: "changeset.commit.sent" }
  | {
      readonly type: "changeset.committed";
      readonly documents: readonly string[];
    }
  | {
      readonly type: "apply.failed";
      readonly diagnostics: readonly VisualDiagnostic[];
    }
  | {
      readonly type: "layout.saved";
      readonly result: VisualLayoutSaveResultPayload;
    }
  | {
      readonly type: "handoff.received";
      readonly id: string;
      readonly handoff: VisualHandoffSummary;
    }
  | { readonly type: "event.acknowledged"; readonly sequence: number }
  | {
      readonly type: "input.refused";
      /** Which input the server refused, when the frame was named enough to
       * say. Absent only for a frame that parsed as no known input at all. */
      readonly refused?: VisualBrowserInput["type"];
      readonly diagnostics: readonly VisualDiagnostic[];
      readonly frozen: boolean;
    }
  | { readonly type: "end.requested" }
  | { readonly type: "connection.lost" }
  | {
      readonly type: "session.closed";
      readonly reason: string;
      /** The host's own sentence, when the closing frame carried one (#545). */
      readonly message?: string;
    };

/**
 * A changeset with nothing in it. Named rather than repeated, because the day
 * the payload grows a third list is the day three literals silently disagree.
 */
export const EMPTY_CHANGESET: VisualChangesetCommitPayload = {
  operations: [],
  viewOperations: [],
  sourceDigests: {},
};

/**
 * Whether a changeset would land anything. Both lists count: a changeset
 * holding only a staged view is not an empty one, and every control that reads
 * "is there anything to commit" has to agree about that.
 */
export const changesetIsEmpty = (
  changeset: VisualChangesetCommitPayload,
): boolean =>
  changeset.operations.length === 0 && changeset.viewOperations.length === 0;

export const initialVisualAppState: VisualAppState = {
  lifecycle: "connecting",
  authority: "canonical",
  title: "",
  description: "",
  chatEnabled: false,
  model: null,
  styleNonce: "",
  activeView: "",
  transcript: [],
  views: [],
  choices: null,
  agentStatus: null,
  diagnostics: [],
  handoff: null,
  composerEnabled: false,
  awaitingAgent: false,
  localRecords: 0,
  lastSequence: 0,
  frozen: false,
  activeFilter: null,
  focusReturn: null,
  quickFilterText: "",
  closedReason: null,
  closedMessage: null,
  pendingChangeset: EMPTY_CHANGESET,
  undoStack: [],
  redoStack: [],
  commitStatus: "idle",
  commitDiagnostics: null,
  commitNotice: null,
  landedViews: [],
  layoutNotice: null,
  stagingNotice: null,
  stagingNoticeTarget: null,
};

export const visualAppSnapshotFrom = (
  snapshot: VisualSessionSnapshot,
): VisualAppSnapshot => ({
  authority: snapshot.authority,
  title: snapshot.title,
  description: snapshot.description,
  chatEnabled: snapshot.chatEnabled,
  model: snapshot.model,
  transcript: snapshot.transcript,
  agentTurnOpen: snapshot.agentTurnOpen,
  choices: snapshot.pendingChoice,
  styleNonce: snapshot.styleNonce,
  lastSequence: snapshot.lastSequence,
  frozen: snapshot.frozen,
  views: snapshot.views,
});

/**
 * A dropped socket is recoverable only while the server still holds the
 * session. Past the grace it has already recovered the handoff, so retrying
 * would only spend the reviewer's attention on a session that no longer exists.
 */
export const canReconnect = (lostAt: number, now: number): boolean =>
  now - lostAt < RECONNECT_WINDOW_MS;

/**
 * A record this browser wrote itself, keyed by a counter rather than by
 * position: a restored conversation changes the position of everything, and a
 * key that moves is a key that can collide.
 */
const localRecord = (
  state: VisualAppState,
  speaker: VisualAppSpeaker,
  text: string,
): VisualAppRecord => ({
  id: `local-${state.localRecords}`,
  speaker,
  text,
});

/**
 * The record appended, unless the conversation already holds it. A reconnect
 * can restore a record and then replay the frame that produced it; both name it
 * by the same identifier, and it was said once.
 */
const withRecord = (
  state: VisualAppState,
  record: VisualAppRecord,
): readonly VisualAppRecord[] =>
  state.transcript.some((existing) => existing.id === record.id)
    ? state.transcript
    : [...state.transcript, record];

/** The view the reviewer keeps, or the one the new model opens on. */
const viewWithin = (model: VisualRenderedModel): string => model.initialView;

/**
 * The turn is over. The composer reopens, and the status the agent reported
 * while it worked is dropped: nobody may be told the agent is still thinking
 * about a question it has answered.
 */
const turnAnswered = { awaitingAgent: false, agentStatus: null } as const;

/** Derive a unique key for an operation target (address + changed field names).
 * Operations targeting the same subject and field should replace rather than queue.
 * Concepts and relationships are addressed by `id`; an overlay observation has
 * none and is addressed by the pair (target, key) that `apply` matches on.
 */
const changesetTargetKey = (op: YarramateOperation): string => {
  const changedFields = (payload: object, address: readonly string[]) =>
    Object.keys(payload)
      .filter((k) => !address.includes(k))
      .sort()
      .join(":");
  // What an operation retracts is part of what it says (#697): a removal in one
  // field must not replace a removal in another.
  const removedFields = (operation: YarramateOperation) =>
    "remove" in operation &&
    operation.remove !== undefined &&
    operation.remove.length > 0
      ? `:remove=${[...operation.remove].sort().join(":")}`
      : "";
  if ("concept" in op) {
    const concept = op.concept;
    return `${op.op}:${op.document}:concept:${concept.id}:${changedFields(concept, ["id"])}${removedFields(op)}`;
  }
  if ("relationship" in op) {
    const relationship = op.relationship;
    return `${op.op}:${op.document}:relationship:${relationship.id}:${changedFields(relationship, ["id"])}${removedFields(op)}`;
  }
  const observation = op.observation;
  const address = `${observation.subject ?? observation.claim}:${observation.key ?? ""}`;
  return `${op.op}:${op.document}:observation:${address}:${changedFields(
    observation,
    ["subject", "claim", "key"],
  )}${removedFields(op)}`;
};

/**
 * The list field one edit is about (#697): the document and the subject it
 * names, and the field. A list edit stages a retraction of the field and, unless
 * the list is now empty, the list written again, so everything pending for the
 * field is replaced together and not one operation at a time.
 */
export interface ListEditScope {
  readonly document: string;
  readonly kind: "concept" | "relationship";
  readonly id: string;
  readonly field: string;
}

/** What one update operation changes, as the lists of fields it sets and retracts. */
const touched = (
  operation: YarramateOperation,
):
  | {
      readonly kind: "concept" | "relationship";
      readonly id: string;
      readonly set: readonly string[];
      readonly lists: readonly string[];
      readonly removed: readonly string[];
    }
  | undefined => {
  const kind =
    operation.op === "update-concept"
      ? "concept"
      : operation.op === "update-relationship"
        ? "relationship"
        : undefined;
  if (kind === undefined) return undefined;
  const payload = (
    "concept" in operation ? operation.concept : (operation as { relationship: object }).relationship
  ) as { readonly id: string } & Record<string, unknown>;
  const set = Object.keys(payload).filter((key) => key !== "id");
  return {
    kind,
    id: payload.id,
    set,
    lists: set.filter((key) => Array.isArray(payload[key])),
    removed: "remove" in operation ? [...(operation.remove ?? [])] : [],
  };
};

/** Whether an operation is about this one field and nothing else. */
const isEditOf = (operation: YarramateOperation, scope: ListEditScope): boolean => {
  const about = touched(operation);
  if (
    about === undefined ||
    operation.document !== scope.document ||
    about.kind !== scope.kind ||
    about.id !== scope.id
  ) {
    return false;
  }
  const sets = about.set.length === 1 && about.set[0] === scope.field && about.removed.length === 0;
  const retracts =
    about.set.length === 0 && about.removed.length === 1 && about.removed[0] === scope.field;
  return sets || retracts;
};

/**
 * The staged operations a list edit leaves where they are (#697, #703): every
 * one that is not an edit of exactly this field. A reviewer's earlier edit of
 * the field is replaced by the new one, but an operation that says more (an
 * agent's proposal setting the list beside another field) stays whole, in its
 * place, and is the reviewer's to discard as its own row.
 *
 * The one rule, for the two that need it: the reducer drops what this does not
 * return, and the form states its edit against the list the model holds with
 * exactly these operations applied (the BASE), so the new edit is the
 * difference from what will still be staged when it lands and restates nothing
 * a kept operation already says.
 */
export const operationsKeptForListEdit = (
  operations: readonly YarramateOperation[],
  scope: ListEditScope,
): readonly YarramateOperation[] => operations.filter((op) => !isEditOf(op, scope));

/**
 * The staged operations as the rows the tray shows (#697, #698): indexes into
 * the list, one group per row. A list edit that rewrote a field is staged as its
 * retraction followed by the list written again, which is one edit to the
 * reviewer, so those two adjacent operations are one row, discarded and counted
 * together. Everything else is a row of its own. The list itself, and the
 * operations a commit carries, are untouched.
 */
export const operationGroups = (
  operations: readonly YarramateOperation[],
): readonly (readonly number[])[] => {
  const groups: number[][] = [];
  for (let index = 0; index < operations.length; index += 1) {
    const here = touched(operations[index]!);
    const next = operations[index + 1];
    const there = next === undefined ? undefined : touched(next);
    if (
      here !== undefined &&
      there !== undefined &&
      operations[index]!.document === next!.document &&
      here.kind === there.kind &&
      here.id === there.id &&
      here.set.length === 0 &&
      here.removed.length === 1 &&
      there.removed.length === 0 &&
      there.set.length === 1 &&
      there.set[0] === here.removed[0] &&
      there.lists.length === 1
    ) {
      groups.push([index, index + 1]);
      index += 1;
    } else {
      groups.push([index]);
    }
  }
  return groups;
};

/**
 * The digests a staged set vouches for: one per document its rows target, taken
 * from the model the row was staged against.
 *
 * An existing pin is kept rather than re-read, which is the whole point. A pin
 * refreshed from a newer model frame would match the file on disk and let a
 * same-field overwrite of a write the reviewer never saw land silently — the pin
 * has to keep saying what was on screen when the row was written (ADR 0093).
 * Documents no longer targeted drop out, so discarding the last row that named a
 * document stops vouching for it and cannot refuse a later commit on its behalf.
 */
const pinnedDigests = (
  operations: readonly YarramateOperation[],
  viewOperations: readonly VisualViewOperation[],
  previous: Readonly<Record<string, string>>,
  model: VisualRenderedModel | null,
  stagedViews: ReadonlySet<string> = new Set(),
): Readonly<Record<string, string>> => {
  const pins: Record<string, string> = {};
  const pin = (path: string, held: string | undefined): void => {
    if (pins[path] !== undefined) return;
    const pinned = previous[path] ?? held;
    // A document the model does not name is one the commit will create: there is
    // no prior value to be stale against, so it is left unpinned rather than
    // pinned to a digest nobody minted.
    if (pinned !== undefined) pins[path] = pinned;
  };
  for (const operation of operations) {
    pin(operation.document, model?.sourceDigests[operation.document]);
  }
  // A view pins against the projection digests, which are published as their
  // own map: `sourceDigests` means what the graph was compiled from, and a
  // projection is not part of that (ADR 0103).
  //
  // A view that was already staged with no pin was staged as NEW, and stays
  // that way (#701): a later restage that read the model again would pin it to
  // a file another writer created since, and the editor would then carry that
  // file's digest as if the reviewer had seen it.
  for (const operation of viewOperations) {
    if (stagedViews.has(operation.path) && previous[operation.path] === undefined) continue;
    pin(operation.path, model?.projectionDigests[operation.path]);
  }
  return pins;
};

/**
 * The staged new views that have met a file (#701): a `write-view` with no pin
 * (it was staged as NEW, because the model did not list the path) whose path
 * the model lists now. Someone else created that file after the view was
 * staged, and a commit would write over it with nothing to compare against.
 * The editor holds the whole batch back while any is staged; the host's own
 * refusal (`YMVS312`) stays as the backstop for a batch another client built.
 */
export const viewsCreatedElsewhere = (
  changeset: VisualChangesetCommitPayload,
  model: VisualRenderedModel | null,
): readonly string[] =>
  model === null
    ? []
    : changeset.viewOperations.flatMap((operation) =>
        operation.op === "write-view" &&
        changeset.sourceDigests[operation.path] === undefined &&
        model.projectionDigests[operation.path] !== undefined
          ? [operation.path]
          : [],
      );

/**
 * What pressing Commit does (#701): nothing for an empty changeset, a refusal
 * with a local diagnostic while a new view has met a file another writer
 * created, and otherwise the commit is sent.
 */
export type CommitDecision =
  | { readonly kind: "empty" }
  | { readonly kind: "held"; readonly diagnostics: readonly VisualDiagnostic[] }
  | { readonly kind: "send" };

export const commitDecision = (state: VisualAppState): CommitDecision => {
  // Empty means BOTH lists: guarding on the model's alone made a changeset
  // holding only a staged view silently do nothing.
  if (changesetIsEmpty(state.pendingChangeset)) return { kind: "empty" };
  const elsewhere = viewsCreatedElsewhere(state.pendingChangeset, state.model);
  return elsewhere.length > 0
    ? { kind: "held", diagnostics: createdElsewhereDiagnostics(elsewhere) }
    : { kind: "send" };
};

/** What the editor says when it holds a commit back for a view created
 * elsewhere (#701): the host's own code and wording, but nothing was sent. */
export const createdElsewhereDiagnostics = (
  paths: readonly string[],
): readonly VisualDiagnostic[] =>
  paths.map((path) => ({
    severity: "error",
    code: "YMVS312",
    message: `View "${path}" was created elsewhere after this view was staged. Nothing was sent. Discard the staged change, then make it again if you still want it.`,
    path: "",
    pointer: "",
    line: 0,
    column: 0,
  }));

/**
 * A changeset with one of its lists replaced and its pins recomputed.
 *
 * Every path that stages, discards or clears goes through here, so `sourceDigests`
 * cannot drift from the rows it vouches for - which is the invariant the whole
 * pin mechanism rests on, and one that three separate object literals would
 * lose the first time a fourth was added.
 */
const restage = (
  changeset: VisualChangesetCommitPayload,
  model: VisualRenderedModel | null,
  next: {
    readonly operations?: readonly YarramateOperation[];
    readonly viewOperations?: readonly VisualViewOperation[];
  },
): VisualChangesetCommitPayload => {
  const operations = next.operations ?? changeset.operations;
  const viewOperations = next.viewOperations ?? changeset.viewOperations;
  return {
    operations,
    viewOperations,
    sourceDigests: pinnedDigests(
      operations,
      viewOperations,
      changeset.sourceDigests,
      model,
      new Set(changeset.viewOperations.map(({ path }) => path)),
    ),
  };
};

const transition = (
  state: VisualAppState,
  action: VisualAppAction,
): VisualAppState => {
  switch (action.type) {
    case "session.loaded":
      return {
        ...state,
        ...action.snapshot,
        // A reconnect re-sends the snapshot, and it reports what the session
        // holds — never that a session the reviewer already ended is open.
        lifecycle: state.lifecycle === "ending" ? "ending" : "active",
        activeView: viewWithin(action.snapshot.model),
        // The session owns what was said; this browser owns only what it told
        // the reviewer itself, so a reload restores the record and keeps its
        // own notices.
        transcript: [
          ...action.snapshot.transcript,
          ...state.transcript.filter((record) => record.speaker === "session"),
        ],
        // The session knows whether the turn is still open; a browser that was
        // away while the agent answered must not stay locked out, and one that
        // reconnects mid-turn must not be told the agent is idle.
        awaitingAgent: action.snapshot.agentTurnOpen,
        agentStatus: action.snapshot.agentTurnOpen ? state.agentStatus : null,
        lastSequence: Math.max(
          state.lastSequence,
          action.snapshot.lastSequence,
        ),
      };
    case "model.received": {
      // Mid-session model frames replace the compilation; preserve the
      // reviewer's current view, filter, and search state across edits. The
      // view list is replaced rather than preserved: it is the same list,
      // recounted against the graph arriving with it.
      //
      // One thing is not preserved: a view that is no longer in the list
      // (#668). Its file was deleted, or a refresh found it gone, or the
      // reviewer's own commit removed it. Keeping it open would leave its
      // picture on screen with no view behind it and no row highlighted, so
      // the editor falls back to "All subjects" and drops that picture. A
      // focus that came from it comes back to "All subjects" too. Staged
      // work, the changeset and every other view's state are not touched.
      const listed = (id: string): boolean =>
        id === "" || action.views.some((view) => view.id === id);
      const viewGone = !listed(state.activeView);
      // A notice that names a view which has just left is about something
      // that no longer exists (a refused save for it, say), so it goes.
      const left = viewsThatLeft(
        new Set(state.views.map(({ id }) => id)),
        action.views.map(({ id }) => id),
      ).left;
      const noticeGone =
        state.layoutNotice !== null &&
        left.some((id) => state.layoutNotice!.includes(`"${id}"`));
      const returnGone =
        state.focusReturn !== null && !listed(state.focusReturn.activeView);
      // A new view staged between our own commit landing and the frame that
      // lists its file is pinned to that file (#701): it is the file we wrote.
      // Anything else a frame lists that a staged new view has no pin for is
      // a file another writer created, and stays unpinned to be flagged.
      const ours = state.pendingChangeset.viewOperations.filter(
        (operation) =>
          operation.op === "write-view" &&
          state.pendingChangeset.sourceDigests[operation.path] === undefined &&
          state.landedViews.includes(operation.path) &&
          action.model.projectionDigests[operation.path] !== undefined,
      );
      return {
        ...state,
        model: action.model,
        views: action.views,
        diagnostics: [],
        landedViews: [],
        ...(ours.length === 0
          ? {}
          : {
              pendingChangeset: {
                ...state.pendingChangeset,
                sourceDigests: {
                  ...state.pendingChangeset.sourceDigests,
                  ...Object.fromEntries(
                    ours.map(({ path }) => [
                      path,
                      action.model.projectionDigests[path]!,
                    ]),
                  ),
                },
              },
            }),
        ...(noticeGone ? { layoutNotice: null } : {}),
        ...(viewGone
          ? {
              activeView: "",
              activeFilter: ownsPicture(state.activeFilter)
                ? null
                : state.activeFilter,
            }
          : {}),
        ...(returnGone
          ? { focusReturn: { activeView: "", activeFilter: null } }
          : {}),
      };
    }
    case "diagnostic.received":
      // The candidate that failed is gone; what is on screen still compiled.
      // One failure has as many reasons as it has, and the reviewer reads all
      // of them: keeping only the last would hide the one they need.
      return {
        ...state,
        diagnostics: action.diagnostics,
        ...turnAnswered,
      };
    case "chat.sent":
      return {
        ...state,
        transcript: withRecord(
          state,
          localRecord(state, "reviewer", action.text),
        ),
        localRecords: state.localRecords + 1,
        choices: null,
        awaitingAgent: true,
      };
    case "chat.received":
      return {
        ...state,
        transcript: withRecord(state, {
          id: action.id,
          speaker: "agent",
          text: action.text,
        }),
        ...turnAnswered,
      };
    case "status.received":
      return { ...state, agentStatus: action.status };
    case "choice.presented":
      return { ...state, choices: action.choice, ...turnAnswered };
    case "choice.sent": {
      const chosen = state.choices?.options.find(
        (option) => option.id === action.optionId,
      );
      if (chosen === undefined) return state;
      return {
        ...state,
        transcript: withRecord(
          state,
          localRecord(state, "reviewer", chosen.label),
        ),
        localRecords: state.localRecords + 1,
        choices: null,
        awaitingAgent: true,
      };
    }
    case "view.navigated":
      // Drill-down is local: the reviewer never waits for the agent to redraw.
      // Choosing a view is a deliberate move away from a focus, so the
      // come-back-to anchor goes with it rather than surviving to strand the
      // reviewer somewhere they did not leave.
      return state.activeView === action.viewId
        ? state
        : { ...state, activeView: action.viewId, focusReturn: null };
    case "handoff.received":
      return {
        ...state,
        handoff: action.handoff,
        transcript: withRecord(state, {
          id: action.id,
          speaker: "agent",
          text: action.handoff.summary,
        }),
        ...turnAnswered,
      };
    case "event.acknowledged":
      return {
        ...state,
        lastSequence: Math.max(state.lastSequence, action.sequence),
      };
    case "input.refused": {
      // A refused frame produces no result of its own, so whatever control was
      // disabled while it was in flight has to be retired here or it stays
      // dead for the rest of the session. The frame names which input died;
      // a frame that parsed as no known input names nothing, and every control
      // is retired rather than guessing which one to leave hanging.
      const died = (type: VisualBrowserInput["type"]) =>
        action.refused === undefined || action.refused === type;
      return {
        ...state,
        diagnostics: action.diagnostics,
        frozen: state.frozen || action.frozen,
        // The refusal is the commit's answer, and it points at the rows it
        // refused, so the tray shows it where the reviewer is already looking.
        ...(died("changeset.commit")
          ? {
              commitStatus: "idle" as const,
              commitDiagnostics: action.diagnostics,
            }
          : {}),
        ...(died("chat.message") || died("choice.selected")
          ? turnAnswered
          : {}),
      };
    }
    case "end.requested":
      return {
        ...state,
        lifecycle: "ending",
        choices: null,
        transcript: withRecord(
          state,
          localRecord(state, "session", VISUAL_END_NOTICE),
        ),
        localRecords: state.localRecords + 1,
      };
    case "connection.lost":
      return { ...state, lifecycle: "disconnected" };
    case "session.closed":
      return {
        ...state,
        lifecycle: "closed",
        closedReason: action.reason,
        closedMessage: action.message ?? null,
      };
    case "filter.applied":
      // An answer for a view that is not the open one is not drawn (#670).
      if (answersAViewLeft(state, action)) return state;
      return {
        ...state,
        // Entering focus from anywhere else records where to come back to.
        // Focusing again from inside a focus keeps the first anchor, and any
        // other filter is a move away that drops it.
        focusReturn:
          action.source === "focus"
            ? state.activeFilter?.source === "focus"
              ? state.focusReturn
              : { activeView: state.activeView, activeFilter: state.activeFilter }
            : null,
        activeFilter: {
          query: action.query,
          matchedIds: action.matchedIds,
          excluded: action.excluded,
          source: action.source,
          picture: pictureOf(state, action),
        },
        // Only a view's own query leaves its name standing. A filter from the
        // panel or from chat draws something the named view does not describe,
        // so the tree stops claiming it rather than naming what is not shown.
        //
        // An `editor` filter is that view's query being edited, which is still
        // the same view: forgetting its name mid-edit would take away the very
        // document the edit is going to be staged against.
        activeView:
          action.source === "view" || action.source === "editor"
            ? state.activeView
            : "",
      };
    case "filter.cleared":
      // A focus is cleared back to what it narrowed (#407): returning to
      // everything would throw away the view the reviewer was working in,
      // which is the context the focus was a detour from. Still ONE escape,
      // as the request asked - the same item, restoring rather than resetting.
      if (state.focusReturn !== null && action.toAll !== true) {
        return {
          ...state,
          activeFilter: state.focusReturn.activeFilter,
          activeView: state.focusReturn.activeView,
          focusReturn: null,
        };
      }
      // Otherwise unchanged: clearing any other filter leaves whatever named
      // view was active - the reviewer is back on the unfiltered "All" view,
      // not a stale one.
      return { ...state, activeFilter: null, activeView: "", focusReturn: null };
    case "quickFilter.changed":
      return state.quickFilterText === action.text
        ? state
        : { ...state, quickFilterText: action.text };
    case "changeset.staged": {
      // Replacing: if an operation targets the same subject and field, remove the old one.
      const key = changesetTargetKey(action.operation);
      const filtered = state.pendingChangeset.operations.filter(
        (op) => changesetTargetKey(op) !== key,
      );
      const operations = [...filtered, action.operation];
      return {
        ...state,
        pendingChangeset: restage(state.pendingChangeset, state.model, {
          operations,
        }),
        undoStack: [...state.undoStack, state.pendingChangeset],
        redoStack: [],
        commitDiagnostics: null,
        // A fresh edit makes the last commit's receipt stale, not wrong: drop it.
        commitNotice: null,
        stagingNotice: null,
      };
    }
    case "changeset.listStaged": {
      const pending = state.pendingChangeset.operations;
      // What is staged about the field, and only that, comes out. An operation
      // that says more stays whole and in place (see `operationsKeptForListEdit`).
      const kept = operationsKeptForListEdit(pending, action.scope);
      // Said again, word for word: a form that commits on blur says it every
      // time a half-filled row loses focus, and an answer that changes
      // nothing must not hand the form a new value to redraw itself from. That
      // is also the answer for a field with nothing staged and nothing said,
      // which is not a step to undo.
      const already = pending.filter((op) => isEditOf(op, action.scope));
      if (
        already.length === action.operations.length &&
        already.every(
          (op, at) => JSON.stringify(op) === JSON.stringify(action.operations[at]),
        )
      ) {
        return state;
      }
      return {
        ...state,
        pendingChangeset: restage(state.pendingChangeset, state.model, {
          operations: [...kept, ...action.operations],
        }),
        undoStack: [...state.undoStack, state.pendingChangeset],
        redoStack: [],
        commitDiagnostics: null,
        commitNotice: null,
        stagingNotice: null,
      };
    }
    case "changeset.noticeDismissed":
      return { ...state, stagingNotice: null };
    case "changeset.viewStaged": {
      // One row per document, built from the last staged version (#736).
      // A confirmed delete can replace a write; an edit cannot cancel a delete.
      if (action.operation.op === "write-view" && viewWriteRefused(state, action.operation.path))
        return { ...state, stagingNotice: VIEW_DELETE_NOTICE, stagingNoticeTarget: { path: action.operation.path, surface: action.surface ?? "panel" } };
      let operation = action.operation;
      if (operation.op === "write-view" && action.edit !== undefined) {
        const view = state.views.find(view => view.path === operation.path);
        const saved = view === undefined ? operation.projection : composeProjection({
          id: view.id, title: view.title, description: view.description,
          query: view.query, presentation: view.presentation,
        });
        const pending = state.pendingChangeset.viewOperations.find(row => row.path === operation.path);
        operation = { ...operation, projection: action.edit(pending?.op === "write-view" ? pending.projection : saved, saved) };
      }
      const filtered = state.pendingChangeset.viewOperations.filter(
        (operation) => operation.path !== action.operation.path,
      );
      return {
        ...state,
        pendingChangeset: restage(state.pendingChangeset, state.model, {
          viewOperations: [...filtered, operation],
        }),
        undoStack: [...state.undoStack, state.pendingChangeset],
        redoStack: [],
        commitDiagnostics: null,
        commitNotice: null,
        stagingNotice: null,
      };
    }
    case "changeset.viewMembership": {
      const view = state.views.find(({ id }) => id === action.viewId);
      if (view === undefined) return state;
      // On top of what is already staged for this document, or on the saved
      // document when nothing is.
      const pending = state.pendingChangeset.viewOperations.find(
        (operation) => operation.path === view.path,
      );
      if (pending?.op === "delete-view") return { ...state, stagingNotice: VIEW_DELETE_NOTICE, stagingNoticeTarget: { path: view.path, surface: "menu" } };
      const saved = composeProjection({
        id: view.id,
        title: view.title,
        description: view.description,
        query: view.query,
        presentation: view.presentation,
      });
      const base = pending?.op === "write-view" ? pending.projection : saved;
      const amended = withMembership(base, action.subjectId, action.membership);
      // The document already states this seed or exclusion intent.
      if (amended === null) return state;
      const others = state.pendingChangeset.viewOperations.filter(
        (operation) => operation.path !== view.path,
      );
      // Back to what the workspace already holds: the row goes rather than
      // staging a write that changes nothing. The WHOLE document is compared,
      // not just the list, so a membership edit undone by hand leaves a rename
      // staged beneath it standing.
      const undone = sameDocument(amended, saved);
      return {
        ...state,
        pendingChangeset: restage(state.pendingChangeset, state.model, {
          viewOperations: undone
            ? others
            : [
                ...others,
                { op: "write-view", path: view.path, projection: amended },
              ],
        }),
        undoStack: [...state.undoStack, state.pendingChangeset],
        redoStack: [],
        commitDiagnostics: null,
        commitNotice: null,
        stagingNotice: null,
      };
    }
    case "changeset.discarded": {
      // The tray shows one list, so the reviewer discards by one index. Which
      // of the two underlying lists that row came from is arithmetic, done
      // where the ordering is defined rather than guessed at by the caller.
      const { index } = action;
      // A list edit is one row though it is two operations (#698): the row's
      // indexes are taken together, or Discard would leave half of it to commit.
      const groups = operationGroups(state.pendingChangeset.operations);
      const rows = groups.length;
      const total = rows + state.pendingChangeset.viewOperations.length;
      if (index < 0 || index >= total) return state;
      const next =
        index < rows
          ? {
              operations: state.pendingChangeset.operations.filter(
                (_, i) => !groups[index]!.includes(i),
              ),
            }
          : {
              viewOperations: state.pendingChangeset.viewOperations.filter(
                (_, i) => i !== index - rows,
              ),
            };
      return {
        ...state,
        pendingChangeset: restage(state.pendingChangeset, state.model, next),
        stagingNotice: null,
        undoStack: [...state.undoStack, state.pendingChangeset],
        redoStack: [],
        // Diagnostics point at rows by index, so a shorter list mis-attributes them.
        commitDiagnostics: null,
      };
    }
    case "changeset.cleared": {
      // Clearing an already-empty changeset must not stack an undo step that
      // would restore the same empty list - and "empty" means both lists, or
      // clearing a changeset holding only a staged view would be unundoable.
      const empty = changesetIsEmpty(state.pendingChangeset);
      return {
        ...state,
        pendingChangeset: EMPTY_CHANGESET,
        stagingNotice: null,
        undoStack: empty
          ? state.undoStack
          : [...state.undoStack, state.pendingChangeset],
        redoStack: empty ? state.redoStack : [],
        commitDiagnostics: null,
      };
    }
    case "changeset.undone": {
      const restored = state.undoStack.at(-1);
      if (restored === undefined) {
        return state;
      }
      return {
        ...state,
        pendingChangeset: restored,
        stagingNotice: null,
        undoStack: state.undoStack.slice(0, -1),
        redoStack: [...state.redoStack, state.pendingChangeset],
        commitDiagnostics: null,
      };
    }
    case "changeset.redone": {
      const restored = state.redoStack.at(-1);
      if (restored === undefined) {
        return state;
      }
      return {
        ...state,
        pendingChangeset: restored,
        stagingNotice: null,
        redoStack: state.redoStack.slice(0, -1),
        undoStack: [...state.undoStack, state.pendingChangeset],
        commitDiagnostics: null,
      };
    }
    case "changeset.commit.sent":
      // The button locks the moment the frame leaves, so one changeset cannot be
      // committed twice while the runtime is still validating the first attempt.
      return { ...state, commitStatus: "committing", commitDiagnostics: null };
    case "changeset.committed":
      // A landed batch is reverted with `git revert`, never resurrected here.
      return {
        ...state,
        pendingChangeset: EMPTY_CHANGESET,
        undoStack: [],
        redoStack: [],
        commitStatus: "idle",
        commitDiagnostics: null,
        commitNotice: action.documents,
        stagingNotice: null,
        landedViews: action.documents,
      };
    case "apply.failed":
      return {
        ...state,
        commitStatus: "idle",
        commitDiagnostics: action.diagnostics,
      };
    case "layout.saved": {
      const notice = action.result.ok ? "Layout saved" : action.result.message;
      return {
        ...state,
        layoutNotice: notice,
      };
    }
  }
};

/**
 * Whether the reviewer may type. Derived rather than assigned, so no transition
 * can leave a live session with dead controls or a closed one with live ones.
 */
const composerOpen = (state: VisualAppState): boolean =>
  state.lifecycle === "active" &&
  state.chatEnabled &&
  !state.frozen &&
  !state.awaitingAgent;

export function visualAppReducer(
  state: VisualAppState,
  action: VisualAppAction,
): VisualAppState {
  // A closed session is the end of the record: the server has already recovered
  // the handoff, so nothing that arrives afterwards may change what it says.
  if (state.lifecycle === "closed") return state;
  const next = transition(state, action);
  if (next === state) return state;
  return { ...next, composerEnabled: composerOpen(next),
    stagingNotice: next.activeView === state.activeView ? next.stagingNotice : null,
    stagingNoticeTarget: next.stagingNotice === null || next.activeView !== state.activeView ? null : next.stagingNoticeTarget };
}

/** Everything the reviewer can ask the session to do. */
export type VisualAppIntent =
  | { readonly kind: "chat"; readonly text: string }
  | {
      readonly kind: "choice";
      readonly choiceId: string;
      readonly optionId: string;
    }
  | { readonly kind: "navigate"; readonly viewId: string }
  | { readonly kind: "end" }
  | {
      readonly kind: "filter";
      readonly query: ProjectionQuery;
      readonly nesting?: readonly NestingKind[];
      readonly showResponsibility?: boolean;
    }
  | { readonly kind: "commit-changeset" }
  | { readonly kind: "save-layout"; readonly payload: VisualLayoutSavePayload }
  | { readonly kind: "delegate"; readonly payload: VisualQuestionDelegatePayload };

/**
 * One intent as the frame the server admits. Every frame carries the sequence
 * this browser last saw acknowledged, so a session that reconnected mid-turn
 * cannot slip a frame in behind a journal it never read.
 */
export const visualBrowserInputFor = (
  intent: VisualAppIntent,
  state: VisualAppState,
): VisualBrowserInput => {
  const lastAcknowledgedSequence = state.lastSequence;
  switch (intent.kind) {
    case "chat":
      return {
        type: "chat.message",
        lastAcknowledgedSequence,
        payload: { text: intent.text },
      };
    case "choice":
      return {
        type: "choice.selected",
        lastAcknowledgedSequence,
        payload: { choiceId: intent.choiceId, optionId: intent.optionId },
      };
    case "navigate":
      return {
        type: "view.navigate",
        lastAcknowledgedSequence,
        // Drill-down is the reviewer reading, not a question: the agent is told
        // where they went without being asked to answer for it.
        payload: { viewId: intent.viewId, requiresAttention: false },
      };
    case "end":
      return {
        type: "session.end",
        lastAcknowledgedSequence,
        payload: { reason: "user-ended" },
      };
    case "delegate":
      return {
        type: "question.delegate",
        lastAcknowledgedSequence,
        payload: intent.payload,
      };
    case "filter":
      return {
        type: "filter.query",
        lastAcknowledgedSequence,
        payload: {
          query: intent.query,
          ...(intent.nesting === undefined ? {} : { nesting: intent.nesting }),
          ...(intent.showResponsibility === undefined
            ? {}
            : { showResponsibility: intent.showResponsibility }),
        },
      };
    case "commit-changeset":
      return {
        type: "changeset.commit",
        lastAcknowledgedSequence,
        // The staged set is the payload: the rows and the digests they were
        // staged against travel together or the check they exist for is a lie.
        payload: state.pendingChangeset,
      };
    case "save-layout":
      return {
        type: "layout.save",
        lastAcknowledgedSequence,
        payload: intent.payload,
      };
  }
};

/**
 * The filter to ask again once a frame has been applied, or `null`.
 *
 * A filter is resolved against the model the server held when it was asked,
 * and a landed commit replaces that model. Nothing re-asks on its own, so
 * `matchedIds` goes on describing the graph as it was: a subject the reviewer
 * just created is not in it, and the canvas hides every element the matched
 * set does not name. The commit reports success and the diagram does not
 * change. That needs no unusual view and no stale projection - only a filter
 * that was resolved once, which is every view a session opens on.
 *
 * This is a consequence of a frame arriving rather than of a render, which is
 * why it lives here beside `visualAppActionsForFrame` and not in an effect:
 * the same `model` frame that invalidates the matched set is the thing that
 * has to ask for a new one.
 *
 * Only a `model` frame qualifies. A `filter-result` is the answer to this
 * question and must never re-ask it, or a session would ask forever.
 *
 * The query re-asked is whichever one is standing, under the source that asked
 * for it: a reviewer holding a panel filter must not have the active view's
 * query put back underneath them, and a chat-issued filter must not start
 * reporting itself as the reviewer's own.
 */
/**
 * How the active view can be told what it holds, as the menus must read it.
 *
 * `null` only where there is no view at all. Listed membership is the
 * declared seeds plus the view's resolved subjects, with exclusions and
 * pending intent applied. Faceted membership keeps its exclusion rule.
 * Neither the quick filter nor canvas coordinates decide membership (#734).
 *
 * Read through the PENDING row when one is staged, not off the saved document.
 * A reviewer who has just added a subject and right-clicks it again must be
 * offered "Remove from view"; a menu built from the saved list would offer
 * "Add to this view" a second time and stage nothing.
 */
export type ActiveViewMembership =
  | { readonly kind: "enumerated"; readonly subjects: readonly string[] }
  | { readonly kind: "faceted"; readonly excluded: readonly string[] };

/**
 * Tells a host which view is open (#655), and keeps what it last told so the
 * handle's `view()` can never disagree with the callback. The host gets a copy
 * of every value and keeps it as it likes; what is compared is the reporter's
 * own. A value equal to the last one (same id, same title) is silent, so a
 * change is one call, never two, and nothing moves it for a focus.
 *
 * What the callback throws is handed to `failed` and the value still counts as
 * told, so one bad callback neither stops the next change nor is told again.
 * The last value is set BEFORE the callback runs, so a callback that reads
 * `view()` or causes another `see` gets the same answer and no recursion.
 *
 * `hold()` makes the very next `see` say nothing, whatever it carries, and then
 * lets go of itself: the one commit in which the host's opening navigation is
 * about to move the open view, whose value would be a view nobody chose.
 */
export const viewReporter = (
  told: (view: OpenView) => void,
  failed: (error: unknown) => void,
) => {
  let last: OpenView | null = null;
  let held = false;
  return {
    hold: (): void => {
      held = true;
    },
    see: (next: OpenView | null): void => {
      if (held) {
        held = false;
        return;
      }
      if (next === null) return;
      if (last !== null && last.viewId === next.viewId && last.title === next.title) {
        return;
      }
      last = { viewId: next.viewId, title: next.title };
      try {
        told({ viewId: last.viewId, title: last.title });
      } catch (error) {
        failed(error);
      }
    },
    current: (): OpenView | null =>
      last === null ? null : { viewId: last.viewId, title: last.title },
  };
};

/** What the tree calls the unfiltered view, and what a host is told for it (#655). */
export const ALL_SUBJECTS_TITLE = "All subjects";

/**
 * The view that is open, as a host hears it (#655): `viewId` is a saved view's
 * id, or null when no saved view is open (the unfiltered view, a query an agent
 * applied from the chat, a view the model no longer lists); `title` is what the
 * tree calls it.
 */
export interface OpenView {
  readonly viewId: string | null;
  readonly title: string;
}

const noSavedView: OpenView = { viewId: null, title: ALL_SUBJECTS_TITLE };

const openView = (
  views: VisualAppState["views"],
  viewId: string,
): OpenView => {
  if (viewId === "") return { ...noSavedView };
  const view = views.find(({ id }) => id === viewId);
  // A view the model no longer lists is not open. The reducer has already
  // fallen back to "All subjects" for it (#668); this holds for a state read
  // before it did.
  if (view === undefined) return { ...noSavedView };
  return { viewId: view.id, title: view.title === "" ? view.id : view.title };
};

/**
 * The host's opening navigation, as the shell runs it once the first model has
 * landed: when it will move the open view, the reporter holds the commit that
 * still shows the old one. A navigation to the view already open holds nothing,
 * so the hold can never be left on.
 */
export const holdOpening = (
  reporter: { readonly hold: () => void },
  state: Pick<VisualAppState, "activeView" | "views">,
  initialView: string | null,
): void => {
  // `null` opens "All subjects" (#654), which is `activeView` "".
  if (initialView === null) {
    if (state.activeView !== "") reporter.hold();
    return;
  }
  // The shell ignores a view the model does not list, so nothing moves.
  if (!state.views.some(({ id }) => id === initialView)) return;
  if (state.activeView !== initialView) reporter.hold();
};

/**
 * What the host's opening `view: null` has to do once the first model has
 * landed (#654). A view open (`activeView`) is left, and its query is not asked
 * for. A filter standing with no view open (a host's `filter-result` pushed
 * right after `ready` is a panel filter, which has already cleared
 * `activeView`) is cleared too, or the editor would open narrowed while saying
 * "All subjects".
 */
export const openingOnAllSubjects = (
  state: Pick<VisualAppState, "activeView" | "activeFilter">,
): { readonly skipViewQuery: boolean; readonly clear: boolean } => ({
  skipViewQuery: state.activeView !== "",
  clear: state.activeView !== "" || state.activeFilter !== null,
});

/**
 * Which view is SHOWN, or null while there is nothing to say yet: no model, or
 * a view asked for whose own picture has not been drawn (ADR 0170: the picture
 * is the filter answer the canvas applied, and it belongs to the view it
 * answers, not to the one asked for last). "Shown" means its boxes are on the
 * canvas; their positions may still be settling.
 *
 * A focus never moves it: the view the focus came from is still open, and
 * clearing the focus returns to the same value. A filter from the panel or the
 * chat draws something no view describes, so no saved view is open.
 */
export const openViewOf = (state: VisualAppState): OpenView | null => {
  if (state.model === null) return null;
  const filter = state.activeFilter;
  if (filter?.source === "focus" && state.focusReturn !== null) {
    return openView(state.views, state.focusReturn.activeView);
  }
  if (state.activeView === "") return { ...noSavedView };
  const listed = state.views.some(({ id }) => id === state.activeView);
  // Not listed: nothing will ever draw it, so it is not waited for.
  if (!listed) return { ...noSavedView };
  if (filter === null || filter.picture.viewId !== state.activeView) return null;
  return openView(state.views, state.activeView);
};

/**
 * Where clearing a focus will return to, named for a label, or `undefined`
 * when clearing goes to everything (#407).
 *
 * Derived rather than stored, so the label cannot drift from the anchor. A
 * view the tree no longer lists falls back to `undefined` and the affordance
 * says "Show all" rather than naming something the reviewer cannot get to.
 */
export const focusReturnLabelOf = (
  state: VisualAppState,
): string | undefined => {
  if (state.focusReturn === null) return undefined;
  const target = state.focusReturn.activeView;
  return state.views.find(({ id }) => id === target)?.title;
};

export const activeViewMembership = (
  state: VisualAppState,
): ActiveViewMembership | null => {
  const view = state.views.find(({ id }) => id === state.activeView);
  if (view === undefined) return null;
  const pending = state.pendingChangeset.viewOperations.find(
    (operation) => operation.path === view.path,
  );
  const query =
    pending?.op === "write-view" ? pending.projection.query : view.query;
  if (!enumeratesSubjects(query)) {
    return { kind: "faceted", excluded: query.exclude ?? [] };
  }
  const filter = state.activeFilter;
  const resolved = filter?.picture.own === true && filter.picture.viewId === view.id
    ? filter.matchedIds
    : [];
  const subjects = new Set([...query.subjects, ...resolved]);
  if (pending?.op === "write-view") {
    for (const change of membershipDelta(view.query, query)) {
      const id = change.slice(1);
      if (change.startsWith("+")) subjects.add(id);
      else subjects.delete(id);
    }
  }
  for (const id of query.exclude ?? []) subjects.delete(id);
  return { kind: "enumerated", subjects: [...subjects] };
};

/**
 * Whether a standing filter is a view's own picture, which goes with the view
 * (#668), as opposed to a focus or another filter that outlives it.
 */
const ownsPicture = (filter: VisualAppState["activeFilter"]): boolean =>
  filter !== null && (filter.source === "view" || filter.source === "editor");

export const filterToReresolve = (
  frame: VisualServerFrame,
  state: VisualAppState,
): {
  readonly query: ProjectionQuery;
  readonly source: FilterSource;
} | null => {
  if (frame.kind !== "model") return null;
  // No filter standing is "everything is drawn", which a new subject joins by
  // existing. There is nothing to re-ask.
  if (state.activeFilter === null) return null;
  // A commit can land a change to the VIEW'S OWN QUERY - putting the subject
  // the reviewer just created into the list (#255) - and the browser is still
  // holding that query as it was before the commit. Re-asking the held one
  // draws the view as it was: the commit reports success, the projection on
  // disk names the new subject, and the canvas does not change. So the view's
  // query is re-read off the frame that replaced the model.
  //
  // Only for a filter that view issued - which includes the query tab editing
  // it (`editor`), because a committed query edit is exactly the case: the
  // reviewer changed the view's query, the commit landed it, and the query the
  // browser holds is the one from before. A reviewer holding their own panel
  // filter must not have the view's query put back underneath them, which is
  // the same rule `source` exists for.
  const fromTheView =
    state.activeFilter.source === "view" ||
    state.activeFilter.source === "editor";
  const landed = frame.views.find(({ id }) => id === state.activeView);
  // The view it was drawing is gone from the frame, and `model.received` is
  // about to drop it (#668): its query is not a question worth asking again.
  if (fromTheView && landed === undefined && state.activeView !== "") {
    return null;
  }
  return {
    query:
      fromTheView && landed !== undefined
        ? landed.query
        : state.activeFilter.query,
    source: state.activeFilter.source,
  };
};

/**
 * One server frame as the actions it means. Translation is pure so the socket
 * owns nothing but the socket.
 *
 * A `filter-result` says what matched, never why it was asked. Only the
 * browser knows whether it sent that query because the reviewer picked a
 * named view or edited the filter panel, so the caller reports the origin
 * it recorded when it asked.
 */
export const visualAppActionsForFrame = (
  frame: VisualServerFrame,
  filterOrigin: FilterSource = "panel",
  asked?: {
    readonly showResponsibility?: boolean | undefined;
    readonly tie?: AskTie | undefined;
    readonly view?: string | undefined;
  },
): readonly VisualAppAction[] => {
  switch (frame.kind) {
    case "ready":
      return [
        {
          type: "session.loaded",
          snapshot: visualAppSnapshotFrom(frame.snapshot),
        },
      ];
    case "accepted":
      return [{ type: "event.acknowledged", sequence: frame.sequence }];
    case "rejected":
      // One refusal, however many reasons it carries, naming the input it
      // ended so the control that input disabled comes back.
      return [
        {
          type: "input.refused",
          ...(frame.refused === undefined ? {} : { refused: frame.refused }),
          diagnostics: frame.diagnostics,
          frozen: frame.frozen !== undefined,
        },
      ];
    case "model":
      return [{ type: "model.received", model: frame.model, views: frame.views }];
    case "closing":
      return [
        {
          type: "session.closed",
          reason: frame.reason,
          ...(frame.message === undefined ? {} : { message: frame.message }),
        },
      ];
    case "filter-result":
      return [
        {
          type: "filter.applied",
          query: frame.result.query,
          matchedIds: frame.result.matchedIds,
          excluded: frame.result.excluded,
          source: filterOrigin,
          ...(asked?.showResponsibility === undefined
            ? {}
            : { showResponsibility: asked.showResponsibility }),
          ...(asked?.tie === undefined ? {} : { tie: asked.tie }),
          ...(asked?.view === undefined ? {} : { askedFor: asked.view }),
        },
      ];
    case "response":
      switch (frame.response.type) {
        case "chat.response": {
          const actions: VisualAppAction[] = [
            {
              type: "chat.received",
              id: frame.response.responseId,
              text: frame.response.payload.text,
            },
          ];
          const applied = frame.response.payload.appliedQuery;
          if (applied) {
            actions.push({
              type: "filter.applied",
              query: applied.query,
              // The runtime fills `matchedIds` in before this frame is sent
              // (ADR 0090); a query it resolved to nothing still highlights
              // nothing rather than leaving the previous filter standing.
              matchedIds: applied.matchedIds ?? [],
              // Unknown, not empty: `appliedQuery` carries no exclusions.
              excluded: null,
              source: "chat",
            });
          }
          return actions;
        }
        case "agent.status":
          return [{ type: "status.received", status: frame.response.payload }];
        case "choice.present":
          return [{ type: "choice.presented", choice: frame.response.payload }];
        case "operations.propose":
          // The agent answered a delegated question by proposing (ADR 0151):
          // its note is a transcript line, its operations become staged rows
          // the reviewer reads and commits, exactly as if drafted by hand.
          return [
            {
              type: "chat.received",
              id: frame.response.responseId,
              text: frame.response.payload.note,
            },
            ...frame.response.payload.operations.map(
              (operation): VisualAppAction => ({
                type: "changeset.staged",
                operation,
              }),
            ),
          ];
        case "handoff.complete":
          return [
            {
              type: "handoff.received",
              id: frame.response.responseId,
              handoff: frame.response.payload,
            },
          ];
        case "diagnostic":
          return [
            {
              type: "diagnostic.received",
              diagnostics: frame.response.payload.diagnostics,
            },
          ];
      }
    case "apply-result": {
      const actions: VisualAppAction[] = [];
      if (frame.result.ok) {
        actions.push({
          type: "changeset.committed",
          documents: frame.result.result.documents,
        });
      } else {
        actions.push({
          type: "apply.failed",
          diagnostics: frame.result.diagnostics,
        });
      }
      return actions;
    }
    case "layout-save-result":
      return [{ type: "layout.saved", result: frame.result }];
  }
};

/**
 * Whose picture a filter answer drew (ADR 0170, rules 1 to 3).
 *
 * Only an answer to a view's query (or that query being edited) belongs to a
 * view; a panel, chat or focus filter draws something no view describes. Where
 * more than one view asks the same query, the answer belongs to the OPEN one
 * (rule 2); otherwise it belongs to the view whose query it repeats, which is
 * not the open one when the reviewer has already moved on. An `editor` answer
 * is the open view's, whatever query it carries. The picture is the view's OWN
 * only when the query is equal AND the Responsibility setting the answer was
 * asked with is the one the view declares (rule 1), whatever asked (#662): a
 * query the panel has put back to the view's own draws the view's own picture,
 * and one it has edited does not.
 */
export const pictureOf = (
  state: Pick<VisualAppState, "views" | "activeView">,
  answer: {
    readonly query: ProjectionQuery;
    readonly source: FilterSource;
    readonly showResponsibility?: boolean;
    readonly tie?: AskTie;
  },
): Picture => {
  if (answer.source !== "view" && answer.source !== "editor") return NO_PICTURE;
  // Nobody asked for this answer: it belongs to no view.
  if (answer.tie === "unasked") return NO_PICTURE;
  const asks = (view: VisualViewSummary): boolean =>
    sameQuery(view.query, answer.query);
  const open = state.views.find(({ id }) => id === state.activeView);
  // A setting nobody stated is the off one, as the server reads it.
  const asUnder = (view: VisualViewSummary): boolean =>
    answer.tie !== "ambiguous" &&
    (answer.showResponsibility ?? false) ===
      (view.presentation?.showResponsibility ?? false);
  if (answer.source === "editor") {
    return open === undefined
      ? NO_PICTURE
      : { viewId: open.id, own: asks(open) && asUnder(open) };
  }
  const view = open !== undefined && asks(open) ? open : state.views.find(asks);
  if (view === undefined) return NO_PICTURE;
  return { viewId: view.id, own: asUnder(view) };
};

/**
 * Whether a filter answer is for a view the reviewer has already left, and so
 * must not be drawn (#670). A host may answer late or out of order: the answer
 * to the view left then lands after the open view's own, and drawing it puts
 * one view's boxes on the canvas while the tree marks another (or "All
 * subjects", when the view left was removed).
 *
 * An answer tied to an ask that was a view's query, or an edit of it, names the
 * view that was open when it was asked (`askedFor`): it is drawn only while
 * that view is still the open one. The tie is made by `settleAsk`, which also
 * recognises the late answer to an ask it had already passed over (it
 * remembers a few). An answer tied to no ask at all is a push nobody asked
 * for: whatever views ask its query, nothing says it is a view's, and it is
 * drawn.
 */
export const answersAViewLeft = (
  state: Pick<VisualAppState, "views" | "activeView">,
  answer: { readonly askedFor?: string },
): boolean =>
  answer.askedFor !== undefined && answer.askedFor !== state.activeView;

// Two queries are the same query when they say the same thing, whatever order
// a host wrote the keys in.
const sameQuery = (a: ProjectionQuery, b: ProjectionQuery): boolean =>
  stableText(a) === stableText(b);

/**
 * The filters this browser has asked and not had answered, oldest first, with
 * the Responsibility setting each carried (ADR 0170, rule 1).
 *
 * An answer is tied to its ask by what it carries, which is the query it
 * repeats, never by its place in a queue: a host that drops an answer, answers
 * twice, answers after a reconnect or pushes a result nobody asked for would
 * otherwise leave every later picture tied to the wrong ask. The newest ask
 * with that query is the one answered, and every older ask is passed over. A
 * passed-over ask is not forgotten outright (#670): the last few are
 * remembered, with the query, the Responsibility setting and the view each was
 * made for, so that its answer, if it comes late, is recognised as that ask's
 * and not mistaken for a push. Every doubt fails towards "not the view's own
 * picture, nothing placed":
 *
 * - no live ask and no remembered one carries the query: the answer was never
 *   asked for, a push (`unasked`), so its picture belongs to no view and
 *   nothing is recorded against it;
 * - asks with that query were in flight with different Responsibility settings:
 *   the answers cannot be told apart (`ambiguous`), and neither is the view's
 *   own; the second of them is the remembered ask's, also `ambiguous`.
 *
 * Known and accepted: a push identical to an ask that was just passed over
 * reads as that ask's late answer, once.
 */
export interface Ask {
  readonly query: ProjectionQuery;
  readonly showResponsibility: boolean | undefined;
  /**
   * The view open when a view's query, or an edit of it, was asked (`""` for
   * none), so its answer is not drawn once that view has been left (#670).
   * Absent for every other ask.
   */
  readonly view?: string;
}
export type AskTie = "unasked" | "ambiguous";
/**
 * An ask `settleAsk` passed over, kept so its late answer is recognised (#670).
 * `ambiguous` marks one that was in flight beside another ask of the same query
 * under another Responsibility setting: which of the two an answer is stays
 * unknown.
 */
export interface RememberedAsk extends Ask {
  readonly ambiguous?: boolean;
}
/** How many passed-over asks are remembered; the oldest is let go first. */
export const REMEMBERED_ASKS = 8;
export const settleAsk = (
  asks: readonly Ask[],
  answered: ProjectionQuery,
  remembered: readonly RememberedAsk[] = [],
): {
  readonly showResponsibility: boolean | undefined;
  readonly tie?: AskTie;
  /** The view the settled ask was made for, where it was made for one (#670). */
  readonly view?: string;
  readonly rest: readonly Ask[];
  /** The asks remembered after this answer. */
  readonly remembered: readonly RememberedAsk[];
} => {
  const matching = asks.filter((ask) => sameQuery(ask.query, answered));
  if (matching.length === 0) {
    // No live ask: the late answer to one passed over earlier, the oldest first
    // (a host answers in the order it was asked), or a push.
    const at = remembered.findIndex((ask) => sameQuery(ask.query, answered));
    if (at === -1) {
      return { showResponsibility: undefined, tie: "unasked", rest: asks, remembered };
    }
    const late = remembered[at]!;
    const left = [...remembered.slice(0, at), ...remembered.slice(at + 1)];
    const lateView = late.view === undefined ? {} : { view: late.view };
    return late.ambiguous === true
      ? { showResponsibility: undefined, tie: "ambiguous", ...lateView, rest: asks, remembered: left }
      : { showResponsibility: late.showResponsibility, ...lateView, rest: asks, remembered: left };
  }
  const settled = matching[matching.length - 1]!;
  const newest = asks.lastIndexOf(settled);
  const rest = asks.slice(newest + 1);
  const view = settled.view === undefined ? {} : { view: settled.view };
  // A setting nobody stated is the off one, as the server reads it.
  const settings = new Set(matching.map((ask) => ask.showResponsibility ?? false));
  const ambiguous = settings.size > 1;
  const passedOver = asks.slice(0, newest).map(
    (ask): RememberedAsk =>
      ambiguous && sameQuery(ask.query, answered) ? { ...ask, ambiguous: true } : ask,
  );
  const kept = [...remembered, ...passedOver].slice(-REMEMBERED_ASKS);
  if (ambiguous) {
    return { showResponsibility: undefined, tie: "ambiguous", ...view, rest, remembered: kept };
  }
  return { showResponsibility: settled.showResponsibility, ...view, rest, remembered: kept };
};
