import { validateProjection } from "../src/schema-validation.js";
import { describe, expect, it } from "vitest";
import {
  VISUAL_LIMITS,
  type VisualBrowserInput,
} from "../src/adapters/visual/protocol.js";
import type {
  VisualRenderedModel,
  VisualServerFrame,
  VisualSessionSnapshot,
} from "../src/adapters/visual/wire.js";
import {
  RECONNECT_WINDOW_MS,
  VISUAL_END_NOTICE,
  EMPTY_CHANGESET,
  canReconnect,
  changesetIsEmpty,
  filterToReresolve,
  initialVisualAppState,
  answersAViewLeft,
  pictureOf,
  settleAsk,
  REMEMBERED_ASKS,
  visualAppActionsForFrame,
  visualAppReducer,
  visualAppSnapshotFrom,
  visualBrowserInputFor,
  type VisualAppAction,
  activeViewMembership,
  type FilterSource,
  type VisualAppState,
} from "../src/visual-app/state.js";
import type { ProjectionQuery } from "../src/projection.js";
import type {
  VisualViewOperation,
  VisualViewSummary,
} from "../src/adapters/visual/protocol-contract.js";

/** A rendered model with an empty canvas graph — only initialView matters here. */
const model = (
  initialView: string,
  sourceDigests: Readonly<Record<string, string>> = {},
  projectionDigests: Readonly<Record<string, string>> = {},
): VisualRenderedModel => ({
  authority: "canonical",
  initialView,
  graph: { nodes: [], edges: [] },
  projectionDigests,
  documents: [],
  vocabulary: {
    conceptKinds: [],
    relationshipKinds: [],
  },
  layouts: {},
  sourceDigests,
});

/** A plausible sha256, distinct per seed, for pins the reducer only compares. */
const digest = (seed: string): string => seed.repeat(64).slice(0, 64);

const serverSnapshot: VisualSessionSnapshot = {
  protocolVersion: "yarramate/visual-protocol/v5",
  sessionId: "0".repeat(32),
  authority: "canonical",
  title: "Choose a delivery design",
  description: "Design options drawn from the checked workspace",
  chatEnabled: true,
  capabilities: {
    chat: true,
    choices: true,
    navigation: true,
    transcript: true,
  },
  webSocketUrl: "ws://127.0.0.1:4321/socket",
  model: model("choices"),
  transcript: [],
  views: [],
  agentTurnOpen: false,
  pendingChoice: null,
  styleNonce: "a".repeat(32),
  lastSequence: 0,
  frozen: false,
};

const loaded = (
  overrides: Partial<VisualSessionSnapshot> = {},
): VisualAppState =>
  visualAppReducer(initialVisualAppState, {
    type: "session.loaded",
    snapshot: visualAppSnapshotFrom({ ...serverSnapshot, ...overrides }),
  });

const activeState = loaded();

const compileDiagnostic = {
  severity: "error",
  code: "YMVS201",
  message: 'Unresolved reference "ghost"',
  path: "model.likec4",
  pointer: "/files/model.likec4",
  line: 2,
  column: 5,
} as const;

/** A second fault of the same failure, so dropping one of them is visible. */
const secondDiagnostic = {
  ...compileDiagnostic,
  code: "YMVS202",
  message: 'Unresolved reference "phantom"',
  line: 9,
} as const;

const responseEnvelope = {
  format: "yarramate/visual-response/v1",
  sessionId: "0".repeat(32),
  responseId: "a".repeat(32),
  eventId: "b".repeat(32),
  timestamp: "2026-08-08T00:00:01.000Z",
} as const;

/**
 * One frame as the reviewer ends up seeing it: every action it means, in order.
 */
const applyFrame = (
  state: VisualAppState,
  frame: VisualServerFrame,
): VisualAppState =>
  visualAppActionsForFrame(frame).reduce(
    (carried, action) => visualAppReducer(carried, action),
    state,
  );

describe("visualAppReducer session lifecycle", () => {
  it("starts connecting with nothing to draw and no way to type", () => {
    expect(initialVisualAppState).toMatchObject({
      lifecycle: "connecting",
      model: null,
      composerEnabled: false,
      transcript: [],
      lastSequence: 0,
    });
  });

  it("activates the session from the server snapshot", () => {
    expect(activeState).toMatchObject({
      lifecycle: "active",
      authority: "canonical",
      title: "Choose a delivery design",
      description: "Design options drawn from the checked workspace",
      activeView: "choices",
      composerEnabled: true,
    });
    expect(activeState.model).toBe(serverSnapshot.model);
  });

  it("keeps input shut when the turn was still open at reconnect", () => {
    const asked = visualAppReducer(
      visualAppReducer(activeState, { type: "chat.sent", text: "Why B?" }),
      { type: "status.received", status: { state: "thinking" } },
    );
    const reconnected = visualAppReducer(asked, {
      type: "session.loaded",
      snapshot: visualAppSnapshotFrom({
        ...serverSnapshot,
        transcript: [{ id: "e1", speaker: "reviewer", text: "Why B?" }],
        agentTurnOpen: true,
        lastSequence: 1,
      }),
    });
    expect(reconnected.composerEnabled).toBe(false);
    expect(reconnected.agentStatus).toEqual({ state: "thinking" });
  });

  it("restores the choice the agent is still waiting on at reconnect", () => {
    const question = {
      choiceId: "delivery",
      question: "Which delivery design should we keep?",
      options: [
        { id: "shared-queue", label: "Shared queue" },
        { id: "isolated-worker", label: "Isolated worker" },
      ],
    };
    // Nothing in the transcript says a question was asked, so a reviewer who
    // reloads can only answer it if the snapshot brings it back.
    expect(loaded({ pendingChoice: question }).choices).toEqual(question);
  });

  it("closes a choice the session no longer waits on", () => {
    const presented = visualAppReducer(activeState, {
      type: "choice.presented",
      choice: { choiceId: "delivery", question: "Which?", options: [] },
    });
    const reconnected = visualAppReducer(presented, {
      type: "session.loaded",
      snapshot: visualAppSnapshotFrom(serverSnapshot),
    });
    expect(reconnected.choices).toBe(null);
  });

  it("reopens input when the agent answered while the browser was away", () => {
    const asked = visualAppReducer(
      visualAppReducer(activeState, { type: "chat.sent", text: "Why B?" }),
      { type: "status.received", status: { state: "thinking" } },
    );
    const lost = visualAppReducer(asked, { type: "connection.lost" });
    const reconnected = visualAppReducer(lost, {
      type: "session.loaded",
      snapshot: visualAppSnapshotFrom({
        ...serverSnapshot,
        transcript: [
          { id: "e1", speaker: "reviewer", text: "Why B?" },
          { id: "r1", speaker: "agent", text: "It reuses the intake path." },
        ],
        agentTurnOpen: false,
        lastSequence: 1,
      }),
    });
    expect(reconnected.lifecycle).toBe("active");
    expect(reconnected.composerEnabled).toBe(true);
    expect(reconnected.agentStatus).toBe(null);
    expect(reconnected.transcript).toHaveLength(2);

    // The server may replay the response this browser missed; the record it
    // already holds is the same record, not a second one.
    const replayed = visualAppReducer(reconnected, {
      type: "chat.received",
      id: "r1",
      text: "It reuses the intake path.",
    });
    expect(replayed.transcript).toHaveLength(2);
    expect(replayed.composerEnabled).toBe(true);
  });

  it("never reuses a record key across a restored conversation", () => {
    const ending = visualAppReducer(activeState, { type: "end.requested" });
    const restored = visualAppReducer(ending, {
      type: "session.loaded",
      snapshot: visualAppSnapshotFrom({
        ...serverSnapshot,
        transcript: [
          { id: "e1", speaker: "reviewer", text: "one" },
          { id: "r1", speaker: "agent", text: "two" },
        ],
      }),
    });
    const asked = visualAppReducer(restored, {
      type: "chat.sent",
      text: "next",
    });
    const keys = asked.transcript.map((record) => record.id);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("carries the session style nonce to the renderer", () => {
    expect(activeState.styleNonce).toBe("a".repeat(32));
  });

  it("restores the conversation the session already holds", () => {
    const restored = loaded({
      transcript: [
        { id: "e1", speaker: "reviewer", text: "Why option B?" },
        { id: "r1", speaker: "agent", text: "It reuses the intake path." },
      ],
      lastSequence: 1,
    });
    expect(restored.transcript).toEqual([
      { id: "e1", speaker: "reviewer", text: "Why option B?" },
      { id: "r1", speaker: "agent", text: "It reuses the intake path." },
    ]);
    expect(restored.lastSequence).toBe(1);
  });

  it("keeps its own session notices when the server restores the record", () => {
    const ending = visualAppReducer(activeState, { type: "end.requested" });
    const restored = visualAppReducer(ending, {
      type: "session.loaded",
      snapshot: visualAppSnapshotFrom({
        ...serverSnapshot,
        transcript: [{ id: "e1", speaker: "reviewer", text: "Why option B?" }],
      }),
    });
    // The server owns what was said; the browser owns what it told the reviewer.
    expect(restored.transcript).toEqual([
      { id: "e1", speaker: "reviewer", text: "Why option B?" },
      { id: "local-0", speaker: "session", text: VISUAL_END_NOTICE },
    ]);
  });

  it("leaves the composer shut when the session arrives already frozen", () => {
    expect(loaded({ frozen: true }).composerEnabled).toBe(false);
  });

  it("leaves the composer shut when the session has no chat", () => {
    expect(loaded({ chatEnabled: false }).composerEnabled).toBe(false);
  });

  it("freezes input immediately when End is requested", () => {
    const next = visualAppReducer(activeState, { type: "end.requested" });
    expect(next.lifecycle).toBe("ending");
    expect(next.composerEnabled).toBe(false);
  });

  it("tells the reviewer control is going back to the main agent", () => {
    const next = visualAppReducer(activeState, { type: "end.requested" });
    expect(next.transcript.at(-1)).toMatchObject({
      speaker: "session",
      text: "Returning control to the main agent",
    });
    expect(VISUAL_END_NOTICE).toBe("Returning control to the main agent");
  });

  it("keeps a session that already requested End ending when it reconnects", () => {
    const ending = visualAppReducer(activeState, { type: "end.requested" });
    const reconnected = visualAppReducer(ending, {
      type: "session.loaded",
      snapshot: visualAppSnapshotFrom(serverSnapshot),
    });
    expect(reconnected.lifecycle).toBe("ending");
    expect(reconnected.composerEnabled).toBe(false);
  });

  it("marks the session disconnected and shuts input when the socket drops", () => {
    const next = visualAppReducer(activeState, { type: "connection.lost" });
    expect(next.lifecycle).toBe("disconnected");
    expect(next.composerEnabled).toBe(false);
    expect(next.model).toBe(activeState.model);
  });

  it("closes the session on the reason the server reports", () => {
    const next = visualAppReducer(
      visualAppReducer(activeState, { type: "end.requested" }),
      { type: "session.closed", reason: "user-ended" },
    );
    expect(next.lifecycle).toBe("closed");
    expect(next.closedReason).toBe("user-ended");
    expect(next.composerEnabled).toBe(false);
  });

  it("stays closed when a late frame arrives", () => {
    const closed = visualAppReducer(activeState, {
      type: "session.closed",
      reason: "main-cancelled",
    });
    expect(
      visualAppReducer(closed, {
        type: "session.loaded",
        snapshot: visualAppSnapshotFrom(serverSnapshot),
      }).lifecycle,
    ).toBe("closed");
    expect(
      visualAppReducer(closed, { type: "connection.lost" }).lifecycle,
    ).toBe("closed");
  });
});

describe("visualAppReducer model rendering", () => {
  it("renders a replacement model and clears the diagnostics it answers", () => {
    const failed = visualAppReducer(activeState, {
      type: "diagnostic.received",
      diagnostics: [compileDiagnostic],
    });
    const replacement = model("choices");
    const next = visualAppReducer(failed, {
      type: "model.received",
      views: [],
      model: replacement,
    });
    expect(next.model).toBe(replacement);
    expect(next.diagnostics).toEqual([]);
  });

  it("keeps the last rendered model when compilation fails", () => {
    const next = visualAppReducer(activeState, {
      type: "diagnostic.received",
      diagnostics: [compileDiagnostic],
    });
    expect(next.model).toBe(activeState.model);
    expect(next.diagnostics).toEqual([compileDiagnostic]);
  });

  it("shows every fault of one failed compilation, not only the last", () => {
    // A compilation fails for several reasons at once, and the reviewer has to
    // read all of them: a frame is one failure, not a queue of replacements.
    const next = applyFrame(activeState, {
      kind: "response",
      response: {
        ...responseEnvelope,
        type: "diagnostic",
        payload: { diagnostics: [compileDiagnostic, secondDiagnostic] },
      },
    });
    expect(next.diagnostics).toEqual([compileDiagnostic, secondDiagnostic]);
    expect(next.model).toBe(activeState.model);
  });

  const optionB: VisualViewSummary = {
    id: "option-b",
    title: "Option B",
    description: "",
    query: { subjects: ["b"] },
    presentation: { title: "Option B" } as VisualViewSummary["presentation"],
    path: "projections/option-b.yaml",
    subjectCount: 1,
  };

  it("keeps the current view when the replacement model happens to open on it", () => {
    const drilled = visualAppReducer(activeState, {
      type: "view.navigated",
      viewId: "option-b",
    });
    const next = visualAppReducer(drilled, {
      type: "model.received",
      views: [optionB],
      model: model("option-b"),
    });
    expect(next.activeView).toBe("option-b");
  });

  it("does not fall back to the replacement model's own initial view when one was already chosen", () => {
    const drilled = visualAppReducer(activeState, {
      type: "view.navigated",
      viewId: "option-b",
    });
    const next = visualAppReducer(drilled, {
      type: "model.received",
      views: [optionB],
      model: model("choices"),
    });
    // A mid-session recompile must not yank the reviewer back to a default view.
    expect(next.activeView).toBe("option-b");
  });

  it("preserves the active filter and quick-filter text across a model replacement", () => {
    const filtered = visualAppReducer(activeState, {
      type: "filter.applied",
      query: { subjects: ["Q1"] },
      matchedIds: ["node1"],
      excluded: [],
      source: "panel",
    });
    const searched = visualAppReducer(filtered, {
      type: "quickFilter.changed",
      text: "checkout",
    });
    const next = visualAppReducer(searched, {
      type: "model.received",
      views: [],
      model: model("choices"),
    });
    expect(next.activeFilter).toEqual({
      query: { subjects: ["Q1"] },
      matchedIds: ["node1"],
      excluded: [],
      source: "panel",
      picture: { viewId: "", own: false },
    });
    expect(next.quickFilterText).toBe("checkout");
  });

  it("moves the active view locally without touching the transcript", () => {
    const next = visualAppReducer(activeState, {
      type: "view.navigated",
      viewId: "option-b",
    });
    expect(next.activeView).toBe("option-b");
    expect(next.transcript).toBe(activeState.transcript);
    expect(next.composerEnabled).toBe(true);
  });
});

describe("visualAppReducer changeset management", () => {
  it("replaces a pending edit targeting the same subject and field", () => {
    const op1 = {
      op: "update-concept",
      document: "model.yaml",
      concept: { id: "Q1", name: "First name" },
    } as const;
    const op2 = {
      op: "update-concept",
      document: "model.yaml",
      concept: { id: "Q1", name: "Revised name" },
    } as const;
    const staged1 = visualAppReducer(activeState, {
      type: "changeset.staged",
      operation: op1,
    });
    expect(staged1.pendingChangeset.operations).toHaveLength(1);
    expect(staged1.pendingChangeset.operations[0]).toBe(op1);

    // Staging a second edit to the same field replaces the first.
    const staged2 = visualAppReducer(staged1, {
      type: "changeset.staged",
      operation: op2,
    });
    expect(staged2.pendingChangeset.operations).toHaveLength(1);
    expect(staged2.pendingChangeset.operations[0]).toBe(op2);
  });

  it("queues a second parallel relationship rather than replacing the first (#306)", () => {
    // Same (from, kind, to) triple, distinct ids - which is what
    // `draftRelationship` now produces when the first is still staged. The
    // replace-by-target rule keys on the id, so the pair queues; only a
    // restage of the *same* id replaces.
    const first = {
      op: "add-relationship",
      document: "model.yaml",
      relationship: {
        id: "orders-flow-billing",
        kind: "flow",
        from: "orders",
        to: "billing",
      },
    } as const;
    const second = {
      op: "add-relationship",
      document: "model.yaml",
      relationship: {
        id: "orders-flow-billing-2",
        kind: "flow",
        from: "orders",
        to: "billing",
      },
    } as const;
    const staged = [first, second].reduce(
      (state, operation) =>
        visualAppReducer(state, { type: "changeset.staged", operation }),
      activeState,
    );
    expect(staged.pendingChangeset.operations).toEqual([first, second]);
  });

  it("queues a second staged subject rather than replacing the first (#315)", () => {
    // Two names slugging to the same base, distinct ids - which is what
    // `draftConcept` now produces when the first is still staged. The
    // replace-by-target rule keys on the id, so the pair queues; only a
    // restage of the *same* id replaces.
    const first = {
      op: "add-concept",
      document: "model.yaml",
      concept: {
        id: "payment-service",
        kind: "applicationComponent",
        name: "Payment Service",
      },
    } as const;
    const second = {
      op: "add-concept",
      document: "model.yaml",
      concept: {
        id: "payment-service-2",
        kind: "businessActor",
        name: "Payment (Service)",
      },
    } as const;
    const staged = [first, second].reduce(
      (state, operation) =>
        visualAppReducer(state, { type: "changeset.staged", operation }),
      activeState,
    );
    expect(staged.pendingChangeset.operations).toEqual([first, second]);
  });

  it("keeps the changeset intact when apply fails, and sets diagnostics", () => {
    const op = {
      op: "update-concept",
      document: "model.yaml",
      concept: { id: "Q1", name: "Updated" },
    } as const;
    const staged = visualAppReducer(activeState, {
      type: "changeset.staged",
      operation: op,
    });
    expect(staged.pendingChangeset.operations).toHaveLength(1);

    const diagnostic = {
      severity: "error" as const,
      code: "TEST001",
      message: "Invalid update",
      path: "model.yaml",
      pointer: "/concept/Q1",
      line: 1,
      column: 1,
    } as const;

    const failed = visualAppReducer(staged, {
      type: "apply.failed",
      diagnostics: [diagnostic],
    });
    // Changeset is preserved so the user can fix and retry.
    expect(failed.pendingChangeset.operations).toHaveLength(1);
    expect(failed.commitDiagnostics).toEqual([diagnostic]);
    expect(failed.commitStatus).toBe("idle");
  });

  it("clears the changeset and diagnostics when commit succeeds", () => {
    const op = {
      op: "update-concept",
      document: "model.yaml",
      concept: { id: "Q1", name: "Updated" },
    } as const;
    const staged = visualAppReducer(activeState, {
      type: "changeset.staged",
      operation: op,
    });

    const committed = visualAppReducer(staged, {
      type: "changeset.committed",
      documents: ["model.yaml"],
    });
    expect(committed.pendingChangeset.operations).toEqual([]);
    expect(committed.commitStatus).toBe("idle");
    expect(committed.commitDiagnostics).toBeNull();
    expect(committed.commitNotice).toEqual(["model.yaml"]);
  });
});

describe("visualAppReducer changeset undo and redo", () => {
  const rename = (id: string, name: string) =>
    ({
      op: "update-concept",
      document: "model.yaml",
      concept: { id, name },
    }) as const;

  /** Drives the reducer through a sequence, the way the browser would. */
  const replay = (
    state: VisualAppState,
    ...actions: readonly VisualAppAction[]
  ): VisualAppState => actions.reduce(visualAppReducer, state);


  it("restores the value a same-field replacement destroyed", () => {
    const first = rename("Q1", "First name");
    const second = rename("Q1", "Revised name");
    const replaced = replay(
      activeState,
      { type: "changeset.staged", operation: first },
      { type: "changeset.staged", operation: second },
    );
    expect(replaced.pendingChangeset.operations).toEqual([second]);

    // An inverse operation could not do this: the replacement dropped `first`
    // from the staged set, so only a snapshot still holds it.
    const undone = visualAppReducer(replaced, { type: "changeset.undone" });
    expect(undone.pendingChangeset.operations).toEqual([first]);

    const redone = visualAppReducer(undone, { type: "changeset.redone" });
    expect(redone.pendingChangeset.operations).toEqual([second]);
  });

  it("walks back and forward one edit at a time, newest first", () => {
    const a = rename("Q1", "A");
    const b = rename("Q2", "B");
    const c = rename("Q3", "C");
    const staged = replay(
      activeState,
      ...[a, b, c].map(
        (operation) => ({ type: "changeset.staged", operation }) as const,
      ),
    );
    expect(staged.pendingChangeset.operations).toEqual([a, b, c]);

    const back1 = visualAppReducer(staged, { type: "changeset.undone" });
    const back2 = visualAppReducer(back1, { type: "changeset.undone" });
    const back3 = visualAppReducer(back2, { type: "changeset.undone" });
    expect(back1.pendingChangeset.operations).toEqual([a, b]);
    expect(back2.pendingChangeset.operations).toEqual([a]);
    expect(back3.pendingChangeset.operations).toEqual([]);

    // Bottom of the stack: nothing further to restore, and no state churn.
    expect(visualAppReducer(back3, { type: "changeset.undone" })).toBe(back3);

    const forward = replay(
      back3,
      { type: "changeset.redone" },
      { type: "changeset.redone" },
      { type: "changeset.redone" },
    );
    expect(forward.pendingChangeset.operations).toEqual([a, b, c]);
    expect(visualAppReducer(forward, { type: "changeset.redone" })).toBe(
      forward,
    );
  });

  it("drops the redo branch once a fresh edit is staged", () => {
    const a = rename("Q1", "A");
    const b = rename("Q2", "B");
    const undone = replay(
      activeState,
      { type: "changeset.staged", operation: a },
      { type: "changeset.undone" },
    );
    expect(undone.redoStack).toHaveLength(1);

    const diverged = visualAppReducer(undone, {
      type: "changeset.staged",
      operation: b,
    });
    expect(diverged.redoStack).toEqual([]);
    expect(diverged.pendingChangeset.operations).toEqual([b]);
  });

  it("undoes a single discard and a discard-all alike", () => {
    const a = rename("Q1", "A");
    const b = rename("Q2", "B");
    const staged = replay(
      activeState,
      ...[a, b].map(
        (operation) => ({ type: "changeset.staged", operation }) as const,
      ),
    );

    const discarded = visualAppReducer(staged, {
      type: "changeset.discarded",
      index: 0,
    });
    expect(discarded.pendingChangeset.operations).toEqual([b]);
    expect(
      visualAppReducer(discarded, { type: "changeset.undone" })
        .pendingChangeset.operations,
    ).toEqual([a, b]);

    const cleared = visualAppReducer(staged, { type: "changeset.cleared" });
    expect(cleared.pendingChangeset.operations).toEqual([]);
    expect(
      visualAppReducer(cleared, { type: "changeset.undone" })
        .pendingChangeset.operations,
    ).toEqual([a, b]);
  });

  it("does not stack a dead undo step when clearing nothing", () => {
    const cleared = visualAppReducer(activeState, {
      type: "changeset.cleared",
    });
    expect(cleared.undoStack).toEqual([]);
    expect(cleared.redoStack).toEqual([]);
  });

  it("clears index-attributed diagnostics whenever the staged rows move", () => {
    const diagnostic = {
      severity: "error" as const,
      code: "YM913",
      message: "Invalid update",
      path: "model.yaml",
      pointer: "/operations/1/concept/name",
      line: 1,
      column: 1,
    } as const;
    const failed = replay(
      activeState,
      { type: "changeset.staged", operation: rename("Q1", "A") },
      { type: "changeset.staged", operation: rename("Q2", "B") },
      { type: "apply.failed", diagnostics: [diagnostic] },
    );
    expect(failed.commitDiagnostics).toEqual([diagnostic]);

    // Row 1's diagnostics would otherwise be redrawn against a different row.
    for (const action of [
      { type: "changeset.discarded" as const, index: 0 },
      { type: "changeset.undone" as const },
    ]) {
      expect(visualAppReducer(failed, action).commitDiagnostics).toBeNull();
    }
  });

  it("forgets both stacks once a batch lands", () => {
    const landed = replay(
      activeState,
      { type: "changeset.staged", operation: rename("Q1", "A") },
      { type: "changeset.undone" },
      { type: "changeset.staged", operation: rename("Q2", "B") },
      { type: "changeset.commit.sent" },
      { type: "changeset.committed", documents: ["model.yaml"] },
    );

    // What landed is reverted with `git revert`, not resurrected here.
    expect(landed.undoStack).toEqual([]);
    expect(landed.redoStack).toEqual([]);
    expect(visualAppReducer(landed, { type: "changeset.undone" })).toBe(landed);
  });
});

describe("visualAppReducer staged digests", () => {
  const held = digest("a");
  const replaced = digest("b");
  const other = digest("c");

  /** A session whose model names two documents with known contents. */
  const pinnedState = loaded({
    model: model("choices", {
      "model.yaml": held,
      "other.yaml": other,
    }),
  });

  const rename = (document: string, id: string, name: string) =>
    ({ op: "update-concept", document, concept: { id, name } }) as const;

  it("pins the document the row targets, and only that one", () => {
    const staged = visualAppReducer(pinnedState, {
      type: "changeset.staged",
      operation: rename("model.yaml", "Q1", "A"),
    });

    // `other.yaml` is in the model but untouched: vouching for it would refuse
    // a commit over a change that has nothing to do with this batch.
    expect(staged.pendingChangeset.sourceDigests).toEqual({
      "model.yaml": held,
    });
  });

  it("keeps the digest the first row saw when a newer model arrives", () => {
    // The whole point: another session landed a write, the fresh model says so,
    // and the pin must still say what was on screen when the row was written.
    // Refreshing it here would let the next edit overwrite that write silently.
    const staged = visualAppReducer(pinnedState, {
      type: "changeset.staged",
      operation: rename("model.yaml", "Q1", "A"),
    });
    const refreshed = visualAppReducer(staged, {
      type: "model.received",
      views: [],
      model: model("choices", { "model.yaml": replaced, "other.yaml": other }),
    });
    const again = visualAppReducer(refreshed, {
      type: "changeset.staged",
      operation: rename("model.yaml", "Q1", "B"),
    });

    expect(again.pendingChangeset.sourceDigests).toEqual({
      "model.yaml": held,
    });
  });

  it("stops vouching for a document once its last row is discarded", () => {
    const staged = [
      rename("model.yaml", "Q1", "A"),
      rename("other.yaml", "Q2", "B"),
    ].reduce(
      (state, operation) =>
        visualAppReducer(state, { type: "changeset.staged", operation }),
      pinnedState,
    );
    expect(Object.keys(staged.pendingChangeset.sourceDigests)).toEqual([
      "model.yaml",
      "other.yaml",
    ]);

    const discarded = visualAppReducer(staged, {
      type: "changeset.discarded",
      index: 1,
    });
    expect(discarded.pendingChangeset.sourceDigests).toEqual({
      "model.yaml": held,
    });
  });

  it("restores the pins a snapshot was staged against, not today's", () => {
    const staged = visualAppReducer(pinnedState, {
      type: "changeset.staged",
      operation: rename("model.yaml", "Q1", "A"),
    });
    const cleared = visualAppReducer(staged, { type: "changeset.cleared" });
    expect(cleared.pendingChangeset.sourceDigests).toEqual({});

    const undone = visualAppReducer(
      visualAppReducer(cleared, {
        type: "model.received",
        views: [],
        model: model("choices", { "model.yaml": replaced }),
      }),
      { type: "changeset.undone" },
    );
    expect(undone.pendingChangeset.sourceDigests).toEqual({
      "model.yaml": held,
    });
  });

  it("leaves a row unpinned when the model does not have the document", () => {
    const staged = visualAppReducer(pinnedState, {
      type: "changeset.staged",
      operation: rename("new.yaml", "Q1", "A"),
    });

    // Nothing to be stale against: `apply` creates it, and a pin nobody minted
    // would refuse a commit for a file that never existed.
    expect(staged.pendingChangeset.sourceDigests).toEqual({});
  });

  it("sends the rows and the digests they were staged against together", () => {
    const staged = visualAppReducer(pinnedState, {
      type: "changeset.staged",
      operation: rename("model.yaml", "Q1", "A"),
    });
    const input = visualBrowserInputFor({ kind: "commit-changeset" }, staged);

    expect(input).toMatchObject({
      type: "changeset.commit",
      payload: {
        operations: staged.pendingChangeset.operations,
        sourceDigests: { "model.yaml": held },
      },
    });
  });
});

describe("visualAppReducer conversation", () => {
  it("records the reviewer question verbatim and waits for the answer", () => {
    const next = visualAppReducer(activeState, {
      type: "chat.sent",
      text: "Why is <b>option B</b> cheaper?",
    });
    expect(next.transcript.at(-1)).toMatchObject({
      speaker: "reviewer",
      text: "Why is <b>option B</b> cheaper?",
    });
    expect(next.composerEnabled).toBe(false);
  });

  it("reopens the composer when the agent answers", () => {
    const asked = visualAppReducer(activeState, {
      type: "chat.sent",
      text: "Why is option B cheaper?",
    });
    const next = visualAppReducer(asked, {
      type: "chat.received",
      id: "r1",
      text: "Option B reuses the existing queue.",
    });
    expect(next.transcript.at(-1)).toMatchObject({
      id: "r1",
      speaker: "agent",
      text: "Option B reuses the existing queue.",
    });
    expect(next.composerEnabled).toBe(true);
  });

  it("gives every transcript record its own key", () => {
    const first = visualAppReducer(activeState, {
      type: "chat.sent",
      text: "one",
    });
    const second = visualAppReducer(first, { type: "chat.sent", text: "one" });
    const keys = second.transcript.map((entry) => entry.id);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("presents choices and closes them the moment one is selected", () => {
    const presented = visualAppReducer(activeState, {
      type: "choice.presented",
      choice: {
        choiceId: "delivery",
        question: "Which delivery design should we keep?",
        options: [
          { id: "option-a", label: "Isolated worker" },
          { id: "option-b", label: "Shared queue" },
        ],
      },
    });
    expect(presented.choices?.options).toHaveLength(2);
    expect(presented.composerEnabled).toBe(true);

    const chosen = visualAppReducer(presented, {
      type: "choice.sent",
      optionId: "option-b",
    });
    expect(chosen.choices).toBe(null);
    expect(chosen.transcript.at(-1)).toMatchObject({
      speaker: "reviewer",
      text: "Shared queue",
    });
    expect(chosen.composerEnabled).toBe(false);
  });

  describe("after a choice, every later record keeps its own key", () => {
    const present = (state: VisualAppState, choiceId: string) =>
      visualAppReducer(state, {
        type: "choice.presented",
        choice: {
          choiceId,
          question: "Which delivery design should we keep?",
          options: [
            { id: "option-a", label: "Isolated worker" },
            { id: "option-b", label: "Shared queue" },
          ],
        },
      });

    const chosen = visualAppReducer(present(activeState, "first"), {
      type: "choice.sent",
      optionId: "option-b",
    });

    const unique = (state: VisualAppState) => {
      const keys = state.transcript.map((record) => record.id);
      expect(new Set(keys).size).toBe(keys.length);
    };

    it("records a second choice beside the first", () => {
      const next = visualAppReducer(present(chosen, "second"), {
        type: "choice.sent",
        optionId: "option-a",
      });
      expect(next.transcript.map((record) => record.text)).toEqual([
        "Shared queue",
        "Isolated worker",
      ]);
      unique(next);
    });

    it("records a question asked after a choice", () => {
      const next = visualAppReducer(chosen, {
        type: "chat.sent",
        text: "What does that cost?",
      });
      expect(next.transcript.map((record) => record.text)).toEqual([
        "Shared queue",
        "What does that cost?",
      ]);
      unique(next);
    });

    it("still shows the End notice after a choice", () => {
      const next = visualAppReducer(chosen, { type: "end.requested" });
      expect(next.transcript.map((record) => record.text)).toEqual([
        "Shared queue",
        VISUAL_END_NOTICE,
      ]);
      unique(next);
    });
  });

  it("reports agent status without disturbing the transcript", () => {
    const next = visualAppReducer(activeState, {
      type: "status.received",
      status: { state: "compiling", detail: "Rendering option B" },
    });
    expect(next.agentStatus).toEqual({
      state: "compiling",
      detail: "Rendering option B",
    });
    expect(next.transcript).toBe(activeState.transcript);
  });

  it("drops the agent status once the turn it described is answered", () => {
    const thinking = visualAppReducer(
      visualAppReducer(activeState, { type: "chat.sent", text: "why?" }),
      { type: "status.received", status: { state: "thinking" } },
    );
    expect(thinking.agentStatus).not.toBe(null);
    // The reviewer must never be told the agent is still thinking about a
    // question it has already answered.
    expect(
      visualAppReducer(thinking, {
        type: "chat.received",
        id: "r2",
        text: "Because it reuses the intake path.",
      }).agentStatus,
    ).toBe(null);
    expect(
      visualAppReducer(thinking, {
        type: "choice.presented",
        choice: { choiceId: "c", question: "Which?", options: [] },
      }).agentStatus,
    ).toBe(null);
    expect(
      visualAppReducer(thinking, {
        type: "diagnostic.received",
        diagnostics: [compileDiagnostic],
      }).agentStatus,
    ).toBe(null);
  });

  it("records the handoff summary the agent closed with", () => {
    const next = visualAppReducer(activeState, {
      type: "handoff.received",
      id: "r9",
      handoff: {
        summary: "Option B confirmed",
        confirmedDecisions: ["Reuse the shared queue"],
        requestedChanges: [],
        unresolvedQuestions: [],
        finalViews: ["option-b"],
      },
    });
    expect(next.handoff?.summary).toBe("Option B confirmed");
    expect(next.transcript.at(-1)).toMatchObject({
      speaker: "agent",
      text: "Option B confirmed",
    });
  });
});

describe("visualAppReducer acknowledgement and refusal", () => {
  it("tracks the highest sequence the server acknowledged", () => {
    const first = visualAppReducer(activeState, {
      type: "event.acknowledged",
      sequence: 2,
    });
    expect(first.lastSequence).toBe(2);
    // A late acknowledgement for an earlier event never rewinds the browser's
    // view of the journal, because that view is what every frame carries.
    expect(
      visualAppReducer(first, { type: "event.acknowledged", sequence: 1 })
        .lastSequence,
    ).toBe(2);
  });

  it("shuts the composer for good when the server freezes input", () => {
    const next = visualAppReducer(activeState, {
      type: "input.refused",
      diagnostics: [compileDiagnostic],
      frozen: true,
    });
    expect(next.frozen).toBe(true);
    expect(next.composerEnabled).toBe(false);
    expect(next.diagnostics).toEqual([compileDiagnostic]);
  });

  it("leaves the composer open when a single frame was refused", () => {
    const next = visualAppReducer(activeState, {
      type: "input.refused",
      diagnostics: [compileDiagnostic],
      frozen: false,
    });
    expect(next.frozen).toBe(false);
    expect(next.composerEnabled).toBe(true);
  });

  it("shows every reason one frame was refused, not only the last", () => {
    const next = applyFrame(activeState, {
      kind: "rejected",
      diagnostics: [compileDiagnostic, secondDiagnostic],
      frozen: "pending-events",
    });
    expect(next.diagnostics).toEqual([compileDiagnostic, secondDiagnostic]);
    expect(next.frozen).toBe(true);
    expect(next.composerEnabled).toBe(false);
  });

  it("retires a commit the server refused, on the rows it refused", () => {
    const staged = visualAppReducer(activeState, {
      type: "changeset.staged",
      operation: {
        op: "update-concept",
        document: "model.yaml",
        concept: { id: "Q1", name: " " },
      } as const,
    });
    const sent = visualAppReducer(staged, { type: "changeset.commit.sent" });
    expect(sent.commitStatus).toBe("committing");
    // The gate refuses a blank name at ingress, so no `apply-result` follows:
    // without the refusal answering the commit, the button never comes back.
    const refused = visualAppReducer(sent, {
      type: "input.refused",
      refused: "changeset.commit",
      diagnostics: [compileDiagnostic],
      frozen: false,
    });
    expect(refused.commitStatus).toBe("idle");
    expect(refused.commitDiagnostics).toEqual([compileDiagnostic]);
    expect(refused.pendingChangeset.operations).toHaveLength(1);
  });

  it("leaves controls the refusal did not name alone", () => {
    const staged = visualAppReducer(activeState, {
      type: "changeset.staged",
      operation: {
        op: "update-concept",
        document: "model.yaml",
        concept: { id: "Q1", name: "Renamed" },
      } as const,
    });
    const sent = visualAppReducer(staged, { type: "changeset.commit.sent" });
    const refused = visualAppReducer(sent, {
      type: "input.refused",
      refused: "chat.message",
      diagnostics: [compileDiagnostic],
      frozen: false,
    });

    // A refused chat message says nothing about a commit the server has not
    // answered yet: retiring it here would put the button back while the
    // batch is still in flight.
    expect(refused.commitStatus).toBe("committing");
    expect(refused.commitDiagnostics).toBeNull();
  });
});

describe("visualBrowserInputFor", () => {
  it("carries the last acknowledged sequence on every browser frame", () => {
    const acknowledged = visualAppReducer(activeState, {
      type: "event.acknowledged",
      sequence: 7,
    });
    const frames: readonly VisualBrowserInput[] = [
      visualBrowserInputFor(
        { kind: "chat", text: "Why option B?" },
        acknowledged,
      ),
      visualBrowserInputFor(
        { kind: "choice", choiceId: "delivery", optionId: "option-b" },
        acknowledged,
      ),
      visualBrowserInputFor(
        { kind: "navigate", viewId: "option-b" },
        acknowledged,
      ),
      visualBrowserInputFor({ kind: "end" }, acknowledged),
      // #515, ADR 0151: a delegated question is a chat turn by another door.
      visualBrowserInputFor(
        {
          kind: "delegate",
          payload: {
            questionId: "core-enrichment#stakeholder-unconcerned",
            subjectId: "operations-director",
            question: "What does Operations director care about here?",
          },
        },
        acknowledged,
      ),
    ];
    expect(frames.map((frame) => frame.lastAcknowledgedSequence)).toEqual([
      7, 7, 7, 7, 7,
    ]);
    expect(frames.map((frame) => frame.type)).toEqual([
      "chat.message",
      "choice.selected",
      "view.navigate",
      "session.end",
      "question.delegate",
    ]);
  });

  it("never asks the agent for attention on a local drill-down", () => {
    expect(
      visualBrowserInputFor(
        { kind: "navigate", viewId: "option-b" },
        activeState,
      ),
    ).toEqual({
      type: "view.navigate",
      lastAcknowledgedSequence: 0,
      payload: { viewId: "option-b", requiresAttention: false },
    });
  });

  it("ends only for the reason the reviewer chose", () => {
    expect(visualBrowserInputFor({ kind: "end" }, activeState)).toEqual({
      type: "session.end",
      lastAcknowledgedSequence: 0,
      payload: { reason: "user-ended" },
    });
  });
});

describe("visualAppActionsForFrame", () => {
  const actionsFor = (frame: VisualServerFrame) =>
    visualAppActionsForFrame(frame);

  // #515, ADR 0151: the agent answers a delegated question by proposing, and
  // the browser stages what it proposed for the reviewer to commit.
  it("stages a proposed batch as rows and shows the note", () => {
    const operations = [
      {
        op: "add-relationship",
        document: ".yarramate/architecture/main.yaml",
        relationship: {
          id: "director-influences-fleet",
          kind: "influence",
          from: "operations-director",
          to: "ageing-meter-fleet",
        },
      },
    ] as const;
    expect(
      actionsFor({
        kind: "response",
        response: {
          format: "yarramate/visual-response/v1",
          sessionId: "s",
          responseId: "r1",
          eventId: "e1",
          type: "operations.propose",
          timestamp: "2026-09-13T00:00:00.000Z",
          payload: { note: "The director cares about billing accuracy.", operations },
        },
      }),
    ).toEqual([
      { type: "chat.received", id: "r1", text: "The director cares about billing accuracy." },
      { type: "changeset.staged", operation: operations[0] },
    ]);
  });

  it("loads the session from a ready frame", () => {
    expect(actionsFor({ kind: "ready", snapshot: serverSnapshot })).toEqual([
      {
        type: "session.loaded",
        snapshot: visualAppSnapshotFrom(serverSnapshot),
      },
    ]);
  });

  it("acknowledges an accepted event", () => {
    expect(
      actionsFor({ kind: "accepted", sequence: 3, eventId: "e3" }),
    ).toEqual([{ type: "event.acknowledged", sequence: 3 }]);
  });

  it("refuses input and reports whether the session froze", () => {
    expect(
      actionsFor({
        kind: "rejected",
        diagnostics: [compileDiagnostic],
        frozen: "pending-events",
      }),
    ).toEqual([
      {
        type: "input.refused",
        diagnostics: [compileDiagnostic],
        frozen: true,
      },
    ]);
  });

  it("carries every diagnostic of a refused frame in one refusal", () => {
    expect(
      actionsFor({
        kind: "rejected",
        diagnostics: [compileDiagnostic, secondDiagnostic],
      }),
    ).toEqual([
      {
        type: "input.refused",
        diagnostics: [compileDiagnostic, secondDiagnostic],
        frozen: false,
      },
    ]);
  });

  it("names the input a refusal ended when the frame says which", () => {
    expect(
      actionsFor({
        kind: "rejected",
        refused: "changeset.commit",
        diagnostics: [compileDiagnostic],
      }),
    ).toEqual([
      {
        type: "input.refused",
        refused: "changeset.commit",
        diagnostics: [compileDiagnostic],
        frozen: false,
      },
    ]);
  });

  it("replaces the rendered model from a model frame", () => {
    const rendered = model("choices");
    expect(actionsFor({ kind: "model", model: rendered, views: [] })).toEqual([
      { type: "model.received", model: rendered, views: [] },
    ]);
  });

  it("closes the session from a closing frame", () => {
    expect(actionsFor({ kind: "closing", reason: "user-ended" })).toEqual([
      { type: "session.closed", reason: "user-ended" },
    ]);
  });

  it("carries the host's sentence from a closing frame into the closed state (#545)", () => {
    const actions = actionsFor({
      kind: "closing",
      reason: "host-ended",
      message: "You were removed from this workspace.",
    });
    expect(actions).toEqual([
      {
        type: "session.closed",
        reason: "host-ended",
        message: "You were removed from this workspace.",
      },
    ]);
    const closed = visualAppReducer(initialVisualAppState, actions[0]!);
    expect(closed.lifecycle).toBe("closed");
    expect(closed.closedReason).toBe("host-ended");
    expect(closed.closedMessage).toBe("You were removed from this workspace.");
    // A frame with no sentence leaves the shell its own.
    const plain = visualAppReducer(initialVisualAppState, {
      type: "session.closed",
      reason: "user-ended",
    });
    expect(plain.closedMessage).toBeNull();
  });

  it("turns each agent response into the record it belongs to", () => {
    expect(
      actionsFor({
        kind: "response",
        response: {
          ...responseEnvelope,
          type: "chat.response",
          payload: { text: "Option B reuses the queue" },
        },
      }),
    ).toEqual([
      {
        type: "chat.received",
        id: responseEnvelope.responseId,
        text: "Option B reuses the queue",
      },
    ]);
    expect(
      actionsFor({
        kind: "response",
        response: {
          ...responseEnvelope,
          type: "agent.status",
          payload: { state: "thinking" },
        },
      }),
    ).toEqual([{ type: "status.received", status: { state: "thinking" } }]);
    expect(
      actionsFor({
        kind: "response",
        response: {
          ...responseEnvelope,
          type: "diagnostic",
          payload: { diagnostics: [compileDiagnostic] },
        },
      }),
    ).toEqual([
      { type: "diagnostic.received", diagnostics: [compileDiagnostic] },
    ]);
  });
});

describe("visualAppReducer filter state", () => {
  const query: ProjectionQuery = { subjects: ["Q1"] };
  const matchedIds = ["node1", "node2", "node3"];

  it("initializes with no active filter", () => {
    expect(initialVisualAppState.activeFilter).toBe(null);
    expect(initialVisualAppState.quickFilterText).toBe("");
  });

  it("applies a filter with panel source from filter-result frame", () => {
    const actions = visualAppActionsForFrame({
      kind: "filter-result",
      result: { query, matchedIds, excluded: [] },
    });
    const filtered = actions.reduce(
      (state, action) => visualAppReducer(state, action),
      activeState,
    );
    // A panel filter draws something no view describes (ADR 0170).
    expect(filtered.activeFilter).toEqual({
      query,
      matchedIds,
      excluded: [],
      source: "panel",
      picture: { viewId: "", own: false },
    });
  });
  it("applies a filter with chat source from chat response", () => {
    const actions = visualAppActionsForFrame({
      kind: "response",
      response: {
        ...responseEnvelope,
        type: "chat.response",
        payload: {
          text: "Here are results",
          appliedQuery: { query, matchedIds },
        },
      },
    });
    const filtered = actions.reduce(
      (state, action) => visualAppReducer(state, action),
      activeState,
    );
    expect(filtered.activeFilter).toEqual({
      query,
      matchedIds,
      // Unknown rather than empty: a chat turn's `appliedQuery` is a
      // schema-bound document that carries a match set and no reasons, so
      // claiming the query dropped nothing would be an invention.
      excluded: null,
      source: "chat",
      picture: { viewId: "", own: false },
    });
  });

  it("labels a filter result with the origin the browser recorded", () => {
    const frame = {
      kind: "filter-result",
      result: { query, matchedIds, excluded: [] },
    } as const;
    expect(visualAppActionsForFrame(frame, "view")).toEqual([
      { type: "filter.applied", query, matchedIds, excluded: [], source: "view" },
    ]);
    expect(visualAppActionsForFrame(frame)).toEqual([
      { type: "filter.applied", query, matchedIds, excluded: [], source: "panel" },
    ]);
  });

  it("keeps the named view standing when the view's own query lands", () => {
    const filtered = visualAppReducer(activeState, {
      type: "filter.applied",
      query,
      matchedIds,
      excluded: [],
      source: "view",
    });
    expect(filtered.activeView).toBe(activeState.activeView);
  });

  it("keeps the named view standing while its own query is being edited", () => {
    // The query tab stages an edit against the view it is editing, so a
    // keystroke that made the app forget which view that was would take away
    // the document the edit is going to be written to.
    const filtered = visualAppReducer(activeState, {
      type: "filter.applied",
      query,
      matchedIds,
      excluded: [],
      source: "editor",
    });
    expect(filtered.activeView).toBe(activeState.activeView);
  });

  it("stops claiming the named view when the panel filters", () => {
    const filtered = visualAppReducer(activeState, {
      type: "filter.applied",
      query,
      matchedIds,
      excluded: [],
      source: "panel",
    });
    expect(activeState.activeView).not.toBe("");
    expect(filtered.activeView).toBe("");
  });

  it("stops claiming the named view when chat filters", () => {
    const filtered = visualAppReducer(activeState, {
      type: "filter.applied",
      query,
      matchedIds,
      excluded: [],
      source: "chat",
    });
    expect(filtered.activeView).toBe("");
  });

  it("clears the active filter on filter.cleared action", () => {
    const filtered = visualAppReducer(activeState, {
      type: "filter.applied",
      query,
      matchedIds,
      excluded: [],
      source: "panel",
    });
    expect(filtered.activeFilter).not.toBe(null);
    const cleared = visualAppReducer(filtered, {
      type: "filter.cleared",
    });
    expect(cleared.activeFilter).toBe(null);
  });

  it("does not clear quickFilterText when clearing the filter", () => {
    const withFilter = visualAppReducer(activeState, {
      type: "filter.applied",
      query,
      matchedIds,
      excluded: [],
      source: "panel",
    });
    const cleared = visualAppReducer(withFilter, {
      type: "filter.cleared",
    });
    // quickFilterText should remain unchanged
    expect(cleared.quickFilterText).toBe(activeState.quickFilterText);
  });

  it("replacing a filter with a new one updates the activeFilter", () => {
    const filtered1 = visualAppReducer(activeState, {
      type: "filter.applied",
      query,
      matchedIds: ["node1"],
      excluded: [],
      source: "panel",
    });
    const newQuery: ProjectionQuery = { subjects: ["Q2"] };
    const filtered2 = visualAppReducer(filtered1, {
      type: "filter.applied",
      query: newQuery,
      matchedIds: ["node4", "node5"],
      excluded: [],
      source: "chat",
    });
    expect(filtered2.activeFilter).toEqual({
      query: newQuery,
      matchedIds: ["node4", "node5"],
      excluded: [],
      source: "chat",
      picture: { viewId: "", own: false },
    });
  });

  it("sets quickFilterText on quickFilter.changed, independent of activeFilter", () => {
    const withFilter = visualAppReducer(activeState, {
      type: "filter.applied",
      query,
      matchedIds,
      excluded: [],
      source: "panel",
    });
    const typed = visualAppReducer(withFilter, {
      type: "quickFilter.changed",
      text: "checkout",
    });
    expect(typed.quickFilterText).toBe("checkout");
    expect(typed.activeFilter).toEqual(withFilter.activeFilter);
  });
});

describe("canReconnect", () => {
  it("reconnects inside the grace and stops at its edge", () => {
    const lostAt = 1_000_000;
    expect(canReconnect(lostAt, lostAt)).toBe(true);
    expect(canReconnect(lostAt, lostAt + RECONNECT_WINDOW_MS - 1)).toBe(true);
    expect(canReconnect(lostAt, lostAt + RECONNECT_WINDOW_MS)).toBe(false);
    expect(canReconnect(lostAt, lostAt + RECONNECT_WINDOW_MS + 60_000)).toBe(
      false,
    );
  });
});

/**
 * Saving a view is staged, not sent (ADR 0103). These replace the tests of the
 * `view.save` round trip: there is no pending save to hold, no result to match
 * back, and no notice to dismiss, because nothing has left the browser.
 */
describe("visualAppReducer view staging", () => {
  const write = (path: string, id = "current-engine"): VisualViewOperation => ({
    op: "write-view",
    path,
    projection: {
      format: "yarramate/projection/v1",
      id,
      version: "1.0",
      query: {},
      presentation: { title: "Current engine", description: "A view" },
    },
  });

  const staged = (
    operation: VisualViewOperation,
    from = initialVisualAppState,
  ) => visualAppReducer(from, { type: "changeset.viewStaged", operation });

  it("stages a view into the same changeset the model's rows go into", () => {
    const state = staged(write(".yarramate/projections/current-engine.yaml"));

    expect(state.pendingChangeset.viewOperations).toEqual([
      write(".yarramate/projections/current-engine.yaml"),
    ]);
    expect(state.pendingChangeset.operations).toEqual([]);
  });

  it("pins a view against the projection digests, not the source digests", () => {
    // `sourceDigests` means what the graph was compiled from, and a projection
    // is not part of that - pinning from the wrong map would silently vouch
    // for nothing at all.
    const path = ".yarramate/projections/current-engine.yaml";
    const loaded = visualAppReducer(initialVisualAppState, {
      type: "model.received",
      model: model("", { "main.yaml": "a".repeat(64) }, { [path]: "b".repeat(64) }),
      views: [],
    });

    expect(staged(write(path), loaded).pendingChangeset.sourceDigests).toEqual({
      [path]: "b".repeat(64),
    });
  });

  it("leaves a view the model has never seen unpinned, because the commit creates it", () => {
    const state = staged(write(".yarramate/projections/brand-new.yaml"));

    expect(state.pendingChangeset.sourceDigests).toEqual({});
  });

  it("replaces a row targeting the same document rather than queueing a second", () => {
    const path = ".yarramate/projections/current-engine.yaml";
    const once = staged(write(path));
    const twice = staged({ op: "delete-view", path }, once);

    expect(twice.pendingChangeset.viewOperations).toEqual([
      { op: "delete-view", path },
    ]);
  });

  it("discards a view row by its index in the tray, past the model's rows", () => {
    const path = ".yarramate/projections/current-engine.yaml";
    const withModelRow = visualAppReducer(initialVisualAppState, {
      type: "changeset.staged",
      operation: {
        op: "update-concept",
        document: "main.yaml",
        concept: { id: "api", name: "API" },
      },
    });
    const both = staged(write(path), withModelRow);
    expect(both.pendingChangeset.operations).toHaveLength(1);
    expect(both.pendingChangeset.viewOperations).toHaveLength(1);

    // Index 1 is the view row: model rows come first in the tray.
    const discarded = visualAppReducer(both, {
      type: "changeset.discarded",
      index: 1,
    });
    expect(discarded.pendingChangeset.operations).toHaveLength(1);
    expect(discarded.pendingChangeset.viewOperations).toEqual([]);

    // Index 0 is the model row, and discarding it leaves the view alone.
    const other = visualAppReducer(both, {
      type: "changeset.discarded",
      index: 0,
    });
    expect(other.pendingChangeset.operations).toEqual([]);
    expect(other.pendingChangeset.viewOperations).toHaveLength(1);
  });

  it("undoes across a mixed changeset", () => {
    const path = ".yarramate/projections/current-engine.yaml";
    const withModelRow = visualAppReducer(initialVisualAppState, {
      type: "changeset.staged",
      operation: {
        op: "update-concept",
        document: "main.yaml",
        concept: { id: "api", name: "API" },
      },
    });
    const both = staged(write(path), withModelRow);
    const undone = visualAppReducer(both, { type: "changeset.undone" });

    expect(undone.pendingChangeset.viewOperations).toEqual([]);
    expect(undone.pendingChangeset.operations).toHaveLength(1);
    expect(
      visualAppReducer(undone, { type: "changeset.redone" }).pendingChangeset
        .viewOperations,
    ).toHaveLength(1);
  });

  it("treats a changeset holding only a view as something to clear", () => {
    // A clear that stacked no undo step here would make a staged view the one
    // thing the reviewer could not get back.
    const both = staged(write(".yarramate/projections/current-engine.yaml"));
    const cleared = visualAppReducer(both, { type: "changeset.cleared" });

    expect(cleared.pendingChangeset.viewOperations).toEqual([]);
    expect(cleared.undoStack).toHaveLength(2);
    expect(
      visualAppReducer(cleared, { type: "changeset.undone" }).pendingChangeset
        .viewOperations,
    ).toHaveLength(1);
  });

  it("sends both lists in one commit", () => {
    const path = ".yarramate/projections/current-engine.yaml";
    const both = staged(write(path));
    const input = visualBrowserInputFor({ kind: "commit-changeset" }, both);

    expect(input.type).toBe("changeset.commit");
    expect(input.payload).toEqual(both.pendingChangeset);
  });

  it("counts a changeset holding only a view as something to commit", () => {
    // Found in a browser, not here: the commit button's own guard asked only
    // whether `operations` was empty, so pressing Commit on a staged view did
    // nothing at all and said nothing about why. Every control that asks "is
    // there anything to commit" has to ask it of both lists.
    expect(changesetIsEmpty(EMPTY_CHANGESET)).toBe(true);
    expect(
      changesetIsEmpty(
        staged(write(".yarramate/projections/current-engine.yaml"))
          .pendingChangeset,
      ),
    ).toBe(false);
    expect(
      changesetIsEmpty(
        visualAppReducer(initialVisualAppState, {
          type: "changeset.staged",
          operation: {
            op: "update-concept",
            document: "main.yaml",
            concept: { id: "api", name: "API" },
          },
        }).pendingChangeset,
      ),
    ).toBe(false);
  });
});

describe("filterToReresolve", () => {
  /**
   * The defect this exists to close: a filter is resolved against the model
   * the server held when it was asked, and a landed commit replaces that
   * model. Nothing re-asked, so the matched set went on describing the graph
   * as it was, and the canvas hid the subject the reviewer had just created.
   * The commit reported success and the diagram did not change.
   */
  const standing = (
    source: FilterSource,
    matchedIds: readonly string[] = ["checkout"],
  ): VisualAppState => ({
    ...initialVisualAppState,
    activeFilter: {
      query: { kinds: ["yarramate/core@0.1#applicationComponent"] },
      matchedIds,
      excluded: [],
      source,
      picture: { viewId: "", own: false },
    },
  });

  const modelFrame: VisualServerFrame = {
    kind: "model",
    model: model("all"),
    views: [],
  };

  it("asks the standing view query again when a model replaces the old one", () => {
    expect(filterToReresolve(modelFrame, standing("view"))).toEqual({
      query: { kinds: ["yarramate/core@0.1#applicationComponent"] },
      source: "view",
    });
  });

  it.each(["panel", "chat", "editor"] as const)(
    "re-asks a %s filter under the source that asked for it",
    (source) => {
      // A reviewer holding their own filter must not have the active view's
      // query put back underneath them, and a chat-issued narrowing must not
      // start reporting itself as the reviewer's own.
      expect(filterToReresolve(modelFrame, standing(source))?.source).toBe(source);
    },
  );

  it("re-asks a view with the query the commit just landed, not the held one", () => {
    // The defect: creating a subject stages the model row AND a row putting it
    // into the view's own `subjects:` list (#255). Both land, the projection on
    // disk names the new subject - and the browser re-asked the query it was
    // holding, which is the list as it was. The commit reported success and the
    // canvas did not change.
    const landedViews: readonly VisualViewSummary[] = [
      {
        id: "payment-flow",
        title: "Payment flow",
        description: "The hop",
        query: { subjects: ["checkout", "fraud-screening"] },
        presentation: {},
        path: ".yarramate/projections/payment-flow.yaml",
        subjectCount: 2,
      },
    ];

    expect(
      filterToReresolve(
        { kind: "model", model: model("all"), views: landedViews },
        {
          ...standing("view"),
          activeView: "payment-flow",
          activeFilter: {
            query: { subjects: ["checkout"] },
            matchedIds: ["checkout"],
            excluded: [],
            source: "view",
            picture: { viewId: "", own: false },
          },
        },
      ),
    ).toEqual({
      query: { subjects: ["checkout", "fraud-screening"] },
      source: "view",
    });
  });

  it("re-asks an EDITED view with the query the commit landed", () => {
    // The query tab edits the active view under its own source, and staging
    // that edit commits it like any other change. Re-asking the held query
    // there is the same defect as for a view: the projection on disk names the
    // edited query and the canvas goes on drawing the old one.
    expect(
      filterToReresolve(
        {
          kind: "model",
          model: model("all"),
          views: [
            {
              id: "payment-flow",
              title: "Payment flow",
              description: "",
              query: { subjects: ["checkout", "fraud-screening"] },
              presentation: {},
              path: ".yarramate/projections/payment-flow.yaml",
              subjectCount: 2,
            },
          ],
        },
        {
          ...standing("editor"),
          activeView: "payment-flow",
          activeFilter: {
            query: { subjects: ["checkout"] },
            matchedIds: ["checkout"],
            excluded: [],
            source: "editor",
            picture: { viewId: "", own: false },
          },
        },
      ),
    ).toEqual({
      query: { subjects: ["checkout", "fraud-screening"] },
      source: "editor",
    });
  });

  it("leaves a panel filter alone when a view's query lands underneath it", () => {
    // A reviewer holding their own query must not have the view's put back.
    const held = { kinds: ["yarramate/core@0.1#applicationComponent"] };

    expect(
      filterToReresolve(
        {
          kind: "model",
          model: model("all"),
          views: [
            {
              id: "payment-flow",
              title: "Payment flow",
              description: "",
              query: { subjects: ["checkout", "fraud-screening"] },
              presentation: {},
              path: ".yarramate/projections/payment-flow.yaml",
              subjectCount: 2,
            },
          ],
        },
        { ...standing("panel"), activeView: "payment-flow" },
      ),
    ).toEqual({ query: held, source: "panel" });
  });

  it("has nothing to re-ask when no filter is standing", () => {
    // Unfiltered draws everything, which a new subject joins by existing.
    expect(filterToReresolve(modelFrame, initialVisualAppState)).toBeNull();
  });

  it("never re-asks off a filter result, which is the answer to the question", () => {
    // The guard against asking forever: this frame is what a re-ask produces.
    expect(
      filterToReresolve(
        {
          kind: "filter-result",
          result: {
            query: { kinds: ["yarramate/core@0.1#applicationComponent"] },
            matchedIds: ["checkout", "payment-gateway"],
            excluded: [],
          },
        },
        standing("view"),
      ),
    ).toBeNull();
  });

  it("re-asks off nothing but a model", () => {
    for (const frame of [
      { kind: "accepted", sequence: 1 },
      { kind: "rejected", reason: "nope" },
      { kind: "closing", reason: "user-ended" },
    ] as unknown as VisualServerFrame[]) {
      expect(filterToReresolve(frame, standing("view"))).toBeNull();
    }
  });
});

/**
 * A subject into or out of one view's own membership list (#255).
 *
 * Composed by the reducer rather than by the caller, because a second edit has
 * to be composed on top of the first: view rows replace by path, so a caller
 * composing from the saved document would drop the subject it staged a moment
 * ago and never say so.
 */
describe("visualAppReducer view membership", () => {
  const PATH = ".yarramate/projections/payment-flow.yaml";

  const view = (
    query: VisualViewSummary["query"],
  ): VisualViewSummary => ({
    id: "payment-flow",
    title: "Payment flow",
    description: "The hop",
    query,
    presentation: { title: "Payment flow", description: "The hop" },
    path: PATH,
    subjectCount: 2,
  });

  const on = (
    query: VisualViewSummary["query"] = { subjects: ["checkout", "ledger"] },
  ): VisualAppState => ({
    ...initialVisualAppState,
    activeView: "payment-flow",
    views: [view(query)],
  });

  const stage = (
    state: VisualAppState,
    subjectId: string,
    membership: "add" | "remove",
  ) =>
    visualAppReducer(state, {
      type: "changeset.viewMembership",
      viewId: "payment-flow",
      subjectId,
      membership,
    });

  const subjectsOf = (state: VisualAppState) => {
    const operation = state.pendingChangeset.viewOperations[0];
    return operation?.op === "write-view"
      ? operation.projection.query.subjects
      : undefined;
  };

  it("stages the view's document with one more subject in it", () => {
    const state = stage(on(), "fraud-screening", "add");

    expect(state.pendingChangeset.viewOperations).toHaveLength(1);
    expect(state.pendingChangeset.viewOperations[0]?.path).toBe(PATH);
    expect(subjectsOf(state)).toEqual([
      "checkout",
      "ledger",
      "fraud-screening",
    ]);
  });

  // Five of the six ApertureX reference views declare no description, and
  // the editor reads that back as "". Writing "" into the document made the
  // membership write a schema violation (YM201) and the commit dead (#509).
  it("stages a document the schema accepts for a view that declares no description (#509)", () => {
    const undescribed: VisualViewSummary = {
      id: "api-tiers",
      title: "API tiers",
      description: "",
      query: { subjects: ["checkout", "ledger"] },
      presentation: {
        title: "API tiers",
        layout: "layered",
        nesting: ["composition", "assignment"],
      },
      path: ".yarramate/projections/api-tiers.yaml",
      subjectCount: 2,
    };
    const state = visualAppReducer(
      { ...initialVisualAppState, activeView: "api-tiers", views: [undescribed] },
      {
        type: "changeset.viewMembership",
        viewId: "api-tiers",
        subjectId: "fraud-screening",
        membership: "add",
      },
    );
    const operation = state.pendingChangeset.viewOperations[0];
    expect(operation?.op).toBe("write-view");
    if (operation?.op !== "write-view") return;
    expect(validateProjection(operation.projection), JSON.stringify(validateProjection.errors)).toBe(true);
    expect("description" in (operation.projection.presentation ?? {})).toBe(false);
    // The declaration rides through untouched apart from the membership.
    expect(operation.projection.presentation).toEqual({
      title: "API tiers",
      layout: "layered",
      nesting: ["composition", "assignment"],
    });
    expect(operation.projection.query.subjects).toEqual(["checkout", "ledger", "fraud-screening"]);
  });

  it("composes a second edit on top of the first, not on the saved document", () => {
    // The defect this exists to close: rows replace by path, so composing the
    // second edit from the saved view would silently drop the first.
    const twice = stage(stage(on(), "fraud-screening", "add"), "refunds", "add");

    expect(twice.pendingChangeset.viewOperations).toHaveLength(1);
    expect(subjectsOf(twice)).toEqual([
      "checkout",
      "ledger",
      "fraud-screening",
      "refunds",
    ]);
  });

  it("drops the row when the membership comes back to what is on disk", () => {
    // Lifting a newly stated veto restores the original document. Remove
    // retains its seed, so even a last-seed removal can be reversed (#734).
    const undone = stage(
      stage(on(), "checkout", "remove"),
      "checkout",
      "add",
    );

    expect(undone.pendingChangeset.viewOperations).toEqual([]);
  });

  it("says nothing to a view that describes its subjects with facets", () => {
    // The rule lives here rather than in the shell: a caller that had to know
    // which views enumerate is a caller that can forget.
    const described = stage(on({ layers: ["application"] }), "checkout", "add");

    expect(described.pendingChangeset.viewOperations).toEqual([]);
    expect(described.undoStack).toEqual([]);
  });

  it("says nothing when no view is active, or the view has gone", () => {
    const noView = visualAppReducer(initialVisualAppState, {
      type: "changeset.viewMembership",
      viewId: "",
      subjectId: "checkout",
      membership: "add",
    });

    expect(noView).toBe(initialVisualAppState);
  });

  it("says nothing when the list already holds the subject", () => {
    expect(stage(on(), "checkout", "add").pendingChangeset.viewOperations).toEqual(
      [],
    );
  });

  it("is undoable like every other staged row", () => {
    const state = stage(on(), "fraud-screening", "add");
    const undone = visualAppReducer(state, { type: "changeset.undone" });

    expect(undone.pendingChangeset.viewOperations).toEqual([]);
    expect(
      visualAppReducer(undone, { type: "changeset.redone" }).pendingChangeset
        .viewOperations,
    ).toHaveLength(1);
  });

  it("keeps the view's other fields, so a membership edit is not a rewrite", () => {
    const state = stage(
      on({ subjects: ["checkout"], relationships: "connected" }),
      "ledger",
      "add",
    );
    const operation = state.pendingChangeset.viewOperations[0];

    expect(operation?.op === "write-view" ? operation.projection : null)
      .toMatchObject({
        id: "payment-flow",
        query: { relationships: "connected" },
        presentation: { title: "Payment flow" },
      });
  });
});

describe("activeViewMembership", () => {
  const PATH = ".yarramate/projections/payment-flow.yaml";
  const summary: VisualViewSummary = {
    id: "payment-flow",
    title: "Payment flow",
    description: "The hop",
    query: { subjects: ["checkout"] },
    presentation: {},
    path: PATH,
    subjectCount: 1,
  };

  it("is the active view's list where the view enumerates", () => {
    expect(
      activeViewMembership({
        ...initialVisualAppState,
        activeView: "payment-flow",
        views: [summary],
      }),
    ).toEqual({ kind: "enumerated", subjects: ["checkout"] });
  });

  it("is null only where no view is active", () => {
    expect(
      activeViewMembership({ ...initialVisualAppState, views: [summary] }),
    ).toBeNull();
  });

  // A faceted view is told what it holds through `exclude`, the exception a
  // rule cannot state (#267, ADR 0122). It used to answer null here, which
  // took the whole View group off the menu on half the authored views.
  it("is the exclusion list where the view describes its subjects", () => {
    expect(
      activeViewMembership({
        ...initialVisualAppState,
        activeView: "payment-flow",
        views: [{ ...summary, query: { layers: ["application"] } }],
      }),
    ).toEqual({ kind: "faceted", excluded: [] });
    expect(
      activeViewMembership({
        ...initialVisualAppState,
        activeView: "payment-flow",
        views: [
          {
            ...summary,
            query: { layers: ["application"], exclude: ["ledger"] },
          },
        ],
      }),
    ).toEqual({ kind: "faceted", excluded: ["ledger"] });
  });

  it("reads through the staged row, so a menu never offers the same edit twice", () => {
    // A reviewer who has just added a subject and right-clicks it again must
    // be offered Remove; the saved list would offer Add a second time and
    // stage nothing.
    const staged = visualAppReducer(
      { ...initialVisualAppState, activeView: "payment-flow", views: [summary] },
      {
        type: "changeset.viewMembership",
        viewId: "payment-flow",
        subjectId: "ledger",
        membership: "add",
      },
    );

    expect(activeViewMembership(staged)).toEqual({
      kind: "enumerated",
      subjects: ["checkout", "ledger"],
    });
  });

  it("retains an added seed and its later veto as an explicit pending document", () => {
    let state: VisualAppState = {
      ...initialVisualAppState, activeView: summary.id, views: [summary],
    };
    for (const membership of ["add", "remove"] as const) state = visualAppReducer(state, {
      type: "changeset.viewMembership", viewId: summary.id, subjectId: "ledger", membership,
    });
    expect(state.pendingChangeset.viewOperations).toHaveLength(1);
    expect(state.pendingChangeset.viewOperations[0]).toMatchObject({ projection: {
      query: { subjects: ["checkout", "ledger"], exclude: ["ledger"] },
    } });
    expect(activeViewMembership(state)).toEqual({ kind: "enumerated", subjects: ["checkout"] });
  });

  // The same motion on a faceted view, staged through the same action: the
  // reducer writes to `exclude` because `withMembership` reads the query it is
  // handed, and the menu is offered Add next time round.
  it("stages a removal from a faceted view as an exclusion", () => {
    const faceted = { ...summary, query: { layers: ["application"] } };
    const staged = visualAppReducer(
      { ...initialVisualAppState, activeView: "payment-flow", views: [faceted] },
      {
        type: "changeset.viewMembership",
        viewId: "payment-flow",
        subjectId: "ledger",
        membership: "remove",
      },
    );

    expect(activeViewMembership(staged)).toEqual({
      kind: "faceted",
      excluded: ["ledger"],
    });
  });
});

describe("a membership edit under a rename", () => {
  const PATH = ".yarramate/projections/payment-flow.yaml";
  const summary: VisualViewSummary = {
    id: "payment-flow",
    title: "Payment flow",
    description: "The hop",
    query: { subjects: ["checkout"] },
    presentation: { title: "Payment flow", description: "The hop" },
    path: PATH,
    subjectCount: 1,
  };
  const renamed: VisualViewOperation = {
    op: "write-view",
    path: PATH,
    projection: {
      format: "yarramate/projection/v1",
      id: "payment-flow",
      version: "1.0",
      query: { subjects: ["checkout"] },
      presentation: { title: "Payments", description: "The hop" },
    },
  };

  it("keeps the rename when the membership is put back", () => {
    // One row per document, so the two edits share a row. Dropping it because
    // the LIST came back to what is on disk would silently discard a rename
    // the reviewer never undid.
    const base: VisualAppState = {
      ...initialVisualAppState,
      activeView: "payment-flow",
      views: [summary],
    };
    const withRename = visualAppReducer(base, {
      type: "changeset.viewStaged",
      operation: renamed,
    });
    const removed = visualAppReducer(withRename, {
      type: "changeset.viewMembership",
      viewId: "payment-flow",
      subjectId: "checkout",
      membership: "remove",
    });
    const restored = visualAppReducer(removed, {
      type: "changeset.viewMembership",
      viewId: "payment-flow",
      subjectId: "checkout",
      membership: "add",
    });

    expect(restored.pendingChangeset.viewOperations).toEqual([renamed]);
  });
});

// Whose picture a filter answer drew (ADR 0170, rules 1 to 3). The record is
// written for the view this names, and a layout places boxes in it only where
// `own` says the picture is that view's whole own.
describe("which view a filter answer's picture belongs to", () => {
  const summary = (
    id: string,
    query: VisualViewSummary["query"],
    showResponsibility?: boolean,
  ): VisualViewSummary => ({
    id,
    title: id,
    description: "",
    query,
    presentation: {
      title: id,
      description: "",
      ...(showResponsibility === undefined ? {} : { showResponsibility }),
    },
    path: `.yarramate/projections/${id}.yaml`,
    subjectCount: 1,
  });
  const apps = summary("apps", { layers: ["application"] });
  const actors = summary("actors", { layers: ["business"] });
  const stateOf = (activeView: string, views: readonly VisualViewSummary[]) => ({
    views,
    activeView,
  });
  const answer = (
    q: ProjectionQuery,
    source: FilterSource = "view",
    showResponsibility?: boolean,
  ) => ({
    query: q,
    source,
    ...(showResponsibility === undefined ? {} : { showResponsibility }),
  });

  it("is the view whose query it repeats, and its own picture", () => {
    expect(pictureOf(stateOf("apps", [apps, actors]), answer({ layers: ["application"] }, "view", false))).toEqual({
      viewId: "apps",
      own: true,
    });
  });

  it("is the same whatever order the query's keys were written in (rule 1)", () => {
    const two = summary("two", { layers: ["application"], kinds: ["node"] });
    expect(
      pictureOf(stateOf("two", [two]), answer({ kinds: ["node"], layers: ["application"] }, "view", false)).own,
    ).toBe(true);
  });

  it("is not the view's own when it was asked with another Responsibility setting (rule 1)", () => {
    // The answer repeats the query and not the setting; the editor remembers
    // which it asked with. A view that shows Responsibility, answered with the
    // setting off, is the same query drawing a different picture.
    const withResponsibility = summary("apps", { layers: ["application"] }, true);
    const open = stateOf("apps", [withResponsibility]);
    expect(pictureOf(open, answer({ layers: ["application"] }, "view", false))).toEqual({
      viewId: "apps",
      own: false,
    });
    expect(pictureOf(open, answer({ layers: ["application"] }, "view", true)).own).toBe(true);
    // An answer nobody can say the setting of is read as the setting being off.
    expect(pictureOf(stateOf("apps", [apps]), answer({ layers: ["application"] })).own).toBe(true);
    expect(pictureOf(open, answer({ layers: ["application"] })).own).toBe(false);
  });

  it("belongs to the open view when two views ask the same query (rule 2)", () => {
    const twin = summary("twin", { layers: ["application"] });
    expect(pictureOf(stateOf("twin", [apps, twin]), answer({ layers: ["application"] }, "view", false)).viewId).toBe("twin");
    expect(pictureOf(stateOf("apps", [apps, twin]), answer({ layers: ["application"] }, "view", false)).viewId).toBe("apps");
  });

  it("belongs to the view it was asked for, even after the reviewer opened another (rule 3)", () => {
    // B's answer lands while C is open: it is B's picture, not C's.
    expect(
      pictureOf(stateOf("actors", [apps, actors]), answer({ layers: ["application"] }, "view", false)),
    ).toEqual({ viewId: "apps", own: true });
  });

  it("belongs to no view when a panel, a chat or a focus asked", () => {
    for (const source of ["panel", "chat", "focus"] as const) {
      expect(pictureOf(stateOf("apps", [apps]), answer({ layers: ["application"] }, source, false))).toEqual({
        viewId: "",
        own: false,
      });
    }
  });

  it("belongs to the open view but is not its own while the query is being edited", () => {
    expect(
      pictureOf(stateOf("apps", [apps]), answer({ layers: ["application", "business"] }, "editor", false)),
    ).toEqual({ viewId: "apps", own: false });
    expect(pictureOf(stateOf("", [apps]), answer({ layers: ["x"] }, "editor", false))).toEqual({
      viewId: "",
      own: false,
    });
  });

  it("is the open view's own again once the edited query equals the view's, whatever asked (#662)", () => {
    // The query panel put the view's own query back: the same picture the view
    // draws when it is opened, so a layout over it is a layout of the view.
    expect(pictureOf(stateOf("apps", [apps]), answer({ layers: ["application"] }, "editor", false))).toEqual({
      viewId: "apps",
      own: true,
    });
    // The same two conditions as a view's answer: the Responsibility setting
    // it was asked with, and an ask that can be told from the others.
    const withResponsibility = summary("apps", { layers: ["application"] }, true);
    const open = stateOf("apps", [withResponsibility]);
    expect(pictureOf(open, answer({ layers: ["application"] }, "editor", false)).own).toBe(false);
    expect(pictureOf(open, answer({ layers: ["application"] }, "editor", true)).own).toBe(true);
    expect(
      pictureOf(stateOf("apps", [apps]), { ...answer({ layers: ["application"] }, "editor", false), tie: "ambiguous" }).own,
    ).toBe(false);
    // Another view's query in the open view's panel is the open view's edit,
    // not that other view's picture.
    expect(pictureOf(stateOf("actors", [apps, actors]), answer({ layers: ["application"] }, "editor", false))).toEqual({
      viewId: "actors",
      own: false,
    });
  });

  it("belongs to nobody when no view asks this query and it claims to be a view's", () => {
    expect(pictureOf(stateOf("apps", [apps]), answer({ layers: ["other"] }, "view", false)).viewId).toBe("");
  });

  it("is carried on the standing filter by the reducer", () => {
    const state: VisualAppState = {
      ...initialVisualAppState,
      views: [apps],
      activeView: "apps",
    };
    const next = visualAppReducer(state, {
      type: "filter.applied",
      query: { layers: ["application"] },
      matchedIds: ["a"],
      excluded: [],
      source: "view",
      showResponsibility: false,
    });
    expect(next.activeFilter?.picture).toEqual({ viewId: "apps", own: true });
  });
});

// An answer is tied to its ask by the query it repeats, never by its place in a
// queue, so an answer a host dropped, repeated, delayed or invented cannot leave
// later pictures tied to the wrong ask (ADR 0170, rule 1). Every doubt fails
// towards "not the view's own picture, nothing placed".
describe("settleAsk", () => {
  const q = (name: string): ProjectionQuery => ({ layers: [name] });
  const ask = (name: string, showResponsibility: boolean | undefined) => ({
    query: q(name),
    showResponsibility,
  });

  it("settles the ask that carried the query", () => {
    const settled = settleAsk([ask("a", false), ask("b", true)], q("b"));
    expect(settled.showResponsibility).toBe(true);
    expect(settled.tie).toBeUndefined();
  });

  it("a dropped answer: the newest ask is settled, the older ones are forgotten, and the lost one's late answer is unasked", () => {
    // `a` was asked, its answer never came; `b` was asked and answered.
    const first = settleAsk([ask("a", true), ask("b", false)], q("b"));
    expect(first.showResponsibility).toBe(false);
    expect(first.rest).toEqual([]);
    // If the lost answer turns up later it finds nobody who asked.
    expect(settleAsk(first.rest, q("a")).tie).toBe("unasked");
  });

  it("a duplicate answer: the second finds no ask and is unasked", () => {
    const first = settleAsk([ask("a", false)], q("a"));
    expect(first.tie).toBeUndefined();
    expect(settleAsk(first.rest, q("a")).tie).toBe("unasked");
  });

  it("an answer nobody asked for is unasked, and leaves the waiting asks alone", () => {
    const asks = [ask("a", true)];
    const settled = settleAsk(asks, q("z"));
    expect(settled.tie).toBe("unasked");
    expect(settled.showResponsibility).toBeUndefined();
    expect(settled.rest).toBe(asks);
  });

  it("an unasked answer in front of a waiting ask does not shift the ties of the ones behind it", () => {
    const asks = [ask("a", true), ask("b", false)];
    const stray = settleAsk(asks, q("z"));
    const a = settleAsk(stray.rest, q("a"));
    expect(a.showResponsibility).toBe(true);
    expect(settleAsk(a.rest, q("b")).showResponsibility).toBe(false);
  });

  it("two asks with the same query and different settings in flight together cannot be told apart: ambiguous, and neither answer is the view's own", () => {
    const asks = [ask("a", true), ask("a", false)];
    const first = settleAsk(asks, q("a"));
    expect(first.tie).toBe("ambiguous");
    expect(first.showResponsibility).toBeUndefined();
    // The second answer finds nothing waiting: unasked, so no view either.
    expect(settleAsk(first.rest, q("a")).tie).toBe("unasked");
  });

  it("two asks with the same query and the same setting are not ambiguous", () => {
    const settled = settleAsk([ask("a", false), ask("a", undefined)], q("a"));
    expect(settled.tie).toBeUndefined();
    expect(settled.showResponsibility).toBeUndefined();
  });

  it("reads the same query written in another key order", () => {
    const asks = [{ query: { layers: ["x"], kinds: ["k"] } as ProjectionQuery, showResponsibility: true }];
    expect(settleAsk(asks, { kinds: ["k"], layers: ["x"] } as ProjectionQuery).showResponsibility).toBe(true);
  });
});

describe("settleAsk remembers the asks it passes over (#670)", () => {
  const q = (name: string): ProjectionQuery => ({ layers: [name] });
  const ask = (name: string, showResponsibility: boolean | undefined, view?: string) => ({
    query: q(name),
    showResponsibility,
    ...(view === undefined ? {} : { view }),
  });

  it("an ask passed over is remembered with its query, setting and view; the settled one is not", () => {
    const settled = settleAsk([ask("a", true, "va"), ask("b", false, "vb")], q("b"));
    expect(settled.remembered).toEqual([ask("a", true, "va")]);
    expect(settled.rest).toEqual([]);
  });

  it("its late answer is that ask's: its setting, its view, no tie; and it is consumed once", () => {
    const first = settleAsk([ask("a", true, "va"), ask("b", false, "vb")], q("b"));
    const late = settleAsk(first.rest, q("a"), first.remembered);
    expect(late.tie).toBeUndefined();
    expect(late.showResponsibility).toBe(true);
    expect(late.view).toBe("va");
    expect(late.remembered).toEqual([]);
    expect(settleAsk(late.rest, q("a"), late.remembered).tie).toBe("unasked");
  });

  it("a live ask wins over a remembered one of the same query, and the remembered one stays", () => {
    const remembered = [ask("a", true, "old")];
    const settled = settleAsk([ask("a", false, "now")], q("a"), remembered);
    expect(settled.view).toBe("now");
    expect(settled.showResponsibility).toBe(false);
    expect(settled.remembered).toEqual(remembered);
  });

  it("an answer that matches neither a live nor a remembered ask is a push: unasked, nothing remembered or consumed", () => {
    const remembered = [ask("a", true, "va")];
    const push = settleAsk([ask("b", false, "vb")], q("z"), remembered);
    expect(push.tie).toBe("unasked");
    expect(push.view).toBeUndefined();
    expect(push.remembered).toBe(remembered);
  });

  it("two remembered asks of one query: the older answers first", () => {
    const remembered = [ask("a", false, "first"), ask("a", true, "second")];
    const one = settleAsk([], q("a"), remembered);
    expect(one.view).toBe("first");
    expect(one.showResponsibility).toBe(false);
    const two = settleAsk([], q("a"), one.remembered);
    expect(two.view).toBe("second");
    expect(two.showResponsibility).toBe(true);
  });

  it("is bounded: the last 8 are kept, the oldest let go first", () => {
    const names = Array.from({ length: 11 }, (_, i) => `q${i}`);
    const asks = names.map((name) => ask(name, false, `v-${name}`));
    // The last one is answered: the ten before it are passed over.
    const settled = settleAsk(asks, q("q10"));
    expect(settled.remembered).toHaveLength(REMEMBERED_ASKS);
    expect(REMEMBERED_ASKS).toBe(8);
    expect(settled.remembered.map((remembered) => remembered.view)).toEqual(names.slice(2, 10).map((name) => `v-${name}`));
    // The two let go are pushes now; the ones kept are recognised.
    expect(settleAsk([], q("q0"), settled.remembered).tie).toBe("unasked");
    expect(settleAsk([], q("q1"), settled.remembered).tie).toBe("unasked");
    expect(settleAsk([], q("q2"), settled.remembered).view).toBe("v-q2");
  });

  it("the bound holds across answers: remembered asks from earlier answers count", () => {
    let remembered: ReturnType<typeof settleAsk>["remembered"] = [];
    for (let i = 0; i < 20; i += 1) {
      remembered = settleAsk([ask(`o${i}`, false), ask(`n${i}`, false)], q(`n${i}`), remembered).remembered;
    }
    expect(remembered).toHaveLength(REMEMBERED_ASKS);
    expect(remembered[remembered.length - 1]!.query).toEqual(q("o19"));
  });

  it("two asks of one query under different settings stay ambiguous for the second answer too", () => {
    const first = settleAsk([ask("a", true, "v1"), ask("a", false, "v2")], q("a"));
    expect(first.tie).toBe("ambiguous");
    const second = settleAsk(first.rest, q("a"), first.remembered);
    expect(second.tie).toBe("ambiguous");
    expect(second.showResponsibility).toBeUndefined();
    expect(second.view).toBe("v1");
  });

  it("an ask of another query behind an ambiguous pair is remembered as it was, not ambiguous", () => {
    const settled = settleAsk([ask("a", true), ask("b", false, "vb"), ask("a", false)], q("a"));
    expect(settled.remembered.find((remembered) => remembered.view === "vb")).toEqual(ask("b", false, "vb"));
  });
});

describe("what a tied or untied answer's picture is", () => {
  const apps: VisualViewSummary = {
    id: "apps",
    title: "apps",
    description: "",
    query: { layers: ["application"] },
    presentation: { title: "apps", description: "" },
    path: ".yarramate/projections/apps.yaml",
    subjectCount: 1,
  };
  const open = { views: [apps], activeView: "apps" };
  const answer = { query: apps.query, source: "view" as const, showResponsibility: false };

  it("an unasked answer belongs to no view, even when a view asks that very query", () => {
    expect(pictureOf(open, { ...answer, tie: "unasked" })).toEqual({ viewId: "", own: false });
  });

  it("an ambiguous answer belongs to the view but is not its own", () => {
    expect(pictureOf(open, { ...answer, tie: "ambiguous" })).toEqual({ viewId: "apps", own: false });
  });

  it("the reducer carries the tie through to the standing filter", () => {
    const state: VisualAppState = { ...initialVisualAppState, views: [apps], activeView: "apps" };
    const next = visualAppReducer(state, {
      type: "filter.applied",
      query: apps.query,
      matchedIds: ["a"],
      excluded: [],
      source: "view",
      tie: "unasked",
    });
    expect(next.activeFilter?.picture).toEqual({ viewId: "", own: false });
    // The matches are still drawn: only the picture's owner is withheld.
    expect(next.activeFilter?.matchedIds).toEqual(["a"]);
  });

  it("the frame becomes an action that names the tie", () => {
    const actions = visualAppActionsForFrame(
      { kind: "filter-result", result: { query: apps.query, matchedIds: ["a"], excluded: [] } },
      "view",
      { tie: "ambiguous" },
    );
    expect(actions[0]).toMatchObject({ type: "filter.applied", tie: "ambiguous" });
  });
});

// A late answer for a view the reviewer has left is not drawn (#670). The rule
// itself, apart from the frames that feed it (`visual-session-frames.test.ts`).
describe("whether a filter answer is for a view already left (#670)", () => {
  const summary = (id: string, layer: string): VisualViewSummary => ({
    id,
    title: id,
    description: "",
    query: { layers: [layer] },
    presentation: { title: id, description: "" },
    path: `.yarramate/projections/${id}.yaml`,
    subjectCount: 1,
  });
  const apps = summary("apps", "application");
  const actors = summary("actors", "business");
  const on = (activeView: string) => ({ views: [apps, actors], activeView });

  it("an answer tied to a view's ask is drawn only while that view is open", () => {
    const answer = { query: apps.query, source: "view" as const, askedFor: "apps" };
    expect(answersAViewLeft(on("apps"), answer)).toBe(false);
    expect(answersAViewLeft(on("actors"), answer)).toBe(true);
    // No view open is not the view it was asked for either.
    expect(answersAViewLeft(on(""), answer)).toBe(true);
  });

  it("a view that is gone from the list has been left, whatever its query was", () => {
    const answer = { query: { layers: ["gone"] }, source: "view" as const, askedFor: "gone" };
    expect(answersAViewLeft(on(""), answer)).toBe(true);
  });

  it("an edit asked with no view open is drawn with none open, and not over a view opened since", () => {
    const answer = { query: { layers: ["x"] }, source: "editor" as const, askedFor: "" };
    expect(answersAViewLeft(on(""), answer)).toBe(false);
    expect(answersAViewLeft(on("apps"), answer)).toBe(true);
  });

  it("an answer tied to no ask is a push and is drawn, whatever views ask its query", () => {
    for (const open of ["apps", "actors", ""]) {
      expect(answersAViewLeft(on(open), {})).toBe(false);
    }
  });

  it("the reducer leaves the state exactly as it was", () => {
    const state: VisualAppState = {
      ...initialVisualAppState,
      views: [apps, actors],
      activeView: "actors",
    };
    const next = visualAppReducer(state, {
      type: "filter.applied",
      query: apps.query,
      matchedIds: ["a"],
      excluded: [],
      source: "view",
      askedFor: "apps",
    });
    expect(next).toBe(state);
  });

  it("settling an ask names the view it was asked for, and the frame's action carries it", () => {
    const asks = [{ query: apps.query, showResponsibility: false, view: "apps" }];
    const settled = settleAsk(asks, apps.query);
    expect(settled.view).toBe("apps");
    expect(settleAsk([{ query: apps.query, showResponsibility: false }], apps.query).view).toBeUndefined();
    const actions = visualAppActionsForFrame(
      { kind: "filter-result", result: { query: apps.query, matchedIds: ["a"], excluded: [] } },
      "view",
      { view: settled.view },
    );
    expect(actions[0]).toMatchObject({ type: "filter.applied", askedFor: "apps" });
  });
});

describe('a view edit builds on its staged document (#736)', () => {
  const view: VisualViewSummary = { id: 'v', path: '.yarramate/projections/v.yaml', title: 'Original',
    description: 'Original description', query: { subjects: ['a', 'b'], relationships: 'between' }, presentation: {}, subjectCount: 2 }
  const saved = { format: 'yarramate/projection/v1' as const, id: 'v', version: '1.0', query: view.query,
    presentation: { title: view.title, description: view.description } }
  const start = (): VisualAppState => ({ ...initialVisualAppState, views: [view],
    model: model('v', {}, { [view.path]: digest('a') }) })
  const write = (state: VisualAppState, edit: import('../src/visual-app/state.js').ViewEdit) => visualAppReducer(state, {
    type: 'changeset.viewStaged', operation: { op: 'write-view', path: view.path, projection: saved }, edit,
  })
  const producers = {
    panel: (s: VisualAppState) => write(s, base => ({ ...base, query: { ...base.query, kindMatching: 'exact' } })),
    rename: (s: VisualAppState) => write(s, base => ({ ...base, presentation: { ...base.presentation, title: 'Renamed' } })),
    save: (s: VisualAppState) => write(s, base => ({ ...base, presentation: { ...base.presentation, description: 'Saved description' } })),
    membership: (s: VisualAppState) => visualAppReducer(s, { type: 'changeset.viewMembership', viewId: 'v', subjectId: 'b', membership: 'remove' }),
    delete: (s: VisualAppState) => visualAppReducer(s, { type: 'changeset.viewStaged', operation: { op: 'delete-view', path: view.path } }),
  }
  const names = Object.keys(producers) as (keyof typeof producers)[]
  const pairs = names.flatMap(first => names.filter(second => second !== first).map(second => [first, second] as const))
  it.each(pairs)('%s then %s preserves each action or refuses an edit after Delete', (first, second) => {
    const before = producers[first](start()), state = producers[second](before)
    expect(state.pendingChangeset.viewOperations).toHaveLength(1)
    expect(state.pendingChangeset.sourceDigests).toEqual({ [view.path]: digest('a') })
    if (first === 'delete') {
      expect(state.pendingChangeset).toBe(before.pendingChangeset)
      expect(state.undoStack).toBe(before.undoStack)
      expect(state.redoStack).toBe(before.redoStack)
      expect(state.stagingNotice).toBe('This view is staged for deletion. Discard that change to edit the view. Nothing was staged.')
      return
    }
    expect(state.undoStack).toHaveLength(2)
    expect(visualAppReducer(state, { type: 'changeset.undone' }).pendingChangeset).toEqual(before.pendingChangeset)
    if (second === 'delete') expect(state.pendingChangeset.viewOperations[0]!.op).toBe('delete-view')
    else {
      const row = state.pendingChangeset.viewOperations[0]!
      if (row.op !== 'write-view') throw new Error('expected write')
      const both = [first, second]
      if (both.includes('panel')) expect(row.projection.query.kindMatching).toBe('exact')
      if (both.includes('membership')) expect(row.projection.query.exclude).toEqual(['b'])
      if (both.includes('rename')) expect(row.projection.presentation?.title).toBe('Renamed')
      if (both.includes('save')) expect(row.projection.presentation?.description).toBe('Saved description')
    }
    const discarded = visualAppReducer(state, { type: 'changeset.discarded', index: 0 })
    expect(discarded.pendingChangeset.viewOperations).toEqual([])
    expect(discarded.pendingChangeset.sourceDigests).toEqual({})
    expect(visualAppReducer(discarded, { type: 'changeset.undone' }).pendingChangeset).toEqual(state.pendingChangeset)
  })

  it('composition retains the first pin after another writer changes the saved view', () => {
    const first = producers.membership(start())
    const newer = { ...first, views: [{ ...view, query: { subjects: ['a'] } }], model: model('v', {}, { [view.path]: digest('b') }) }
    const state = producers.rename(newer)
    expect(state.pendingChangeset.sourceDigests[view.path]).toBe(digest('a'))
    expect(state.pendingChangeset.viewOperations[0]).toMatchObject({ projection: { query: { subjects: ['a', 'b'], exclude: ['b'] } } })
  })

  it('a refused write preserves an existing redo branch and never invokes its composer', () => {
    const deleted = producers.delete(start())
    const state = { ...deleted, redoStack: [start().pendingChangeset] }
    const after = write(state, () => { throw new Error('refused edit must not compose') })
    expect(after.pendingChangeset).toBe(state.pendingChangeset)
    expect(after.undoStack).toBe(state.undoStack)
    expect(after.redoStack).toBe(state.redoStack)
    expect(visualAppReducer(after, { type: 'changeset.discarded', index: 0 }).stagingNotice).toBeNull()
  })
  it.each<VisualAppAction>([
    { type: "view.navigated", viewId: "other" },
    { type: "filter.cleared", toAll: true },
    { type: "model.received", model: model(""), views: [] },
  ])("a view-context change clears the local refusal without changing the staged Delete: %j", action => {
    const deleted = producers.delete({ ...start(), activeView: "v" });
    const refused = producers.rename(deleted);
    expect(refused.stagingNotice).not.toBeNull();
    const next = visualAppReducer(refused, action);
    expect(next.stagingNotice).toBeNull();
    expect(next.pendingChangeset).toEqual(refused.pendingChangeset);
    expect(next.undoStack).toBe(refused.undoStack);
  });

})
