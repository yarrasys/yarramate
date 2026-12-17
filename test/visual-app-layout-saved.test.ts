import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type {
  VisualLayoutSavePayload,
  VisualLayoutSaveResultPayload,
} from "../src/adapters/visual/protocol-contract.js";
import type {
  VisualRenderedModel,
  VisualServerFrame,
} from "../src/adapters/visual/wire.js";
import {
  initialVisualAppState,
  visualAppActionsForFrame,
  visualAppReducer,
  type VisualAppAction,
  type VisualAppState,
} from "../src/visual-app/state.js";

// #645. A drag was saved to the sidecar and the browser went on holding the
// layout it loaded, so leaving a view and coming back drew the box where it
// had been, and the next save wrote it back there. The host answers a save
// with the path it wrote and nothing else, so the browser keeps what it sent
// until that answer says it landed.

const graph = { nodes: [], edges: [] };
const loaded: VisualRenderedModel = {
  authority: "canonical",
  initialView: "a",
  graph,
  projectionDigests: {},
  documents: [],
  vocabulary: { conceptKinds: [], relationshipKinds: [] },
  layouts: {
    a: { box1: { x: 1, y: 1 }, box2: { x: 2, y: 2 } },
    b: { box1: { x: 9, y: 9 } },
  },
  routes: {
    a: { "edge-1": { points: [{ x: 5, y: 5 }], labelAt: null } },
    b: { "edge-9": { points: [{ x: 7, y: 7 }], labelAt: null } },
  },
  folds: {
    a: { folded: ["g"], unfolded: [] },
    b: { folded: [], unfolded: ["h"] },
  },
  sourceDigests: {},
} as unknown as VisualRenderedModel;

const apply = (
  state: VisualAppState,
  ...actions: readonly VisualAppAction[]
): VisualAppState => actions.reduce(visualAppReducer, state);

const withModel = (model: VisualRenderedModel | null): VisualAppState => ({
  ...initialVisualAppState,
  model,
  activeView: "a",
});

const sent = (
  payload: VisualLayoutSavePayload,
  drawn = true,
): VisualAppAction => ({ type: "layout.save.sent", payload, drawn });
const wrote = (projectionId: string): VisualAppAction => ({
  type: "layout.saved",
  result: { ok: true, path: `.yarramate/visual-layout/${projectionId}.yaml` },
});
const refused = (message = "nope"): VisualAppAction => ({
  type: "layout.saved",
  result: { ok: false, message },
});

const dragged: VisualLayoutSavePayload = {
  projectionId: "a",
  positions: { box1: { x: 100, y: 200 }, box2: { x: 2, y: 2 } },
  routes: { "edge-1": { points: [{ x: 50, y: 60 }], labelAt: null } },
  folded: ["g"],
  unfolded: ["k"],
};

describe("a saved layout becomes the layout the editor holds (#645)", () => {
  it("replaces the view's positions, routes and folds once the host says it wrote them", () => {
    const state = apply(withModel(loaded), sent(dragged), wrote("a"));
    expect(state.model!.layouts.a).toEqual(dragged.positions);
    expect(state.model!.routes!.a).toEqual(dragged.routes);
    expect(state.model!.folds!.a).toEqual({ folded: ["g"], unfolded: ["k"] });
    expect(state.layoutNotice).toBe("Layout saved");
    expect(state.pendingLayoutSaves).toEqual([]);
  });

  it("holds the old layout until the host answers", () => {
    const state = apply(withModel(loaded), sent(dragged));
    expect(state.model!.layouts.a).toEqual(loaded.layouts.a);
    expect(state.pendingLayoutSaves).toEqual([dragged]);
  });

  it("leaves the layout alone when the save was refused", () => {
    const state = apply(withModel(loaded), sent(dragged), refused("changed"));
    expect(state.model!.layouts).toBe(loaded.layouts);
    expect(state.model).toBe(loaded);
    expect(state.layoutNotice).toBe("changed");
  });

  it("leaves every other view's layout, routes and folds as they were", () => {
    const state = apply(withModel(loaded), sent(dragged), wrote("a"));
    expect(state.model!.layouts.b).toBe(loaded.layouts.b);
    expect(state.model!.routes!.b).toBe(loaded.routes!.b);
    expect(state.model!.folds!.b).toBe(loaded.folds!.b);
  });

  it("keeps the graph and the rest of the model by identity, so nothing that reads them runs again", () => {
    const state = apply(withModel(loaded), sent(dragged), wrote("a"));
    expect(state.model!.graph).toBe(graph);
    expect(state.model!.documents).toBe(loaded.documents);
    expect(state.model!.vocabulary).toBe(loaded.vocabulary);
  });

  it("drops the routes and folds a save did not carry, as the sidecar it wrote does", () => {
    const state = apply(
      withModel(loaded),
      sent({ projectionId: "a", positions: { box1: { x: 3, y: 3 } } }),
      wrote("a"),
    );
    expect(state.model!.layouts.a).toEqual({ box1: { x: 3, y: 3 } });
    expect(state.model!.routes!.a).toBeUndefined();
    expect(state.model!.folds!.a).toBeUndefined();
    expect(state.model!.routes!.b).toBe(loaded.routes!.b);
  });

  it("gives a view that had no layout one, and a model with no routes or folds sections", () => {
    const bare = { ...loaded, layouts: {}, routes: undefined, folds: undefined };
    const state = apply(withModel(bare), sent(dragged), wrote("a"));
    expect(state.model!.layouts).toEqual({ a: dragged.positions });
    expect(state.model!.routes).toEqual({ a: dragged.routes });
  });

  it("holds the newest save for a view: an older one whose answer never came is dropped", () => {
    const second: VisualLayoutSavePayload = {
      projectionId: "a",
      positions: { box1: { x: 100, y: 200 }, box2: { x: 300, y: 400 } },
    };
    const state = apply(withModel(loaded), sent(dragged), sent(second));
    expect(state.pendingLayoutSaves).toEqual([second]);
    const answered = apply(state, wrote("a"));
    expect(answered.model!.layouts.a).toEqual(second.positions);
  });

  it("holds the later of two saves for one view, answered in order", () => {
    const second: VisualLayoutSavePayload = {
      projectionId: "a",
      positions: { box1: { x: 100, y: 200 }, box2: { x: 300, y: 400 } },
    };
    const state = apply(
      withModel(loaded),
      sent(dragged),
      sent(second),
      wrote("a"),
      wrote("a"),
    );
    expect(state.model!.layouts.a).toEqual(second.positions);
    expect(state.pendingLayoutSaves).toEqual([]);
  });

  it("updates the view that was saved, not the one on screen (the early send of #644)", () => {
    const early: VisualLayoutSavePayload = {
      projectionId: "b",
      positions: { box1: { x: 11, y: 12 } },
    };
    const state = apply(
      { ...withModel(loaded), activeView: "a" },
      sent(early),
      wrote("b"),
    );
    expect(state.model!.layouts.b).toEqual(early.positions);
    expect(state.model!.layouts.a).toBe(loaded.layouts.a);
  });

  it("pairs an answer with the save for the view it names, whichever was asked first", () => {
    const other: VisualLayoutSavePayload = {
      projectionId: "b",
      positions: { box1: { x: 11, y: 12 } },
    };
    const state = apply(
      withModel(loaded),
      sent(dragged),
      sent(other),
      wrote("b"),
    );
    expect(state.model!.layouts.b).toEqual(other.positions);
    expect(state.model!.layouts.a).toBe(loaded.layouts.a);
    expect(state.pendingLayoutSaves).toEqual([dragged]);
  });

  it("a refusal leaves the held save, and a later save for the view replaces it", () => {
    const later: VisualLayoutSavePayload = {
      projectionId: "a",
      positions: { box1: { x: 7, y: 7 } },
    };
    const state = apply(
      withModel(loaded),
      sent(dragged),
      sent(later),
      refused(),
      wrote("a"),
    );
    expect(state.model!.layouts.a).toEqual(later.positions);
  });

  it("forgets what was in flight when the connection goes, so a lost answer is never paired with a later save", () => {
    const state = apply(
      withModel(loaded),
      sent(dragged),
      { type: "connection.lost" },
      sent({ projectionId: "a", positions: { box1: { x: 7, y: 7 } } }),
    );
    expect(state.pendingLayoutSaves).toHaveLength(1);
    expect(state.pendingLayoutSaves[0]!.positions).toEqual({ box1: { x: 7, y: 7 } });
  });

  // The canvas could not vouch for the save (a box folded away, a layout still
  // running): the write went to the host, and the editor's copy stays as it was
  // (#646, #647). The two blockers of the review of #649.
  it("does not keep a save the canvas could not vouch for", () => {
    const state = apply(withModel(loaded), sent(dragged, false), wrote("a"));
    expect(state.model).toBe(loaded);
    expect(state.pendingLayoutSaves).toEqual([]);
    expect(state.layoutNotice).toBe("Layout saved");
  });

  it("an unvouched save drops the older one held for its view, so the copy never goes back", () => {
    const state = apply(
      withModel(loaded),
      sent(dragged),
      sent({ projectionId: "a", positions: { box1: { x: 0, y: 0 } } }, false),
      wrote("a"),
      wrote("a"),
    );
    expect(state.model).toBe(loaded);
  });

  it("an unvouched save for one view leaves another view's held save alone", () => {
    const other: VisualLayoutSavePayload = {
      projectionId: "b",
      positions: { box1: { x: 11, y: 12 } },
    };
    const state = apply(
      withModel(loaded),
      sent(other),
      sent({ projectionId: "a", positions: { box1: { x: 0, y: 0 } } }, false),
      wrote("b"),
    );
    expect(state.model!.layouts.b).toEqual(other.positions);
    expect(state.model!.layouts.a).toBe(loaded.layouts.a);
  });

  it("a save whose answer never comes does not make the next one land as the one before", () => {
    const second: VisualLayoutSavePayload = {
      projectionId: "a",
      positions: { box1: { x: 7, y: 7 } },
    };
    // No answer for `dragged` at all (a store that threw, a refusal frame).
    const state = apply(withModel(loaded), sent(dragged), sent(second), wrote("a"));
    expect(state.model!.layouts.a).toEqual(second.positions);
  });

  // Known and left: the refusal names no view, so a second save refused before
  // the first is answered leaves the editor holding the second while the file
  // holds the first. The editor has what the person arranged; the next drag
  // writes it.
  it("a second save refused before the first is answered leaves the editor on the second", () => {
    const second: VisualLayoutSavePayload = {
      projectionId: "a",
      positions: { box1: { x: 7, y: 7 } },
    };
    const state = apply(
      withModel(loaded),
      sent(dragged),
      sent(second),
      refused(),
      wrote("a"),
    );
    expect(state.model!.layouts.a).toEqual(second.positions);
  });

  it("matches the sidecar by its whole file name: my-apps.yaml is not apps.yaml", () => {
    const apps: VisualLayoutSavePayload = {
      projectionId: "apps",
      positions: { box1: { x: 5, y: 5 } },
    };
    const state = apply(
      withModel(loaded),
      sent(apps),
      { type: "layout.saved", result: { ok: true, path: ".yarramate/visual-layout/my-apps.yaml" } },
    );
    expect(state.model).toBe(loaded);
    expect(state.pendingLayoutSaves).toEqual([apps]);
    const right = apply(state, wrote("apps"));
    expect(right.model!.layouts.apps).toEqual(apps.positions);
  });

  it("forgets what was in flight when a session is loaded, so a lost answer is never paired with a later save", () => {
    const loadedSession = apply(withModel(loaded), sent(dragged), {
      type: "session.loaded",
      snapshot: {
        authority: "canonical",
        title: "t",
        description: "d",
        chatEnabled: false,
        model: loaded,
        transcript: [],
        agentTurnOpen: false,
        choices: null,
        styleNonce: "n".repeat(32),
        lastSequence: 0,
        frozen: false,
        capabilities: { chat: false, choices: false, navigation: false, transcript: false },
        views: [],
      } as never,
    });
    expect(loadedSession.pendingLayoutSaves).toEqual([]);
    expect(apply(loadedSession, wrote("a")).model).toBe(loaded);
  });

  it("changes nothing for an answer it has no record of", () => {
    const state = apply(withModel(loaded), wrote("a"));
    expect(state.model).toBe(loaded);
    expect(state.layoutNotice).toBe("Layout saved");
  });

  it("changes nothing without a model", () => {
    const state = apply(withModel(null), sent(dragged), wrote("a"));
    expect(state.model).toBeNull();
  });

  it("reads the host's answer frame as a saved layout", () => {
    const result: VisualLayoutSaveResultPayload = { ok: true, path: "x/a.yaml" };
    const frame = { kind: "layout-save-result", result } as VisualServerFrame;
    expect(visualAppActionsForFrame(frame, "panel")).toEqual([
      { type: "layout.saved", result },
    ]);
  });
});

// A claim about the component the suite has no DOM to mount: the layout the
// editor holds reaches the canvas as a prop, and a prop that changes must only
// refresh what the canvas reads at its next layout. It must not relayout, refit
// or rebuild anything at the moment of the save, because the canvas already
// shows what was saved. Measured in a browser (the canvas before and after the
// save is the same picture); pinned here from the source so an effect that
// starts depending on the saved layout fails in the suite, not in a product.
describe("the canvas takes a changed saved layout without redrawing (#645)", () => {
  const SOURCE = readFileSync(
    new URL("../src/visual-app/graph-canvas.tsx", import.meta.url),
    "utf8",
  );
  const SAVED = ["savedPositions", "savedRoutes", "effectiveSaved", "effectiveRoutes"];

  it("lists the saved layout in the dependencies of nothing but the two effects that refresh a ref", () => {
    const listed: string[] = [];
    for (const match of SOURCE.matchAll(/\}, \[([^\]]*)\]\)/g)) {
      const deps = match[1]!.split(",").map((dep) => dep.trim());
      if (!deps.some((dep) => SAVED.includes(dep))) continue;
      const open = SOURCE.lastIndexOf("useEffect(() => {", match.index);
      listed.push(
        SOURCE.slice(open, match.index! + match[0].length).replace(/\s+/g, " "),
      );
    }
    expect(listed).toEqual([
      "useEffect(() => { savedPositionsRef.current = effectiveSaved }, [effectiveSaved])",
      "useEffect(() => { savedRoutesRef.current = effectiveRoutes }, [effectiveRoutes])",
    ]);
  });
});

describe("the session client keeps a save until it is answered (#645)", () => {
  it("records the save before it is sent", () => {
    const source = readFileSync(
      new URL("../src/visual-app/session-client.tsx", import.meta.url),
      "utf8",
    );
    const recorded = source.indexOf("dispatch({ type: 'layout.save.sent', payload, drawn })");
    const sentAt = source.indexOf("send({ kind: 'save-layout', payload })");
    expect(recorded).toBeGreaterThan(-1);
    expect(recorded).toBeLessThan(sentAt);
    // The write goes whatever the canvas said: nothing between the two lines
    // may be conditional (#645).
    const between = source.slice(recorded, sentAt);
    expect(between).not.toContain("if (");
    expect(between).not.toContain("return");
  });
});

// The vouch has to reach the reducer as the canvas computed it. Passing `true`
// in either place below brought back both blockers of the review of #649 with
// every behavioural test green, because no test mounts the component.
describe("the canvas's answer to 'may the editor keep this save' travels unchanged (#645)", () => {
  it("passes the canvas's own answer from the drag-save to the callback, and from App to the session", () => {
    const canvas = readFileSync(
      new URL("../src/visual-app/graph-canvas.tsx", import.meta.url),
      "utf8",
    );
    const app = readFileSync(
      new URL("../src/visual-app/App.tsx", import.meta.url),
      "utf8",
    );
    expect(canvas).toContain("(payload, drawn) => {");
    expect(canvas).toContain("onSaveLayoutRef.current(payload, drawn)");
    expect(app).toContain("onSaveLayout={(payload, drawn) =>");
    expect(app).toMatch(/unfolded: \[\.\.\.workspace\.unfolded\],\s*\}, drawn\)/);
    // And nowhere is a literal vouch handed on.
    for (const source of [canvas, app]) {
      expect(source).not.toMatch(/onSaveLayout(Ref\.current)?\([^)]*,\s*true\)/);
      expect(source).not.toMatch(/saveLayout\([^]*?\}, true\)/);
    }
  });
});
