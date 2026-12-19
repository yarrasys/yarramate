import {
  createHash,
  createHmac,
  randomBytes as randomSource,
  timingSafeEqual,
} from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo, Socket } from "node:net";
import type { NestingKind } from "../../nesting.js";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import Ajv2020Module from "ajv/dist/2020.js";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import { parse } from "yaml";
import {
  VISUAL_LIMITS,
  VISUAL_PROTOCOL_VERSION,
  digestOf,
  parseVisualBrowserInput,
  parseVisualResponse,
  parseVisualSessionStarted,
  parseVisualStatus,
  toWireFileUri,
  visualBrowserInputType,
  type VisualAuthority,
  type VisualBrowserInput,
  type VisualCapabilities,
  type VisualChoicePresentPayload,
  type VisualDiagnostic,
  type VisualEvent,
  type VisualFreezeReason,
  type VisualHandoff,
  type VisualLayoutPositions,
  type VisualLayoutRoutes,
  type VisualLifecycle,
  type VisualResponse,
  type VisualSessionRequest,
  type VisualSessionStarted,
  type VisualStatus,
  type VisualTerminationReason,
  type VisualViewSavePayload,
  type VisualViewSaveResultPayload,
  type VisualViewSummary,
} from "./protocol.js";
import {
  appendTerminalEvent,
  appendVisualEvent,
  appendVisualResponse,
  createVisualSession,
  isActionableVisualEvent,
  recoverVisualSession,
  removeVisualSession,
  writeVisualSessionDescriptor,
  type TerminalEventDependencies,
  type VisualSessionPaths,
} from "./session-store.js";
import {
  loadProjection,
  type ProjectionDefinition,
  type ProjectionExclusion,
  type ProjectionQuery,
} from "../../projection.js";
export { VISUAL_SERVER_DOCUMENT } from "./workspace-model.js";
import {
  VISUAL_SERVER_DOCUMENT,
  adoptLandedViews,
  exclusionsOf,
  matchedIdsOf,
  planViewWrites,
  published,
  renderedWorkspaceOf,
  serverDiagnostic,
  viewSummaryOf,
} from "./workspace-model.js";
import {
  compileWorkspaceWithProfileContext,
  withDiagnosticSubjects,
  type Diagnostic,
  type PatternMembership,
  type PatternVacancy,
  type ResolvedProfileContext,
  type SemanticGraph,
} from "../../compiler.js";
import {
  planOperations,
  posixDirectoryOf,
  writeConflictDiagnostics,
  type ApplyOutcome,
  type PlannedOperations,
} from "../../apply-command.js";
import type { PendingWrite, SourceStore } from "../../source-store.js";
import type { YarramateApplyResult } from "../../operations.js";
import { DEFAULT_PROJECTION_DIRECTORY } from "./view-identity.js";
import { createFileSystemStore } from "../../source-store.js";
import { emitYaml } from "../../yaml-emission.js";
import {
  loadWorkspaceManifest,
  type ResolvedWorkspace,
} from "../../workspace.js";
import {
  LAYOUT_SIDECAR_DIR,
  isLayoutSidecarPath,
  layoutSidecarPath,
  readLayoutSidecars,
  refusedLayoutSave,
  withReadSidecar,
  withSavedSidecar,
} from "./layout-sidecar.js";
import type {
  VisualRenderedModel,
  VisualServerFrame,
  VisualSessionSnapshot,
  VisualTranscriptRecord,
} from "./wire.js";
import visualProjectionSchema from "../../../schema/yarramate-projection.schema.json" with { type: "json" };

// The layout sidecar is adapter-owned presentation state (ADR 0023) that
// protocol.ts's validators never touch — the browser's own `layout.save`
// payload is already schema-validated by `parseVisualBrowserInput` before it
// reaches this module — so this file compiles its own single-purpose
// validator for the sidecar files it reads directly off disk.
const Ajv2020 = Ajv2020Module.default;

// The browser application imports these from `./wire.js`; the server keeps
// publishing them so one import still covers the whole transport for an
// agent-side consumer.
export type {
  VisualRenderedModel,
  VisualServerFrame,
  VisualSessionSnapshot,
  VisualTranscriptRecord,
};

/**
 * Returned on every response. The policy admits no external origin at all, so
 * neither a compromised model nor a hostile chat message can reach the network,
 * and the page can be neither framed nor used as a base for relative fetches.
 */
export const VISUAL_BROWSER_HEADERS = {
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
} as const;

/**
 * This session's content policy. Every source stays `'self'`; the one addition
 * is a per-session nonce for inline style, because the diagram renderer injects
 * its own stylesheets at runtime. A nonce admits exactly the styles this
 * application emits, where `'unsafe-inline'` would admit anyone's.
 */
export const visualContentSecurityPolicy = (styleNonce: string) =>
  `default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'nonce-${styleNonce}'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`;

export const VISUAL_SERVER_LIMITS = {
  /** WebSocket frame ceiling: one 64 KiB chat message plus its envelope. */
  browserFrameBytes: VISUAL_LIMITS.messageBytes + 1024,
  /** Agent request body ceiling: one 5 MiB candidate model plus its envelope. */
  agentBodyBytes: VISUAL_LIMITS.modelBytes + 64 * 1024,
  /** Agent stop requests carry a termination reason and nothing else. */
  agentControlBytes: 4096,
  /** How long one agent long poll waits before answering "still idle". */
  agentPollMs: 30_000,
  /** Browser sockets one session serves at once. */
  browserConnections: 8,
} as const;

export const VISUAL_SOCKET_PATH = "/socket";

const COOKIE_NAME = "ym_visual";

/**
 * Assets are addressed by a single flat, hashed file name. Rejecting every
 * separator here means a traversal never reaches path resolution at all.
 */
const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** Response types that finish the agent turn an event opened. */
const TURN_COMPLETING: Readonly<Record<string, true>> = {
  "chat.response": true,
  "choice.present": true,
  "operations.propose": true,
  "handoff.complete": true,
  diagnostic: true,
};

const TERMINATION_REASONS: Readonly<Record<string, true>> = {
  "user-ended": true,
  "child-failed": true,
  "browser-timeout": true,
  "main-cancelled": true,
  "server-failed": true,
  "compiler-failed": true,
};

/**
 * Which freezes are a runtime failing rather than a session closing.
 *
 * A ceiling the runtime enforced for itself means nothing more can be
 * journaled, so the conversation is over whether or not anyone asks it to
 * stop. `terminal-event` is already that ending, and a disconnected browser is
 * the reconnect grace's business, so neither ends a session a second time.
 */
const LIMIT_FREEZE: Readonly<Record<VisualFreezeReason, boolean>> = {
  "message-bytes": true,
  "model-bytes": true,
  "transcript-bytes": true,
  "pending-events": true,
  "browser-disconnected": false,
  "terminal-event": false,
  // A landed changeset that leaves the workspace unable to recompile is our
  // own bug, not the reviewer's: the runtime is why the conversation stopped,
  // same as the byte and queue ceilings above.
  "recompile-failed": true,
};

/** Built browser application, beside the compiled adapter in `dist`. */
const DEFAULT_ASSET_ROOT = fileURLToPath(
  new URL("../../visual-app/", import.meta.url),
);

/**
 * The shipped question catalogue, read once per process for the model's
 * interrogation overlay (#292). The same package-relative hop `design`
 * makes; `undefined` when unreadable, which ships models with no overlay
 * rather than failing the session over a garnish.
 */
const shippedCatalogue = ((): { path: string; source: string } | undefined => {
  const path = fileURLToPath(
    new URL("../../../catalogues/core-enrichment.yaml", import.meta.url),
  );
  try {
    return { path, source: readFileSync(path, "utf8") };
  } catch {
    return undefined;
  }
})();

/**
 * The shipped catalogue plus the ones the workspace carries (#345, ADR 0129).
 *
 * A catalogue that cannot be read is SKIPPED rather than failing the session,
 * which is what the shipped one already did: an interrogation overlay is a
 * garnish on a model, and losing a session over it would be worse than losing
 * the questions. `check` is where a broken catalogue is refused.
 */
const catalogueSetFor = (
  workspace: ResolvedWorkspace,
): readonly { path: string; source: string }[] => {
  if (shippedCatalogue === undefined) return [];
  const carried: { path: string; source: string }[] = [];
  for (const path of workspace.questions ?? []) {
    try {
      carried.push({ path, source: readFileSync(path, "utf8") });
    } catch {
      // Skipped, as above.
    }
  }
  return [shippedCatalogue, ...carried];
};

export type VisualEventDelivery =
  | {
      readonly waiting: false;
      readonly event: VisualEvent;
      readonly lastSequence: number;
      readonly pendingEvents: number;
    }
  | {
      readonly waiting: true;
      readonly lastSequence: number;
      readonly pendingEvents: number;
    };

export type VisualResponseAcceptance =
  | {
      readonly accepted: true;
      readonly duplicate: boolean;
      readonly lastSequence: number;
      readonly diagnostics: readonly VisualDiagnostic[];
    }
  | {
      readonly accepted: false;
      readonly diagnostics: readonly VisualDiagnostic[];
    };

export interface VisualServerClosed {
  readonly reason: VisualTerminationReason;
  readonly alreadyStopped: boolean;
  readonly handoff: VisualHandoff | undefined;
}

export interface VisualServerOptions {
  readonly request: VisualSessionRequest;
  /** Directory that holds one directory per live session. */
  readonly baseDir: string;
  /** Working directory for resolving .yarramate/workspace.yaml and projections. */
  readonly cwd: string;
  /** Root of the self-contained browser application. */
  readonly assetRoot?: string;
  readonly now?: () => Date;
  readonly randomBytes?: (size: number) => Buffer;
  readonly agentPollMs?: number;
  /** Whether the handoff a stop returns carries the raw transcript. */
  readonly includeTranscript?: boolean;
  /**
   * Arms the browser reconnect grace, and answers with the cancellation of the
   * window it armed. Injected so the exact window a session waits is
   * observable, and so it can elapse without waiting out five real minutes.
   */
  readonly schedule?: (task: () => Promise<void>, ms: number) => () => void;
}

export interface VisualServerHandle {
  readonly started: VisualSessionStarted;
  readonly closed: Promise<VisualServerClosed>;
  status(): VisualStatus;
  stop(reason: VisualTerminationReason): Promise<VisualServerClosed>;
}

/**
 * The runtime half of one live session: everything the terminal transition
 * mutates, and the hooks it needs to quiet the rest down first.
 *
 * `lifecycle` is the whole admission gate — only a `running` session takes a
 * browser frame or an agent response — so freezing input is one assignment
 * rather than a second flag that could disagree with it.
 */
export interface ActiveVisualSession {
  readonly paths: VisualSessionPaths;
  lifecycle: VisualLifecycle;
  /** Records why the browser stopped being able to speak. */
  readonly freeze: (reason: VisualFreezeReason) => void;
  /** Settles work already admitted, so recovery reads a quiet journal. */
  readonly quiesce: () => Promise<void>;
  readonly terminalEvent: TerminalEventDependencies;
  /** The transition in flight, so concurrent causes converge on one run. */
  terminating: Promise<VisualHandoff> | undefined;
  /** What this session ended with, once it has ended. */
  handoff: VisualHandoff | undefined;
}

/**
 * Takes one session terminal, whatever caused it: a reviewer's End, a child
 * that failed, a browser that never came back, a cancelling main agent, or a
 * runtime shutting itself down.
 *
 * The order is the invariant. Input freezes before anything is read; work
 * already admitted is still allowed to finish; exactly one terminal event is
 * journaled; and the handoff is recovered without deleting anything, so
 * `stop` — and only `stop` — is what removes the session directory.
 */
export const terminateVisualSession = (
  session: ActiveVisualSession,
  reason: VisualTerminationReason,
): Promise<VisualHandoff> => {
  session.terminating ??= (async () => {
    if (session.lifecycle !== "stopped") session.lifecycle = "draining";
    session.freeze("terminal-event");
    await session.quiesce();
    // A terminal event that cannot be journaled must not be why a session
    // stays up: `runVisualStart` waits on this to return, so a transition that
    // refuses to settle hangs the command and strands the directory. The
    // journal is then a runtime that died without saying why, and recovery
    // reports precisely that.
    await appendTerminalEvent(
      session.paths,
      reason,
      session.terminalEvent,
    ).catch(() => undefined);
    session.handoff = await recoverVisualSession(session.paths, false);
    return session.handoff;
  })().catch((cause: unknown) => {
    // A transition that failed is not this session's outcome: the next
    // terminal cause has to be able to try it again.
    session.terminating = undefined;
    throw cause;
  });
  return session.terminating;
};

interface VisualEventEnvelope {
  readonly format: "yarramate/visual-event/v1";
  readonly sessionId: string;
  readonly sequence: number;
  readonly eventId: string;
  readonly timestamp: string;
}

interface PendingPoll {
  readonly after: number;
  readonly settle: (delivery: VisualEventDelivery) => void;
  readonly timer: NodeJS.Timeout;
}

type BodyResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly status: number; readonly message: string };

const serverError = (code: string, message: string) =>
  new Error(`${code}: ${message}`);

/**
 * `pointer` is an RFC 6901 pointer into the document being refused, rooted at
 * `/`, because these diagnostics are published in `visual-diagnostic-result/v1`
 * documents and read back by the one-shot agent clients.
 */
/**
 * Names the subjects a Core diagnostic is about, so the canvas can mark the
 * element a rule refused rather than reporting a failure with nothing on
 * screen changed.
 *
 * Core derives this at the boundary that publishes a result rather than inside
 * `compileWorkspace`, which keeps compiler diagnostics a pure function of the
 * model. `check` has always done it. This adapter is the consumer the
 * derivation was written for and never did, so every diagnostic it sent to a
 * browser arrived anchored to a byte offset the browser cannot use.
 */

/**
 * Compares two capabilities without leaking where they differ, or how long the
 * presented one is: both sides are reduced to a fixed-width digest first, so
 * the comparison is over equal-length buffers by construction.
 */
const secretEquals = (expected: string, presented: string | undefined) => {
  if (presented === undefined) return false;
  const digest = (value: string) =>
    createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(expected), digest(presented));
};

const cookieValue = (header: string | undefined, name: string) => {
  if (header === undefined) return undefined;
  for (const part of header.split(";")) {
    const split = part.indexOf("=");
    if (split < 0) continue;
    if (part.slice(0, split).trim() === name) {
      return part.slice(split + 1).trim();
    }
  }
  return undefined;
};

const bearerToken = (header: string | undefined) =>
  header === undefined
    ? undefined
    : /^Bearer +([\x21-\x7e]+)$/.exec(header)?.[1];

const isJsonContent = (header: string | undefined) =>
  header !== undefined && /^application\/json\s*(;.*)?$/i.test(header.trim());

/**
 * Buffers at most `limit` bytes while always draining the request, so an
 * oversized body costs bounded memory and still gets a clean HTTP answer
 * instead of a severed connection.
 */
const readJsonBody = async (
  incoming: IncomingMessage,
  limit: number,
): Promise<BodyResult> => {
  if (!isJsonContent(incoming.headers["content-type"])) {
    incoming.resume();
    return {
      ok: false,
      status: 415,
      message: "Request body must be application/json",
    };
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  let overflowed = false;
  for await (const chunk of incoming) {
    const part = chunk as Buffer;
    bytes += part.byteLength;
    if (bytes > limit) {
      overflowed = true;
      continue;
    }
    chunks.push(part);
  }
  if (overflowed) {
    return {
      ok: false,
      status: 413,
      message: `Request body of ${bytes} bytes exceeds the ${limit} byte ceiling`,
    };
  }
  try {
    return {
      ok: true,
      value: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    };
  } catch {
    return { ok: false, status: 400, message: "Request body is not JSON" };
  }
};

/**
 * Widens one validated browser input into the journaled event. The runtime owns
 * every field the browser is not allowed to choose.
 */
const eventFrom = (
  input: VisualBrowserInput,
  envelope: VisualEventEnvelope,
): VisualEvent => {
  switch (input.type) {
    case "chat.message":
      return { ...envelope, type: input.type, payload: input.payload };
    case "choice.selected":
      return { ...envelope, type: input.type, payload: input.payload };
    case "question.delegate":
      return { ...envelope, type: input.type, payload: input.payload };
    case "view.navigate":
      return { ...envelope, type: input.type, payload: input.payload };
    case "session.end":
      return { ...envelope, type: input.type, payload: input.payload };
    case "filter.query":
      return { ...envelope, type: input.type, payload: input.payload };
    case "changeset.commit":
      return { ...envelope, type: input.type, payload: input.payload };
    case "layout.save":
      return { ...envelope, type: input.type, payload: input.payload };
  }
};


/**
 * What a batch that changes no subject reports.
 *
 * A commit carrying only view operations never reaches Core: an operations
 * document with an empty list is refused by the operations schema (`YM201`),
 * and rightly - "apply nothing" is not a batch. The receipt still has to name
 * the documents that changed, which here are the projections.
 */
const noModelChange = (
  workspace: string,
  documents: readonly string[],
): YarramateApplyResult => ({
  format: "yarramate/apply-result/v1",
  workspace,
  applied: {
    addedConcepts: 0,
    addedRelationships: 0,
    updatedConcepts: 0,
    updatedRelationships: 0,
    deletedConcepts: 0,
    deletedRelationships: 0,
    renamedConcepts: 0,
    renamedRelationships: 0,
    addedObservations: 0,
    updatedObservations: 0,
    deletedObservations: 0,
  },
  documents,
});

/**
 * Lands a planned batch plus the view writes beside it, as one `writeAll`.
 *
 * `landOperations` would write the model's half on its own, which is the one
 * thing this must not do: two calls are two batches, and a view removed in one
 * and a subject edited in the other can half land.
 */
const landPlanned = (
  store: SourceStore,
  planned: PlannedOperations | null,
  viewWrites: readonly PendingWrite[],
  operationsPath: string,
  workspaceId: string,
): ApplyOutcome => {
  if (planned !== null && !planned.ok) return planned.outcome;
  const writes = [...(planned?.writes ?? []), ...viewWrites];
  const viewPaths = viewWrites.map((write) => write.path);
  const outcome: ApplyOutcome =
    planned === null
      ? {
          ok: true,
          sources: [],
          result: noModelChange(workspaceId, viewPaths),
        }
      : {
          ...planned.outcome,
          // Core names the documents IT rewrote, which is the model's half.
          // The projections went out in the same `writeAll`, so a receipt that
          // named only Core's half would report one file where two landed -
          // and a mixed batch is the ordinary case now that creating a subject
          // also puts it in the view that created it (#255).
          result: {
            ...planned.outcome.result,
            documents: [...planned.outcome.result.documents, ...viewPaths],
          },
        };
  if (writes.length === 0) return outcome;
  const written = store.writeAll(writes);
  if (written.ok) return outcome;
  return {
    ok: false,
    diagnostics: writeConflictDiagnostics(written.conflicts, operationsPath),
  };
};

/**
 * Serves one authenticated visual session over loopback. The handle owns the
 * session directory it created: `stop` recovers the handoff before deleting it,
 * and answers every later call with that same outcome.
 */
export const startVisualServer = async (
  options: VisualServerOptions,
): Promise<VisualServerHandle> => {
  const now = options.now ?? (() => new Date());
  const randomBytes = options.randomBytes ?? randomSource;
  const agentPollMs = options.agentPollMs ?? VISUAL_SERVER_LIMITS.agentPollMs;
  const assetRoot = resolve(options.assetRoot ?? DEFAULT_ASSET_ROOT);
  const request = options.request;

  const drawHex = (size: number) => {
    const drawn = randomBytes(size);
    if (drawn.byteLength < size) {
      throw serverError(
        "YMVS301",
        `Random source returned ${drawn.byteLength} bytes for a ${size}-byte draw`,
      );
    }
    return drawn.subarray(0, size).toString("hex");
  };
  const stamp = () => now().toISOString();

  const session = await createVisualSession(request, {
    baseDir: options.baseDir,
    now,
    randomBytes,
  });
  const paths = session.paths;
  const sessionId = basename(paths.root);
  const cookieSigningKey = drawHex(32);
  // The browser stores only a derived bearer value; the signing key stays in
  // this server process and disappears with the session.
  const browserAuthenticator = createHmac("sha256", cookieSigningKey)
    .update(sessionId)
    .digest("hex");
  // Not a credential: it authorises inline style for this page, nothing else.
  const styleNonce = drawHex(16);
  const browserHeaders = {
    ...VISUAL_BROWSER_HEADERS,
    "Content-Security-Policy": visualContentSecurityPolicy(styleNonce),
  };

  /** Set once the loopback listener exists; a failed start has to close it. */
  let closeListener: (() => Promise<void>) | undefined;

  // Past this point a session directory exists on disk; a failed start must not
  // leave one behind for the next run to prune, nor a listener for the process
  // to outlive.
  const abandon = async (cause: unknown): Promise<never> => {
    await closeListener?.().catch(() => undefined);
    await removeVisualSession(paths).catch(() => undefined);
    throw cause;
  };

  const manifestPath = resolve(options.cwd, ".yarramate/workspace.yaml");

  // A session with no resolvable workspace manifest has nothing to compile,
  // filter, or land a `changeset.commit` against, so a missing, unreadable, or
  // invalid manifest refuses the session outright rather than starting one
  // nothing can act on.
  const resolvedWorkspace: ResolvedWorkspace = await (async () => {
    try {
      const manifestSource = readFileSync(manifestPath, "utf8");
      const loaded = loadWorkspaceManifest(
        { path: manifestPath, source: manifestSource },
        options.cwd,
      );
      if (loaded.ok) return loaded.workspace;
    } catch {
      // Falls through to the same refusal as an invalid manifest below.
    }
    return abandon(
      serverError(
        "YMVS132",
        `Session requires a resolvable workspace manifest at ${manifestPath}`,
      ),
    );
  })();

  /**
   * One view, read off disk. `undefined` for a projection that is unreadable
   * or that the schema refuses — a broken saved view skips rather than failing
   * the session, the same way a broken layout sidecar does.
   *
   * `subjectCount` is left at zero here and refreshed by
   * `renderedWorkspaceOf`: counting needs the compiled graph, which does not
   * exist yet when the session builds its first list.
   */
  const readViewSummary = (
    projectionPath: string,
  ): VisualViewSummary | undefined => {
    try {
      const projectionSource = readFileSync(
        resolve(options.cwd, projectionPath),
        "utf8",
      );
      const loaded = loadProjection({
        path: projectionPath,
        source: projectionSource,
      });
      if (!loaded.ok) return undefined;
      return viewSummaryOf(loaded.projection, projectionPath);
    } catch {
      return undefined;
    }
  };

  // Saved views join this list as a commit lands them (see `adoptLandedViews`),
  // because a reconnecting browser is handed it in its snapshot and
  // `layout.save` checks projection ids against it.
  const views: VisualViewSummary[] = resolvedWorkspace.projections.flatMap(
    (projectionPath) => {
      const summary = readViewSummary(projectionPath);
      return summary === undefined ? [] : [summary];
    },
  );

  // Drag positions are adapter-owned presentation state (ADR 0023): never
  // validated by Core. An invalid or unreadable sidecar is skipped exactly
  // like a broken saved view above — presentation state must never fail a
  // session. The reading itself is shared with the local host (#503): this
  // host can read a directory, so it hands the bytes over.
  const layoutDir = resolve(options.cwd, LAYOUT_SIDECAR_DIR);
  const layoutStore = createFileSystemStore(options.cwd);
  // Every sidecar on disk now, with the revision each one has: one read gives
  // both, so what a save later names is what the browser was shown (#693). The
  // same shape the local host reads (#665).
  const readSidecarsNow = () => {
    const files = ((): { path: string; source: string; revision: string }[] => {
      let entries: readonly string[];
      try {
        entries = readdirSync(layoutDir);
      } catch {
        return [];
      }
      return entries.flatMap((entry) => {
        const path = `${LAYOUT_SIDECAR_DIR}/${entry}`;
        if (!isLayoutSidecarPath(path)) return [];
        try {
          const held = layoutStore.read(path);
          return held === undefined ? [] : [{ path, source: held.source, revision: held.revision }];
        } catch {
          // Skipped sidecar: presentation state must never fail a session.
          return [];
        }
      });
    })();
    return {
      ...readLayoutSidecars(files),
      revisions: new Map(files.map(({ path, revision }) => [path, revision] as const)),
    };
  };
  const { layouts, folds, routes, revisions: openedRevisions } = readSidecarsNow();
  /**
   * Where each sidecar stood when the browsers were last shown it: at start, at
   * a re-read that found it changed, after this server's own save, and at the
   * re-read a refused save causes (#693). A save names this as `expected`, never
   * the revision on disk at save time, which would always match. A path with no
   * entry had no file.
   */
  let sidecarRevisions: ReadonlyMap<string, string> = openedRevisions;

  // `request.initialModel.graph` is the caller's compile (`buildVisualModelGraph`,
  // before invoking `yarramate-visual start`) and is only the fallback below:
  // `recompileWorkspace` immediately below is the one path that actually fills
  // `documents`/`vocabulary`, reused for both the initial render and every
  // later `changeset.commit`.
  let rendered: VisualRenderedModel = {
    authority: request.initialModel.authority,
    initialView: request.initialModel.initialView,
    graph: request.initialModel.graph,
    documents: [],
    vocabulary: { conceptKinds: [], relationshipKinds: [] },
    layouts,
    ...(Object.keys(folds).length === 0 ? {} : { folds }),
    ...(Object.keys(routes).length === 0 ? {} : { routes }),
    sourceDigests: request.initialModel.sourceDigests,
    // The request's model has no projections in it - `visual-model/v1` carries
    // a graph, not a workspace - so the fallback states nothing rather than
    // guessing. `recompileWorkspace` below fills it from disk immediately.
    projectionDigests: {},
  };

  const capabilities: VisualCapabilities = {
    chat: request.chatEnabled,
    choices: request.chatEnabled,
    navigation: true,
    transcript: true,
  };

  let compiledWorkspace:
    | {
        readonly graph: SemanticGraph;
        readonly profileContext: ResolvedProfileContext;
        readonly patternMemberships?: readonly PatternMembership[];
        readonly patternVacancies?: readonly PatternVacancy[];
      }
    | undefined;

  /**
   * `filter.query` needs a `SemanticGraph`, not the `CanvasGraph` the rendered
   * model carries — that graph is compiled here, from the same
   * `resolvedWorkspace` profiles and documents `ask-command.ts` compiles from,
   * and reused for every query the session receives. A session whose sources
   * fail to compile has nothing to filter against: `filterMatchedIds`
   * degrades to an empty match set rather than failing the session.
   *
   * This is the single compile path: called once for the initial `rendered`
   * above and again after every landed `changeset.commit`, it re-reads
   * sources from disk, reassigns `compiledWorkspace`, rebuilds the
   * `CanvasGraph`, and reassigns `rendered` — carrying forward `authority`,
   * `initialView`, and `layouts`, which a document recompile never touches.
   * Returns whether it compiled, so a post-write failure can freeze the
   * session instead of serving a stale graph.
   */
  const workspaceSources = ():
    | {
        readonly ok: true;
        readonly sources: readonly {
          readonly path: string;
          readonly source: string;
        }[];
      }
    | { readonly ok: false; readonly path: string; readonly reason: string } => {
    let reading = "";
    try {
      const paths = [
        ...resolvedWorkspace.profiles,
        // Patterns are compiler input like profiles (#268). Without them a
        // session recompiles a workspace the manifest does not describe: an
        // instance binding parts fails YM419, `compiledWorkspace` becomes
        // undefined, and every view's filter then matches nothing while the
        // rail still shows the initial model - which reads as a filter bug
        // rather than as a compile that failed.
        ...resolvedWorkspace.patterns,
        ...resolvedWorkspace.documents,
      ];
      return {
        ok: true,
        sources: paths.map((path) => {
          reading = path;
          return {
            path,
            source: readFileSync(resolve(options.cwd, path), "utf8"),
          };
        }),
      };
    } catch (cause) {
      // Never an empty list. Compiling one SUCCEEDS - `compileWorkspaceResolved`
      // over no sources returns an empty graph, not a failure - so swallowing
      // the read error here made an unreadable workspace indistinguishable
      // from an empty one, and the session then served "your model has nothing
      // in it" as though it were an answer (#349). The older comment defended
      // the empty list as belonging to a path "only trying to add detail";
      // this feeds the single compile that produces what the browser draws.
      return {
        ok: false,
        path: reading,
        reason: cause instanceof Error ? cause.message : String(cause),
      };
    }
  };

  /**
   * The sources, for attaching subjects to a diagnostic that already exists.
   *
   * Here an unreadable source really is nothing worth reporting: the caller is
   * decorating a refusal it has already decided on, so a missing file costs a
   * subject marker and nothing else. That was the whole of the old
   * `workspaceSources` contract, and it stayed correct for exactly these two
   * callers while being wrong for the compile (#349).
   */
  const sourcesForDetail = (): readonly {
    readonly path: string;
    readonly source: string;
  }[] => {
    const read = workspaceSources();
    return read.ok ? read.sources : [];
  };

  /**
   * The digest of every projection the session knows about, read now.
   *
   * Read from `views` rather than from `resolvedWorkspace.projections`,
   * because a view created mid-session joins the former and never the latter:
   * the manifest is resolved once at startup and never again. One that has
   * been removed is simply absent, which is the same thing the map says about
   * one that never existed — and the browser reads both as "no pin", which is
   * correct for a create and refused by the store for a delete.
   */
  const projectionDigestsNow = (): Readonly<Record<string, string>> => {
    const digests: Record<string, string> = {};
    for (const view of views) {
      try {
        digests[view.path] = digestOf(
          readFileSync(resolve(options.cwd, view.path), "utf8"),
        );
      } catch {
        // Gone from disk: nothing to pin against, and the commit's own
        // conflict check is what reports it rather than a guess made here.
      }
    }
    return digests;
  };

  /**
   * Why a recompile failed, in the browser's own diagnostic shape.
   *
   * A failure KEEPS the last good `compiledWorkspace` and `rendered` rather
   * than clearing them (#349). Clearing them emptied every view and every
   * filter answer, which reads as a model that has gone blank rather than a
   * compile that failed - and it made the browser's own `Faults` heading
   * ("the diagram still shows the model that did") untrue. `local-host.ts`
   * already takes this posture, refusing a filter with YMVS318 while the last
   * good model stays as it is.
   */
  type RecompileOutcome =
    | { readonly ok: true }
    | { readonly ok: false; readonly diagnostics: readonly VisualDiagnostic[] };

  /**
   * Reads the sidecars again. Where any file differs from what the browsers
   * were last shown, what the server holds for the layouts, folds and routes
   * becomes what is on disk, the revisions follow, and the answer is true:
   * the caller tells every browser, so the held revision stays what they were
   * shown (#693). A change another writer made to a sidecar would otherwise be
   * served from memory to a reconnecting browser, and overwritten by the next
   * save from one that was never told.
   */
  const refreshSidecars = (): boolean => {
    const now = readSidecarsNow();
    const same =
      now.revisions.size === sidecarRevisions.size &&
      [...now.revisions].every(([path, revision]) => sidecarRevisions.get(path) === revision);
    if (same) return false;
    sidecarRevisions = now.revisions;
    const { folds: heldFolds, routes: heldRoutes, layouts: heldLayouts, ...rest } = rendered;
    void heldFolds;
    void heldRoutes;
    void heldLayouts;
    rendered = {
      ...rest,
      layouts: now.layouts,
      ...(Object.keys(now.folds).length === 0 ? {} : { folds: now.folds }),
      ...(Object.keys(now.routes).length === 0 ? {} : { routes: now.routes }),
    };
    return true;
  };

  const recompileWorkspace = (): RecompileOutcome => {
    // A model frame the caller sends next carries the layouts on disk, not the
    // copy this server read at start (#693).
    refreshSidecars();
    try {
      const read = workspaceSources();
      if (!read.ok) {
        return {
          ok: false,
          diagnostics: [
            serverDiagnostic(
              "YMVS319",
              `Workspace source ${read.path} cannot be read, so the workspace was not recompiled; the last good model stays as it is: ${read.reason}`,
            ),
          ],
        };
      }
      const sources = read.sources;
      const compiled = compileWorkspaceWithProfileContext(sources);
      if (!compiled.ok) {
        return {
          ok: false,
          diagnostics: published(compiled.diagnostics, sources),
        };
      }
      compiledWorkspace = {
        graph: compiled.graph,
        profileContext: compiled.profileContext,
        // Threaded whole (ADR 0131): a narrow copy here is how a slot
        // question would silently never fire in the embedded pane.
        patternMemberships: compiled.patternMemberships,
        // The vacant half, on the same rule (#447).
        patternVacancies: compiled.patternVacancies,
      };
      const workspaceModel = renderedWorkspaceOf(compiledWorkspace, views, {
        authority: rendered.authority,
        initialView: rendered.initialView,
        documents: resolvedWorkspace.documents,
        layouts: rendered.layouts,
        // The fold state and the routes the sidecars said, or a save set,
        // carried across the recompile like the positions are (#503): a
        // commit is not a reason to forget how the reviewer arranged things.
        ...(rendered.folds === undefined ? {} : { folds: rendered.folds }),
        ...(rendered.routes === undefined ? {} : { routes: rendered.routes }),
        // Minted from the bytes this compile just read, so what the browser
        // renders and what it can later claim it rendered are the same read.
        sourceDigests: Object.fromEntries(
          sources.map(({ path, source }) => [path, digestOf(source)]),
        ),
        // Kept apart from `sourceDigests`, which means what this graph was
        // compiled from and is what `YMVS112` checks — a projection is not
        // that. A staged view operation pins against these (ADR 0103), and a
        // projection missing from the map is one the commit will create.
        projectionDigests: projectionDigestsNow(),
        // The shipped catalogue plus whatever this workspace carries (#345),
        // so the pane asks the interview `design` asks over the same files.
        // Read on each recompile rather than once per process, because a
        // consultant authoring a question mid-session is the whole point.
      }, catalogueSetFor(resolvedWorkspace));
      // Closures below retain this array, so refresh its contents without
      // replacing the identity the session started with.
      views.splice(0, views.length, ...workspaceModel.views);
      rendered = workspaceModel.model;
      // Recovered: a browser connecting now is not handed a fault that has
      // been fixed since. The connected ones clear it on the `model` frame
      // this success is about to broadcast.
      standingDiagnostics = [];
      return { ok: true };
    } catch (cause) {
      return {
        ok: false,
        diagnostics: [
          serverDiagnostic(
            "YMVS319",
            `Workspace could not be recompiled, so the last good model stays as it is: ${
              cause instanceof Error ? cause.message : String(cause)
            }`,
          ),
        ],
      };
    }
  };

  /**
   * What the last recompile could not do, held for a browser that is not
   * connected yet.
   *
   * The startup recompile runs before any socket exists, so a failure there
   * has nobody to tell. Holding it means the first browser to arrive is told
   * what every later one would have heard, rather than opening onto a session
   * that looks well and answers nothing.
   */
  let standingDiagnostics: readonly VisualDiagnostic[] = [];
  {
    const started = recompileWorkspace();
    if (!started.ok) standingDiagnostics = started.diagnostics;
  }

  const filterMatchedIds = (
    query: ProjectionQuery,
    nesting?: readonly NestingKind[],
    showResponsibility?: boolean,
  ): readonly string[] =>
    compiledWorkspace === undefined
      ? []
      : matchedIdsOf(
          compiledWorkspace.graph,
          query,
          compiledWorkspace.profileContext,
          // A view's query can name `instances`, and the facet resolves to the
          // instance alone without these (ADR 0144).
          compiledWorkspace.patternMemberships,
          // And it resolves the WRONG closure without the nesting the canvas is
          // drawing with, which is a wrong number rather than a missing one.
          nesting,
          // And the walk reads the responsibility flag (#563).
          showResponsibility,
        );

  /**
   * Why a query dropped what it dropped, as the editor's "excluded, and why"
   * list reads it (#248).
   *
   * Resolved here rather than in the browser for the same reason the match set
   * is: a `ProjectionQuery` needs the semantic graph to answer, and the browser
   * has the rendered model rather than the graph. One evaluator, one answer -
   * `explainProjection` shares `conceptSelector` with `evaluateProjection`, so
   * the reason the editor shows and the set the canvas draws cannot come from
   * two readings of the same query.
   */
  const filterExclusions = (
    query: ProjectionQuery,
    nesting?: readonly NestingKind[],
    showResponsibility?: boolean,
  ): readonly ProjectionExclusion[] =>
    compiledWorkspace === undefined
      ? []
      : exclusionsOf(
          compiledWorkspace.graph,
          query,
          compiledWorkspace.profileContext,
          compiledWorkspace.patternMemberships,
          nesting,
          showResponsibility,
        );

  let listening = false;
  let bootstrapSpent = false;
  let agentAttached = false;
  let lastSequence = 0;
  let transcriptBytes = 0;
  let frozen: VisualFreezeReason | undefined;
  let inFlight: VisualEvent | undefined;
  let lastSeenAt: string | undefined;
  let pending: VisualEvent[] = [];
  /**
   * What the browser has seen said, in order. It is derived from the same
   * events and responses the journal takes, so a browser that reloads inside
   * the grace is handed back the conversation it left rather than a blank one.
   */
  const transcript: VisualTranscriptRecord[] = [];
  /** Option labels the agent presented, so a selection restores as its label. */
  const choiceLabels = new Map<string, Map<string, string>>();
  /**
   * The choice the agent presented and nobody has answered. It is session
   * state, not transcript: the reviewer's browser can only render the buttons
   * again after a reload if the session hands the question back.
   */
  let pendingChoice: VisualChoicePresentPayload | null = null;
  /**
   * A journaled End is the last thing this session takes from the reviewer, so
   * no later question can ever be answered. The lock outlives the clearing
   * below: an agent response still in flight when the End landed must not hand
   * a reloading browser buttons that lead nowhere.
   */
  let choicesClosed = false;
  const connections = new Map<string, WebSocket>();
  let browserConnectionReservations = 0;
  const polls = new Set<PendingPoll>();
  const httpSockets = new Set<Socket>();
  const unclassifiedHttpSockets = new Set<Socket>();
  const stopResponseSockets = new Set<Socket>();

  /** Every sequence assignment and queue mutation runs in call order. */
  let admission: Promise<unknown> = Promise.resolve();
  const admit = <T>(action: () => Promise<T>): Promise<T> => {
    const next = admission.then(action);
    admission = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  /**
   * Waits until nothing is left on the admission chain. `admission` absorbs its
   * own rejections, and work can still enqueue while draining (it refuses
   * itself), so the tail is re-read until it stops moving.
   */
  const drainAdmission = async () => {
    for (let tail = admission; ; tail = admission) {
      await tail;
      if (tail === admission) return;
    }
  };

  /**
   * Ends a session that reached one of its own ceilings, exactly once.
   *
   * `freeze` is reached from inside the admission chain and the transition
   * drains that same chain, so the entry that detected the limit is allowed to
   * answer its sender first: starting the transition inline would be a session
   * waiting on itself. Nothing is truncated — every record already accepted
   * stands, and only the closing one is added.
   */
  let limitFailure: Promise<void> | undefined;
  const failOnLimit = () => {
    limitFailure ??= (async () => {
      await drainAdmission();
      try {
        // `server-failed` is the truth of it: not the reviewer, not the child,
        // but the runtime is why the conversation stopped. Recovery reads that
        // back as a failed handoff carrying everything the session did accept.
        await terminateVisualSession(active, "server-failed");
      } finally {
        // Whatever the journal managed, the child must not be left holding a
        // turn on a session that has stopped answering.
        settleAllPolls();
      }
    })().catch(() => undefined);
  };

  /**
   * The first limit a session reaches is the one it reports for good, and a
   * limit the runtime detected for itself also ends it.
   */
  const freeze = (reason: VisualFreezeReason) => {
    if (frozen !== undefined) return;
    frozen = reason;
    if (LIMIT_FREEZE[reason]) failOnLimit();
  };

  /**
   * Everything a terminal cause touches, in one place. The transition below is
   * the only thing that moves a live session off `running`.
   */
  const active: ActiveVisualSession = {
    paths,
    lifecycle: "starting",
    freeze,
    quiesce: drainAdmission,
    terminalEvent: { now, randomBytes },
    terminating: undefined,
    handoff: undefined,
  };

  const schedule =
    options.schedule ??
    ((task, ms) => {
      const timer = setTimeout(() => void task().catch(() => undefined), ms);
      // A grace nobody is waiting on must never be why a process stays alive.
      timer.unref();
      return () => clearTimeout(timer);
    });

  /**
   * The reviewer's browser is gone and the session is holding the conversation
   * open for it. Reconnecting inside the window resumes exactly where it left
   * off; reaching the end of it is a terminal cause like any other.
   */
  let cancelGrace: (() => void) | undefined;
  const armGrace = () => {
    if (cancelGrace !== undefined || active.lifecycle !== "running") return;
    cancelGrace = schedule(async () => {
      cancelGrace = undefined;
      if (connections.size > 0 || active.lifecycle !== "running") return;
      await stop("browser-timeout");
    }, VISUAL_LIMITS.reconnectMs);
  };
  const disarmGrace = () => {
    cancelGrace?.();
    cancelGrace = undefined;
  };

  /** A journaled browser event, as the line the reviewer sees. */
  const recordEvent = (event: VisualEvent) => {
    // A session on its way out waits on nobody, and asking past the question
    // is how a reviewer declines to answer it.
    if (
      event.type === "chat.message" ||
      event.type === "question.delegate" ||
      event.type === "session.end"
    ) {
      pendingChoice = null;
    }
    if (event.type === "session.end") choicesClosed = true;
    if (event.type === "chat.message") {
      transcript.push({
        id: event.eventId,
        speaker: "reviewer",
        text: event.payload.text,
      });
      return;
    }
    if (event.type === "question.delegate") {
      // The line the reviewer sees for handing a question over (#515).
      transcript.push({
        id: event.eventId,
        speaker: "reviewer",
        text: `Answer via your agent: ${event.payload.question}`,
      });
      return;
    }
    if (event.type !== "choice.selected") return;
    if (pendingChoice?.choiceId === event.payload.choiceId)
      pendingChoice = null;
    // The reviewer chose a label, not an identifier, so that is what the
    // restored conversation says they chose.
    const label = choiceLabels
      .get(event.payload.choiceId)
      ?.get(event.payload.optionId);
    transcript.push({
      id: event.eventId,
      speaker: "reviewer",
      text: label ?? event.payload.optionId,
    });
  };

  /** An accepted agent response, as the line the reviewer sees. */
  const recordResponse = (response: VisualResponse) => {
    if (response.type === "choice.present") {
      if (!choicesClosed) pendingChoice = response.payload;
      choiceLabels.set(
        response.payload.choiceId,
        new Map(
          response.payload.options.map((option) => [option.id, option.label]),
        ),
      );
      return;
    }
    const text =
      response.type === "chat.response"
        ? response.payload.text
        : response.type === "operations.propose"
          ? response.payload.note
          : response.type === "handoff.complete"
            ? response.payload.summary
            : undefined;
    if (text === undefined) return;
    transcript.push({ id: response.responseId, speaker: "agent", text });
  };

  const snapshot = (): VisualSessionSnapshot => ({
    protocolVersion: VISUAL_PROTOCOL_VERSION,
    sessionId,
    authority: request.authority,
    title: request.title,
    description: request.description,
    chatEnabled: request.chatEnabled,
    // The snapshot is what a browser reads in `ready`; the descriptor and the
    // status schemas do not list this field, so it is added here and not to
    // `capabilities` (#660).
    capabilities: { ...capabilities, layoutSaveResults: true },
    webSocketUrl,
    model: rendered,
    transcript: [...transcript],
    views,
    agentTurnOpen: openTurn(),
    pendingChoice,
    styleNonce,
    lastSequence,
    frozen: frozen !== undefined,
  });

  const status = (): VisualStatus => {
    const value: VisualStatus = {
      format: "yarramate/visual-status/v1",
      protocolVersion: VISUAL_PROTOCOL_VERSION,
      sessionId,
      lifecycle: active.lifecycle,
      alreadyStopped: active.lifecycle === "stopped",
      server: { listening, origin },
      browser: {
        connected: connections.size > 0,
        connections: connections.size,
        ...(lastSeenAt === undefined ? {} : { lastSeenAt }),
        // Only while one is actually armed: a session whose window already
        // elapsed is not still waiting for that browser, and must not say so.
        ...(cancelGrace !== undefined && lastSeenAt !== undefined
          ? {
              graceExpiresAt: new Date(
                Date.parse(lastSeenAt) + VISUAL_LIMITS.reconnectMs,
              ).toISOString(),
            }
          : {}),
      },
      agent: {
        attached: agentAttached,
        inFlightEventId: inFlight?.eventId ?? null,
      },
      queue: {
        pendingEvents: pending.length,
        lastSequence,
        frozen: frozen !== undefined,
        ...(frozen === undefined ? {} : { frozenReason: frozen }),
      },
      capabilities,
      transcriptBytes,
      updatedAt: stamp(),
    };
    // A status document that does not validate is a runtime defect, not
    // untrusted input: the agent must never have to parse a broken report.
    const validated = parseVisualStatus(value);
    if (!validated.ok) {
      throw serverError(
        validated.diagnostics[0]?.code ?? "YMVS108",
        `Session status is invalid: ${
          validated.diagnostics[0]?.message ?? "unknown violation"
        }`,
      );
    }
    return value;
  };

  const sendFrame = (socket: WebSocket, frame: VisualServerFrame) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(frame));
  };

  const broadcast = (frame: VisualServerFrame) => {
    for (const socket of connections.values()) sendFrame(socket, frame);
  };

  /**
   * Tells the browser the workspace no longer compiles, and what said so.
   *
   * Journalled as an ordinary `diagnostic` response rather than a new frame
   * kind, because that is the one the browser already renders - `Faults`
   * reads `state.diagnostics`, which a `model` frame clears, so a recovered
   * recompile clears the banner without anyone clearing it (#349). Held in
   * `standingDiagnostics` too, for the browser that has not connected yet.
   */
  const reportRecompileFailure = async (
    diagnostics: readonly VisualDiagnostic[],
    eventId = drawHex(16),
  ): Promise<void> => {
    standingDiagnostics = diagnostics;
    const response: VisualResponse = {
      format: "yarramate/visual-response/v1",
      sessionId,
      responseId: drawHex(16),
      eventId,
      type: "diagnostic",
      timestamp: stamp(),
      payload: { diagnostics },
    };
    const appended = await appendVisualResponse(paths, response);
    if (appended.ok) {
      transcriptBytes = appended.transcriptBytes;
      recordResponse(response);
      broadcast({ kind: "response", response });
    } else if (appended.freeze !== undefined) {
      freeze(appended.freeze);
    }
  };

  const idleDelivery = (): VisualEventDelivery => ({
    waiting: true,
    lastSequence,
    pendingEvents: pending.length,
  });

  /**
   * While a turn is outstanding the only event the agent may see is the one it
   * already owns, so a repeated poll replays it and a later chat message waits
   * for the current response.
   */
  const deliverable = (after: number) =>
    inFlight === undefined
      ? pending.find((event) => event.sequence > after)
      : inFlight.sequence > after
        ? inFlight
        : undefined;

  const takeDelivery = (after: number): VisualEventDelivery => {
    const event = deliverable(after);
    if (event === undefined) return idleDelivery();
    inFlight = event;
    return {
      waiting: false,
      event,
      lastSequence,
      pendingEvents: pending.length,
    };
  };

  const wakePolls = () => {
    for (const poll of [...polls]) {
      if (deliverable(poll.after) === undefined) continue;
      polls.delete(poll);
      clearTimeout(poll.timer);
      poll.settle(takeDelivery(poll.after));
    }
  };

  const settleAllPolls = () => {
    for (const poll of [...polls]) {
      polls.delete(poll);
      clearTimeout(poll.timer);
      poll.settle(idleDelivery());
    }
  };

  const httpServer = createServer();
  httpServer.on("connection", (socket) => {
    httpSockets.add(socket);
    unclassifiedHttpSockets.add(socket);
    socket.on("close", () => {
      httpSockets.delete(socket);
      unclassifiedHttpSockets.delete(socket);
      stopResponseSockets.delete(socket);
    });
  });
  httpServer.on("clientError", (_error, socket) => socket.destroy());

  const bound = Promise.withResolvers<void>();
  httpServer.once("error", bound.reject);
  // Loopback only, on a kernel-assigned port: the session is never reachable
  // from another host, and never collides with a well-known service.
  httpServer.listen(0, "127.0.0.1", () => {
    httpServer.removeListener("error", bound.reject);
    bound.resolve();
  });
  await bound.promise.catch(abandon);

  const address = httpServer.address() as AddressInfo;
  const origin = `http://127.0.0.1:${address.port}`;
  const authority = `127.0.0.1:${address.port}`;
  const webSocketUrl = `ws://${authority}${VISUAL_SOCKET_PATH}`;
  listening = true;

  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: VISUAL_SERVER_LIMITS.browserFrameBytes,
  });

  // A start that fails after the port is bound has to give it back; nothing
  // has published this origin yet, so there is nothing to drain first.
  closeListener = async () => {
    listening = false;
    sockets.close();
    for (const socket of httpSockets) socket.destroy();
    const shut = Promise.withResolvers<void>();
    httpServer.close(() => shut.resolve());
    await shut.promise;
  };

  // ---------------------------------------------------------------- responses

  const respond = (
    server: ServerResponse,
    code: number,
    body: string | Buffer,
    contentType: string,
  ) => {
    server.writeHead(code, {
      ...browserHeaders,
      "Content-Type": contentType,
      "Content-Length": Buffer.byteLength(body),
      // A draining session must not leave a pooled connection behind that
      // outlives its listener.
      ...(active.lifecycle === "running" ? {} : { Connection: "close" }),
    });
    server.end(body);
  };

  const respondJson = (server: ServerResponse, code: number, value: unknown) =>
    respond(
      server,
      code,
      JSON.stringify(value),
      "application/json; charset=utf-8",
    );

  const refuse = (server: ServerResponse, code: number, message: string) =>
    respond(server, code, `${message}\n`, "text/plain; charset=utf-8");

  // ------------------------------------------------------------ browser input

  /**
   * What a raw frame claims to be, for a refusal that never got a document.
   *
   * Admitting can fail before anything parsed, and the browser is still
   * holding a control open for whatever it sent. Reading the claim back off
   * the bytes costs a parse only on the path where admitting already failed.
   */
  const claimedBrowserInput = (raw: RawData, binary: boolean) => {
    if (binary) return undefined;
    try {
      return visualBrowserInputType(JSON.parse(raw.toString()));
    } catch {
      return undefined;
    }
  };

  const admitBrowserInput = async (
    socket: WebSocket,
    raw: RawData,
    binary: boolean,
  ) => {
    if (binary) {
      sendFrame(socket, {
        kind: "rejected",
        diagnostics: [
          serverDiagnostic("YMVS303", "Browser frames must be UTF-8 JSON text"),
        ],
      });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString());
    } catch {
      sendFrame(socket, {
        kind: "rejected",
        diagnostics: [
          serverDiagnostic("YMVS109", "Browser frame is not a JSON document"),
        ],
      });
      return;
    }
    // What the frame says it is, before anything has agreed that it is well
    // formed. A browser holding a control open for this input is told which
    // one died even when the document that named it is the thing at fault.
    const refused = visualBrowserInputType(parsed);
    const input = parseVisualBrowserInput(parsed);
    if (!input.ok) {
      sendFrame(socket, {
        kind: "rejected",
        ...(refused === undefined ? {} : { refused }),
        diagnostics: input.diagnostics,
      });
      return;
    }
    await admit(async () => {
      // A frame can already be on the chain when a stop begins. Recovery must
      // see a journal nothing is still writing to, so anything that has not
      // been journaled yet is refused rather than raced.
      if (active.lifecycle !== "running") {
        sendFrame(socket, {
          kind: "rejected",
          refused: input.value.type,
          diagnostics: [
            serverDiagnostic(
              "YMVS306",
              `Session is ${active.lifecycle} and no longer accepts input`,
            ),
          ],
        });
        return;
      }
      if (frozen !== undefined) {
        sendFrame(socket, {
          kind: "rejected",
          refused: input.value.type,
          frozen,
          diagnostics: [
            serverDiagnostic("YMVS304", `Session input is frozen: ${frozen}`),
          ],
        });
        return;
      }
      // A session that was started without a conversation has no chat and no
      // choices to make; the diagram, and moving around it, is all it granted.
      // Delegating a question is a chat turn by another door (#515): it
      // needs the same agent the composer needs.
      const granted =
        input.value.type === "chat.message" ||
        input.value.type === "question.delegate"
          ? capabilities.chat
          : input.value.type === "choice.selected"
            ? capabilities.choices
            : true;
      if (!granted) {
        sendFrame(socket, {
          kind: "rejected",
          refused: input.value.type,
          diagnostics: [
            serverDiagnostic(
              "YMVS309",
              `Session did not grant the capability "${input.value.type}" needs`,
              "/type",
            ),
          ],
        });
        return;
      }
      // A browser cannot have seen an acknowledgement the journal never issued.
      // A stale claim is ordinary — a reconnect mid-turn looks exactly like one
      // — but a claim ahead of the journal means this frame was composed against
      // a session state that does not exist, so it is refused rather than
      // journaled behind a sequence its sender never read.
      if (input.value.lastAcknowledgedSequence > lastSequence) {
        sendFrame(socket, {
          kind: "rejected",
          refused: input.value.type,
          diagnostics: [
            serverDiagnostic(
              "YMVS308",
              `Browser acknowledged sequence ${input.value.lastAcknowledgedSequence}, past the journal's ${lastSequence}`,
              "/lastAcknowledgedSequence",
            ),
          ],
        });
        return;
      }
      const event = eventFrom(input.value, {
        format: "yarramate/visual-event/v1",
        sessionId,
        sequence: lastSequence + 1,
        eventId: drawHex(16),
        timestamp: stamp(),
      });
      const actionable = isActionableVisualEvent(event);
      if (actionable && pending.length >= VISUAL_LIMITS.pendingEvents) {
        freeze("pending-events");
        sendFrame(socket, {
          kind: "rejected",
          refused: input.value.type,
          frozen,
          diagnostics: [
            serverDiagnostic(
              "YMVS305",
              `Queue already holds the ${VISUAL_LIMITS.pendingEvents} event maximum`,
              "/sequence",
            ),
          ],
        });
        return;
      }
      const appended = await appendVisualEvent(paths, event);
      if (!appended.ok) {
        if (appended.freeze !== undefined) freeze(appended.freeze);
        sendFrame(socket, {
          kind: "rejected",
          refused: input.value.type,
          ...(frozen === undefined ? {} : { frozen }),
          diagnostics: appended.diagnostics,
        });
        return;
      }
      lastSequence = appended.lastSequence;
      transcriptBytes = appended.transcriptBytes;
      recordEvent(event);
      if (actionable) pending.push(event);
      // A journaled end is the last input this session takes. The agent still
      // has to see it, so the queue freezes rather than the socket closing.
      if (event.type === "session.end") freeze("terminal-event");
      if (event.type === "filter.query") {
        // Filtering is a pure read of the compiled workspace: it never asks
        // the agent anything, so it is answered here directly rather than
        // through the pending queue a poll would drain.
        sendFrame(socket, {
          kind: "filter-result",
          result: {
            query: event.payload.query,
            matchedIds: filterMatchedIds(
              event.payload.query,
              event.payload.nesting,
              event.payload.showResponsibility,
            ),
            excluded: filterExclusions(
              event.payload.query,
              event.payload.nesting,
              event.payload.showResponsibility,
            ),
          },
        });
        return;
      }
      if (event.type === "changeset.commit") {
        // Landing a batch is mechanical: Core's `applyOperations` never asks
        // the agent anything, so it is answered here directly rather than
        // through the pending queue a poll would drain. This never runs
        // `git commit` - the user reverts a landed batch with `git revert`.
        // A batch states what it expected each document it touches to hold, and
        // that expectation is checked against the files before anything is
        // written. Without it `applyOperations` below would read the workspace
        // at commit time and do exactly as told, so a row staged against a
        // value some other writer has since replaced overwrites that writer
        // silently - the one path left where this adapter loses a write it
        // reports as landed (ADR 0093).
        //
        // Every targeted document that exists is checked, not just every pin
        // sent: a batch that vouches for nothing would otherwise buy back the
        // unconditional write by omission, and a precondition nobody has to
        // state is decoration.
        const pins = event.payload.sourceDigests;
        const refused: VisualDiagnostic[] = [];
        for (const path of new Set([
          ...event.payload.operations.map((operation) => operation.document),
          // A staged view is a document this batch touches like any other, so
          // it answers to the same precondition (ADR 0103). Without this a
          // projection someone edited on disk would be overwritten by a
          // reviewer who never saw the edit.
          ...event.payload.viewOperations.map((operation) => operation.path),
        ])) {
          let held: string | undefined;
          try {
            held = digestOf(readFileSync(resolve(options.cwd, path), "utf8"));
          } catch {
            // Not there to read: `apply` creates it, or something removed it.
            held = undefined;
          }
          const pinned = pins[path];
          if (held === undefined) {
            if (pinned !== undefined) {
              refused.push(
                serverDiagnostic(
                  "YMVS312",
                  `Document "${path}" no longer exists; these edits were staged against it`,
                ),
              );
            }
            continue;
          }
          if (pinned === undefined) {
            refused.push(
              serverDiagnostic(
                "YMVS313",
                `Document "${path}" is edited without stating what it held when the edit was staged`,
              ),
            );
            continue;
          }
          if (pinned !== held) {
            refused.push(
              serverDiagnostic(
                "YMVS312",
                `Document "${path}" changed after these edits were staged`,
              ),
            );
          }
        }
        if (refused.length > 0) {
          // Preserve-and-refresh: the rows stay staged in the browser exactly as
          // a refused apply already leaves them, and the fresh model follows so
          // the reviewer re-reads the value before deciding what to do with it.
          sendFrame(socket, {
            kind: "apply-result",
            result: { ok: false, diagnostics: refused },
          });
          const refreshed = recompileWorkspace();
          if (refreshed.ok) {
            broadcast({ kind: "model", model: rendered, views });
          } else {
            // Nothing at all reached the browser here before (#349): a refused
            // apply whose refresh also failed left the reviewer with a
            // refusal about their rows and no word that the workspace itself
            // had stopped compiling.
            await reportRecompileFailure(refreshed.diagnostics);
          }
          return;
        }
        const operationsSource = emitYaml({
          format: "yarramate/operations/v1",
          operations: event.payload.operations,
        });
        // The pin check above is about the reviewer's view: whether the value
        // on screen is still the value on disk. What follows is about the
        // bytes: Core is handed the sources, returns the ones it changed, and
        // the store writes them only if each still holds what Core was shown
        // (ADR 0100). That second check is what closes the window the pin
        // check alone left open, which used to span a whole workspace compile
        // between the digest that satisfied it and the write that acted on it.
        const loadedWorkspace = loadWorkspaceManifest(
          { path: manifestPath, source: readFileSync(manifestPath, "utf8") },
          options.cwd,
        );
        if (!loadedWorkspace.ok) {
          sendFrame(socket, {
            kind: "apply-result",
            result: {
              ok: false,
              diagnostics: published(
                loadedWorkspace.diagnostics,
                sourcesForDetail(),
              ),
            },
          });
          return;
        }
        const store = createFileSystemStore(options.cwd);
        // Core is asked nothing when nothing about the model changed: an
        // operations document with an empty list is refused by the operations
        // schema, and a batch of views only is a legitimate thing to commit.
        const planned =
          event.payload.operations.length === 0
            ? null
            : planOperations(store, {
                workspace: loadedWorkspace.workspace,
                operations: {
                  path: "changeset.yaml",
                  source: operationsSource,
                },
                manifestDirectory: posixDirectoryOf(
                  relative(options.cwd, manifestPath),
                ),
              });
        // The views' own writes, composed and validated the same way
        // `view.save` used to compose one, but not yet written: both halves go
        // to the store in a single batch so a view and the subjects it shows
        // land together or not at all (ADR 0103).
        const viewWrites = planViewWrites(
          event.payload.viewOperations,
          loadedWorkspace.workspace,
          store,
        );
        if (!viewWrites.ok) {
          sendFrame(socket, {
            kind: "apply-result",
            result: { ok: false, diagnostics: viewWrites.diagnostics },
          });
          return;
        }
        const outcome = landPlanned(
          store,
          planned,
          viewWrites.writes,
          "changeset.yaml",
          loadedWorkspace.workspace.id,
        );
        if (!outcome.ok) {
          // Nothing landed: forward Core's diagnostics verbatim (ADR 0062)
          // rather than recompiling or broadcasting anything.
          sendFrame(socket, {
            kind: "apply-result",
            result: {
              ok: false,
              diagnostics: published(outcome.diagnostics, sourcesForDetail()),
            },
          });
          return;
        }
        // The views list is maintained by hand, because nothing else will:
        // `resolvedWorkspace` was resolved once at startup and never again, so
        // a recompile re-reads the documents it already knew about and learns
        // nothing about a projection this batch just created or removed. The
        // rail, `layout.save`'s id check, and a reconnecting browser all read
        // this list, so leaving it stale is how they come to disagree with the
        // disk. Preserve the mutable list identity that session closures hold.
        views.splice(
          0,
          views.length,
          ...adoptLandedViews(
            views,
            event.payload.viewOperations,
            readViewSummary,
          ),
        );
        sendFrame(socket, {
          kind: "apply-result",
          result: { ok: true, result: outcome.result },
        });
        const recompiled = recompileWorkspace();
        if (recompiled.ok) {
          broadcast({ kind: "model", model: rendered, views });
          return;
        }
        // A post-write compile failure is a bug, not a user error: the batch
        // landed but produced a document Core itself can no longer parse.
        // The freeze alone only tells the browser input is refused, not why
        // the graph on screen has gone stale, so a diagnostic response is
        // journaled alongside it - and it carries the compiler's OWN
        // diagnostics, because YMVS310 by itself names no document, no code
        // and no line (#349).
        await reportRecompileFailure(
          [
            serverDiagnostic(
              "YMVS310",
              "Workspace failed to recompile after a landed changeset",
            ),
            ...recompiled.diagnostics,
          ],
          event.eventId,
        );
        freeze("recompile-failed");
        return;
      }
      if (event.type === "layout.save") {
        // Saving a drag position is adapter-owned presentation state
        // (ADR 0023): never routed through `apply`, never validated by Core,
        // never `git commit`ed. It never asks the agent anything, so it is
        // answered here directly rather than through the pending queue a
        // poll would drain.
        const { projectionId, positions, folded, unfolded, routes: savedRoutes } = event.payload;
        if (!views.some((view) => view.id === projectionId)) {
          sendFrame(socket, {
            kind: "layout-save-result",
            result: {
              ok: false,
              message: `"${projectionId}" is not a known view id`,
              projectionId,
            },
          });
          return;
        }
        const path = layoutSidecarPath(projectionId);
        const written = layoutStore.writeAll([
          {
            path,
            source: emitYaml({
              format: "yarramate/visual-layout/v1",
              projectionId,
              positions,
              // With the positions, in one document, in full (#473). Same rule
              // the local host follows, and it has to be the same rule: a
              // sidecar written by one host is read by the other.
              ...(folded === undefined ? {} : { folded }),
              ...(unfolded === undefined ? {} : { unfolded }),
              // The routes in force, beside the positions they were computed
              // for (ADR 0147); a save with nothing routed writes none.
              ...(savedRoutes === undefined ? {} : { routes: savedRoutes }),
            }),
            // What the browsers were last shown for the file, never what is on
            // disk now (#693): a file another writer moved since is a conflict,
            // not something to replace. A file that did not exist is create-only.
            expected: sidecarRevisions.get(path) ?? null,
          },
        ]);
        if (!written.ok) {
          // The file is read again, this one file, and every browser is shown
          // it, so the next save names what it replaces and no browser holds a
          // copy the revision no longer matches. The refused save is not tried
          // again: the person has not seen what it would replace.
          const now = layoutStore.read(path);
          const { message, reread } = refusedLayoutSave(projectionId, now);
          sendFrame(socket, {
            kind: "layout-save-result",
            result: { ok: false, message, projectionId },
          });
          sidecarRevisions = new Map(
            [...sidecarRevisions]
              .filter(([held]) => held !== path)
              .concat(now === undefined ? [] : [[path, now.revision] as const]),
          );
          rendered = withReadSidecar(rendered, projectionId, reread);
          broadcast({ kind: "model", model: rendered, views });
          return;
        }
        // What this server last wrote is what the next save replaces, so two
        // saves in a row never conflict with each other.
        const landed = written.revisions?.get(path) ?? layoutStore.read(path)?.revision;
        sidecarRevisions = new Map(
          [...sidecarRevisions]
            .filter(([held]) => held !== path)
            .concat(landed === undefined ? [] : [[path, landed] as const]),
        );
        // What the server holds for the view is what it just wrote (#650).
        rendered = withSavedSidecar(rendered, event.payload);
        sendFrame(socket, {
          kind: "layout-save-result",
          result: { ok: true, path, projectionId },
        });
        return;
      }
      sendFrame(socket, {
        kind: "accepted",
        sequence: event.sequence,
        eventId: event.eventId,
      });
      wakePolls();
    });
  };

  /**
   * Journals one transport record the runtime owns outright: a browser was
   * admitted, or the socket it was admitted on went away. `closedWith` is the
   * close code for the second and absent for the first.
   *
   * The browser neither sends these nor waits on them. They are non-actionable,
   * so they open no agent turn and never join the pending queue; they take
   * their sequence, identifier, and timestamp from the same admission chain
   * every other record does, so a connection is always journaled ahead of the
   * frames it goes on to send. A session that is no longer taking input skips
   * them, because a shutdown closing its own sockets is not the reviewer
   * leaving. The append is deliberately answered to nobody: a socket callback
   * awaits nothing, so a failure here becomes a freeze rather than a rejection
   * the process never handles.
   */
  const journalConnection = (
    connectionId: string,
    closedWith?: number,
    onJournaled?: () => void,
  ): Promise<boolean> =>
    admit(async () => {
      if (active.lifecycle !== "running" || frozen !== undefined) return false;
      const envelope = {
        format: "yarramate/visual-event/v1",
        sessionId,
        sequence: lastSequence + 1,
        eventId: drawHex(16),
        timestamp: stamp(),
      } as const;
      const event: VisualEvent =
        closedWith === undefined
          ? {
              ...envelope,
              type: "browser.connected",
              payload: { connectionId },
            }
          : {
              ...envelope,
              type: "browser.disconnected",
              payload: { connectionId, code: closedWith },
            };
      const appended = await appendVisualEvent(paths, event);
      if (!appended.ok) {
        if (appended.freeze !== undefined) freeze(appended.freeze);
        return false;
      }
      lastSequence = appended.lastSequence;
      transcriptBytes = appended.transcriptBytes;
      onJournaled?.();
      return true;
    }).catch(() => false);

  const attachBrowser = (socket: WebSocket, releaseReservation: () => void) => {
    const connectionId = drawHex(16);
    let registered = false;
    lastSeenAt = stamp();
    socket.on("message", (raw, binary) => {
      // Nothing awaits this handler, so a rejection here would reach the
      // process as an unhandled one and take the runtime down with it. The
      // browser is told its frame failed; the session stays up.
      admitBrowserInput(socket, raw, binary).catch((cause: unknown) => {
        const refused = claimedBrowserInput(raw, binary);
        try {
          sendFrame(socket, {
            kind: "rejected",
            ...(refused === undefined ? {} : { refused }),
            diagnostics: [
              serverDiagnostic(
                "YMVS307",
                `Admitting the browser frame failed: ${
                  cause instanceof Error ? cause.message : String(cause)
                }`,
              ),
            ],
          });
        } catch {
          socket.close(1011);
        }
      });
    });
    socket.on("error", (error) => {
      // ws refuses an oversized frame before buffering it, which is exactly the
      // byte ceiling the protocol calls a freeze.
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : undefined;
      if (code === "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH") {
        freeze("message-bytes");
      }
    });
    socket.on("close", (code: number) => {
      if (!registered) return;
      connections.delete(connectionId);
      lastSeenAt = stamp();
      // The code the transport reported, held inside the range the journal
      // accepts: a socket that died without one still has to be recorded as
      // having gone, and 1006 is what that abnormal closure is called.
      void journalConnection(
        connectionId,
        Number.isInteger(code) && code >= 1000 && code <= 4999 ? code : 1006,
      );
      if (connections.size === 0) armGrace();
    });
    // Admission is one serialized operation: the connection is visible only
    // after its event is durable, so no frame can be accepted against a
    void journalConnection(connectionId, undefined, () => {
      registered = true;
      connections.set(connectionId, socket);
      disarmGrace();
    }).then((journaled) => {
      releaseReservation();
      if (!journaled || socket.readyState !== socket.OPEN) {
        socket.close(1011);
        return;
      }
      // A sidecar another writer changed since the browsers were last shown it
      // is read again before this one is told what the layouts are, and the
      // browsers already attached are told too (#693): the revision the next
      // save names is then what every one of them has seen.
      if (refreshSidecars()) {
        for (const other of connections.values()) {
          if (other !== socket) {
            sendFrame(other, { kind: "model", model: rendered, views });
          }
        }
      }
      sendFrame(socket, { kind: "ready", snapshot: snapshot() });
      // A recompile that failed before this socket existed - the one at
      // startup, most often - has had nobody to tell until now (#349).
      if (standingDiagnostics.length > 0) {
        sendFrame(socket, {
          kind: "response",
          response: {
            format: "yarramate/visual-response/v1",
            sessionId,
            responseId: drawHex(16),
            eventId: drawHex(16),
            type: "diagnostic",
            timestamp: stamp(),
            payload: { diagnostics: standingDiagnostics },
          },
        });
      }
    });
  };

  // ------------------------------------------------------------- agent routes

  const answerPoll = (server: ServerResponse, query: URLSearchParams) => {
    const raw = query.get("after") ?? "0";
    const after = Number(raw);
    if (!Number.isSafeInteger(after) || after < 0) {
      refuse(server, 400, `Query "after" must be a sequence, not "${raw}"`);
      return;
    }
    const immediate = takeDelivery(after);
    if (!immediate.waiting || active.lifecycle !== "running") {
      respondJson(server, 200, immediate);
      return;
    }
    const poll: PendingPoll = {
      after,
      settle: (result) => respondJson(server, 200, result),
      timer: setTimeout(() => {
        polls.delete(poll);
        respondJson(server, 200, idleDelivery());
      }, agentPollMs),
    };
    polls.add(poll);
    server.on("close", () => {
      if (polls.delete(poll)) clearTimeout(poll.timer);
    });
  };

  /**
   * Events a turn-completing response has already answered.
   *
   * `completeTurn` only retires an event the agent actually polled for, so an
   * answer that arrives before the poll leaves the event queued. The browser
   * still has to be told its turn is over, and it is pruned back to the queue
   * it describes so it cannot outgrow it.
   */
  const answered = new Set<string>();

  const openTurn = () =>
    (inFlight === undefined ? pending : [inFlight, ...pending]).some(
      (event) => !answered.has(event.eventId),
    );

  const markAnswered = (response: VisualResponse) => {
    if (TURN_COMPLETING[response.type] !== true) return;
    answered.add(response.eventId);
    for (const eventId of answered) {
      const queued =
        inFlight?.eventId === eventId ||
        pending.some((event) => event.eventId === eventId);
      if (!queued) answered.delete(eventId);
    }
  };

  const completeTurn = (response: VisualResponse) => {
    if (TURN_COMPLETING[response.type] !== true) return;
    if (inFlight?.eventId !== response.eventId) return;
    pending = pending.filter((event) => event.eventId !== response.eventId);
    inFlight = undefined;
    wakePolls();
  };

  const acceptResponse = async (
    server: ServerResponse,
    incoming: IncomingMessage,
  ) => {
    const body = await readJsonBody(
      incoming,
      VISUAL_SERVER_LIMITS.agentBodyBytes,
    );
    if (!body.ok) {
      refuse(server, body.status, body.message);
      return;
    }
    const parsed = parseVisualResponse(body.value);
    if (!parsed.ok) {
      respondJson(server, 400, {
        accepted: false,
        diagnostics: parsed.diagnostics,
      } satisfies VisualResponseAcceptance);
      return;
    }
    const response = parsed.value;
    if (response.sessionId !== sessionId) {
      respondJson(server, 409, {
        accepted: false,
        diagnostics: [
          serverDiagnostic(
            "YMVS126",
            `Response belongs to session "${response.sessionId}", not "${sessionId}"`,
            "/sessionId",
          ),
        ],
      } satisfies VisualResponseAcceptance);
      return;
    }
    // The agent cannot hold a conversation a diagram-only session never
    // offered; the browser has nowhere to show one.
    if (
      !capabilities.chat &&
      (response.type === "chat.response" ||
        response.type === "choice.present" ||
        response.type === "operations.propose")
    ) {
      respondJson(server, 409, {
        accepted: false,
        diagnostics: [
          serverDiagnostic(
            "YMVS309",
            `Session did not grant the capability "${response.type}" needs`,
            "/type",
          ),
        ],
      } satisfies VisualResponseAcceptance);
      return;
    }
    // A chat filter is a query, not a match set (ADR 0090). The agent states
    // what to filter by; the runtime evaluates it through `filterMatchedIds`
    // - the same evaluator, over the same compiled graph, that a `filter.query`
    // event from the panel goes through - so a chat filter and a panel filter
    // carrying the same query can never highlight different subjects. The
    // resolution happens here, before the append, so the transcript records
    // what the browser was actually shown.
    let delivered: VisualResponse = response;
    if (
      response.type === "chat.response" &&
      response.payload.appliedQuery !== undefined
    ) {
      const applied = response.payload.appliedQuery;
      if (applied.matchedIds !== undefined) {
        respondJson(server, 400, {
          accepted: false,
          diagnostics: [
            serverDiagnostic(
              "YMVS311",
              "A chat filter states a query and the runtime resolves the match set; send appliedQuery.query without matchedIds",
              "/payload/appliedQuery/matchedIds",
            ),
          ],
        } satisfies VisualResponseAcceptance);
        return;
      }
      delivered = {
        ...response,
        payload: {
          ...response.payload,
          appliedQuery: {
            query: applied.query,
            matchedIds: filterMatchedIds(applied.query),
          },
        },
      };
    }
    const result = await admit(
      async (): Promise<{
        readonly code: number;
        readonly body: VisualResponseAcceptance;
      }> => {
        // Same race as a browser frame: a request already on the chain must not
        // append to a session recovery has begun reading.
        if (active.lifecycle !== "running") {
          return {
            code: 503,
            body: {
              accepted: false,
              diagnostics: [
                serverDiagnostic(
                  "YMVS306",
                  `Session is ${active.lifecycle} and no longer accepts responses`,
                ),
              ],
            },
          };
        }
        const appended = await appendVisualResponse(paths, delivered);
        if (!appended.ok) {
          if (appended.freeze !== undefined) freeze(appended.freeze);
          return {
            code: 409,
            body: { accepted: false, diagnostics: appended.diagnostics },
          };
        }
        transcriptBytes = appended.transcriptBytes;
        // A response the runtime already journaled must not be broadcast or
        // compiled twice: a retried delivery is not a second turn.
        if (appended.duplicate) {
          return {
            code: 200,
            body: {
              accepted: true,
              duplicate: true,
              lastSequence: appended.lastSequence,
              diagnostics: [],
            },
          };
        }
        recordResponse(delivered);
        markAnswered(delivered);
        broadcast({ kind: "response", response: delivered });
        completeTurn(delivered);
        return {
          code: 200,
          body: {
            accepted: true,
            duplicate: false,
            lastSequence,
            diagnostics: [],
          },
        };
      },
    );
    respondJson(server, result.code, result.body);
  };

  const acceptStop = async (
    server: ServerResponse,
    incoming: IncomingMessage,
  ) => {
    const responseSocket = incoming.socket;
    const body = await readJsonBody(
      incoming,
      VISUAL_SERVER_LIMITS.agentControlBytes,
    );
    if (!body.ok) {
      refuse(server, body.status, body.message);
      return;
    }
    const asked =
      typeof body.value === "object" && body.value !== null
        ? (body.value as Readonly<Record<string, unknown>>)
        : {};
    const reason = asked.reason;
    if (typeof reason !== "string" || TERMINATION_REASONS[reason] !== true) {
      refuse(server, 400, "Stop requires a known termination reason");
      return;
    }
    if (
      asked.includeTranscript !== undefined &&
      typeof asked.includeTranscript !== "boolean"
    ) {
      refuse(server, 400, 'Stop takes a boolean "includeTranscript" or none');
      return;
    }
    // Every stop response already in flight is protected from the shared
    // teardown. The response that wins the stop does not get to close its
    // concurrent callers before they can observe the same result.
    const closed = await stop(
      reason as VisualTerminationReason,
      asked.includeTranscript,
    );
    server.on("finish", () => responseSocket.end());
    respondJson(server, 200, closed);
  };

  const serveAgent = async (
    incoming: IncomingMessage,
    server: ServerResponse,
    pathname: string,
    query: URLSearchParams,
  ) => {
    // An agent is not a browser. A request carrying an Origin came from a page,
    // which must never be able to spend a leaked agent capability.
    if (incoming.headers.origin !== undefined) {
      refuse(server, 403, "Agent routes reject browser-originated requests");
      return;
    }
    if (
      !secretEquals(
        session.agentToken,
        bearerToken(incoming.headers.authorization),
      )
    ) {
      refuse(server, 401, "Agent capability required");
      return;
    }
    agentAttached = true;
    if (pathname === "/api/agent/events") {
      if (incoming.method !== "GET") return refuse(server, 405, "Use GET");
      answerPoll(server, query);
      return;
    }
    if (pathname === "/api/agent/status") {
      if (incoming.method !== "GET") return refuse(server, 405, "Use GET");
      respondJson(server, 200, status());
      return;
    }
    if (pathname === "/api/agent/responses") {
      if (incoming.method !== "POST") return refuse(server, 405, "Use POST");
      await acceptResponse(server, incoming);
      return;
    }
    if (pathname === "/api/agent/stop") {
      if (incoming.method !== "POST") return refuse(server, 405, "Use POST");
      await acceptStop(server, incoming);
      return;
    }
    refuse(server, 404, "No such route");
  };

  // ----------------------------------------------------------- browser routes

  const assetPath = (pathname: string) => {
    if (pathname === "/") return join(assetRoot, "index.html");
    const prefix = "/assets/";
    if (!pathname.startsWith(prefix)) return undefined;
    const name = pathname.slice(prefix.length);
    if (!ASSET_NAME.test(name)) return undefined;
    const target = resolve(assetRoot, "assets", name);
    // The name cannot carry a separator, so this only confirms what the pattern
    // already guaranteed — which is the point of having both.
    return target.startsWith(`${assetRoot}${sep}`) ? target : undefined;
  };

  const serveAsset = async (server: ServerResponse, pathname: string) => {
    const target = assetPath(pathname);
    const contentType =
      target === undefined ? undefined : CONTENT_TYPES[extname(target)];
    if (target === undefined || contentType === undefined) {
      refuse(server, 404, "No such asset");
      return;
    }
    try {
      // lstat, never stat: a symlink inside the asset root is a link out of it.
      const entry = await lstat(target);
      if (!entry.isFile()) {
        refuse(server, 404, "No such asset");
        return;
      }
      respond(server, 200, await readFile(target), contentType);
    } catch {
      refuse(server, 404, "No such asset");
    }
  };

  const serveBootstrap = (server: ServerResponse, query: URLSearchParams) => {
    const key = query.get("key") ?? undefined;
    if (bootstrapSpent || !secretEquals(session.browserToken, key)) {
      refuse(server, 403, "Bootstrap capability is not valid");
      return;
    }
    // One-time by construction: the URL capability buys exactly one cookie, and
    // the cookie carries a different secret, so a leaked URL cannot be replayed
    // and a leaked cookie cannot be pasted into an address bar.
    bootstrapSpent = true;
    server.writeHead(303, {
      ...browserHeaders,
      Location: "/",
      "Set-Cookie": `${COOKIE_NAME}=${browserAuthenticator}; HttpOnly; SameSite=Strict; Secure; Path=/`,
      "Content-Length": 0,
    });
    server.end();
  };

  const serveBrowser = async (
    incoming: IncomingMessage,
    server: ServerResponse,
    pathname: string,
    query: URLSearchParams,
  ) => {
    const sent = incoming.headers.origin;
    if (sent !== undefined && sent !== origin) {
      refuse(server, 403, "Origin is not this session");
      return;
    }
    if (incoming.method !== "GET") {
      refuse(server, 405, "Use GET");
      return;
    }
    if (pathname === "/bootstrap") {
      serveBootstrap(server, query);
      return;
    }
    if (
      !secretEquals(
        browserAuthenticator,
        cookieValue(incoming.headers.cookie, COOKIE_NAME),
      )
    ) {
      refuse(server, 401, "Session cookie required");
      return;
    }
    if (pathname === "/api/session") {
      respondJson(server, 200, snapshot());
      return;
    }
    await serveAsset(server, pathname);
  };

  httpServer.on("request", (incoming, server) => {
    const responseSocket = incoming.socket;
    unclassifiedHttpSockets.delete(responseSocket);
    if ((incoming.url ?? "/").split("?")[0] === "/api/agent/stop") {
      stopResponseSockets.add(responseSocket);
      const releaseResponseSocket = () => {
        stopResponseSockets.delete(responseSocket);
      };
      server.once("finish", releaseResponseSocket);
      server.once("close", releaseResponseSocket);
    }
    void (async () => {
      try {
        // Rebinding defence: a request that reached this port under any other
        // name was routed here by something other than the browser we started.
        if (incoming.headers.host !== authority) {
          refuse(server, 403, "Host is not the bound loopback authority");
          return;
        }
        const [rawPath = "/", rawQuery = ""] = (incoming.url ?? "/").split("?");
        let pathname: string;
        try {
          pathname = decodeURIComponent(rawPath);
        } catch {
          refuse(server, 400, "Request target is not a valid URL path");
          return;
        }
        if (pathname.includes("\0")) {
          refuse(server, 400, "Request target is not a valid URL path");
          return;
        }
        const query = new URLSearchParams(rawQuery);
        if (pathname.startsWith("/api/agent/")) {
          await serveAgent(incoming, server, pathname, query);
          return;
        }
        await serveBrowser(incoming, server, pathname, query);
      } catch (cause) {
        if (server.headersSent) server.destroy(cause as Error);
        else refuse(server, 500, "Session server failed");
      }
    })();
  });

  httpServer.on("upgrade", (incoming, socket: Duplex, head) => {
    const deny = (code: number, message: string) => {
      socket.write(
        `HTTP/1.1 ${code} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
      socket.destroy();
    };
    if (active.lifecycle !== "running") return deny(503, "Service Unavailable");
    if (incoming.headers.host !== authority) return deny(403, "Forbidden");
    // An upgrade always carries an Origin, so it is checked without exception.
    if (incoming.headers.origin !== origin) return deny(403, "Forbidden");
    const [rawPath = "/"] = (incoming.url ?? "/").split("?");
    if (rawPath !== VISUAL_SOCKET_PATH) return deny(404, "Not Found");
    if (
      !secretEquals(
        browserAuthenticator,
        cookieValue(incoming.headers.cookie, COOKIE_NAME),
      )
    ) {
      return deny(401, "Unauthorized");
    }
    if (
      connections.size + browserConnectionReservations >=
      VISUAL_SERVER_LIMITS.browserConnections
    ) {
      return deny(503, "Service Unavailable");
    }
    browserConnectionReservations += 1;
    try {
      sockets.handleUpgrade(incoming, socket, head, (browser) => {
        attachBrowser(browser, () => {
          browserConnectionReservations -= 1;
        });
      });
    } catch (cause) {
      browserConnectionReservations -= 1;
      throw cause;
    }
  });

  // ----------------------------------------------------------------- shutdown

  const { promise: closed, resolve: announceClosed } =
    Promise.withResolvers<VisualServerClosed>();
  let stopping: Promise<VisualServerClosed> | undefined;

  const stop = async (
    reason: VisualTerminationReason,
    includeTranscript = options.includeTranscript ?? false,
  ): Promise<VisualServerClosed> => {
    if (stopping !== undefined) {
      return { ...(await stopping), alreadyStopped: true };
    }
    const attempt = (async () => {
      // Frozen before anything is torn down: a request already on the wire
      // must not be journaled behind the recovery this stop is about to read.
      active.lifecycle = "draining";
      listening = false;
      disarmGrace();
      // Waiting agents are answered before any socket is torn down, so a poll
      // in flight during a stop still receives its non-terminal idle result.
      settleAllPolls();
      for (const socket of connections.values()) {
        sendFrame(socket, { kind: "closing", reason });
        socket.close(1001);
      }
      sockets.close();
      // The one transition: freeze, cancel the compiler, let admitted work
      // finish, journal the terminal event, and recover — all without deleting
      // anything, so shutdown can never be the step that loses confirmed state.
      // A session that already ended answers with the handoff it ended with.
      const terminal = await terminateVisualSession(active, reason);
      // Keep the listener alive while stop requests already reaching the port
      // join the shared attempt. Closing it earlier resets accepted idle
      // sockets before Node has emitted their request events.
      httpServer.close();
      // Stop requests already on the wire, including accepted sockets whose
      // request event has not fired yet, must survive long enough to answer.
      for (const socket of httpSockets) {
        if (
          !stopResponseSockets.has(socket) &&
          !unclassifiedHttpSockets.has(socket)
        ) {
          socket.end();
        }
      }
      // The transcript is read once, here, and only if this stop asked for it;
      // the same read is what removes the marked root.
      const removed = await removeVisualSession(paths, includeTranscript);
      active.lifecycle = "stopped";
      const outcome: VisualServerClosed = {
        reason,
        alreadyStopped: false,
        handoff: removed ?? terminal,
      };
      announceClosed(outcome);
      return outcome;
    })();
    // Every step of a teardown is idempotent, and one that throws has left the
    // session directory behind for someone to finish. Forgetting the failed
    // attempt is what makes the next stop that fresh run rather than a replay
    // of the same rejection; observing it here is what keeps the cached promise
    // from being a rejection nothing ever handled.
    stopping = attempt;
    attempt.catch(() => {
      if (stopping === attempt) stopping = undefined;
    });
    return attempt;
  };

  // Everything from here is publication, and every way it can fail — a
  // descriptor that will not write, a document that does not validate, a clock
  // that answers with nonsense — leaves a bound port and a session directory
  // behind unless it goes through `abandon`.
  let started: VisualSessionStarted;
  try {
    await writeVisualSessionDescriptor(paths, {
      format: "yarramate/visual-session-descriptor/v2",
      protocolVersion: VISUAL_PROTOCOL_VERSION,
      sessionId,
      origin,
      agentCapability: session.agentToken,
      sessionRoot: toWireFileUri(paths.root),
      journalPath: toWireFileUri(paths.journal),
      createdAt: stamp(),
    });
    started = {
      format: "yarramate/visual-session-started/v2",
      protocolVersion: VISUAL_PROTOCOL_VERSION,
      sessionId,
      authority: request.authority,
      title: request.title,
      chatEnabled: request.chatEnabled,
      browserUrl: `${origin}/bootstrap?key=${session.browserToken}`,
      webSocketUrl,
      origin,
      descriptorPath: toWireFileUri(paths.descriptor),
      sessionRoot: toWireFileUri(paths.root),
      capabilities,
      startedAt: stamp(),
    };
    const validated = parseVisualSessionStarted(started);
    if (!validated.ok) {
      throw serverError(
        validated.diagnostics[0]?.code ?? "YMVS102",
        `Started session is invalid: ${
          validated.diagnostics[0]?.message ?? "unknown violation"
        }`,
      );
    }
  } catch (cause) {
    return abandon(cause);
  }
  active.lifecycle = "running";

  return { started, closed, status, stop: (reason) => stop(reason) };
};
