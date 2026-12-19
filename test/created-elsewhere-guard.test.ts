import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { VisualViewOperation } from '../src/adapters/visual/protocol-contract.js'
import type { VisualRenderedModel } from '../src/adapters/visual/wire.js'
import { ChangesetTray } from '../src/visual-app/changeset-tray.js'
import { stageConceptListChange } from '../src/visual-app/subject-form.js'
import {
  commitDecision,
  createdElsewhereDiagnostics,
  initialVisualAppState,
  viewsCreatedElsewhere,
  visualAppReducer,
  type VisualAppAction,
  type VisualAppState,
} from '../src/visual-app/state.js'

/**
 * A view staged as NEW has no pin, because the model did not list its path
 * (#692). When a later model frame lists the path, someone else created that
 * file, and the editor holds the whole batch back (#701). Every test here runs
 * the real reducer and renders the real tray; the commit itself is a button the
 * tray disables and a callback the session client guards, pinned at the source.
 */

const PATH = '.yarramate/projections/fresh.yaml'
const MODEL_FILE = 'architecture/main.yaml'

const model = (
  projectionDigests: Readonly<Record<string, string>>,
  sourceDigests: Readonly<Record<string, string>> = { [MODEL_FILE]: 'm1' },
): VisualRenderedModel => ({
  authority: 'canonical',
  initialView: '',
  graph: { nodes: [], edges: [] },
  documents: [],
  vocabulary: { conceptKinds: [], relationshipKinds: [] },
  layouts: {},
  sourceDigests,
  projectionDigests,
})

const write = (path = PATH): VisualViewOperation => ({
  op: 'write-view',
  path,
  projection: {
    format: 'yarramate/projection/v1',
    id: 'fresh',
    title: 'Fresh',
    query: {},
  } as never,
})

const run = (start: VisualAppState, ...actions: readonly VisualAppAction[]): VisualAppState =>
  actions.reduce(visualAppReducer, start)

const withModel = (digests: Readonly<Record<string, string>>): VisualAppState =>
  run(initialVisualAppState, {
    type: 'model.received',
    model: model(digests),
    views: [],
  })

const listed = (digests: Readonly<Record<string, string>>): VisualAppAction => ({
  type: 'model.received',
  model: model(digests),
  views: [],
})

const render = (state: VisualAppState): string =>
  renderToStaticMarkup(
    createElement(ChangesetTray, {
      state,
      onDiscardChange: () => {},
      onClearChangeset: () => {},
      onUndoChangeset: () => {},
      onRedoChangeset: () => {},
      onCommitChangeset: () => {},
    }),
  )

const commitTag = (html: string): string => {
  const match = /<button[^>]*class="changeset-commit"[^>]*>/.exec(html)
  if (match === null) throw new Error('no commit button in: ' + html)
  return match[0]
}

describe('a staged new view that has met a file (#701)', () => {
  it('is not flagged while the model does not list its path', () => {
    const staged = run(withModel({}), { type: 'changeset.viewStaged', operation: write() })
    expect(staged.pendingChangeset.sourceDigests[PATH]).toBeUndefined()
    expect(viewsCreatedElsewhere(staged.pendingChangeset, staged.model)).toEqual([])
    expect(commitTag(render(staged))).not.toContain('disabled')
  })

  it('C1: is flagged once a model frame lists the path, and the whole commit is held back', () => {
    const staged = run(
      withModel({}),
      { type: 'changeset.viewStaged', operation: write() },
      listed({ [PATH]: 'theirs' }),
    )
    expect(viewsCreatedElsewhere(staged.pendingChangeset, staged.model)).toEqual([PATH])
    const html = render(staged)
    expect(commitTag(html)).toContain('disabled=""')
    expect(html).toContain(`${PATH} was created elsewhere after this view was staged`)
    expect(html).toContain('changeset-row conflicted')
  })

  it('holds back a model edit staged beside it: nothing else is written while it is staged', () => {
    const staged = run(
      withModel({}),
      {
        type: 'changeset.staged',
        operation: {
          op: 'update-concept',
          document: MODEL_FILE,
          concept: { id: 'checkout', name: 'Checkout' },
        },
      },
      { type: 'changeset.viewStaged', operation: write() },
      listed({ [PATH]: 'theirs' }),
    )
    expect(staged.pendingChangeset.operations).toHaveLength(1)
    expect(commitTag(render(staged))).toContain('disabled=""')
  })

  it('C2: a refusal that listed the file flags the row, and the second Commit never leaves the browser', () => {
    // The host refused, answered, and sent the model that lists the file.
    const staged = run(
      withModel({}),
      { type: 'changeset.viewStaged', operation: write() },
      { type: 'changeset.commit.sent' },
      {
        type: 'apply.failed',
        diagnostics: createdElsewhereDiagnostics([PATH]),
      },
      listed({ [PATH]: '1' }),
    )
    expect(viewsCreatedElsewhere(staged.pendingChangeset, staged.model)).toEqual([PATH])
    expect(commitTag(render(staged))).toContain('disabled=""')
  })

  it('discarding the row frees the commit, and the same view staged again pins the file it was shown', () => {
    const flagged = run(
      withModel({}),
      { type: 'changeset.viewStaged', operation: write() },
      listed({ [PATH]: 'theirs' }),
    )
    const discarded = run(flagged, { type: 'changeset.discarded', index: 0 })
    expect(viewsCreatedElsewhere(discarded.pendingChangeset, discarded.model)).toEqual([])
    const restaged = run(discarded, { type: 'changeset.viewStaged', operation: write() })
    expect(restaged.pendingChangeset.sourceDigests[PATH]).toBe('theirs')
    expect(viewsCreatedElsewhere(restaged.pendingChangeset, restaged.model)).toEqual([])
    expect(commitTag(render(restaged))).not.toContain('disabled')
  })

  it('nothing staged, discarded or undone beside it lifts the hold: the view is never pinned to the file it has not seen', () => {
    const flagged = run(
      withModel({}),
      { type: 'changeset.viewStaged', operation: write() },
      listed({ [PATH]: 'theirs' }),
    )
    const edit = {
      type: 'changeset.staged',
      operation: { op: 'update-concept', document: MODEL_FILE, concept: { id: 'checkout', name: 'Checkout' } },
    } as const
    const beside = run(flagged, edit)
    expect(beside.pendingChangeset.sourceDigests[PATH]).toBeUndefined()
    expect(viewsCreatedElsewhere(beside.pendingChangeset, beside.model)).toEqual([PATH])
    // Discarding the other row, and undoing and redoing it, change nothing about the view.
    const withoutIt = run(beside, { type: 'changeset.discarded', index: 0 })
    expect(viewsCreatedElsewhere(withoutIt.pendingChangeset, withoutIt.model)).toEqual([PATH])
    const undone = run(beside, { type: 'changeset.undone' })
    expect(viewsCreatedElsewhere(undone.pendingChangeset, undone.model)).toEqual([PATH])
    const redone = run(undone, { type: 'changeset.redone' })
    expect(viewsCreatedElsewhere(redone.pendingChangeset, redone.model)).toEqual([PATH])
    // Saving the same view again before discarding it does not pin it either.
    const resaved = run(beside, { type: 'changeset.viewStaged', operation: write() })
    expect(viewsCreatedElsewhere(resaved.pendingChangeset, resaved.model)).toEqual([PATH])
  })

  it('discarding it leaves the rest of the batch committable', () => {
    const flagged = run(
      withModel({}),
      {
        type: 'changeset.staged',
        operation: { op: 'update-concept', document: MODEL_FILE, concept: { id: 'checkout', name: 'Checkout' } },
      },
      { type: 'changeset.viewStaged', operation: write() },
      listed({ [PATH]: 'theirs' }),
    )
    const freed = run(flagged, { type: 'changeset.discarded', index: 1 })
    expect(freed.pendingChangeset.operations).toHaveLength(1)
    expect(freed.pendingChangeset.viewOperations).toEqual([])
    expect(commitTag(render(freed))).not.toContain('disabled')
  })

  it('is not flagged: a view staged against a listed path (pinned), a delete, a path nobody listed, no model', () => {
    const pinned = run(withModel({ [PATH]: '1' }), { type: 'changeset.viewStaged', operation: write() })
    expect(pinned.pendingChangeset.sourceDigests[PATH]).toBe('1')
    expect(viewsCreatedElsewhere(pinned.pendingChangeset, pinned.model)).toEqual([])
    const deleted = run(
      withModel({}),
      { type: 'changeset.viewStaged', operation: { op: 'delete-view', path: PATH } },
      listed({ [PATH]: 'theirs' }),
    )
    expect(viewsCreatedElsewhere(deleted.pendingChangeset, deleted.model)).toEqual([])
    const elsewhere = run(
      withModel({}),
      { type: 'changeset.viewStaged', operation: write('.yarramate/projections/other.yaml') },
      listed({ [PATH]: 'theirs' }),
    )
    expect(viewsCreatedElsewhere(elsewhere.pendingChangeset, elsewhere.model)).toEqual([])
    expect(viewsCreatedElsewhere(pinned.pendingChangeset, null)).toEqual([])
  })

  it('a save staged over a delete of the same path in one changeset keeps its pin and is not trapped', () => {
    const staged = run(
      withModel({ [PATH]: '1' }),
      { type: 'changeset.viewStaged', operation: { op: 'delete-view', path: PATH } },
      { type: 'changeset.viewStaged', operation: write() },
    )
    expect(staged.pendingChangeset.viewOperations).toHaveLength(1)
    expect(staged.pendingChangeset.sourceDigests[PATH]).toBe('1')
    expect(viewsCreatedElsewhere(staged.pendingChangeset, staged.model)).toEqual([])
  })

  it('a rename (write at the new path, delete of the old) is only flagged if the new path was taken', () => {
    const renamed = run(
      withModel({ '.yarramate/projections/old.yaml': '1' }),
      { type: 'changeset.viewStaged', operation: write() },
      { type: 'changeset.viewStaged', operation: { op: 'delete-view', path: '.yarramate/projections/old.yaml' } },
    )
    expect(viewsCreatedElsewhere(renamed.pendingChangeset, renamed.model)).toEqual([])
    const taken = run(renamed, listed({ [PATH]: 'theirs', '.yarramate/projections/old.yaml': '1' }))
    expect(viewsCreatedElsewhere(taken.pendingChangeset, taken.model)).toEqual([PATH])
  })
})

describe('a view this session has just written is not another writer\'s (#701)', () => {
  it('staged in the gap between the commit landing and the model frame that lists it, it is pinned to that file', () => {
    const landed = run(
      withModel({}),
      { type: 'changeset.viewStaged', operation: write() },
      { type: 'changeset.commit.sent' },
      { type: 'changeset.committed', documents: [PATH] },
    )
    expect(landed.pendingChangeset.viewOperations).toEqual([])
    // The reviewer edits the view again before the model frame arrives.
    const again = run(landed, { type: 'changeset.viewStaged', operation: write() })
    expect(again.pendingChangeset.sourceDigests[PATH]).toBeUndefined()
    const arrived = run(again, listed({ [PATH]: 'ours' }))
    expect(arrived.pendingChangeset.sourceDigests[PATH]).toBe('ours')
    expect(viewsCreatedElsewhere(arrived.pendingChangeset, arrived.model)).toEqual([])
    expect(commitTag(render(arrived))).not.toContain('disabled')
    expect(arrived.landedViews).toEqual([])
  })

  it('the same sequence from a file this session did not write is flagged', () => {
    const landed = run(
      withModel({}),
      { type: 'changeset.viewStaged', operation: write('.yarramate/projections/other.yaml') },
      { type: 'changeset.commit.sent' },
      { type: 'changeset.committed', documents: ['.yarramate/projections/other.yaml'] },
    )
    const again = run(landed, { type: 'changeset.viewStaged', operation: write() }, listed({ [PATH]: 'theirs' }))
    expect(viewsCreatedElsewhere(again.pendingChangeset, again.model)).toEqual([PATH])
  })

  it('what landed is forgotten at the next model frame: a later arrival of the path is not ours', () => {
    const landed = run(withModel({}), { type: 'changeset.committed', documents: [PATH] }, listed({}))
    expect(landed.landedViews).toEqual([])
    const later = run(
      landed,
      { type: 'changeset.viewStaged', operation: write() },
      listed({ [PATH]: 'theirs' }),
    )
    expect(viewsCreatedElsewhere(later.pendingChangeset, later.model)).toEqual([PATH])
  })
})

describe('the editor says so in the host\'s words, and sends nothing', () => {
  it('the diagnostic is YMVS312, names the path, and says nothing was sent', () => {
    const [diagnostic] = createdElsewhereDiagnostics([PATH])
    expect(diagnostic).toMatchObject({ severity: 'error', code: 'YMVS312' })
    expect(diagnostic!.message).toBe(
      `View "${PATH}" was created elsewhere after this view was staged. Nothing was sent. Discard the staged change, then make it again if you still want it.`,
    )
  })

  it('Commit decides: nothing for an empty changeset, held while a view has met a file, send otherwise', () => {
    expect(commitDecision(withModel({}))).toEqual({ kind: 'empty' })
    const staged = run(withModel({}), { type: 'changeset.viewStaged', operation: write() })
    expect(commitDecision(staged)).toEqual({ kind: 'send' })
    const flagged = run(staged, listed({ [PATH]: 'theirs' }))
    expect(commitDecision(flagged)).toEqual({
      kind: 'held',
      diagnostics: createdElsewhereDiagnostics([PATH]),
    })
    // A model edit beside it is held back with it, and freed with it.
    const mixed = run(flagged, {
      type: 'changeset.staged',
      operation: { op: 'update-concept', document: MODEL_FILE, concept: { id: 'checkout', name: 'Checkout' } },
    })
    expect(commitDecision(mixed).kind).toBe('held')
    expect(commitDecision(run(mixed, { type: 'changeset.discarded', index: 1 })).kind).toBe('send')
    // A staged view alone is not empty (the model's list alone used to decide).
    expect(commitDecision(staged).kind).not.toBe('empty')
  })

  it('the session client sends only on a send decision: a held one shows its diagnostics and returns first', () => {
    // Not run: the hook has no DOM here. The source is pinned to the shape.
    const source = readFileSync(new URL('../src/visual-app/session-client.tsx', import.meta.url), 'utf8')
    const decided = source.indexOf('const decision = commitDecision(stateRef.current)')
    const empty = source.indexOf("if (decision.kind === 'empty') return", decided)
    const held = source.indexOf("if (decision.kind === 'held') {", empty)
    const refused = source.indexOf("dispatch({ type: 'apply.failed', diagnostics: decision.diagnostics })", held)
    const returned = source.indexOf('return', refused)
    const sent = source.indexOf("dispatch({ type: 'changeset.commit.sent' })", returned)
    expect([decided, empty, held, refused, returned, sent].every((at) => at > -1)).toBe(true)
    expect(sent).toBeGreaterThan(returned)
    expect(source.slice(returned, sent)).toContain('}')
  })
})

describe('a list edit beside a view that met a file (#697, #698 with #701)', () => {
  // A rewritten list is two operations and ONE tray row, so the flagged view is
  // row 1 while it is operation index 2: the tray, Discard and the hold all have
  // to count rows, not operations.
  const LIST = stageConceptListChange(MODEL_FILE, 'checkout', 'aka', ['a', 'b', 'c'], ['b', 'd'])
  const flagged = (): VisualAppState =>
    run(
      withModel({}),
      {
        type: 'changeset.listStaged',
        scope: { document: MODEL_FILE, kind: 'concept', id: 'checkout', field: 'aka' },
        operations: LIST,
      },
      { type: 'changeset.viewStaged', operation: write() },
      listed({ [PATH]: 'theirs' }),
    )
  const rows = (html: string): string[] => html.match(/<li class="changeset-row[^"]*">/g) ?? []

  it('the list edit is two operations and one row, and the view row is the one flagged', () => {
    const state = flagged()
    expect(state.pendingChangeset.operations).toEqual(LIST)
    expect(LIST).toHaveLength(2)
    const html = render(state)
    expect(rows(html)).toEqual(['<li class="changeset-row">', '<li class="changeset-row conflicted">'])
    expect(html).toContain(`${PATH} was created elsewhere after this view was staged`)
    expect(commitTag(html)).toContain('disabled=""')
    expect(commitDecision(state).kind).toBe('held')
  })

  it('discarding the view row (index 1) frees the commit and the list edit goes out whole', () => {
    const freed = run(flagged(), { type: 'changeset.discarded', index: 1 })
    expect(freed.pendingChangeset.operations).toEqual(LIST)
    expect(freed.pendingChangeset.viewOperations).toEqual([])
    expect(rows(render(freed))).toEqual(['<li class="changeset-row">'])
    expect(commitTag(render(freed))).not.toContain('disabled')
    expect(commitDecision(freed).kind).toBe('send')
  })

  it('discarding the list row (index 0) takes both halves and leaves the view still holding the commit', () => {
    const left = run(flagged(), { type: 'changeset.discarded', index: 0 })
    expect(left.pendingChangeset.operations).toEqual([])
    expect(left.pendingChangeset.viewOperations).toHaveLength(1)
    expect(rows(render(left))).toEqual(['<li class="changeset-row conflicted">'])
    expect(commitTag(render(left))).toContain('disabled=""')
  })

  it('undoing the discard of the view brings the held state back with the list edit whole', () => {
    const back = run(flagged(), { type: 'changeset.discarded', index: 1 }, { type: 'changeset.undone' } as never)
    expect(back.pendingChangeset.operations).toEqual(LIST)
    expect(viewsCreatedElsewhere(back.pendingChangeset, back.model)).toEqual([PATH])
  })

  it('staging another list edit beside the flagged view does not lift the hold or pin the view', () => {
    const more = run(flagged(), {
      type: 'changeset.listStaged',
      scope: { document: MODEL_FILE, kind: 'concept', id: 'checkout', field: 'references' },
      operations: stageConceptListChange(MODEL_FILE, 'checkout', 'references', [{ id: 'r1', ref: 'x' }], []),
    })
    expect(more.pendingChangeset.sourceDigests[PATH]).toBeUndefined()
    expect(viewsCreatedElsewhere(more.pendingChangeset, more.model)).toEqual([PATH])
    expect(commitTag(render(more))).toContain('disabled=""')
  })

  it('the tray indexes the view row by rows, not by operations (source pin)', () => {
    const source = readFileSync(new URL('../src/visual-app/changeset-tray.tsx', import.meta.url), 'utf8')
    expect(source).not.toMatch(/index\s*-\s*state\.pendingChangeset\.operations\.length/)
    expect(source).not.toMatch(/index\s*>=\s*state\.pendingChangeset\.operations\.length/)
  })
})
