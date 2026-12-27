import type { VisualQuestionDelegatePayload } from '../adapters/visual/protocol-contract.js'
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type { ProjectionQuery } from '../projection.js'
import type { NestingKind } from '../nesting.js'
import type {
  VisualLayoutSavePayload,
  VisualLayoutSaveResultPayload,
  VisualViewOperation,
} from '../adapters/visual/protocol-contract.js'
import type { YarramateOperation } from '../operations.js'
import type { EditorHost } from './editor-host.js'
import type { VisualServerFrame } from '../adapters/visual/wire.js'
import {
  commitDecision,
  viewWriteRefused,
  type ViewEdit,
  type ViewStagingSurface,
  initialVisualAppState,
  filterToReresolve,
  settleAsk,
  type Ask,
  type AskTie,
  type RememberedAsk,
  visualAppActionsForFrame,
  visualAppReducer,
  visualBrowserInputFor,
  type FilterSource,
  type ListEditScope,
  type VisualAppAction,
  type VisualAppIntent,
  type VisualAppState,
} from './state.js'

/**
 * The session as the page holds it: one reducer, one host, and nothing that
 * decides anything on its own.
 *
 * The transport moved out (#252). What stays is everything that is true of the
 * editor whatever is answering it: the reducer, the sequence every input is
 * stamped with, which surface asked for the standing filter, and the re-ask
 * that keeps a matched set from outliving the model it was resolved against.
 * A host that owned those would have to reimplement them to be a host at all.
 */

export interface VisualSession {
  readonly state: VisualAppState
  readonly connected: boolean
  readonly ask: (text: string) => void
  readonly choose: (optionId: string) => void
  /** Hands one open question to the agent on the socket (#515, ADR 0151). */
  readonly delegate: (payload: VisualQuestionDelegatePayload) => void
  readonly navigate: (viewId: string) => void
  readonly filter: (
    query: ProjectionQuery,
    origin?: FilterSource,
    /**
     * The nesting the canvas is drawing with. Only `query.instances` reads it,
     * and it must: the closure IS the containment tree (#473 phase 2).
     */
    nesting?: readonly NestingKind[],
    /**
     * Whether the view shows responsibility edges. The `connected` walk
     * reads it (#563, ADR 0161): a hidden responsibility edge must not bring
     * a person into the picture.
     */
    showResponsibility?: boolean,
  ) => void
  readonly clearFilter: () => void
  /** What a host's `showView(null)` runs (#654): the whole model, whatever stands. */
  readonly showAllSubjects: () => void
  readonly setQuickFilterText: (text: string) => void
  readonly dismissStagingNotice: () => void
  readonly stageViewChange: (operation: VisualViewOperation, edit?: ViewEdit, surface?: ViewStagingSurface) => boolean
  /** One subject into or out of a view's own membership list, composed on top
   * of whatever is already staged for that view. */
  readonly stageViewMembership: (
    viewId: string,
    subjectId: string,
    membership: 'add' | 'remove',
  ) => void
  readonly stageChange: (operation: YarramateOperation) => void
  /** One edit to a list field, stated whole (#697): replaces what was staged for it. */
  readonly stageList: (scope: ListEditScope, operations: readonly YarramateOperation[]) => void
  readonly discardChange: (index: number) => void
  readonly clearChangeset: () => void
  readonly undoChangeset: () => void
  readonly redoChangeset: () => void
  readonly commitChangeset: () => void
  readonly saveLayout: (payload: VisualLayoutSavePayload) => void
  readonly end: () => void
}

/** What `handleServerFrame` reads and writes: the session's refs, as plain cells. */
export interface FrameEnv {
  /** The state as frames have reduced it, including earlier frames of this tick. */
  readonly latest: { current: VisualAppState }
  readonly origin: { current: FilterSource }
  readonly asks: { current: readonly Ask[] }
  /** The asks `settleAsk` passed over, kept to recognise their late answers (#670). */
  readonly remembered: { current: readonly RememberedAsk[] }
  readonly extras: {
    current: {
      readonly nesting?: readonly NestingKind[]
      readonly showResponsibility?: boolean
    }
  }
  readonly dispatch: (action: VisualAppAction) => void
  readonly send: (intent: VisualAppIntent) => void
}

// The view an ask is made for (#670): a view's query and an edit of it belong
// to the view open when they are asked. Any other filter belongs to none.
const askedForView = (
  origin: FilterSource,
  activeView: string,
): { readonly view?: string } =>
  origin === 'view' || origin === 'editor' ? { view: activeView } : {}

/**
 * One frame from the host, as the editor takes it: its actions, then the re-ask
 * of a standing filter that the frame invalidated.
 *
 * A landed commit replaces the model, which invalidates the matched set every
 * filter result described. Asking again here, off the frame that invalidated
 * it, is what keeps a subject the reviewer just created from being hidden by a
 * matched set resolved before it existed. The standing filter that needs
 * re-asking is the one from BEFORE this frame, so it is read before the frame's
 * actions are folded into `latest`, and the next frame (the answer to this
 * very re-ask arrives inside it, and a second frame can arrive in the same
 * tick) reads the state this one left.
 *
 * It lives here rather than in the transport because it is true of the editor,
 * not of the socket: a host with no wire at all invalidates a matched set the
 * same way.
 */
export const handleServerFrame = (frame: VisualServerFrame, env: FrameEnv): void => {
  let asked: { showResponsibility?: boolean; tie?: AskTie; view?: string } | undefined
  if (frame.kind === 'filter-result') {
    const settled = settleAsk(env.asks.current, frame.result.query, env.remembered.current)
    asked = {
      ...(settled.showResponsibility === undefined
        ? {}
        : { showResponsibility: settled.showResponsibility }),
      ...(settled.tie === undefined ? {} : { tie: settled.tie }),
      ...(settled.view === undefined ? {} : { view: settled.view }),
    }
    env.asks.current = settled.rest
    env.remembered.current = settled.remembered
  }
  const before = env.latest.current
  const actions = visualAppActionsForFrame(frame, env.origin.current, asked)
  for (const action of actions) env.dispatch(action)
  env.latest.current = actions.reduce(visualAppReducer, before)
  const stale = filterToReresolve(frame, before)
  if (stale !== null) {
    env.origin.current = stale.source
    env.asks.current = [
      ...env.asks.current,
      {
        query: stale.query,
        showResponsibility: env.extras.current.showResponsibility,
        ...askedForView(stale.source, env.latest.current.activeView),
      },
    ]
    env.send({ kind: 'filter', query: stale.query, ...env.extras.current })
  }
}

/**
 * What the arrangement record hears of the host's connection and of its answers
 * to layout saves (#660). The record is not reducer state, and it has to hear
 * each of these once, in order, as they happen, which a notice in the state
 * cannot promise.
 */
export interface LayoutSaveListener {
  /** An answer to a layout save, before it is reduced. */
  readonly result: (result: VisualLayoutSaveResultPayload) => void
  /** A `ready` frame declared that this host answers every layout save. */
  readonly declared: () => void
  /** The connection went: no answer is coming for a save still unanswered. */
  readonly gone: () => void
}

/**
 * One filter asked of the host: why it was asked, what it carried beside its
 * query, and the ask its answer will be tied to, which names the view open now
 * where the filter is a view's query or an edit of it (#670).
 */
export const askFilter = (
  env: Pick<FrameEnv, 'origin' | 'asks' | 'extras' | 'send'>,
  activeView: string,
  query: ProjectionQuery,
  origin: FilterSource = 'panel',
  nesting?: readonly NestingKind[],
  showResponsibility?: boolean,
): void => {
  env.origin.current = origin
  env.extras.current = {
    ...(nesting === undefined ? {} : { nesting }),
    ...(showResponsibility === undefined ? {} : { showResponsibility }),
  }
  env.asks.current = [
    ...env.asks.current,
    { query, showResponsibility, ...askedForView(origin, activeView) },
  ]
  env.send({ kind: 'filter', query, ...env.extras.current })
}

export const useVisualSession = (
  host: EditorHost,
  layoutSaves?: LayoutSaveListener,
): VisualSession => {
  const [state, dispatch] = useReducer(visualAppReducer, initialVisualAppState)
  const [connected, setConnected] = useState(false)
  // Senders read the settled state rather than a render's copy of it, so every
  // frame carries the sequence this browser has actually seen acknowledged.
  const stateRef = useRef(state)
  stateRef.current = state
  // The state as the frames of this tick have reduced it. `stateRef` is only
  // as new as the last render, so a second frame in the same tick would read
  // the state from before the first one (#656): a model frame that removed the
  // open view, then one that listed it again, re-asked a query for a view the
  // first had already left. Used for the re-ask only; every sender still reads
  // the settled `stateRef`.
  const latestRef = useRef(state)
  latestRef.current = state
  // A filter result names what matched, never why it was asked. This records
  // the reason the browser last asked, so a result can be told apart from a
  // named view being applied. Panel is the honest default: an unsolicited
  // result is not a view this browser can claim to be showing.
  const filterOriginRef = useRef<FilterSource>('panel')
  // What the last filter carried beside its query, so a re-ask (below)
  // evaluates under the same nesting and the same responsibility flag: a
  // model frame that re-resolved the standing filter without them would draw
  // a different closure (#473) and drop the people a shown responsibility
  // edge had walked in (#563).
  // The Responsibility setting each filter still unanswered was asked with.
  // The answer repeats the query and not this setting, and the picture it
  // draws is the view's own only if the two agree (ADR 0170, rule 1).
  const asksRef = useRef<readonly Ask[]>([])
  // The asks passed over when a newer one was answered first: a late answer to
  // one of them is that ask's, and not a push (#670).
  const rememberedRef = useRef<readonly RememberedAsk[]>([])
  const filterExtrasRef = useRef<{
    readonly nesting?: readonly NestingKind[]
    readonly showResponsibility?: boolean
  }>({})

  // The host is opened once. Everything it reports is a frame, so the only
  // thing this has to decide is what a frame means - which `state.ts` already
  // answers, purely, for every kind the wire defines.
  const hostRef = useRef(host)
  hostRef.current = host
  const layoutSavesRef = useRef(layoutSaves)
  layoutSavesRef.current = layoutSaves
  useEffect(() => {
    const stop = hostRef.current.open({
      frame: (frame) => {
        if (frame.kind === 'layout-save-result') {
          layoutSavesRef.current?.result(frame.result)
        }
        if (frame.kind === 'ready' && frame.snapshot.capabilities.layoutSaveResults === true) {
          layoutSavesRef.current?.declared()
        }
        handleServerFrame(frame, {
          latest: latestRef,
          origin: filterOriginRef,
          asks: asksRef,
          remembered: rememberedRef,
          extras: filterExtrasRef,
          dispatch,
          // The sequence stamped on a re-ask is the settled one, as for every
          // other input.
          send: (intent) =>
            hostRef.current.send(visualBrowserInputFor(intent, stateRef.current)),
        })
      },
      connected: (up) => {
        // Nothing asked before the socket dropped is waiting any more: an
        // answer that comes after a reconnect was not asked for on this one.
        if (!up) {
          asksRef.current = []
          rememberedRef.current = []
          layoutSavesRef.current?.gone()
        }
        setConnected(up)
      },
      lost: () => {
        asksRef.current = []
        rememberedRef.current = []
        layoutSavesRef.current?.gone()
        dispatch({ type: 'connection.lost' })
      },
      session: () => ({
        lastSequence: stateRef.current.lastSequence,
        closed: stateRef.current.lifecycle === 'closed',
      }),
    })
    return stop
  }, [])

  const send = useCallback((intent: VisualAppIntent) => {
    hostRef.current.send(visualBrowserInputFor(intent, stateRef.current))
  }, [])

  const ask = useCallback(
    (text: string) => {
      dispatch({ type: 'chat.sent', text })
      send({ kind: 'chat', text })
    },
    [send],
  )

  /**
   * Hands one open question to the agent (#515, ADR 0151): the transcript
   * shows the hand-over as the reviewer's own line, the runtime journals it
   * as a chat turn, and the agent answers by proposing operations.
   */
  const delegate = useCallback(
    (payload: VisualQuestionDelegatePayload) => {
      dispatch({
        type: 'chat.sent',
        text: `Answer via your agent: ${payload.question}`,
      })
      send({ kind: 'delegate', payload })
    },
    [send],
  )

  const choose = useCallback(
    (optionId: string) => {
      const choiceId = stateRef.current.choices?.choiceId
      if (choiceId === undefined) return
      dispatch({ type: 'choice.sent', optionId })
      send({ kind: 'choice', choiceId, optionId })
    },
    [send],
  )

  const navigate = useCallback(
    (viewId: string) => {
      // The reviewer moves first; the agent is told where they went.
      dispatch({ type: 'view.navigated', viewId })
      send({ kind: 'navigate', viewId })
    },
    [send],
  )

  const filter = useCallback(
    (
      query: ProjectionQuery,
      origin: FilterSource = 'panel',
      nesting?: readonly NestingKind[],
      showResponsibility?: boolean,
    ) =>
      askFilter(
        { origin: filterOriginRef, asks: asksRef, extras: filterExtrasRef, send },
        // The view on screen when the reviewer asked, not one a frame of this
        // tick has already moved on from: the ask is made of what was rendered.
        stateRef.current.activeView,
        query,
        origin,
        nesting,
        showResponsibility,
      ),
    [send],
  )

  const clearFilter = useCallback(() => {
    dispatch({ type: 'filter.cleared' })
  }, [])

  const showAllSubjects = useCallback(() => {
    dispatch({ type: 'filter.cleared', toAll: true })
  }, [])

  const setQuickFilterText = useCallback((text: string) => {
    dispatch({ type: 'quickFilter.changed', text })
  }, [])

  // Staging is local: nothing leaves the browser until the reviewer commits.
  // That is now true of views as well as subjects (ADR 0103), which is why
  // there is no `saveView` here any more - a view is staged, not sent.
  const stageChange = useCallback((operation: YarramateOperation) => {
    dispatch({ type: 'changeset.staged', operation })
  }, [])

  const stageList = useCallback(
    (scope: ListEditScope, operations: readonly YarramateOperation[]) => {
      dispatch({ type: 'changeset.listStaged', scope, operations })
    },
    [],
  )

  const dismissStagingNotice = useCallback(() => dispatch({ type: "changeset.noticeDismissed" }), [])

  const stageViewChange = useCallback((operation: VisualViewOperation, edit?: ViewEdit, surface?: ViewStagingSurface) => {
    const refused = operation.op === 'write-view' && viewWriteRefused(stateRef.current, operation.path)
    dispatch({ type: 'changeset.viewStaged', operation, edit, surface })
    return !refused
  }, [])

  const stageViewMembership = useCallback(
    (viewId: string, subjectId: string, membership: 'add' | 'remove') => {
      dispatch({ type: 'changeset.viewMembership', viewId, subjectId, membership })
    },
    [],
  )

  const discardChange = useCallback((index: number) => {
    dispatch({ type: 'changeset.discarded', index })
  }, [])

  const clearChangeset = useCallback(() => {
    dispatch({ type: 'changeset.cleared' })
  }, [])

  // Undo/redo stay entirely in the browser: they move the staged set around,
  // never the workspace, which only `commit-changeset` touches.
  const undoChangeset = useCallback(() => {
    dispatch({ type: 'changeset.undone' })
  }, [])

  const redoChangeset = useCallback(() => {
    dispatch({ type: 'changeset.redone' })
  }, [])

  const commitChangeset = useCallback(() => {
    // An empty changeset has nothing to validate: the runtime would refuse it,
    // so the button never spends a round trip proving that. Empty means BOTH
    // lists - guarding on the model's alone made a changeset holding only a
    // staged view silently do nothing when the reviewer pressed Commit.
    const decision = commitDecision(stateRef.current)
    if (decision.kind === 'empty') return
    // A new view that has met a file another writer created holds the whole
    // batch back (#701): nothing else in it is written while it is staged, and
    // discarding that row frees the commit. The button is disabled for the same
    // reason; this is the same answer for any other way to ask.
    if (decision.kind === 'held') {
      dispatch({ type: 'apply.failed', diagnostics: decision.diagnostics })
      return
    }
    dispatch({ type: 'changeset.commit.sent' })
    send({ kind: 'commit-changeset' })
  }, [send])

  const saveLayout = useCallback(
    (payload: VisualLayoutSavePayload) => {
      send({ kind: 'save-layout', payload })
    },
    [send],
  )

  const end = useCallback(() => {
    dispatch({ type: 'end.requested' })
    send({ kind: 'end' })
  }, [send])

  return {
    state,
    connected,
    ask,
    choose,
    delegate,
    navigate,
    filter,
    clearFilter,
    showAllSubjects,
    setQuickFilterText,
    stageViewChange,
    dismissStagingNotice,
    stageViewMembership,
    stageChange,
    stageList,
    discardChange,
    clearChangeset,
    undoChangeset,
    redoChangeset,
    commitChangeset,
    saveLayout,
    end,
  }
}
