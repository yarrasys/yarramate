import { describe, expect, it } from "vitest";
import type {
  VisualRenderedModel,
  VisualServerFrame,
  VisualSessionSnapshot,
} from "../src/adapters/visual/wire.js";
import type { VisualViewSummary } from "../src/adapters/visual/protocol-contract.js";
import {
  filterToReresolve,
  initialVisualAppState,
  openViewOf,
  viewReporter,
  visualAppReducer,
  visualAppSnapshotFrom,
  type OpenView,
  type VisualAppAction,
  type VisualAppState,
} from "../src/visual-app/state.js";

// #668: the open view disappears from a new model (its file was deleted, a
// refresh found it gone, the reviewer's own commit removed it). The editor
// falls back to "All subjects" instead of leaving a picture with no view
// behind it. Everything here runs through the real reducer.

const model = (initialView: string): VisualRenderedModel => ({
  authority: "canonical",
  initialView,
  graph: { nodes: [], edges: [] },
  projectionDigests: {},
  documents: [],
  vocabulary: { conceptKinds: [], relationshipKinds: [] },
  layouts: {},
  sourceDigests: {},
});

const view = (id: string, title: string, subject: string): VisualViewSummary => ({
  id,
  title,
  description: "",
  query: { subjects: [subject] },
  presentation: { title } as VisualViewSummary["presentation"],
  path: `projections/${id}.yaml`,
  subjectCount: 1,
});
const A = view("a", "Alpha", "x");
const B = view("b", "Beta", "y");
const VIEWS = [A, B];

const snapshot = (initialView: string): VisualSessionSnapshot => ({
  protocolVersion: "yarramate/visual-protocol/v5",
  sessionId: "0".repeat(32),
  authority: "canonical",
  title: "t",
  description: "d",
  chatEnabled: false,
  capabilities: { chat: false, choices: false, navigation: true, transcript: true },
  webSocketUrl: "ws://127.0.0.1:1/socket",
  model: model(initialView),
  transcript: [],
  views: VIEWS,
  agentTurnOpen: false,
  pendingChoice: null,
  styleNonce: "a".repeat(32),
  lastSequence: 0,
  frozen: false,
});

const run = (state: VisualAppState, ...actions: VisualAppAction[]): VisualAppState =>
  actions.reduce(visualAppReducer, state);
const open = (viewId: string): VisualAppState =>
  run(
    initialVisualAppState,
    { type: "session.loaded", snapshot: visualAppSnapshotFrom(snapshot("")) },
    { type: "view.navigated", viewId },
  );
const answered = (
  of: VisualViewSummary,
  source: "view" | "editor" | "panel" | "chat" | "focus" = "view",
): VisualAppAction => ({
  type: "filter.applied",
  query: of.query,
  matchedIds: ["x"],
  excluded: [],
  source,
});
const received = (views: readonly VisualViewSummary[]): VisualAppAction => ({
  type: "model.received",
  model: model(""),
  views,
});
const stagedRename: VisualAppAction = {
  type: "changeset.staged",
  operation: {
    op: "update-concept",
    document: "model.yaml",
    concept: { id: "Q1", name: "Renamed" },
  },
};

describe("the open view is gone from a new model (#668)", () => {
  it("falls back to All subjects and drops the gone view's picture", () => {
    const next = run(open("a"), answered(A), received([B]));
    expect(next.activeView).toBe("");
    expect(next.activeFilter).toBeNull();
    expect(next.views).toEqual([B]);
  });

  it("drops the picture of a view whose query was being edited, too", () => {
    const next = run(open("a"), answered(A, "editor"), received([B]));
    expect(next.activeView).toBe("");
    expect(next.activeFilter).toBeNull();
  });

  it("leaves a view that is still listed exactly where it was", () => {
    const before = run(open("a"), answered(A));
    const next = run(before, received([A, B]));
    expect(next.activeView).toBe("a");
    expect(next.activeFilter).toEqual(before.activeFilter);
  });

  it("leaves All subjects and a filter that is not a view alone", () => {
    const all = run(open(""), received([]));
    expect(all.activeView).toBe("");
    const panel = run(open(""), answered(A, "panel"), received([]));
    expect(panel.activeFilter?.source).toBe("panel");
  });

  it("a focus that came from it returns to All subjects, and the focus itself stays", () => {
    const focused = run(open("a"), answered(A), answered(B, "focus"));
    expect(focused.focusReturn?.activeView).toBe("a");
    const next = run(focused, received([B]));
    expect(next.activeFilter?.source).toBe("focus");
    expect(next.focusReturn).toEqual({ activeView: "", activeFilter: null });
    const cleared = run(next, { type: "filter.cleared" });
    expect(cleared.activeView).toBe("");
    expect(cleared.activeFilter).toBeNull();
    expect(cleared.focusReturn).toBeNull();
  });

  it("a standing focus is kept whole on the fallback: its picture and what matched stay, only its way back moves", () => {
    const focused = run(open("a"), answered(A), answered(B, "focus"));
    const next = run(focused, received([B]));
    expect(next.activeView).toBe("");
    expect(next.activeFilter).toEqual(focused.activeFilter);
    expect(next.activeFilter?.matchedIds).toEqual(["x"]);
    expect(next.focusReturn?.activeView).toBe("");
  });

  it("a focus that came from a view still listed keeps its way back", () => {
    const focused = run(open("a"), answered(A), answered(B, "focus"));
    const next = run(focused, received([A, B]));
    expect(next.focusReturn).toEqual(focused.focusReturn);
  });

  it("touches no staged work: the changeset, undo stack and pins are as they were", () => {
    const before = run(open("a"), answered(A), stagedRename);
    expect(before.pendingChangeset.operations).toHaveLength(1);
    const next = run(before, received([B]));
    expect(next.pendingChangeset).toEqual(before.pendingChangeset);
    expect(next.undoStack).toEqual(before.undoStack);
    expect(next.redoStack).toEqual(before.redoStack);
  });

  it("does not ask the gone view's query again", () => {
    const frame: VisualServerFrame = { kind: "model", model: model(""), views: [B] };
    expect(filterToReresolve(frame, run(open("a"), answered(A)))).toBeNull();
    expect(filterToReresolve(frame, run(open("a"), answered(A, "editor")))).toBeNull();
  });

  it("still asks again for a view that is listed, and for a focus standing over a gone view", () => {
    const changedA = { ...A, query: { subjects: ["x", "z"] } };
    const frame: VisualServerFrame = { kind: "model", model: model(""), views: [changedA] };
    expect(filterToReresolve(frame, run(open("a"), answered(A)))?.query).toEqual({
      subjects: ["x", "z"],
    });
    const gone: VisualServerFrame = { kind: "model", model: model(""), views: [B] };
    const focused = run(open("a"), answered(A), answered(B, "focus"));
    expect(filterToReresolve(gone, focused)?.source).toBe("focus");
  });

  it("a view removed and added back with the same id in one frame stays open on the new content", () => {
    const readded = { ...A, title: "Alpha again", query: { subjects: ["x", "z"] } };
    const before = run(open("a"), answered(A));
    const next = run(before, received([readded, B]));
    expect(next.activeView).toBe("a");
    expect(next.views[0]?.query).toEqual({ subjects: ["x", "z"] });
    // The standing answer is the old query's; the shell re-asks off the frame.
    const frame: VisualServerFrame = { kind: "model", model: model(""), views: [readded, B] };
    expect(filterToReresolve(frame, before)?.query).toEqual({ subjects: ["x", "z"] });
  });

  it("a host is told once, truthfully: no saved view is open", () => {
    const told: OpenView[] = [];
    const reporter = viewReporter((v) => told.push(v), () => undefined);
    const shown = run(open("a"), answered(A));
    reporter.see(openViewOf(shown));
    const after = run(shown, received([B]));
    reporter.see(openViewOf(after));
    reporter.see(openViewOf(after));
    expect(told).toEqual([
      { viewId: "a", title: "Alpha" },
      { viewId: null, title: "All subjects" },
    ]);
    expect(reporter.current()).toEqual({ viewId: null, title: "All subjects" });
  });
});

describe("a layout notice that names a view that left (#668)", () => {
  const withNotice = (notice: string): VisualAppState => ({
    ...run(open("a"), answered(A)),
    layoutNotice: notice,
  });

  it("goes with the view it names", () => {
    expect(run(withNotice('"a" is not a known view id'), received([B])).layoutNotice).toBeNull();
    expect(
      run(withNotice('Layout for "a" changed before it could be saved'), received([B])).layoutNotice,
    ).toBeNull();
  });

  it("stays when the view it names is still listed, and when it names no view", () => {
    expect(run(withNotice('"a" is not a known view id'), received([A, B])).layoutNotice).toBe(
      '"a" is not a known view id',
    );
    expect(run(withNotice("Layout saved"), received([B])).layoutNotice).toBe("Layout saved");
    expect(run(withNotice('"b" is not a known view id'), received([B])).layoutNotice).toBe(
      '"b" is not a known view id',
    );
  });

  it("stays through a model frame that is the first the editor sees", () => {
    const first = {
      ...initialVisualAppState,
      layoutNotice: '"a" is not a known view id',
    };
    expect(run(first, received([B])).layoutNotice).toBe('"a" is not a known view id');
  });
});
