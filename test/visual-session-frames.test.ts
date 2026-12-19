import { describe, expect, it } from "vitest";
import type {
  VisualRenderedModel,
  VisualServerFrame,
  VisualSessionSnapshot,
} from "../src/adapters/visual/wire.js";
import type { VisualViewSummary } from "../src/adapters/visual/protocol-contract.js";
import {
  handleServerFrame,
  type FrameEnv,
} from "../src/visual-app/session-client.js";
import {
  initialVisualAppState,
  openViewOf,
  viewReporter,
  visualAppReducer,
  visualAppSnapshotFrom,
  type FilterSource,
  type VisualAppAction,
  type VisualAppIntent,
  type VisualAppState,
} from "../src/visual-app/state.js";

// The session client's frame handling, driven the way a host drives it: frames
// arrive, actions are dispatched, and React renders LATER. Two frames in one
// tick must each see what the earlier one left (#656): a model frame that
// removed the open view, then one that lists it again, must not ask for the
// query of a view the first frame had already left.

const model: VisualRenderedModel = {
  authority: "canonical",
  initialView: "",
  graph: { nodes: [], edges: [] },
  projectionDigests: {},
  documents: [],
  vocabulary: { conceptKinds: [], relationshipKinds: [] },
  layouts: {},
  sourceDigests: {},
};
const view = (id: string, subject: string): VisualViewSummary => ({
  id,
  title: id.toUpperCase(),
  description: "",
  query: { subjects: [subject] },
  presentation: { title: id } as VisualViewSummary["presentation"],
  path: `projections/${id}.yaml`,
  subjectCount: 1,
});
const A = view("a", "x");
const B = view("b", "y");
const snapshot = (): VisualSessionSnapshot => ({
  protocolVersion: "yarramate/visual-protocol/v5",
  sessionId: "0".repeat(32),
  authority: "canonical",
  title: "t",
  description: "d",
  chatEnabled: false,
  capabilities: { chat: false, choices: false, navigation: true, transcript: true },
  webSocketUrl: "ws://127.0.0.1:1/socket",
  model,
  transcript: [],
  views: [A, B],
  agentTurnOpen: false,
  pendingChoice: null,
  styleNonce: "a".repeat(32),
  lastSequence: 0,
  frozen: false,
});

/** A page: `rendered` only moves when `render()` runs, as React's does. */
const page = (
  answer?: (intent: VisualAppIntent) => VisualServerFrame | null,
  standing: readonly VisualAppAction[] = [],
) => {
  const run = (s: VisualAppState, ...a: VisualAppAction[]) => a.reduce(visualAppReducer, s);
  let rendered = run(
    initialVisualAppState,
    { type: "session.loaded", snapshot: visualAppSnapshotFrom(snapshot()) },
    { type: "view.navigated", viewId: "a" },
    {
      type: "filter.applied",
      query: A.query,
      matchedIds: ["x"],
      excluded: [],
      source: "view",
    },
    ...standing,
  );
  const queue: VisualAppAction[] = [];
  const sent: VisualAppIntent[] = [];
  const env: FrameEnv = {
    latest: { current: rendered },
    origin: { current: "view" as FilterSource },
    asks: { current: [] },
    extras: { current: {} },
    dispatch: (action) => queue.push(action),
    send: (intent) => {
      sent.push(intent);
      const reply = answer?.(intent) ?? null;
      if (reply !== null) handleServerFrame(reply, env);
    },
  };
  return {
    env,
    sent,
    /** React renders: the reduced state becomes the settled one. */
    render: (): VisualAppState => {
      rendered = run(rendered, ...queue.splice(0));
      env.latest.current = rendered;
      return rendered;
    },
  };
};
const modelFrame = (views: readonly VisualViewSummary[]): VisualServerFrame => ({
  kind: "model",
  model,
  views,
});
const answerFor = (intent: VisualAppIntent): VisualServerFrame | null =>
  intent.kind === "filter"
    ? {
        kind: "filter-result",
        result: { query: intent.query, matchedIds: ["x"], excluded: [] },
      }
    : null;

describe("two frames in one tick (#656)", () => {
  it("a view gone and then listed again in the same tick is not asked for", () => {
    const p = page(answerFor);
    handleServerFrame(modelFrame([B]), p.env);
    handleServerFrame(modelFrame([A, B]), p.env);
    const state = p.render();
    // Nothing asked a gone view's query; the editor stands on All subjects and
    // draws nothing the tree does not name.
    expect(p.sent).toEqual([]);
    expect(state.activeView).toBe("");
    expect(state.activeFilter).toBeNull();
  });

  it("the second frame reads what the first one left, not what the last render held", () => {
    const p = page(answerFor);
    handleServerFrame(modelFrame([B]), p.env);
    expect(p.env.latest.current.activeView).toBe("");
  });

  it("one frame per tick asks exactly what it asked before: the open view's new query", () => {
    const p = page(answerFor);
    const changed = { ...A, query: { subjects: ["x", "z"] } };
    handleServerFrame(modelFrame([changed, B]), p.env);
    expect(p.sent).toEqual([{ kind: "filter", query: { subjects: ["x", "z"] } }]);
    const state = p.render();
    expect(state.activeView).toBe("a");
    expect(state.activeFilter?.query).toEqual({ subjects: ["x", "z"] });
    expect(state.activeFilter?.source).toBe("view");
  });

  it("one frame that drops the open view asks nothing and falls back", () => {
    const p = page(answerFor);
    handleServerFrame(modelFrame([B]), p.env);
    expect(p.sent).toEqual([]);
    const state = p.render();
    expect(state.activeView).toBe("");
    expect(state.activeFilter).toBeNull();
  });

  it("the same two frames a render apart behave as before: the second opens nothing by itself", () => {
    const p = page(answerFor);
    handleServerFrame(modelFrame([B]), p.env);
    p.render();
    handleServerFrame(modelFrame([A, B]), p.env);
    expect(p.sent).toEqual([]);
    expect(p.render().activeView).toBe("");
  });

  it("the re-ask is recorded as an ask, with the setting the standing filter carries", () => {
    const p = page();
    p.env.extras.current = { showResponsibility: true };
    handleServerFrame(modelFrame([A, B]), p.env);
    expect(p.sent).toEqual([{ kind: "filter", query: A.query, showResponsibility: true }]);
    expect(p.env.asks.current).toEqual([{ query: A.query, showResponsibility: true }]);
    expect(p.env.origin.current).toBe("view");
  });

  it("two model frames that both list the open view re-ask for each", () => {
    const p = page(answerFor);
    handleServerFrame(modelFrame([A, B]), p.env);
    handleServerFrame(modelFrame([A, B]), p.env);
    expect(p.sent).toHaveLength(2);
    expect(p.render().activeView).toBe("a");
  });
});

// A refused layout save is followed by the host's model frame carrying the other
// writer's arrangement (#665): a frame delivered outside `refresh()`, in the
// same tick as the refusal. It must read as any model frame does: staged work,
// the open view and a focus untouched, the host told nothing.
describe("a refused layout save and the model frame behind it, in one tick (#665)", () => {
  const MESSAGE =
    'The layout of "a" was changed elsewhere. The other arrangement is shown, with its folds. The boxes you moved stay where you put them and are not saved yet; the next change saves them.';
  const refusal: VisualServerFrame = {
    kind: "layout-save-result",
    result: { ok: false, message: MESSAGE },
  };
  const staged: VisualAppAction = {
    type: "changeset.staged",
    operation: {
      op: "update-concept",
      document: "model.yaml",
      concept: { id: "Q1", name: "Renamed" },
    },
  };
  const focus: VisualAppAction = {
    type: "filter.applied",
    query: { subjects: ["y"] },
    matchedIds: ["y"],
    excluded: [],
    source: "focus",
  };
  const tick = (p: ReturnType<typeof page>) => {
    handleServerFrame(refusal, p.env);
    handleServerFrame(modelFrame([A, B]), p.env);
  };

  it("shows the refusal, and touches no staged work, undo stack or pin", () => {
    const p = page(answerFor, [staged]);
    const before = p.render();
    tick(p);
    const after = p.render();
    expect(after.layoutNotice).toBe(MESSAGE);
    expect(after.pendingChangeset).toEqual(before.pendingChangeset);
    expect(after.undoStack).toEqual(before.undoStack);
    expect(after.redoStack).toEqual(before.redoStack);
  });

  it("leaves the open view open, asking its own query once", () => {
    const p = page(answerFor);
    tick(p);
    const after = p.render();
    expect(after.activeView).toBe("a");
    expect(after.activeFilter?.source).toBe("view");
    expect(p.sent).toEqual([{ kind: "filter", query: A.query }]);
  });

  it("leaves a focus standing, and asks the focus's query, not the view's", () => {
    const p = page(answerFor, [focus]);
    const before = p.render();
    tick(p);
    const after = p.render();
    expect(after.activeFilter?.source).toBe("focus");
    expect(after.focusReturn).toEqual(before.focusReturn);
    expect(p.sent).toEqual([{ kind: "filter", query: { subjects: ["y"] } }]);
  });

  it("tells the host nothing: the open view is the same one", () => {
    const p = page(answerFor);
    const before = p.render();
    const told: unknown[] = [];
    const reporter = viewReporter((v) => told.push(v), () => undefined);
    reporter.see(openViewOf(before));
    tick(p);
    reporter.see(openViewOf(p.render()));
    expect(told).toHaveLength(1);
  });

  it("the second frame of the tick sees the notice the first one set", () => {
    const p = page(answerFor);
    handleServerFrame(refusal, p.env);
    expect(p.env.latest.current.layoutNotice).toBe(MESSAGE);
  });

  it("the notice names a view that is still listed, so the model frame keeps it", () => {
    const p = page(answerFor);
    tick(p);
    expect(p.render().layoutNotice).toBe(MESSAGE);
  });
});
