import { describe, expect, it, vi } from "vitest";
import type {
  VisualRenderedModel,
  VisualSessionSnapshot,
} from "../src/adapters/visual/wire.js";
import type { VisualViewSummary } from "../src/adapters/visual/protocol-contract.js";
import {
  holdOpening,
  openingOnAllSubjects,
  initialVisualAppState,
  openViewOf,
  visualAppReducer,
  viewReporter,
  visualAppSnapshotFrom,
  type OpenView,
  type VisualAppAction,
  type VisualAppState,
} from "../src/visual-app/state.js";

// #655: a host is told which view is open. `openViewOf` says what is SHOWN
// (the view whose own picture the canvas has applied), and the reporter tells
// a host once per change. Everything here runs through the real reducer.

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
const C = view("c", "", "z");
const VIEWS = [A, B, C];

const snapshot = (initialView: string, views: readonly VisualViewSummary[] = VIEWS): VisualSessionSnapshot => ({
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
  views,
  agentTurnOpen: false,
  pendingChoice: null,
  styleNonce: "a".repeat(32),
  lastSequence: 0,
  frozen: false,
});

const run = (state: VisualAppState, ...actions: VisualAppAction[]): VisualAppState =>
  actions.reduce(visualAppReducer, state);
const loaded = (initialView: string, views = VIEWS) =>
  run(initialVisualAppState, {
    type: "session.loaded",
    snapshot: visualAppSnapshotFrom(snapshot(initialView, views)),
  });
const answered = (of: VisualViewSummary, source: "view" | "editor" | "panel" | "chat" | "focus" = "view"): VisualAppAction => ({
  type: "filter.applied",
  query: of.query,
  matchedIds: [],
  excluded: [],
  source,
});
const go = (id: string): VisualAppAction => ({ type: "view.navigated", viewId: id });
const ALL: OpenView = { viewId: null, title: "All subjects" };

/** Every value the host would hear for a run of states, through the real reporter. */
const heard = (states: readonly VisualAppState[]): OpenView[] => {
  const told: OpenView[] = [];
  const reporter = viewReporter((v) => told.push(v), () => undefined);
  for (const state of states) reporter.see(openViewOf(state));
  return told;
};
/** The states a reducer passes through, one per action. */
const steps = (from: VisualAppState, ...actions: VisualAppAction[]): VisualAppState[] => {
  const out = [from];
  for (const action of actions) out.push(visualAppReducer(out[out.length - 1]!, action));
  return out;
};

describe("openViewOf: which view is shown", () => {
  it("says nothing before the first model", () => {
    expect(openViewOf(initialVisualAppState)).toBeNull();
  });

  it("names the opening view only once its own picture is drawn, not when it is asked for", () => {
    const opened = loaded("a");
    expect(opened.activeView).toBe("a");
    expect(openViewOf(opened)).toBeNull();
    expect(openViewOf(run(opened, answered(A)))).toEqual({ viewId: "a", title: "Alpha" });
  });

  it("a view asked for while another's picture is drawn is not shown until its own lands", () => {
    const onA = run(loaded("a"), answered(A));
    const askedB = run(onA, go("b"));
    expect(openViewOf(askedB)).toBeNull();
    expect(openViewOf(run(askedB, answered(B)))).toEqual({ viewId: "b", title: "Beta" });
  });

  it("a view asked for and another before the first is drawn: the first is never shown", () => {
    const states = steps(loaded("a"), answered(A), go("b"), go("c"), answered(B), answered(C));
    // B's answer arrives for a view nobody has open any more: it belongs to B, not to the open C.
    expect(heard(states)).toEqual([
      { viewId: "a", title: "Alpha" },
      { viewId: "c", title: "c" },
    ]);
  });

  it("the unfiltered view is no saved view, and so is a filter that is not a view", () => {
    expect(openViewOf(loaded(""))).toEqual(ALL);
    const onA = run(loaded("a"), answered(A));
    for (const source of ["panel", "chat"] as const) {
      expect(openViewOf(run(onA, answered(B, source)))).toEqual(ALL);
    }
  });

  it("a panel filter is one call to no view, and back to a view is one call", () => {
    expect(heard(steps(loaded("a"), answered(A), answered(B, "panel"), go("a"), answered(A)))).toEqual([
      { viewId: "a", title: "Alpha" },
      ALL,
      { viewId: "a", title: "Alpha" },
    ]);
  });

  it("a focus never moves the open view, and clearing it is silent too", () => {
    const states = steps(loaded("a"), answered(A), answered(B, "focus"), { type: "filter.cleared" });
    expect(states[2]!.focusReturn).not.toBeNull();
    expect(states[3]!.activeView).toBe("a");
    expect(heard(states)).toEqual([{ viewId: "a", title: "Alpha" }]);
    // A focus entered from All names no view either.
    expect(heard(steps(loaded(""), answered(B, "focus")))).toEqual([ALL]);
  });

  it("a view with no title is named by its id", () => {
    expect(openViewOf(run(loaded("c"), answered(C)))).toEqual({ viewId: "c", title: "c" });
  });

  it("a rename of the open view is a change, an unchanged model is not", () => {
    const onA = run(loaded("a"), answered(A));
    const renamed = [{ ...A, title: "Alpha 2" }, B, C];
    const states = [
      onA,
      run(onA, { type: "model.received", model: model("a"), views: VIEWS }),
      run(onA, { type: "model.received", model: model("a"), views: renamed }),
    ];
    expect(heard(states)).toEqual([
      { viewId: "a", title: "Alpha" },
      { viewId: "a", title: "Alpha 2" },
    ]);
  });

  it("a view the new model no longer lists reports no saved view, without waiting for a picture", () => {
    const onA = run(loaded("a"), answered(A));
    const gone = run(onA, { type: "model.received", model: model("a"), views: [B, C] });
    expect(openViewOf(gone)).toEqual(ALL);
  });

  it("a second session.loaded that keeps the view is silent, and one that moves it is one call, never null in between", () => {
    const onA = run(loaded("a"), answered(A));
    const same = run(onA, { type: "session.loaded", snapshot: visualAppSnapshotFrom(snapshot("a")) });
    expect(heard([onA, same])).toEqual([{ viewId: "a", title: "Alpha" }]);
    const moved = run(onA, { type: "session.loaded", snapshot: visualAppSnapshotFrom(snapshot("b")) });
    // B asked for, A's picture still on screen: nothing to say yet.
    expect(openViewOf(moved)).toBeNull();
    const reporter = viewReporter(() => undefined, () => undefined);
    reporter.see(openViewOf(onA));
    reporter.see(openViewOf(moved));
    expect(reporter.current()).toEqual({ viewId: "a", title: "Alpha" });
    expect(heard([onA, moved, run(moved, answered(B))])).toEqual([
      { viewId: "a", title: "Alpha" },
      { viewId: "b", title: "Beta" },
    ]);
  });
});

/**
 * Drives the reporter the way the shell does. In one commit the effect that
 * applies the host's opening view runs first (once, when the first model has
 * landed, and only for a view the model lists), then the reporting effect.
 */
const shell = (initialView?: string | null) => {
  const told: OpenView[] = [];
  const reporter = viewReporter((v) => told.push(v), () => undefined);
  let applied = false;
  return {
    told,
    reporter,
    commit: (state: VisualAppState): VisualAppState => {
      if (!applied && initialView !== undefined && state.model !== null) {
        applied = true;
        holdOpening(reporter, state, initialView);
        // The shell's own decision for `view: null` (#654), then its clear.
        if (initialView === null && openingOnAllSubjects(state).clear) {
          state = visualAppReducer(state, { type: "filter.cleared", toAll: true });
        }
      }
      reporter.see(openViewOf(state));
      return state;
    },
    navigate: (state: VisualAppState, id: string): VisualAppState => visualAppReducer(state, go(id)),
    /** What the host's `showView(null)` and the opening `view: null` dispatch (#654). */
    showAll: (state: VisualAppState): VisualAppState =>
      visualAppReducer(state, { type: "filter.cleared", toAll: true }),
  };
};

describe("the host's opening view, driven as the shell drives it (#655)", () => {
  it("the option moves the open view: the commit that still shows the old one says nothing, then the first view shown is told once", () => {
    const s = shell("a");
    // The model lands on the server's opening, All subjects; the shell then navigates.
    const c0 = s.commit(loaded(""));
    expect(s.told).toEqual([]);
    const c1 = s.commit(s.navigate(c0, "a"));
    expect(s.told).toEqual([]);
    s.commit(run(c1, answered(A)));
    expect(s.told).toEqual([{ viewId: "a", title: "Alpha" }]);
  });

  it("a filter frame that arrived with the model does not tell All subjects before the option's view", () => {
    const s = shell("a");
    // The host's own filter answer lands in the same tick as the model.
    const c0 = s.commit(run(loaded(""), answered(B, "panel")));
    expect(openViewOf(c0)).toEqual(ALL);
    s.commit(run(s.navigate(c0, "a"), answered(A)));
    expect(s.told).toEqual([{ viewId: "a", title: "Alpha" }]);
  });

  it("the hold is given back whatever the held commit carried, so a later change is never swallowed", () => {
    const s = shell("a");
    const c0 = s.commit(loaded(""));
    const c1 = s.commit(s.navigate(c0, "a"));
    // Nothing to say yet (a's picture has not landed): still nothing told, and the hold is gone.
    s.commit(c1);
    const c2 = s.commit(run(c1, answered(A)));
    s.commit(run(s.navigate(c2, "b"), answered(B)));
    expect(s.told.map((v) => v.viewId)).toEqual(["a", "b"]);
  });

  it("no navigation to make: the server's opening view is told at once, and not twice", () => {
    const s = shell("a");
    // The view is already open and its picture already drawn when the shell first looks.
    const c0 = s.commit(run(loaded("a"), answered(A)));
    expect(s.told).toEqual([{ viewId: "a", title: "Alpha" }]);
    s.commit(c0);
    expect(s.told).toHaveLength(1);
  });

  it("an option naming a view the model does not list holds nothing: whatever shows is told at once", () => {
    const s = shell("nope");
    s.commit(loaded(""));
    expect(s.told).toEqual([ALL]);
  });

  it("no option holds nothing", () => {
    const s = shell(undefined);
    s.commit(loaded(""));
    expect(s.told).toEqual([ALL]);
  });

  it("a view already gone from the model with no filter answer pending is told at once, not waited for", () => {
    expect(openViewOf(loaded("a", [B, C]))).toEqual(ALL);
  });
});

describe("showView(null) and view: null open All subjects (#654)", () => {
  const stagedRename: VisualAppAction = {
    type: "changeset.staged",
    operation: {
      op: "update-concept",
      document: "model.yaml",
      concept: { id: "Q1", name: "Renamed" },
    },
  };

  it("from a view: All subjects, no picture, told once as the value onViewChange uses", () => {
    const s = shell();
    const open = s.commit(run(loaded("a"), answered(A)));
    const next = s.commit(s.showAll(open));
    expect(next.activeView).toBe("");
    expect(next.activeFilter).toBeNull();
    expect(s.told).toEqual([{ viewId: "a", title: "Alpha" }, ALL]);
  });

  it("from a focus over a view: the whole model, not back to the view the row's escape returns to", () => {
    const s = shell();
    const focused = s.commit(run(loaded("a"), answered(A), answered(B, "focus")));
    // The row's own action is the focus's one escape: it goes back to the view.
    expect(visualAppReducer(focused, { type: "filter.cleared" }).activeView).toBe("a");
    const next = s.commit(s.showAll(focused));
    expect(next.activeView).toBe("");
    expect(next.activeFilter).toBeNull();
    expect(next.focusReturn).toBeNull();
    expect(s.told).toEqual([{ viewId: "a", title: "Alpha" }, ALL]);
  });

  it("from a focus over All subjects, and from a panel filter: the whole model", () => {
    const fromAllFocus = run(loaded(""), answered(B, "focus"));
    expect(s_(fromAllFocus).activeFilter).toBeNull();
    const fromPanel = run(loaded(""), answered(B, "panel"));
    expect(s_(fromPanel).activeFilter).toBeNull();
    expect(s_(fromPanel).activeView).toBe("");
  });
  const s_ = (state: VisualAppState) => shell().showAll(state);

  it("already on All subjects: nothing changes and the host is told nothing more", () => {
    const s = shell();
    const all = s.commit(loaded(""));
    expect(s.told).toEqual([ALL]);
    const again = s.commit(s.showAll(all));
    expect(again.activeView).toBe("");
    expect(again.activeFilter).toBeNull();
    expect(s.told).toEqual([ALL]);
  });

  it("touches no staged work, undo stack or pin, as the row does not", () => {
    const before = run(loaded("a"), answered(A), stagedRename);
    const after = s_(before);
    expect(after.pendingChangeset).toEqual(before.pendingChangeset);
    expect(after.undoStack).toEqual(before.undoStack);
    expect(after.redoStack).toEqual(before.redoStack);
  });

  it("the tree row's own action is unchanged: with no focus it is the same result", () => {
    const open = run(loaded("a"), answered(A));
    expect(visualAppReducer(open, { type: "filter.cleared" })).toEqual(s_(open));
  });

  it("view: null over a server that opened on a view: the commit showing it says nothing, All subjects is told once", () => {
    const s = shell(null);
    const c0 = s.commit(run(loaded("a"), answered(A)));
    expect(s.told).toEqual([]);
    s.commit(s.showAll(c0));
    expect(s.told).toEqual([ALL]);
  });

  it("view: null with a host filter pushed right after ready: cleared, not left narrowed under All subjects (#654 follow-up)", () => {
    const s = shell(null);
    // The pushed filter-result is a panel filter: it has already set `activeView` to "".
    const pushed = run(loaded(""), answered(B, "panel"));
    expect(pushed.activeView).toBe("");
    expect(pushed.activeFilter).not.toBeNull();
    expect(openingOnAllSubjects(pushed)).toEqual({ skipViewQuery: false, clear: true });
    const c0 = s.commit(pushed);
    expect(c0.activeFilter).toBeNull();
    expect(c0.activeView).toBe("");
    expect(s.told).toEqual([ALL]);
  });

  it("opening on All subjects needs nothing when no view is open and nothing is filtered, and skips the view's query only when a view is open", () => {
    expect(openingOnAllSubjects(loaded(""))).toEqual({ skipViewQuery: false, clear: false });
    expect(openingOnAllSubjects(loaded("a"))).toEqual({ skipViewQuery: true, clear: true });
  });

  it("view: null over a server that opened on All subjects holds nothing: told once, at once", () => {
    const s = shell(null);
    s.commit(loaded(""));
    expect(s.told).toEqual([ALL]);
  });

  it("view: null with the view's own query not yet answered: still one call, never the view", () => {
    const s = shell(null);
    const c0 = s.commit(loaded("a"));
    const c1 = s.commit(s.showAll(c0));
    s.commit(c1);
    expect(s.told).toEqual([ALL]);
  });

  it("then a view and back: each told once", () => {
    const s = shell(null);
    const c0 = s.commit(s.showAll(s.commit(loaded("a"))));
    const c1 = s.commit(run(s.navigate(c0, "b"), answered(B)));
    s.commit(s.showAll(c1));
    expect(s.told).toEqual([ALL, { viewId: "b", title: "Beta" }, ALL]);
  });
});

describe("viewReporter", () => {
  it("hold() skips exactly the next see, whatever it carries, then lets go", () => {
    const told: OpenView[] = [];
    const reporter = viewReporter((v) => told.push(v), () => undefined);
    reporter.hold();
    reporter.see({ viewId: "a", title: "Alpha" });
    expect(told).toEqual([]);
    expect(reporter.current()).toBeNull();
    reporter.see({ viewId: "a", title: "Alpha" });
    expect(told).toHaveLength(1);
    reporter.hold();
    reporter.see(null);
    reporter.see({ viewId: "b", title: "Beta" });
    expect(told.map((v) => v.viewId)).toEqual(["a", "b"]);
  });

  it("tells a change once, never the same value twice, and keeps what it told", () => {
    const told = vi.fn();
    const reporter = viewReporter(told, () => undefined);
    expect(reporter.current()).toBeNull();
    reporter.see(null);
    expect(told).not.toHaveBeenCalled();
    reporter.see({ viewId: "a", title: "Alpha" });
    reporter.see({ viewId: "a", title: "Alpha" });
    reporter.see({ viewId: "a", title: "Alpha 2" });
    reporter.see({ viewId: null, title: "All subjects" });
    expect(told.mock.calls.map(([v]) => v)).toEqual([
      { viewId: "a", title: "Alpha" },
      { viewId: "a", title: "Alpha 2" },
      { viewId: null, title: "All subjects" },
    ]);
    // Nothing to say is not a change: the last value stands.
    reporter.see(null);
    expect(reporter.current()).toEqual({ viewId: null, title: "All subjects" });
  });

  it("hands out copies: a host that mutates one cannot change what is compared", () => {
    const told: OpenView[] = [];
    const reporter = viewReporter((v) => told.push(v), () => undefined);
    reporter.see({ viewId: "a", title: "Alpha" });
    (told[0] as { viewId: string | null }).viewId = "zzz";
    (reporter.current() as { title: string }).title = "hacked";
    expect(reporter.current()).toEqual({ viewId: "a", title: "Alpha" });
    expect(reporter.current()).not.toBe(reporter.current());
    reporter.see({ viewId: "a", title: "Alpha" });
    expect(told).toHaveLength(1);
  });

  it("a callback that throws is reported, still counts as told, and does not stop the next change", () => {
    const failed = vi.fn();
    let first = true;
    const told: OpenView[] = [];
    const reporter = viewReporter((v) => {
      told.push(v);
      if (first) {
        first = false;
        throw new Error("host bug");
      }
    }, failed);
    reporter.see({ viewId: "a", title: "Alpha" });
    expect(failed).toHaveBeenCalledOnce();
    reporter.see({ viewId: "a", title: "Alpha" });
    reporter.see({ viewId: "b", title: "Beta" });
    expect(told).toHaveLength(2);
    expect(failed).toHaveBeenCalledOnce();
  });

  it("a callback that reads view() or asks for the same view again from inside itself neither recurses nor double-fires", () => {
    const seen: (OpenView | null)[] = [];
    const told: OpenView[] = [];
    const reporter: ReturnType<typeof viewReporter> = viewReporter((v) => {
      told.push(v);
      seen.push(reporter.current());
      // What a host does in its callback: it reads again and re-asks.
      reporter.see({ viewId: v.viewId, title: v.title });
    }, () => undefined);
    reporter.see({ viewId: "a", title: "Alpha" });
    expect(told).toEqual([{ viewId: "a", title: "Alpha" }]);
    expect(seen).toEqual([{ viewId: "a", title: "Alpha" }]);
  });

  it("a callback that moves to another view tells that view once, after the first", () => {
    const told: OpenView[] = [];
    const reporter: ReturnType<typeof viewReporter> = viewReporter((v) => {
      told.push(v);
      if (v.viewId === "a") reporter.see({ viewId: "b", title: "Beta" });
    }, () => undefined);
    reporter.see({ viewId: "a", title: "Alpha" });
    expect(told.map((v) => v.viewId)).toEqual(["a", "b"]);
    expect(reporter.current()).toEqual({ viewId: "b", title: "Beta" });
  });
});
