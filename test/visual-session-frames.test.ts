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
const page = (answer?: (intent: VisualAppIntent) => VisualServerFrame | null) => {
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
