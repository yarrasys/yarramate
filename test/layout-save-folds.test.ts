import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  createArrangements,
  layoutPayloadFor,
  settleLayoutSave,
  touchedFolds,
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
  // The same call the shell makes: the workspace says whether the folds are
  // the reviewer's own unsettled change.
  const payload = layoutPayloadFor(s.record, 'v', ORDER, s.workspace)
  if (settleAtSend !== null) s.workspace = reduce(s.workspace, settleAtSend)
  return payload
}

/** What the shell does after a fold change: the record keeps the latest word. */
const foldChanged = (s: ReturnType<typeof folded>) => {
  const touched = touchedFolds(s.workspace)
  if (touched !== null) s.record.foldsChanged('v', touched)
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

describe('a fold made with a save that a view switch flushes (#691)', () => {
  const OTHER_FOLDS = { folded: ['theirs'], unfolded: [] as string[] }
  /** Fold, send, switch to another view, the refusal and the other writer's copy arrive, come back. */
  const switchedAway = (how: 'refused' | 'dropped') => {
    const s = folded()
    s.record.declared()
    const sent = send(s)
    // The view on screen is now another one: its answer settles nothing here.
    s.workspace = reduce(s.workspace, { type: 'fold.set', mode: 'none' as never, folded: [], unfolded: [] })
    if (how === 'refused') {
      const settled = settleLayoutSave(s.record, { ok: false, projectionId: 'v' })
      expect(foldActionAfterAnswer(s.workspace, 'w', { ok: false, settled, laterSaveStillOut: false })).toBeNull()
    } else {
      s.record.unanswered()
    }
    s.record.hosted('v', { positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } }, routes: {}, folds: OTHER_FOLDS }, () => false)
    return { s, sent }
  }

  it('comes back as the reviewer left it, over the other writer\'s folds', () => {
    const { s } = switchedAway('refused')
    expect(s.record.foldsOf('v')).toEqual({ folded: ['box'], unfolded: [] })
    // What the shell applies on arrival, and what the canvas reports for the copy it took.
    const reported = s.record.foldsOf('v')!
    s.workspace = reduce(s.workspace, { type: 'fold.set', mode: s.workspace.foldMode, folded: [...reported.folded], unfolded: [...reported.unfolded] })
    expect(s.workspace.folded).toEqual(['box'])
  })

  it('and the next save carries them, which settles the hand-back', () => {
    const { s } = switchedAway('refused')
    const folds = s.record.foldsOf('v')!
    expect(s.record.save('v', ORDER, folds)?.folds?.folded).toEqual(['box'])
    // The save was sent with them; a later copy of another writer's is the host's again.
    s.record.hosted('v', { positions: { a: { x: 5, y: 5 }, b: { x: 6, y: 6 } }, routes: {}, folds: OTHER_FOLDS }, () => false)
    expect(s.record.foldsOf('v')).toEqual(OTHER_FOLDS)
  })

  it('a save that landed hands nothing back: the other writer\'s folds are the host\'s', () => {
    const s = folded()
    s.record.declared()
    send(s)
    settleLayoutSave(s.record, { ok: true, projectionId: 'v' })
    s.record.hosted('v', { positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } }, routes: {}, folds: OTHER_FOLDS }, () => false)
    expect(s.record.foldsOf('v')).toEqual(OTHER_FOLDS)
  })

  it('a save the connection lost is handed back the same way', () => {
    const { s } = switchedAway('dropped')
    expect(s.record.foldsOf('v')).toEqual({ folded: ['box'], unfolded: [] })
  })

  it('Discard empties the view\'s record, the handed-back folds included', () => {
    const { s } = switchedAway('refused')
    s.record.discard('v')
    s.record.hosted('v', { positions: { a: { x: 9, y: 9 }, b: { x: 8, y: 8 } }, routes: {}, folds: OTHER_FOLDS }, () => false)
    expect(s.record.foldsOf('v')).toEqual(OTHER_FOLDS)
  })

  it('a save the reviewer made with unsettled folds is what a refusal hands back', () => {
    const s = folded()
    s.record.declared()
    send(s)
    settleLayoutSave(s.record, { ok: false, projectionId: 'v' })
    s.record.hosted('v', { positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } }, routes: {}, folds: OTHER_FOLDS }, () => false)
    expect(s.record.foldsOf('v')).toEqual({ folded: ['box'], unfolded: [] })
  })

  it('a save with no folds in it hands none back', () => {
    const s = folded()
    s.record.declared()
    s.record.save('v', ORDER, null)
    settleLayoutSave(s.record, { ok: false, projectionId: 'v' })
    s.record.hosted('v', { positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } }, routes: {}, folds: OTHER_FOLDS }, () => false)
    expect(s.record.foldsOf('v')).toEqual(OTHER_FOLDS)
  })
})

/** A reviewer whose fold has landed, with another writer's fold now in the file. */
const settledThenTheirs = () => {
  const s = folded()
  s.record.declared()
  send(s)
  answer(s, true)
  hostCopy(s, { folded: ['theirs'], unfolded: [] })
  expect(s.workspace.folded).toEqual(['theirs'])
  expect(s.workspace.foldsTouched).toBe(false)
  return s
}
const THEIRS = { folded: ['theirs'], unfolded: [] as string[] }
const theirCopy = { positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } }, routes: {}, folds: THEIRS }
// The other writer has folded one more box since the reviewer last saw the file.
const THEIRS_LATER = { folded: ['theirs', 'more'], unfolded: [] as string[] }
const theirLaterCopy = { positions: { a: { x: 5, y: 5 }, b: { x: 6, y: 6 } }, routes: {}, folds: THEIRS_LATER }

describe('a refused save that carried no fold change keeps the other writer\'s fold (#700)', () => {
  it('on the same view: nothing is handed back, and the next save carries their fold', () => {
    const s = settledThenTheirs()
    // A drag with no fold touched.
    s.record.dropped('v', { a: { x: 30, y: 31 } }, none, PLAIN)
    expect(send(s)?.folded).toEqual(['theirs'])
    answer(s, false)
    s.record.hosted('v', theirLaterCopy, () => false)
    expect(s.record.foldsOf('v')).toEqual(THEIRS_LATER)
    hostCopy(s, THEIRS_LATER)
    expect(send(s)?.folded).toEqual(['theirs', 'more'])
  })

  it('flushed by a view switch, then back: their fold is what returns', () => {
    const s = settledThenTheirs()
    s.record.dropped('v', { a: { x: 30, y: 31 } }, none, PLAIN)
    send(s)
    s.workspace = reduce(s.workspace, { type: 'fold.set', mode: s.workspace.foldMode, folded: [], unfolded: [] })
    settleLayoutSave(s.record, { ok: false, projectionId: 'v' })
    s.record.hosted('v', theirLaterCopy, () => false)
    expect(s.record.foldsOf('v')).toEqual(THEIRS_LATER)
  })

  it('a lost connection hands none back either', () => {
    const s = settledThenTheirs()
    s.record.dropped('v', { a: { x: 30, y: 31 } }, none, PLAIN)
    send(s)
    s.record.unanswered()
    s.record.hosted('v', theirLaterCopy, () => false)
    expect(s.record.foldsOf('v')).toEqual(THEIRS_LATER)
  })

  it('a fold change AFTER an untouched save went out is not handed back by its refusal', () => {
    const s = settledThenTheirs()
    s.record.dropped('v', { a: { x: 30, y: 31 } }, none, PLAIN)
    send(s)
    s.workspace = reduce(s.workspace, { type: 'fold.toggled', id: 'later' })
    foldChanged(s)
    answer(s, false)
    s.record.hosted('v', theirLaterCopy, () => false)
    expect(s.record.foldsOf('v')).toEqual(THEIRS_LATER)
  })
})

describe('a fold change after the hand-back is the latest word (#700)', () => {
  /** The S3 setup: fold, send, switch away, refused, the other writer's copy, back with the fold applied. */
  const handedBack = () => {
    const s = folded()
    s.record.declared()
    send(s)
    s.workspace = reduce(s.workspace, { type: 'fold.set', mode: s.workspace.foldMode, folded: [], unfolded: [] })
    settleLayoutSave(s.record, { ok: false, projectionId: 'v' })
    s.record.hosted('v', theirCopy, () => false)
    const reported = s.record.foldsOf('v')!
    s.workspace = reduce(s.workspace, { type: 'fold.set', mode: s.workspace.foldMode, folded: [...reported.folded], unfolded: [...reported.unfolded] })
    expect(s.workspace.folded).toEqual(['box'])
    return s
  }

  // The return re-reads the file, and the other writer has moved on since.
  const movedOn = { positions: { a: { x: 3, y: 3 }, b: { x: 4, y: 4 } }, routes: {}, folds: THEIRS }

  it('unfolding it, then the host copy again (a return re-reads the file): the folds are the unfold', () => {
    const s = handedBack()
    s.workspace = reduce(s.workspace, { type: 'fold.toggled', id: 'box' })
    foldChanged(s)
    s.record.hosted('v', movedOn, () => false)
    expect(s.record.foldsOf('v')).toEqual({ folded: [], unfolded: ['box'] })
    // And the next save carries that, not the handed-back fold.
    expect(send(s)?.folded).toEqual([])
  })

  it('a return with no new copy to take shows the unfold too', () => {
    const s = handedBack()
    s.workspace = reduce(s.workspace, { type: 'fold.toggled', id: 'box' })
    foldChanged(s)
    expect(s.record.hosted('v', theirCopy, () => false)).toBe(false)
    expect(s.record.foldsOf('v')).toEqual({ folded: [], unfolded: ['box'] })
  })

  it('folding another box as well keeps both: the latest word is everything the reviewer has now', () => {
    const s = handedBack()
    s.workspace = reduce(s.workspace, { type: 'fold.toggled', id: 'second' })
    foldChanged(s)
    s.record.hosted('v', movedOn, () => false)
    expect(s.record.foldsOf('v')?.folded).toEqual(['box', 'second'])
  })

  it('a fold change with nothing handed back and nothing in flight leaves the record as it was', () => {
    const s = settledThenTheirs()
    s.workspace = reduce(s.workspace, { type: 'fold.toggled', id: 'later' })
    foldChanged(s)
    s.record.hosted('v', theirCopy, () => false)
    expect(s.record.foldsOf('v')).toEqual(THEIRS)
  })

  it('a fold change while the save that carried the folds is out: its refusal hands back the newer folds', () => {
    const s = folded()
    s.record.declared()
    send(s)
    s.workspace = reduce(s.workspace, { type: 'fold.toggled', id: 'second' })
    foldChanged(s)
    answer(s, false)
    s.record.hosted('v', theirCopy, () => false)
    expect(s.record.foldsOf('v')?.folded).toEqual(['box', 'second'])
  })

  it('an unfold while that save is out is the word the refusal hands back, not the older fold', () => {
    const s = folded()
    s.record.declared()
    send(s)
    s.workspace = reduce(s.workspace, { type: 'fold.toggled', id: 'box' })
    foldChanged(s)
    answer(s, false)
    s.record.hosted('v', theirCopy, () => false)
    expect(s.record.foldsOf('v')).toEqual({ folded: [], unfolded: ['box'] })
  })
})

describe('what the shell tells the record about folds (#700)', () => {
  it('only folds the reviewer changed and has not had settled are their latest word', () => {
    expect(touchedFolds({ folded: ['x'], unfolded: [], foldsTouched: false })).toBeNull()
    expect(touchedFolds({ folded: ['x'], unfolded: ['y'], foldsTouched: true })).toEqual({ folded: ['x'], unfolded: ['y'] })
  })

  it('a save carries them in full either way, and says only whether they are unsettled', () => {
    const touched = folded()
    expect(send(touched)).toMatchObject({ folded: ['box'], unfolded: [] })
    const untouched = settledThenTheirs()
    untouched.record.dropped('v', { a: { x: 30, y: 31 } }, none, PLAIN)
    expect(send(untouched)).toMatchObject({ folded: ['theirs'], unfolded: [] })
  })
})

describe('what was handed back survives a send that goes nowhere (#700)', () => {
  it('restore puts back the folds handed back, and the folds a save in the queue would hand back', () => {
    const s = folded()
    s.record.declared()
    send(s)
    settleLayoutSave(s.record, { ok: false, projectionId: 'v' })
    const taken = s.record.snapshot('v')
    // A send that changes the record and then goes nowhere.
    s.record.save('v', ORDER, { folded: ['other'], unfolded: [] })
    s.record.restore('v', taken)
    s.record.hosted('v', theirCopy, () => false)
    expect(s.record.foldsOf('v')).toEqual({ folded: ['box'], unfolded: [] })
    // A save still out, snapshotted, and the connection dropping before it is restored.
    const t = folded()
    t.record.declared()
    send(t)
    const queued = t.record.snapshot('v')
    t.record.unanswered()
    t.record.restore('v', queued)
    settleLayoutSave(t.record, { ok: false, projectionId: 'v' })
    t.record.hosted('v', theirCopy, () => false)
    expect(t.record.foldsOf('v')).toEqual({ folded: ['box'], unfolded: [] })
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

  it('builds the save from the workspace, which says whether the folds are unsettled (#700)', () => {
    const at = APP.indexOf('onSaveLayout={(viewId) => {')
    const handler = APP.slice(at, APP.indexOf('onHostFolds={', at))
    expect(handler).toContain('layoutPayloadFor(')
    expect(handler).toMatch(/layoutPayloadFor\(\s*arrangements,\s*viewId,[\s\S]*?\bworkspace,\s*\)/)
  })

  it('tells the record when the reviewer changes folds, from the folds only, never from the view (#700)', () => {
    const at = APP.indexOf('arrangements.foldsChanged(')
    expect(at).toBeGreaterThan(-1)
    const effect = APP.slice(APP.lastIndexOf('useEffect(', at), APP.indexOf(']);', at) + 3)
    expect(effect).toContain('touchedFolds(workspace)')
    expect(effect).toContain('[workspace.folded, workspace.unfolded, workspace.foldsTouched, arrangements]')
  })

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

  // The answer's verdict is what keeps a refusal from settling the fold: with
  // `ok: true` here a refused save settles it and the other writer's folds win.
  it('tells foldActionAfterAnswer whether the save landed, not that it did', () => {
    const at = APP.indexOf('} = useVisualSession(host, {')
    const listener = APP.slice(at, APP.indexOf('declared:', at))
    expect(listener).toContain('ok: result.ok,')
    expect(listener).not.toMatch(/ok: true/)
  })
})
