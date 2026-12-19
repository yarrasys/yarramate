import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  createArrangements,
  layoutPayload,
  settleLayoutSave,
  type BoxInfo,
} from '../src/visual-app/arrangements.js'
import {
  createVisualWorkspaceState,
  foldActionAfterAnswer,
  foldActionFromHost,
  foldActionOnSend,
  visualWorkspaceReducer,
  type VisualWorkspaceAction,
  type VisualWorkspaceState,
} from '../src/visual-app/workspace-state.js'

/**
 * A fold rides with the next layout save, in full, and is settled when that
 * save LANDS (#691). It used to be settled when the save was sent, so a refusal
 * let the other writer's folds replace the reviewer's. These drive the same
 * decisions the shell makes (the record, the reducer and the two functions the
 * shell calls on send and on an answer) through whole sequences. The shell
 * itself is checked by the source pins at the foot: this repo has no DOM
 * environment to mount it in.
 */

const PLAIN: BoxInfo = { members: () => [], isBox: () => false }
const ORDER = ['a', 'b']
const spots = { a: { x: 10, y: 10 }, b: { x: 20, y: 20 } }
const none = new Set<string>()
const OTHER_WRITERS: { folded: string[]; unfolded: string[] } = { folded: [], unfolded: [] }

const reduce = (state: VisualWorkspaceState, ...actions: readonly VisualWorkspaceAction[]) =>
  actions.reduce(visualWorkspaceReducer, state)

/** A reviewer with a view on screen, a drop recorded, and a fold made. */
const folded = () => {
  const record = createArrangements()
  record.placed('v', spots, null, {}, PLAIN)
  record.dropped('v', { a: { x: 11, y: 12 } }, none, PLAIN)
  let workspace = reduce(createVisualWorkspaceState(1400), { type: 'fold.toggled', id: 'box' })
  expect(workspace.foldsTouched).toBe(true)
  return {
    record,
    get workspace() {
      return workspace
    },
    set workspace(next: VisualWorkspaceState) {
      workspace = next
    },
  }
}

/** What the shell does when it sends a save: the payload and the send-time settle. */
const send = (s: ReturnType<typeof folded>) => {
  const settleAtSend = foldActionOnSend(s.record.answering(), 'v', 'v')
  const payload = layoutPayload(s.record, 'v', ORDER, {
    folded: [...s.workspace.folded],
    unfolded: [...s.workspace.unfolded],
  })
  if (settleAtSend !== null) s.workspace = reduce(s.workspace, settleAtSend)
  return payload
}

/** What the shell does when the host answers a save. */
const answer = (s: ReturnType<typeof folded>, ok: boolean) => {
  const settled = settleLayoutSave(s.record, { ok, projectionId: 'v' })
  const action = foldActionAfterAnswer(s.workspace, 'v', {
    ok,
    settled,
    laterSaveStillOut: settled !== undefined && s.record.flying().includes(settled.view),
  })
  if (action !== null) s.workspace = reduce(s.workspace, action)
}

/** The host's copy of the view arriving after an answer, as the canvas reports it. */
const hostCopy = (s: ReturnType<typeof folded>, folds = OTHER_WRITERS) => {
  const action = foldActionFromHost(s.workspace, 'v', 'v', folds)
  if (action !== null) s.workspace = reduce(s.workspace, action)
}

describe('a host that answers: folds are settled by the answer (#691)', () => {
  it('a refused save keeps the fold over the other writer, and the next save carries it', () => {
    const s = folded()
    s.record.declared()
    expect(send(s)?.folded).toEqual(['box'])
    // Sent is not landed: the fold is still the reviewer's latest word.
    expect(s.workspace.foldsTouched).toBe(true)
    answer(s, false)
    hostCopy(s)
    expect(s.workspace.folded).toEqual(['box'])
    expect(s.workspace.foldsTouched).toBe(true)
    expect(send(s)?.folded).toEqual(['box'])
    answer(s, true)
    expect(s.workspace.foldsTouched).toBe(false)
  })

  it('a landed save settles the fold, so the next host copy is the host\'s', () => {
    const s = folded()
    s.record.declared()
    send(s)
    answer(s, true)
    expect(s.workspace.foldsTouched).toBe(false)
    hostCopy(s, { folded: ['other'], unfolded: [] })
    expect(s.workspace.folded).toEqual(['other'])
  })

  it('a fold made between the send and the answer is not settled by it', () => {
    const s = folded()
    s.record.declared()
    send(s)
    s.workspace = reduce(s.workspace, { type: 'fold.toggled', id: 'second' })
    answer(s, true)
    expect(s.workspace.foldsTouched).toBe(true)
    hostCopy(s, { folded: ['box'], unfolded: [] })
    expect(s.workspace.folded).toEqual(['box', 'second'])
  })

  it('with two saves out, the answer to the first settles nothing and the last one does', () => {
    const s = folded()
    s.record.declared()
    send(s)
    send(s)
    answer(s, true)
    expect(s.workspace.foldsTouched).toBe(true)
    answer(s, false)
    expect(s.workspace.foldsTouched).toBe(true)
    send(s)
    answer(s, true)
    expect(s.workspace.foldsTouched).toBe(false)
  })

  it('an answer for a view that is not on screen settles nothing there', () => {
    const s = folded()
    s.record.declared()
    send(s)
    const settled = settleLayoutSave(s.record, { ok: true, projectionId: 'v' })
    expect(foldActionAfterAnswer(s.workspace, 'elsewhere', { ok: true, settled, laterSaveStillOut: false })).toBeNull()
  })

  it('an answer that settles no save (one let by) settles nothing', () => {
    const s = folded()
    expect(
      foldActionAfterAnswer(s.workspace, 'v', { ok: true, settled: undefined, laterSaveStillOut: false }),
    ).toBeNull()
  })

  it('a connection that drops leaves the fold unsettled for the next save', () => {
    const s = folded()
    s.record.declared()
    send(s)
    s.record.unanswered()
    expect(s.workspace.foldsTouched).toBe(true)
    s.record.declared()
    expect(send(s)?.folded).toEqual(['box'])
  })
})

describe('a host not known to answer keeps today\'s behaviour (#691)', () => {
  it('settles the fold when the save is sent, so the host\'s next copy is taken', () => {
    const s = folded()
    expect(s.record.answering()).toBe(false)
    expect(send(s)?.folded).toEqual(['box'])
    expect(s.workspace.foldsTouched).toBe(false)
    hostCopy(s, { folded: ['other'], unfolded: [] })
    expect(s.workspace.folded).toEqual(['other'])
  })

  it('the first answer from an unproven host does not settle anything late', () => {
    const s = folded()
    send(s)
    s.workspace = reduce(s.workspace, { type: 'fold.toggled', id: 'second' })
    answer(s, true)
    expect(s.workspace.foldsTouched).toBe(true)
    expect(s.record.answering()).toBe(true)
  })
})

describe('the shell settles folds through these two decisions only (#691)', () => {
  const APP = readFileSync(new URL('../src/visual-app/App.tsx', import.meta.url), 'utf8')

  it('does not settle the folds at the send, but through foldActionOnSend', () => {
    const at = APP.indexOf('onSaveLayout={(viewId) => {')
    expect(at).toBeGreaterThan(-1)
    const handler = APP.slice(at, APP.indexOf('onHostFolds={', at))
    expect(handler).toContain('foldActionOnSend(')
    expect(handler).toContain('arrangements.answering()')
    expect(handler).not.toContain('{ type: "fold.settled" }')
  })

  it('settles them when an answer arrives, through foldActionAfterAnswer, from the listener the session is given', () => {
    const at = APP.indexOf('} = useVisualSession(host, {')
    expect(at).toBeGreaterThan(-1)
    const listener = APP.slice(at, APP.indexOf('declared:', at))
    expect(listener).toContain('settleLayoutSave(arrangements, result)')
    expect(listener).toContain('foldActionAfterAnswer(')
    expect(listener).toContain('arrangements.flying().includes(')
  })
})
