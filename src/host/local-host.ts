// Lives under src/host/ so `yarramate/host` can ship it without the
// editor bundle (ADR 0156); `yarramate/visual-app` re-exports it.
import {
  compileWorkspaceWithProfileContext,
  type PatternMembership,
  type PatternVacancy,
  type ResolvedProfileContext,
  type SemanticGraph,
  type WorkspaceSource,
} from '../compiler.js'
import { planOperations } from '../apply-command.js'
import type { SourceStore, WriteOutcome } from '../source-store.js'
import type { ResolvedWorkspace } from '../workspace.js'
import { loadProjection } from '../projection.js'
import { VISUAL_PROTOCOL_VERSION } from '../adapters/visual/protocol-contract.js'
import type {
  VisualBrowserInput,
  VisualDiagnostic,
  VisualViewSummary,
} from '../adapters/visual/protocol-contract.js'
import type {
  VisualRenderedModel,
  VisualServerFrame,
} from '../adapters/visual/wire.js'
import {
  isLayoutSidecarPath,
  layoutSidecarPath,
  readLayoutSidecars,
  withReadSidecar,
  withSavedSidecar,
  type LayoutSidecars,
} from '../adapters/visual/layout-sidecar.js'
import {
  adoptLandedViews,
  exclusionsOf,
  matchedIdsOf,
  planViewWrites,
  published,
  renderedWorkspaceOf,
  serverDiagnostic,
  viewSummaryOf,
} from '../adapters/visual/workspace-model.js'
import { emitYaml } from '../yaml-emission.js'
import { SHIPPED_CATALOGUE } from '../tools/workspace.js'
import type { EditorHost, EditorHostEvents } from './editor-host.js'

/**
 * The editor with no server behind it (#252).
 *
 * The session server answers three of the seven browser inputs itself, inline,
 * without ever waking an agent: a filter, a commit and a layout save are
 * questions for the ENGINE. The other four - a chat message, a choice, a
 * navigation, an end - are questions for an AGENT. This host answers the
 * engine's three over a store the embedder owns, and says plainly that it
 * cannot answer the rest.
 *
 * That split is why the issue says chat is the section a host leaves out. It is
 * not a feature withheld: with no agent there is nobody to talk to and nothing
 * to hand control back to.
 *
 * SYNCHRONOUS, per ADR 0100. An embedder whose backing store is asynchronous -
 * D1, S3 - fetches its sources, builds a store over what it fetched, and writes
 * back what `writeAll` is given. That is the shape the ADR chose over an async
 * interface, and it is the shape this host is built for.
 */
export interface LocalHostOptions {
  /** Where the sources come from and where a commit lands (ADR 0100). */
  readonly store: SourceStore
  /**
   * The manifest, already resolved. Resolving one means expanding globs
   * against a filesystem, which is the one part of the engine that cannot run
   * here - so the embedder resolves and hands over the result.
   */
  readonly workspace: ResolvedWorkspace
  /**
   * The manifest resolved again, called at the start of every `refresh()`
   * (#656). `workspace` is a snapshot, so a view or document another writer
   * added to the store since is unknown to this host; this is how it learns.
   * The usual one resolves the manifest over the store's own listing and
   * hands back its workspace:
   *
   * ```ts
   * resolveWorkspace: () => {
   *   const resolved = resolveWorkspaceFrom(manifest, store.list())
   *   if (!resolved.ok) throw new Error('workspace did not resolve')
   *   return resolved.workspace
   * }
   * ```
   *
   * It must return a fresh object each call, never the one it was given
   * mutated: a refresh that is refused leaves the host holding what it held,
   * and a shared object changed in place would stand anyway. An answer that is
   * not a workspace refuses the refresh like a throw does.
   *
   * What it returns replaces `workspace` for the rest of the session: added,
   * and dropped, documents, profiles and views all follow. Without it a
   * refresh still re-reads every view file it knows, so a changed or removed
   * view is taken in, and only an ADDED view or document goes unseen. Every
   * view's layout file is read again either way (#665). A view
   * this editor created itself is kept even where the patterns do not match
   * it. A throw refuses the refresh and changes nothing.
   */
  readonly resolveWorkspace?: () => ResolvedWorkspace
  /** What the editor calls this model. Cosmetic; nothing is derived from it. */
  readonly title?: string
  readonly description?: string
  /**
   * The document a new subject opens on when the selected subject's document
   * cannot hold the chosen kind (#611). One of `workspace.documents`, spelled
   * as they are; any other value is never offered, so it is inert rather than
   * refused. Absent, the form takes the first document that can hold the kind.
   */
  readonly defaultDocument?: string
  /** Told after every landed commit, so a host can persist what it was given. */
  readonly onCommit?: (documents: readonly string[]) => void
  /**
   * The question catalogue the questions section evaluates, or the shipped
   * `core-enrichment` one when absent (#328).
   *
   * The engine is yarramate's and so is the UI; the QUESTIONS belong to
   * whoever adopted it. `core-enrichment` is a general modelling interview,
   * right for this repository's own CLI and for a host with no domain of its
   * own, and wrong for a product whose interview is about its own subject
   * matter. Until this existed a host could have the questions UI only by
   * also running yarramate's catalogue, so a product with its own interview
   * had to omit the section and show its questions on a separate surface,
   * away from the model they are about.
   *
   * Bytes rather than a parsed catalogue, matching what the seam beneath
   * already takes: a catalogue that does not load leaves the overlay absent
   * rather than failing the mount, because the overlay is a garnish on the
   * model and a model frame must not be blocked by it.
   *
   * One catalogue, or the composed SET a workspace carries (#369). The
   * overlay beneath has taken the array since ADR 0129 made composition the
   * qualification point; this option was the last single-width seam between
   * a host's composed interview and the pane, and a pane evaluating fewer
   * catalogues than the host's own question surfaces is a disagreement with
   * no symptom. A single source stays source-compatible.
   */
  readonly catalogue?:
    | { readonly path: string; readonly source: string }
    | readonly { readonly path: string; readonly source: string }[]
  /**
   * Questions this host has already dealt with and does not want asked again
   * (#328).
   *
   * A host-supplied catalogue alone does not close this: the editor evaluates
   * the catalogue itself and cannot know that a reviewer set a question aside,
   * with a reason, recorded somewhere the editor cannot see. Without this the
   * pane would go on asking a question its own product had answered.
   *
   * `subject` absent dismisses the question wherever it appears - the
   * workspace-scoped entry and every subject's - which is "stop asking this".
   * `subject` present dismisses it for that subject alone, which is "not for
   * this one". Dismissal hides a question from the pane and changes nothing
   * about the model or about what `ask --open` reports; the interview is not
   * the editor's to settle.
   */
  readonly dismissed?: readonly {
    readonly questionId: string
    readonly subject?: string
  }[]
}

const EMPTY_MODEL: VisualRenderedModel = {
  authority: 'canonical',
  initialView: '',
  graph: { nodes: [], edges: [] },
  documents: [],
  vocabulary: { conceptKinds: [], relationshipKinds: [] },
  layouts: {},
  sourceDigests: {},
  projectionDigests: {},
}

/**
 * What a `refresh` did, or why it did nothing (#444).
 *
 * A result rather than a boolean, because the caller needs to tell three
 * different situations apart and act differently on each: it worked, the
 * workspace will not compile, or the reviewer has staged work against content
 * that has since moved. `setDecorations` answers with a bare boolean because
 * decorating is reading and the only failure is a not-there window; refreshing
 * can fail for reasons a host must be able to explain to a person.
 */
export type RefreshOutcome =
  | { readonly applied: true }
  | {
      /**
       * Staged operations pin content this refresh would replace. Nothing was
       * delivered and the canvas is unchanged, so the reviewer's work is
       * exactly where they left it; the named documents are what a host should
       * put in front of them.
       */
      readonly applied: false
      readonly reason: 'staged-against-changed-documents'
      readonly documents: readonly string[]
    }
  | {
      /** The store's current contents do not compile; the last good model stands. */
      readonly applied: false
      readonly reason: 'refused'
      readonly diagnostics: readonly VisualDiagnostic[]
    }

/** A local host, plus the refresh only a store-owning host can perform. */
export type LocalEditorHost = EditorHost & {
  readonly refresh: (
    stagedPins: Readonly<Record<string, string>>,
  ) => RefreshOutcome
}

/** A resolver's answer that is a workspace, so a bad one is refused, not thrown (#656). */
const isResolvedWorkspace = (value: unknown): value is ResolvedWorkspace => {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<Record<keyof ResolvedWorkspace, unknown>>
  return (
    Array.isArray(candidate.documents) &&
    Array.isArray(candidate.profiles) &&
    Array.isArray(candidate.patterns) &&
    Array.isArray(candidate.projections)
  )
}

export const createLocalHost = (options: LocalHostOptions): LocalEditorHost => {
  const { store } = options
  // The snapshot the host was given, or what `resolveWorkspace` last answered
  // and a refresh took in (#656).
  let workspace = options.workspace
  let compiled:
    | {
        readonly graph: SemanticGraph
        readonly profileContext: ResolvedProfileContext
        readonly patternMemberships?: readonly PatternMembership[]
        readonly patternVacancies?: readonly PatternVacancy[]
      }
    | undefined
  /**
   * Paths of views this editor wrote itself. A refresh keeps them whether or
   * not the resolver's patterns reach them: the editor made them, so the next
   * refresh forgetting them would be the host losing its own work. Only the
   * store's say removes one (#656).
   */
  const adopted = new Set<string>()
  const readViewSummary = (path: string): VisualViewSummary | undefined => {
    const held = store.read(path)
    if (held === undefined) return undefined
    const loaded = loadProjection({ path, source: held.source })
    // A broken saved view skips rather than failing the editor, the same way
    // the session server treats one.
    return loaded.ok ? viewSummaryOf(loaded.projection, path) : undefined
  }
  // `ResolvedWorkspace` is static, so this starts from its projections once;
  // successful view operations keep the live list current afterwards.
  let views: readonly VisualViewSummary[] = workspace.projections.flatMap(
    (path) => {
      const summary = readViewSummary(path)
      return summary === undefined ? [] : [summary]
    },
  )
  /**
   * The saved layouts the store already holds, read back the same way the
   * session server reads them from disk (#503). Two ways to find them, because
   * a store need not be able to enumerate: whatever `list()` shows under the
   * sidecar directory, plus every view's own sidecar path asked for by name,
   * which is the path this host wrote it to. A store that answers `read` for
   * a path it never listed still restores its layouts. `list` is asked for
   * only if the store has one: this host never called it before, so a store
   * built against an older contract may not carry it, and losing the listing
   * costs at most a sidecar no view names.
   */
  const sidecarsOf = (
    ofViews: readonly VisualViewSummary[] = views,
  ): LayoutSidecars & { readonly revisions: ReadonlyMap<string, string> } => {
    const listed = typeof store.list === 'function' ? store.list() : []
    const paths = new Set<string>([
      ...listed.filter(isLayoutSidecarPath),
      ...ofViews.map((view) => layoutSidecarPath(view.id)),
    ])
    const read = [...paths].flatMap((path) => {
      const held = store.read(path)
      return held === undefined
        ? []
        : [{ path, source: held.source, revision: held.revision }]
    })
    return {
      ...readLayoutSidecars(read),
      // Each file's revision as it was READ, beside what it said: one read of
      // the store gives both, so a save names the bytes the editor was shown
      // (#665).
      revisions: new Map(read.map(({ path, revision }) => [path, revision])),
    }
  }
  const opened = sidecarsOf()
  /**
   * Where each layout file stood when this host LAST read or wrote it: at
   * creation, at a refresh that applied, after this host's own save, and at
   * the re-read a refused save causes (#665). A path with no entry had no file
   * then. A save names this as `expected`, never a revision read at save time:
   * that one would always match, and a save that always matches overwrites
   * another writer's arrangement without a word.
   */
  let layoutRevisions: ReadonlyMap<string, string> = opened.revisions
  let model: VisualRenderedModel = ((): VisualRenderedModel => {
    const { layouts, folds, routes } = opened
    return {
      ...EMPTY_MODEL,
      layouts,
      ...(Object.keys(folds).length === 0 ? {} : { folds }),
      ...(Object.keys(routes).length === 0 ? {} : { routes }),
    }
  })()
  let deliver: EditorHostEvents | undefined

  /**
   * Every source the workspace resolves to, read once per compile.
   *
   * PROFILES INCLUDED. `applyOperations` reads nothing it is not handed
   * (ADR 0100) and compiles from `[...profiles, ...documents]`, so a compile
   * shown no profile is shown an empty string where one should be.
   */
  const sourcesOf = (
    resolved: ResolvedWorkspace = workspace,
  ): readonly WorkspaceSource[] =>
    [
      ...resolved.profiles,
      ...resolved.patterns,
      ...resolved.documents,
    ].flatMap((path) => {
      const held = store.read(path)
      return held === undefined ? [] : [{ path, source: held.source }]
    })

  const revisionsOf = (
    paths: readonly string[],
  ): Readonly<Record<string, string>> =>
    Object.fromEntries(
      paths.flatMap((path) => {
        const held = store.read(path)
        return held === undefined ? [] : [[path, held.revision] as const]
      }),
    )

  /**
   * Recompiles and rebuilds what the canvas draws. On failure it returns the
   * compiler's own diagnostics and leaves the previous model standing rather
   * than blanking the canvas under the reviewer. Returning them rather than
   * `false` is what lets the caller SAY what broke: a bare failure told the
   * reviewer nothing, and the commit path below did not even do that (#349).
   */
  const recompile = (
    // A workspace and view list a refresh wants to take in (#656). They are
    // compiled against and adopted together, and only on success: a refusal
    // leaves the host holding exactly what it held.
    candidate?: {
      readonly workspace: ResolvedWorkspace
      readonly views: readonly VisualViewSummary[]
      /** The layout files read again, adopted with them (#665). */
      readonly sidecars?: LayoutSidecars & {
        readonly revisions: ReadonlyMap<string, string>
      }
    },
  ):
    | { readonly ok: true }
    | { readonly ok: false; readonly diagnostics: readonly VisualDiagnostic[] } => {
    const next = candidate ?? { workspace, views }
    const sources = sourcesOf(next.workspace)
    const sidecars = candidate?.sidecars ?? {
      layouts: model.layouts,
      folds: model.folds ?? {},
      routes: model.routes ?? {},
    }
    const result = compileWorkspaceWithProfileContext(sources)
    if (!result.ok) {
      // A refused CANDIDATE (a refresh that did not apply) leaves the last good
      // compile standing, which is what answers filters: views must still
      // open. Only a recompile of what the host already holds clears it, as
      // before (#656).
      if (candidate === undefined) compiled = undefined
      return { ok: false, diagnostics: published(result.diagnostics, sources) }
    }
    const refreshed = {
      graph: result.graph,
      profileContext: result.profileContext,
      patternMemberships: result.patternMemberships,
      patternVacancies: result.patternVacancies,
    }
    compiled = refreshed
    standingDiagnostics = []
    const workspaceModel = renderedWorkspaceOf(refreshed, next.views, {
      authority: 'canonical',
      initialView: next.views[0]?.id ?? '',
      documents: next.workspace.documents,
      ...(options.defaultDocument === undefined
        ? {}
        : { defaultDocument: options.defaultDocument }),
      layouts: sidecars.layouts,
      // The fold state and the routes, carried across the recompile like the
      // positions are (#503); a commit is not a reason to forget them.
      ...(Object.keys(sidecars.folds).length === 0 ? {} : { folds: sidecars.folds }),
      ...(Object.keys(sidecars.routes).length === 0 ? {} : { routes: sidecars.routes }),
      // THE STORE'S OWN REVISIONS, not a sha256 of the bytes. A revision is
      // opaque and only the store that minted it may compare two (ADR 0100),
      // which is exactly what `planOperations` does at commit time - so the
      // browser carries what the store said rather than a hash this host
      // would have to invent a crypto library to compute.
      sourceDigests: revisionsOf([
        ...next.workspace.profiles,
        ...next.workspace.patterns,
        ...next.workspace.documents,
      ]),
      // The manifest's resolved projections are static. Pins belong to the
      // live list so a view created or removed during this editor session is
      // represented exactly as it is in the rail.
      projectionDigests: revisionsOf(next.views.map(({ path }) => path)),
    }, options.catalogue ?? SHIPPED_CATALOGUE, options.dismissed)
    workspace = next.workspace
    views = workspaceModel.views
    model = workspaceModel.model
    if (candidate?.sidecars !== undefined) layoutRevisions = candidate.sidecars.revisions
    return { ok: true }
  }

  /**
   * What the last recompile could not do, held for a browser that has not
   * opened yet. `open` recompiles before `deliver` exists, so a failure there
   * has nobody to tell until the editor arrives (#349).
   */
  let standingDiagnostics: readonly VisualDiagnostic[] = []
  let responses = 0
  const nextResponseId = (): string => {
    responses += 1
    return responses.toString(16).padStart(32, '0')
  }

  const diagnosticFrame = (
    diagnostics: readonly VisualDiagnostic[],
  ): VisualServerFrame => ({
    kind: 'response',
    response: {
      format: 'yarramate/visual-response/v1',
      sessionId: 'local',
      responseId: nextResponseId(),
      eventId: nextResponseId(),
      type: 'diagnostic',
      timestamp: new Date().toISOString(),
      payload: { diagnostics },
    },
  })

  const refuse = (
    input: VisualBrowserInput,
    diagnostics: readonly VisualDiagnostic[],
  ): void => deliver?.frame({ kind: 'rejected', refused: input.type, diagnostics })

  const noAgent = (input: VisualBrowserInput): void =>
    refuse(input, [
      serverDiagnostic(
        'YMVS316',
        `This editor has no agent behind it, so "${input.type}" cannot be answered`,
      ),
    ])

  const commit = (input: VisualBrowserInput): void => {
    if (input.type !== 'changeset.commit') return
    const { operations, viewOperations } = input.payload
    // The browser's pins are not checked here, and deliberately: the store's
    // own compare-and-swap is a stronger form of the same question, asked at
    // the moment of writing rather than a compile earlier (ADR 0100). The
    // session server checks pins because its store is a filesystem other
    // writers share; an embedder's store answers for itself.
    const planned =
      operations.length === 0
        ? null
        : planOperations(store, {
            workspace,
            operations: {
              path: 'changeset.yaml',
              source: emitYaml({
                format: 'yarramate/operations/v1',
                operations,
              }),
            },
            manifestDirectory: '',
          })
    if (planned !== null && !planned.ok) {
      deliver?.frame({
        kind: 'apply-result',
        result: {
          ok: false,
          diagnostics: published(planned.outcome.diagnostics, sourcesOf()),
        },
      })
      return
    }
    // A staged view names what its file held when it was staged, and that is
    // checked here (#673). The store's compare-and-swap cannot ask it:
    // `planViewWrites` names the revision the file has NOW, which always
    // matches, so a view another writer changed since would be deleted or
    // replaced without a word. A model document is different, its operations
    // are applied over what the store holds now. Refused like a layout save
    // (#665): nothing is written, the reviewer is told, and the files named
    // are read again so what is shown next is the other writer's.
    const movedViews = viewOperations.flatMap((operation) => {
      const pinned = input.payload.sourceDigests[operation.path]
      const held = store.read(operation.path)
      if (held === undefined) {
        // A delete of a file already gone is `YMVS314`, below.
        return pinned === undefined || operation.op === 'delete-view'
          ? []
          : [
              {
                path: operation.path,
                created: false,
                diagnostic: serverDiagnostic(
                  'YMVS312',
                  `View "${operation.path}" was removed elsewhere after this change to it was staged. Nothing was written. Discard the staged change, then make it again if you still want it.`,
                ),
              },
            ]
      }
      // No pin is a batch that vouches for nothing about this file. For a
      // view the model lists, that is left as it was. For one it never listed,
      // a write has no pin because the view was staged as NEW, and the file it
      // would replace was created by someone else after that (#692): the
      // store's compare-and-swap cannot see it, as it is asked against the
      // revision read a moment ago, so it is refused here, as the session
      // server refuses it. A delete is left to its own rule.
      if (pinned === undefined) {
        if (operation.op !== 'write-view' || views.some(({ path }) => path === operation.path)) return [];
        // What sits there either loads as a view, and is listed after this
        // refusal so there is a version to look at, or does not, and nothing
        // can be shown: the reviewer is told to name the view differently.
        const loads = readViewSummary(operation.path) !== undefined;
        return [
          {
            path: operation.path,
            created: loads,
            diagnostic: serverDiagnostic(
              'YMVS312',
              loads
                ? `View "${operation.path}" was created elsewhere after this view was staged. Nothing was written, and the other version is shown. Discard the staged change, then make it again if you still want it.`
                : `A file that is not a view is in the way of "${operation.path}". Nothing was written. Discard the staged change and stage the view under another name.`,
            ),
          },
        ];
      }
      if (pinned === held.revision) return []
      return [
        {
          path: operation.path,
          created: false,
          diagnostic: serverDiagnostic(
            'YMVS312',
            `View "${operation.path}" was changed elsewhere after this change to it was staged. Nothing was written, and the other version is shown. Discard the staged change, then make it again if you still want it.`,
          ),
        },
      ]
    })
    if (movedViews.length > 0) {
      deliver?.frame({
        kind: 'apply-result',
        result: { ok: false, diagnostics: movedViews.map(({ diagnostic }) => diagnostic) },
      })
      // A host that never calls `refresh()` would otherwise refuse every
      // commit of these views from here on: the model would go on publishing
      // the revision the reviewer staged against.
      const moved = new Set(movedViews.map(({ path }) => path))
      const before = views
      // A view whose file is gone (or no longer loads) is no longer listed,
      // as the first list skips it: the tree must not name a file that is not
      // there.
      const listed = views.flatMap((view) => {
        if (!moved.has(view.path)) return [view]
        const read = readViewSummary(view.path)
        return read === undefined ? [] : [read]
      })
      // A file created elsewhere is not listed yet. It is listed now, so the
      // model names it and a view staged next pins what it holds; a file that
      // does not load as a view stays unlisted, as it would at start (#692).
      const knownPaths = new Set(views.map(({ path }) => path))
      views = [
        ...listed,
        ...[...new Set(movedViews.filter(({ created }) => created).map(({ path }) => path))].flatMap((path) => {
          if (knownPaths.has(path)) return []
          const read = readViewSummary(path)
          return read === undefined ? [] : [read]
        }),
      ]
      if (recompile().ok) deliver?.frame({ kind: 'model', model, views })
      else views = before
      return
    }
    const viewWrites = planViewWrites(viewOperations, workspace, store)
    if (!viewWrites.ok) {
      deliver?.frame({
        kind: 'apply-result',
        result: { ok: false, diagnostics: viewWrites.diagnostics },
      })
      return
    }
    const writes = [...(planned?.writes ?? []), ...viewWrites.writes]
    // A view deleted here takes its layout file with it, in the same batch
    // (#665): the file describes a view that no longer exists, and left behind
    // it would come back as that view's arrangement the day a view with the
    // same id is created again. Its revision is read NOW, not taken from the
    // last read: nobody is overwriting information the reviewer saw, and a
    // layout another writer touched since must not refuse the deletion of a
    // view whose own file is exactly as it was.
    const goneLayouts = viewOperations.flatMap((operation) => {
      if (operation.op !== 'delete-view') return []
      const view = views.find(({ path }) => path === operation.path)
      if (view === undefined) return []
      const path = layoutSidecarPath(view.id)
      const held = store.read(path)
      return held === undefined ? [] : [{ id: view.id, path, revision: held.revision }]
    })
    const everything = [
      ...writes,
      ...goneLayouts.map(({ path, revision }) => ({
        path,
        source: null,
        expected: revision,
      })),
    ]
    // Nothing to write is not a conflict; a store asked to write nothing is
    // a store asked a question it should not have to answer.
    const written =
      everything.length === 0
        ? ({ ok: true, revisions: new Map() } satisfies WriteOutcome)
        : store.writeAll(everything)
    if (!written.ok) {
      deliver?.frame({
        kind: 'apply-result',
        result: {
          ok: false,
          diagnostics: [
            serverDiagnostic(
              'YMVS317',
              'A document changed after this batch was staged; nothing was written',
            ),
          ],
        },
      })
      return
    }
    views = adoptLandedViews(views, viewOperations, readViewSummary)
    for (const { id, path } of goneLayouts) {
      model = withReadSidecar(model, id, { layouts: {}, folds: {}, routes: {} })
      layoutRevisions = new Map([...layoutRevisions].filter(([held]) => held !== path))
    }
    for (const operation of viewOperations) {
      if (operation.op === 'delete-view') adopted.delete(operation.path)
      else adopted.add(operation.path)
    }
    const documents = writes.map(({ path }) => path)
    const result = planned?.outcome.ok === true ? planned.outcome.result : undefined
    deliver?.frame({
      kind: 'apply-result',
      result:
        result === undefined
          ? { ok: true, result: emptyResult(workspace.id, documents) }
          : { ok: true, result: { ...result, documents } },
    })
    options.onCommit?.(documents)
    const recompiled = recompile()
    if (recompiled.ok) {
      deliver?.frame({ kind: 'model', model, views })
      return
    }
    // Previously this emitted NOTHING: a batch that landed and left the
    // workspace uncompilable reported `ok: true` and then silence, so the
    // browser went on drawing a stale graph with no word that it was stale
    // (#349). A `diagnostic` response rather than a refusal, because the
    // commit did land - refusing it would report the opposite of what
    // happened.
    standingDiagnostics = [
      serverDiagnostic(
        'YMVS319',
        'The batch landed but left the workspace unable to compile; the last good model stays as it is',
      ),
      ...recompiled.diagnostics,
    ]
    deliver?.frame(diagnosticFrame(standingDiagnostics))
  }

  /** What a batch that changed no subject reports. */
  const emptyResult = (id: string, documents: readonly string[]) => ({
    format: 'yarramate/apply-result/v1' as const,
    workspace: id,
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
  })

  return {
    /**
     * Re-reads the store and pushes the fresh model, keeping staged work
     * (#444).
     *
     * A host whose model moved underneath an open canvas - an agent writing
     * over MCP while a reviewer watches - previously had only `unmount` plus
     * `mountEditor` again, which discards everything staged. The delivery half
     * of the answer already existed: a mid-session `model` frame replaces the
     * compilation and leaves `pendingChangeset` untouched. What was missing
     * was any way to ASK for one.
     *
     * The staleness question is answered HERE rather than in the handle,
     * because a revision is opaque and only the store that minted it may
     * compare two (ADR 0100). The handle reports what is staged; this decides
     * what that means.
     *
     * Refusing rather than refreshing when staged work pins content that
     * moved is the whole point of the shape. Refreshing anyway would leave
     * operations staged against bytes nobody can see, to be refused at commit
     * by `YMVS312` - correct, but only after more work. Re-pinning them
     * silently would be worse still: it is exactly the unconditional write
     * the pins exist to prevent.
     */
    refresh: (stagedPins: Readonly<Record<string, string>>): RefreshOutcome => {
      // The manifest again, first (#656): what follows reads the workspace
      // this answers. Nothing is adopted until the recompile below succeeds,
      // so a throw, a staged pin that moved and a compile that refuses all
      // leave the host, and what the editor was sent, exactly as they were.
      let resolved = workspace
      if (options.resolveWorkspace !== undefined) {
        try {
          resolved = options.resolveWorkspace()
          if (!isResolvedWorkspace(resolved)) {
            throw new Error('the resolver did not return a workspace')
          }
        } catch (error) {
          return {
            applied: false,
            reason: 'refused',
            diagnostics: [
              serverDiagnostic(
                'YMVS320',
                `The workspace could not be resolved again, so nothing was refreshed: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              ),
            ],
          }
        }
      }
      // What the workspace in force would be made of: a staged pin on a path
      // it no longer names is a pin on content the refresh would drop, which a
      // resolver that left a document or view out would otherwise strand
      // (#656).
      const named = new Set([
        ...resolved.documents,
        ...resolved.profiles,
        ...resolved.patterns,
        ...resolved.projections,
        ...adopted,
      ])
      const conflicting = Object.keys(stagedPins)
        .filter((path) => {
          // Dropped from the workspace counts as changed, as gone does.
          if (!named.has(path)) return true
          const held = store.read(path)
          // Gone counts as changed: the edit was staged against something that
          // is no longer there, which is what `YMVS312` says at commit.
          if (held === undefined) return true
          return held.revision !== stagedPins[path]
        })
        .sort()
      if (conflicting.length > 0) {
        return {
          applied: false,
          reason: 'staged-against-changed-documents',
          documents: conflicting,
        }
      }
      // Every view file the store holds for the paths this host knows: a file
      // that is gone drops its view, one that changed is read again, one that
      // exists but does not load keeps what was last good (a writer caught
      // mid-save must not make a view vanish), and a NEW one that does not
      // load is skipped, as at mount (#656).
      const known = new Map(views.map((view) => [view.path, view]))
      const paths = [...new Set([...resolved.projections, ...adopted])]
      const refreshedViews = paths.flatMap((path) => {
        if (store.read(path) === undefined) return []
        const summary = readViewSummary(path) ?? known.get(path)
        return summary === undefined ? [] : [summary]
      })
      // The layout files, read again with the views (#665). A view that left
      // takes its held arrangement with it; its file, if another writer left
      // one, is theirs and stays where it is.
      const stillListed = new Set(refreshedViews.map(({ id }) => id))
      const left = new Set(views.map(({ id }) => id).filter((id) => !stillListed.has(id)))
      const read = sidecarsOf(refreshedViews)
      const without = <T>(held: { readonly [id: string]: T }) =>
        Object.fromEntries(Object.entries(held).filter(([id]) => !left.has(id))) as {
          [id: string]: T
        }
      const recompiled = recompile({
        workspace: resolved,
        views: refreshedViews,
        sidecars: {
          layouts: without(read.layouts),
          folds: without(read.folds),
          routes: without(read.routes),
          revisions: read.revisions,
        },
      })
      if (!recompiled.ok) {
        // The canvas keeps the last good model, as it does everywhere else a
        // recompile fails: a host asking to refresh gets told why rather than
        // having the graph blanked under its reviewer.
        return { applied: false, reason: 'refused', diagnostics: recompiled.diagnostics }
      }
      // A view the store no longer holds is forgotten, adopted or not.
      for (const path of [...adopted]) {
        if (store.read(path) === undefined) adopted.delete(path)
      }
      deliver?.frame({ kind: 'model', model, views })
      return { applied: true }
    },
    open: (events: EditorHostEvents) => {
      deliver = events
      const opened = recompile()
      if (!opened.ok) standingDiagnostics = opened.diagnostics
      events.connected(true)
      events.frame({
        kind: 'ready',
        snapshot: {
          protocolVersion: VISUAL_PROTOCOL_VERSION,
          sessionId: 'local',
          authority: 'canonical',
          title: options.title ?? workspace.id,
          description: options.description ?? '',
          // No agent, so no chat and no choices. The editor reads this and the
          // composer never offers to send.
          chatEnabled: false,
          capabilities: {
            chat: false,
            choices: false,
            navigation: true,
            transcript: false,
            // Every `layout.save` is answered, in order (#660).
            layoutSaveResults: true,
          },
          webSocketUrl: '',
          model,
          transcript: [],
          views,
          agentTurnOpen: false,
          pendingChoice: null,
          styleNonce: '',
          lastSequence: 0,
          frozen: false,
        },
      })
      // A recompile that failed before the editor opened has had nobody to
      // tell until now (#349).
      if (standingDiagnostics.length > 0) {
        events.frame(diagnosticFrame(standingDiagnostics))
      }
      return () => {
        deliver = undefined
      }
    },

    send: (input: VisualBrowserInput) => {
      switch (input.type) {
        case 'filter.query':
          // A workspace that does not compile has no graph to evaluate a
          // query against. This used to answer `matchedIds: []`, which the
          // canvas reads as "every subject failed the query" and hides the
          // whole model - a claim about the subjects, when the truth is the
          // question could not be asked at all (#307). Refuse with the
          // reason instead, the way every other unanswerable input is
          // refused, leaving whatever filter and model were standing - the
          // same keep-the-last-good-model posture `recompile` itself takes.
          if (compiled === undefined) {
            refuse(input, [
              serverDiagnostic(
                'YMVS318',
                'The workspace does not compile, so a filter cannot be evaluated; the last good model stays as it is',
              ),
            ])
            return
          }
          deliver?.frame({
            kind: 'filter-result',
            result: {
              query: input.payload.query,
              matchedIds: matchedIdsOf(
                compiled.graph,
                input.payload.query,
                compiled.profileContext,
                compiled.patternMemberships,
                input.payload.nesting,
                input.payload.showResponsibility,
              ),
              excluded: exclusionsOf(
                compiled.graph,
                input.payload.query,
                compiled.profileContext,
                compiled.patternMemberships,
                input.payload.nesting,
                input.payload.showResponsibility,
              ),
            },
          })
          return
        case 'changeset.commit':
          commit(input)
          return
        case 'layout.save': {
          const { projectionId, positions, folded, unfolded, routes: savedRoutes } = input.payload
          if (!views.some((view) => view.id === projectionId)) {
            deliver?.frame({
              kind: 'layout-save-result',
              result: {
                ok: false,
                message: `"${projectionId}" is not a known view id`,
                projectionId,
              },
            })
            return
          }
          const path = layoutSidecarPath(projectionId)
          const written = store.writeAll([
            {
              path,
              source: emitYaml({
                format: 'yarramate/visual-layout/v1',
                projectionId,
                positions,
                // Fold state rides WITH the positions in one document (#473),
                // written in full every time. A box and the positions of what
                // is inside it are one fact; splitting them across two writes
                // means a reload can land between them.
                ...(folded === undefined ? {} : { folded }),
                ...(unfolded === undefined ? {} : { unfolded }),
                // The routes in force beside the positions they were computed
                // for (ADR 0147); the session server writes the same bytes.
                ...(savedRoutes === undefined ? {} : { routes: savedRoutes }),
              }),
              // What this host LAST read or wrote for the file, never what
              // the store holds now (#665): a file another writer moved since
              // is a conflict, not something to replace.
              expected: layoutRevisions.get(path) ?? null,
            },
          ])
          if (!written.ok) {
            // The file is read again, this one file, so the reviewer sees the
            // other writer's arrangement and the next save names what it
            // replaces. A host that never calls `refresh()` would otherwise
            // refuse every save from here on. The refused save is not tried
            // again: the person has not seen what it would replace.
            const now = store.read(path)
            const reread =
              now === undefined
                ? { layouts: {}, folds: {}, routes: {} }
                : readLayoutSidecars([{ path, source: now.source }])
            // What the notice says is what happens on screen. A refused save
            // wrote nothing, and the editor keeps what it carried as not yet
            // written (#660): where the other writer left an arrangement it is
            // drawn under the boxes the reviewer moved since the last landed
            // save, and those go out with the next save. A fold sent with the
            // refused save is not kept: the folds are the other writer's.
            // Where they removed the file (or left one with nothing readable
            // in it) the editor has no copy to show, so the reviewer's boxes
            // stay and the next save writes them back.
            const message =
              now === undefined
                ? `The saved layout of "${projectionId}" was removed elsewhere. Your last changes are not saved yet; the next change saves them.`
                : reread.layouts[projectionId] === undefined
                  ? `The saved layout of "${projectionId}" was replaced elsewhere by a file with no arrangement in it. Your last changes are not saved yet; the next change saves them.`
                  : `The layout of "${projectionId}" was changed elsewhere. The other arrangement is shown, with its folds. The boxes you moved stay where you put them and are not saved yet; the next change saves them.`
            deliver?.frame({
              kind: 'layout-save-result',
              result: { ok: false, message, projectionId },
            })
            layoutRevisions = new Map(
              [...layoutRevisions].filter(([held]) => held !== path).concat(
                now === undefined ? [] : [[path, now.revision] as const],
              ),
            )
            model = withReadSidecar(model, projectionId, reread)
            deliver?.frame({ kind: 'model', model, views })
            return
          }
          // What this host last wrote is what the next save replaces, so two
          // saves in a row never conflict with each other (#665).
          // A store that answers `{ ok: true }` with no `revisions` at all
          // broke its contract, but it wrote every save before #665 and must
          // not turn into a conflict on every second one: read it back.
          const landed = written.revisions?.get(path) ?? store.read(path)?.revision
          layoutRevisions = new Map(
            [...layoutRevisions].filter(([held]) => held !== path).concat(
              landed === undefined ? [] : [[path, landed] as const],
            ),
          )
          // What the host holds for the view is what it just wrote (#650).
          model = withSavedSidecar(model, input.payload)
          deliver?.frame({
            kind: 'layout-save-result',
            result: { ok: true, path, projectionId },
          })
          return
        }
        case 'view.navigate':
          // Nothing to tell: navigation is the browser's own state, and the
          // session server only journals it so an agent can read where the
          // reviewer went.
          return
        case 'chat.message':
        case 'choice.selected':
        case 'question.delegate':
        case 'session.end':
          noAgent(input)
          return
      }
    },
  }
}
