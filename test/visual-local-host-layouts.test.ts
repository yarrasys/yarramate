import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { createLocalHost } from '../src/host/local-host.js'
import type {
  PendingWrite,
  SourceStore,
  StoredSource,
  WriteOutcome,
} from '../src/source-store.js'
import type { ResolvedWorkspace } from '../src/workspace.js'
import type { VisualServerFrame } from '../src/adapters/visual/wire.js'
import type { VisualBrowserInput } from '../src/adapters/visual/protocol-contract.js'

/**
 * The local host and the layout files it shares with other writers (#665).
 * `refresh()` reads them again with the views; a save names the revision the
 * host LAST read or wrote, so another writer's arrangement is never replaced
 * without the reviewer being shown it; a view deleted through the editor takes
 * its layout file with it.
 */

const MAIN = `format: yarramate/v1
id: main
profile: yarramate/core@0.1
concepts:
  - id: checkout
    kind: applicationComponent
    name: Checkout
  - id: ledger
    kind: applicationComponent
    name: Ledger
  - id: teller
    kind: businessActor
    name: Teller
relationships:
  - id: checkout-serves-teller
    kind: serving
    from: checkout
    to: teller
`
const proj = (id: string, title: string, kinds: string): string =>
  `format: yarramate/projection/v1\nid: ${id}\nversion: "1.0"\nquery:\n  kinds: [${kinds}]\npresentation:\n  title: ${title}\n`
const APPS = proj('apps', 'Applications', 'yarramate/core@0.1#applicationComponent')
const ACTORS = proj('actors', 'Actors', 'yarramate/core@0.1#businessActor')
const SIDECAR = (id: string): string => `.yarramate/visual-layout/${id}.yaml`
const sidecar = (id: string, positions: Record<string, { x: number; y: number }>): string =>
  [
    'format: yarramate/visual-layout/v1',
    `projectionId: ${id}`,
    'positions:',
    ...Object.entries(positions).map(([box, { x, y }]) => `  ${box}: { x: ${x}, y: ${y} }`),
    '',
  ].join('\n')

const FILES: Readonly<Record<string, string>> = {
  'architecture/main.yaml': MAIN,
  'projections/apps.yaml': APPS,
  'projections/actors.yaml': ACTORS,
}
const WORKSPACE: ResolvedWorkspace = {
  id: 'embedded',
  documents: ['architecture/main.yaml'],
  profiles: [],
  projections: ['projections/apps.yaml', 'projections/actors.yaml'],
  adapterMappings: [],
  patterns: [],
  evidence: [],
  contracts: [],
}

/** A store over a Map whose revisions are counters, and which keeps every batch it was asked. */
const memoryStore = (files: Readonly<Record<string, string>>) => {
  const held = new Map(Object.entries(files))
  const revisions = new Map<string, string>([...held.keys()].map((path) => [path, '1']))
  const batches: PendingWrite[][] = []
  const store: SourceStore = {
    list: () => [...held.keys()],
    read: (path: string): StoredSource | undefined => {
      const source = held.get(path)
      return source === undefined ? undefined : { source, revision: revisions.get(path) ?? '1' }
    },
    writeAll: (writes): WriteOutcome => {
      batches.push([...writes])
      for (const write of writes) {
        const current = held.has(write.path) ? (revisions.get(write.path) ?? '1') : null
        if (current !== write.expected) {
          return { ok: false, conflicts: [{ path: write.path, reason: 'changed' }] }
        }
      }
      const landed = new Map<string, string>()
      for (const write of writes) {
        if (write.source === null) {
          held.delete(write.path)
          revisions.delete(write.path)
          continue
        }
        const next = String(Number(revisions.get(write.path) ?? '0') + 1)
        held.set(write.path, write.source)
        revisions.set(write.path, next)
        landed.set(write.path, next)
      }
      return { ok: true, revisions: landed }
    },
  }
  /** Another writer: unconditional, as a person with an editor or a git checkout is. */
  const elsewhere = (path: string, source: string | null): void => {
    if (source === null) {
      held.delete(path)
      revisions.delete(path)
      return
    }
    held.set(path, source)
    revisions.set(path, String(Number(revisions.get(path) ?? '0') + 1))
  }
  return { store, held, batches, elsewhere }
}

const input = (type: VisualBrowserInput['type'], payload: unknown): VisualBrowserInput =>
  ({ type, lastAcknowledgedSequence: 0, payload }) as VisualBrowserInput

const start = (
  files: Readonly<Record<string, string>> = FILES,
  resolveWorkspace?: () => ResolvedWorkspace,
) => {
  const backing = memoryStore(files)
  const host = createLocalHost({
    store: backing.store,
    workspace: WORKSPACE,
    ...(resolveWorkspace === undefined ? {} : { resolveWorkspace }),
  })
  const frames: VisualServerFrame[] = []
  host.open({
    frame: (frame) => frames.push(frame),
    connected: () => {},
    lost: () => {},
    session: () => ({ lastSequence: 0, closed: false }),
  })
  const save = (id: string, positions: Record<string, { x: number; y: number }>) => {
    const before = frames.length
    host.send(input('layout.save', { projectionId: id, positions }))
    return frames.slice(before)
  }
  const models = () => frames.filter((f) => f.kind === 'model')
  const lastModel = () => {
    const frame = models().at(-1)
    if (frame?.kind !== 'model') throw new Error('no model frame')
    return frame.model
  }
  return { ...backing, host, frames, save, models, lastModel }
}

const result = (frames: readonly VisualServerFrame[]) => {
  const frame = frames.find((f) => f.kind === 'layout-save-result')
  if (frame?.kind !== 'layout-save-result') throw new Error('no layout-save-result')
  return frame.result
}
const A = { checkout: { x: 10, y: 20 }, ledger: { x: 30, y: 40 } }
const B = { checkout: { x: 111, y: 222 }, ledger: { x: 333, y: 444 } }
const C = { checkout: { x: 5, y: 6 }, ledger: { x: 7, y: 8 } }
const CHANGED = (id: string) =>
  `The layout of "${id}" was changed elsewhere. The other arrangement is shown, with its folds. The boxes you moved stay where you put them and are not saved yet; the next change saves them.`
const REMOVED = (id: string) =>
  `The saved layout of "${id}" was removed elsewhere. Your last changes are not saved yet; the next change saves them.`
const UNREADABLE = (id: string) =>
  `The saved layout of "${id}" was replaced elsewhere by a file with no arrangement in it. Your last changes are not saved yet; the next change saves them.`

describe('a save names the revision it last read (#665)', () => {
  it('the first save of a view with no file is create-only', () => {
    const { save, batches } = start()
    expect(result(save('apps', A)).ok).toBe(true)
    expect(batches.at(-1)?.[0]).toMatchObject({ path: SIDECAR('apps'), expected: null })
  })

  it('two saves in a row never conflict, and the second names what the first wrote', () => {
    const { save, batches, held } = start()
    expect(result(save('apps', A)).ok).toBe(true)
    expect(result(save('apps', B)).ok).toBe(true)
    expect(result(save('apps', C)).ok).toBe(true)
    expect(batches.at(-2)?.[0]?.expected).toBe('1')
    expect(batches.at(-1)?.[0]?.expected).toBe('2')
    expect(parse(held.get(SIDECAR('apps')) ?? '')).toMatchObject({ positions: C })
  })

  it('a file present at creation is named by the revision read then', () => {
    const { save, batches } = start({ ...FILES, [SIDECAR('apps')]: sidecar('apps', A) })
    expect(result(save('apps', B)).ok).toBe(true)
    expect(batches.at(-1)?.[0]).toMatchObject({ path: SIDECAR('apps'), expected: '1' })
  })

  it('another writer moving the file with no refresh refuses the save once, writes nothing, and says so', () => {
    const { save, held, elsewhere, batches } = start({ ...FILES, [SIDECAR('apps')]: sidecar('apps', A) })
    elsewhere(SIDECAR('apps'), sidecar('apps', B))
    const answered = save('apps', C)
    expect(result(answered)).toEqual({ ok: false, message: CHANGED('apps'), projectionId: 'apps' })
    expect(parse(held.get(SIDECAR('apps')) ?? '')).toMatchObject({ positions: B })
    // The refused save is not tried again.
    expect(batches.filter((batch) => batch[0]?.path === SIDECAR('apps'))).toHaveLength(1)
  })

  it('then re-reads that one file and delivers it, so the reviewer sees it and the next save lands', () => {
    const { save, elsewhere, lastModel, held, frames } = start({
      ...FILES,
      [SIDECAR('apps')]: sidecar('apps', A),
    })
    elsewhere(SIDECAR('apps'), sidecar('apps', B))
    const answered = save('apps', C)
    // The result first, then the model frame carrying the other writer's arrangement.
    expect(answered.map((frame) => frame.kind)).toEqual(['layout-save-result', 'model'])
    expect(lastModel().layouts.apps).toEqual(B)
    expect(frames.at(-1)?.kind).toBe('model')
    expect(result(save('apps', C)).ok).toBe(true)
    expect(parse(held.get(SIDECAR('apps')) ?? '')).toMatchObject({ positions: C })
  })

  it('the re-read touches that one view only', () => {
    const { save, elsewhere, lastModel } = start({
      ...FILES,
      [SIDECAR('apps')]: sidecar('apps', A),
      [SIDECAR('actors')]: sidecar('actors', { teller: { x: 1, y: 1 } }),
    })
    elsewhere(SIDECAR('apps'), sidecar('apps', B))
    elsewhere(SIDECAR('actors'), sidecar('actors', { teller: { x: 99, y: 99 } }))
    save('apps', C)
    expect(lastModel().layouts.apps).toEqual(B)
    // The other writer's change to actors is not news until something reads it.
    expect(lastModel().layouts.actors).toEqual({ teller: { x: 1, y: 1 } })
  })

  it('a file another writer deleted: refused once, the held copy goes, the next save creates it', () => {
    const { save, elsewhere, lastModel, held, batches } = start({
      ...FILES,
      [SIDECAR('apps')]: sidecar('apps', A),
    })
    elsewhere(SIDECAR('apps'), null)
    expect(result(save('apps', B))).toEqual({ ok: false, message: REMOVED('apps'), projectionId: 'apps' })
    expect(lastModel().layouts.apps).toBeUndefined()
    expect(held.has(SIDECAR('apps'))).toBe(false)
    expect(result(save('apps', B)).ok).toBe(true)
    expect(batches.at(-1)?.[0]).toMatchObject({ expected: null })
  })

  it('a file another writer created where the host saw none: refused once, then lands', () => {
    const { save, elsewhere, lastModel, held } = start()
    elsewhere(SIDECAR('apps'), sidecar('apps', B))
    expect(result(save('apps', A))).toEqual({ ok: false, message: CHANGED('apps'), projectionId: 'apps' })
    expect(lastModel().layouts.apps).toEqual(B)
    expect(parse(held.get(SIDECAR('apps')) ?? '')).toMatchObject({ positions: B })
    expect(result(save('apps', A)).ok).toBe(true)
  })

  it('a file that exists but does not load is replaced knowingly, not refused for ever', () => {
    const { save, elsewhere, held } = start({ ...FILES, [SIDECAR('apps')]: 'not: [valid' })
    expect(result(save('apps', A)).ok).toBe(true)
    elsewhere(SIDECAR('apps'), 'also: [broken')
    expect(result(save('apps', B)).ok).toBe(false)
    expect(result(save('apps', B)).ok).toBe(true)
    expect(parse(held.get(SIDECAR('apps')) ?? '')).toMatchObject({ positions: B })
  })

  it('a save for an unknown view is still refused as before, and reads nothing', () => {
    const { save, frames } = start()
    expect(result(save('nope', A))).toEqual({ ok: false, message: '"nope" is not a known view id', projectionId: 'nope' })
    expect(frames.filter((f) => f.kind === 'model')).toHaveLength(0)
  })
})

describe('the notice says what happened on screen (#665)', () => {
  it('a file changed elsewhere: the other arrangement is shown, and the boxes moved are kept as not saved yet (#660)', () => {
    const { save, elsewhere } = start({ ...FILES, [SIDECAR('apps')]: sidecar('apps', A) })
    elsewhere(SIDECAR('apps'), sidecar('apps', B))
    expect(result(save('apps', C))).toEqual({ ok: false, message: CHANGED('apps'), projectionId: 'apps' })
  })

  it('a file created elsewhere reads the same way', () => {
    const { save, elsewhere } = start()
    elsewhere(SIDECAR('apps'), sidecar('apps', B))
    expect(result(save('apps', C))).toEqual({ ok: false, message: CHANGED('apps'), projectionId: 'apps' })
  })

  it('a file removed elsewhere says the reviewer\'s changes are not saved yet, and the next save writes them', () => {
    const { save, elsewhere, held } = start({ ...FILES, [SIDECAR('apps')]: sidecar('apps', A) })
    elsewhere(SIDECAR('apps'), null)
    expect(result(save('apps', C))).toEqual({ ok: false, message: REMOVED('apps'), projectionId: 'apps' })
    expect(held.has(SIDECAR('apps'))).toBe(false)
    expect(result(save('apps', C)).ok).toBe(true)
    expect(parse(held.get(SIDECAR('apps')) ?? '')).toMatchObject({ positions: C })
  })

  it('a file replaced elsewhere by one with no arrangement in it is not called an arrangement', () => {
    const { save, elsewhere } = start({ ...FILES, [SIDECAR('apps')]: sidecar('apps', A) })
    elsewhere(SIDECAR('apps'), 'not: [valid')
    expect(result(save('apps', C))).toEqual({ ok: false, message: UNREADABLE('apps'), projectionId: 'apps' })
  })
})

describe('refresh() reads the layout files again (#665)', () => {
  it('shows another writer\'s arrangement, and the next save lands without a conflict', () => {
    const { host, save, elsewhere, lastModel, held } = start({
      ...FILES,
      [SIDECAR('apps')]: sidecar('apps', A),
    })
    elsewhere(SIDECAR('apps'), sidecar('apps', B))
    expect(host.refresh({})).toEqual({ applied: true })
    expect(lastModel().layouts.apps).toEqual(B)
    expect(result(save('apps', C)).ok).toBe(true)
    expect(parse(held.get(SIDECAR('apps')) ?? '')).toMatchObject({ positions: C })
  })

  it('a file that appeared is taken in', () => {
    const { host, elsewhere, lastModel, save } = start()
    elsewhere(SIDECAR('actors'), sidecar('actors', { teller: { x: 3, y: 4 } }))
    host.refresh({})
    expect(lastModel().layouts.actors).toEqual({ teller: { x: 3, y: 4 } })
    expect(result(save('actors', { teller: { x: 9, y: 9 } })).ok).toBe(true)
  })

  it('a file another writer deleted disappears from the host\'s copy, and the next save creates it', () => {
    const { host, save, elsewhere, lastModel, batches } = start({
      ...FILES,
      [SIDECAR('apps')]: sidecar('apps', A),
    })
    elsewhere(SIDECAR('apps'), null)
    host.refresh({})
    expect(lastModel().layouts.apps).toBeUndefined()
    expect(result(save('apps', B)).ok).toBe(true)
    expect(batches.at(-1)?.[0]).toMatchObject({ expected: null })
  })

  it('routes and folds are re-read with the positions', () => {
    const withFolds = [
      'format: yarramate/visual-layout/v1',
      'projectionId: apps',
      'positions:',
      '  checkout: { x: 1, y: 2 }',
      'folded: [checkout]',
      'unfolded: []',
      '',
    ].join('\n')
    const { host, elsewhere, lastModel } = start({ ...FILES, [SIDECAR('apps')]: sidecar('apps', A) })
    elsewhere(SIDECAR('apps'), withFolds)
    host.refresh({})
    expect(lastModel().folds?.apps).toEqual({ folded: ['checkout'], unfolded: [] })
    elsewhere(SIDECAR('apps'), sidecar('apps', A))
    host.refresh({})
    expect(lastModel().folds?.apps).toBeUndefined()
  })

  it('its own save and then a refresh: the model says what was saved, and the next save lands', () => {
    const { host, save, lastModel, batches } = start()
    expect(result(save('apps', A)).ok).toBe(true)
    host.refresh({})
    expect(lastModel().layouts.apps).toEqual(A)
    expect(result(save('apps', B)).ok).toBe(true)
    expect(batches.at(-1)?.[0]?.expected).toBe('1')
  })

  it('a refresh that is refused changes no layout the host holds, nor the revision a save names', () => {
    const { host, save, elsewhere, held, lastModel, models } = start({
      ...FILES,
      [SIDECAR('apps')]: sidecar('apps', A),
    })
    const before = models().length
    elsewhere(SIDECAR('apps'), sidecar('apps', B))
    elsewhere('architecture/main.yaml', 'format: yarramate/v1\nid: main\n')
    expect(host.refresh({})).toMatchObject({ applied: false, reason: 'refused' })
    expect(models()).toHaveLength(before)
    // Nothing was adopted, so the save still names what was last read: a conflict.
    expect(result(save('apps', C)).ok).toBe(false)
    expect(lastModel().layouts.apps).toEqual(B)
    expect(parse(held.get(SIDECAR('apps')) ?? '')).toMatchObject({ positions: B })
  })

  it('a view that left takes its held arrangement with it, and its file stays', () => {
    const { host, elsewhere, lastModel, held } = start({
      ...FILES,
      [SIDECAR('actors')]: sidecar('actors', { teller: { x: 1, y: 1 } }),
    })
    elsewhere('projections/actors.yaml', null)
    host.refresh({})
    expect(lastModel().layouts.actors).toBeUndefined()
    expect(held.get(SIDECAR('actors'))).toBe(sidecar('actors', { teller: { x: 1, y: 1 } }))
  })

  it('a layout file that names no view the host ever listed is still served, as at open', () => {
    const { host, lastModel } = start({
      ...FILES,
      [SIDECAR('elsewhere')]: sidecar('elsewhere', { a: { x: 1, y: 2 } }),
    })
    host.refresh({})
    expect(lastModel().layouts.elsewhere).toEqual({ a: { x: 1, y: 2 } })
  })

  it('without the option it still re-reads layout files of the views it knows', () => {
    const { host, elsewhere, lastModel } = start({ ...FILES, [SIDECAR('apps')]: sidecar('apps', A) })
    elsewhere(SIDECAR('apps'), sidecar('apps', B))
    host.refresh({})
    expect(lastModel().layouts.apps).toEqual(B)
  })
})

describe('a view deleted through the editor takes its layout file with it (#665)', () => {
  const deleteView = (path: string) =>
    input('changeset.commit', {
      operations: [],
      viewOperations: [{ op: 'delete-view', path }],
      sourceDigests: {},
    })

  it('removes the file in the same batch, and the host stops serving the arrangement', () => {
    const { host, frames, batches, held, lastModel } = start({
      ...FILES,
      [SIDECAR('actors')]: sidecar('actors', { teller: { x: 1, y: 1 } }),
      [SIDECAR('apps')]: sidecar('apps', A),
    })
    host.send(deleteView('projections/actors.yaml'))
    const batch = batches.at(-1) ?? []
    expect(batch.map(({ path, source }) => [path, source])).toEqual([
      ['projections/actors.yaml', null],
      [SIDECAR('actors'), null],
    ])
    expect(held.has(SIDECAR('actors'))).toBe(false)
    expect(held.has(SIDECAR('apps'))).toBe(true)
    expect(lastModel().layouts.actors).toBeUndefined()
    expect(lastModel().layouts.apps).toEqual(A)
    // The commit reports the documents it wrote, not the layout file it tidied.
    const applied = frames.find((f) => f.kind === 'apply-result')
    expect(applied?.kind === 'apply-result' && applied.result.ok).toBe(true)
    if (applied?.kind === 'apply-result' && applied.result.ok) {
      expect(applied.result.result.documents).toEqual(['projections/actors.yaml'])
    }
  })

  it('a view with no layout file writes nothing but the view', () => {
    const { host, batches } = start()
    host.send(deleteView('projections/actors.yaml'))
    expect(batches.at(-1)?.map(({ path }) => path)).toEqual(['projections/actors.yaml'])
  })

  it('a layout another writer changed since does not refuse the deletion of a view', () => {
    const { host, elsewhere, held, frames } = start({
      ...FILES,
      [SIDECAR('actors')]: sidecar('actors', { teller: { x: 1, y: 1 } }),
    })
    elsewhere(SIDECAR('actors'), sidecar('actors', { teller: { x: 5, y: 5 } }))
    host.send(deleteView('projections/actors.yaml'))
    const applied = frames.find((f) => f.kind === 'apply-result')
    expect(applied?.kind === 'apply-result' && applied.result.ok).toBe(true)
    expect(held.has(SIDECAR('actors'))).toBe(false)
  })

  it('a view made again with the same id starts with no arrangement, and its first save lands', () => {
    const { host, lastModel, held, save, batches } = start({
      ...FILES,
      [SIDECAR('actors')]: sidecar('actors', { teller: { x: 1, y: 1 } }),
    })
    host.send(deleteView('projections/actors.yaml'))
    host.send(
      input('changeset.commit', {
        operations: [],
        viewOperations: [
          {
            op: 'write-view',
            path: 'projections/actors.yaml',
            projection: parseProjection(ACTORS),
          },
        ],
        sourceDigests: {},
      }),
    )
    expect(lastModel().layouts.actors).toBeUndefined()
    expect(held.has(SIDECAR('actors'))).toBe(false)
    // The revision the deleted view's file had is forgotten with it: a save
    // under the same id is create-only, not refused as `missing`.
    expect(result(save('actors', { teller: { x: 2, y: 3 } })).ok).toBe(true)
    expect(batches.at(-1)?.[0]).toMatchObject({ path: SIDECAR('actors'), expected: null })
    expect(held.has(SIDECAR('actors'))).toBe(true)
  })

  it('a deletion the store refuses removes no layout file', () => {
    const { host, held, frames } = start({
      ...FILES,
      [SIDECAR('actors')]: sidecar('actors', { teller: { x: 1, y: 1 } }),
    })
    // A view that is not there is refused before anything is written.
    host.send(deleteView('projections/nowhere.yaml'))
    const applied = frames.find((f) => f.kind === 'apply-result')
    expect(applied?.kind === 'apply-result' && applied.result.ok).toBe(false)
    expect(held.has(SIDECAR('actors'))).toBe(true)
  })
})

const parseProjection = (source: string): never => parse(source) as never

describe('a store whose writeAll answers ok with no revisions (#665)', () => {
  it('writes every save, as before, instead of refusing every second one', () => {
    const backing = memoryStore(FILES)
    const bare: SourceStore = {
      ...backing.store,
      writeAll: (writes) => {
        const outcome = backing.store.writeAll(writes)
        return outcome.ok ? ({ ok: true } as unknown as WriteOutcome) : outcome
      },
    }
    const host = createLocalHost({ store: bare, workspace: WORKSPACE })
    const frames: VisualServerFrame[] = []
    host.open({ frame: (f) => frames.push(f), connected: () => {}, lost: () => {}, session: () => ({ lastSequence: 0, closed: false }) })
    const save = (positions: Record<string, { x: number; y: number }>) => {
      const before = frames.length
      host.send(input('layout.save', { projectionId: 'apps', positions }))
      return result(frames.slice(before))
    }
    expect(save(A).ok).toBe(true)
    expect(save(B).ok).toBe(true)
    expect(save(C).ok).toBe(true)
    expect(save(A).ok).toBe(true)
  })
})

// #673: a staged view names the revision its file had when it was staged. The
// commit used to name the revision the file has at commit time, which always
// matches, so a view another writer changed since was deleted or replaced.
describe('a staged view is not committed over a file another writer changed since (#673)', () => {
  const PATH = 'projections/actors.yaml'
  const OTHER = proj('actors', 'Everyone', 'yarramate/core@0.1#businessActor')
  const commit = (viewOperations: readonly unknown[], sourceDigests: Record<string, string>) =>
    input('changeset.commit', { operations: [], viewOperations, sourceDigests })
  const applied = (frames: readonly VisualServerFrame[]) => {
    const frame = frames.find((f) => f.kind === 'apply-result')
    if (frame?.kind !== 'apply-result') throw new Error('no apply-result')
    return frame.result
  }
  const send = (w: ReturnType<typeof start>, frame: VisualBrowserInput) => {
    const before = w.frames.length
    w.host.send(frame)
    return w.frames.slice(before)
  }

  it('the model publishes the revision a staged view pins', () => {
    const w = start()
    const ready = w.frames.find((f) => f.kind === 'ready')
    if (ready?.kind !== 'ready') throw new Error('no ready frame')
    expect(ready.snapshot.model.projectionDigests[PATH]).toBe('1')
  })

  it('a staged delete: refused, nothing written, the other writer\'s file stays and is shown', () => {
    const w = start({ ...FILES, [SIDECAR('actors')]: sidecar('actors', { teller: { x: 1, y: 1 } }) })
    w.elsewhere(PATH, OTHER)
    const answered = send(w, commit([{ op: 'delete-view', path: PATH }], { [PATH]: '1' }))
    const result = applied(answered)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0]).toMatchObject({
      code: 'YMVS312',
      message: `View "${PATH}" was changed elsewhere after this change to it was staged. Nothing was written, and the other version is shown. Discard the staged change, then make it again if you still want it.`,
    })
    expect(w.batches).toEqual([])
    expect(w.held.get(PATH)).toBe(OTHER)
    expect(w.held.has(SIDECAR('actors'))).toBe(true)
    // The refusal, then the model with the file read again: the title the
    // other writer gave it and the revision a new change would pin.
    expect(answered.map((f) => f.kind)).toEqual(['apply-result', 'model'])
    const model = answered[1]
    if (model?.kind !== 'model') return
    expect(model.views.find((view) => view.path === PATH)?.title).toBe('Everyone')
    expect(model.model.projectionDigests[PATH]).toBe('2')
    // Staged again against what is there now, it lands.
    expect(applied(send(w, commit([{ op: 'delete-view', path: PATH }], { [PATH]: '2' }))).ok).toBe(true)
    expect(w.held.has(PATH)).toBe(false)
    expect(w.held.has(SIDECAR('actors'))).toBe(false)
  })

  it('a staged write: refused the same way, and the other writer\'s file is not replaced', () => {
    const w = start()
    w.elsewhere(PATH, OTHER)
    const write = { op: 'write-view', path: PATH, projection: parse(proj('actors', 'Mine', 'yarramate/core@0.1#businessActor')) }
    const result = applied(send(w, commit([write], { [PATH]: '1' })))
    expect(result.ok).toBe(false)
    expect(w.batches).toEqual([])
    expect(w.held.get(PATH)).toBe(OTHER)
  })

  it('a staged write to a view another writer removed is refused, not written back', () => {
    const w = start()
    w.elsewhere(PATH, null)
    const write = { op: 'write-view', path: PATH, projection: parse(proj('actors', 'Mine', 'yarramate/core@0.1#businessActor')) }
    const result = applied(send(w, commit([write], { [PATH]: '1' })))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.diagnostics[0]).toMatchObject({
      code: 'YMVS312',
      message: `View "${PATH}" was removed elsewhere after this change to it was staged. Nothing was written. Discard the staged change, then make it again if you still want it.`,
    })
    expect(w.batches).toEqual([])
    expect(w.held.has(PATH)).toBe(false)
  })

  it('a view whose file was removed elsewhere is no longer listed once the refusal is answered (N4 of the review of #684)', () => {
    const w = start()
    w.elsewhere(PATH, null)
    const write = { op: 'write-view', path: PATH, projection: parse(proj('actors', 'Mine', 'yarramate/core@0.1#businessActor')) }
    const answered = send(w, commit([write], { [PATH]: '1' }))
    expect(answered.map((f) => f.kind)).toEqual(['apply-result', 'model'])
    const model = answered[1]
    if (model?.kind !== 'model') return
    expect(model.views.map((view) => view.path)).not.toContain(PATH)
    expect(model.views.map((view) => view.path)).toContain('projections/apps.yaml')
  })

  it('one changed view refuses the whole batch, the model half included', () => {
    const w = start()
    w.elsewhere(PATH, OTHER)
    const frame = input('changeset.commit', {
      operations: [{ op: 'update-concept', document: 'architecture/main.yaml', concept: { id: 'teller', name: 'Renamed' } }],
      viewOperations: [{ op: 'delete-view', path: PATH }],
      sourceDigests: { [PATH]: '1', 'architecture/main.yaml': '1' },
    })
    expect(applied(send(w, frame)).ok).toBe(false)
    expect(w.batches).toEqual([])
    expect(w.held.get('architecture/main.yaml')).toBe(MAIN)
  })

  it('a file exactly as it was staged against lands, delete and write alike', () => {
    const w = start()
    const write = { op: 'write-view', path: 'projections/apps.yaml', projection: parse(proj('apps', 'Mine', 'yarramate/core@0.1#applicationComponent')) }
    expect(applied(send(w, commit([write], { 'projections/apps.yaml': '1' }))).ok).toBe(true)
    expect(applied(send(w, commit([{ op: 'delete-view', path: PATH }], { [PATH]: '1' }))).ok).toBe(true)
    expect(w.held.has(PATH)).toBe(false)
    expect(w.held.get('projections/apps.yaml')).toContain('Mine')
  })
})

// #692: a view staged as NEW has no pin, and the file at its path was created by
// someone else after that. The store's compare-and-swap cannot see it (it is
// asked against the revision read a moment ago), so the host refuses it, as the
// session server does, and lists the file it found.
describe('a staged new view is not committed over a file another writer created since (#692)', () => {
  const PATH = 'projections/people.yaml'
  const THEIRS = proj('people', 'Theirs', 'yarramate/core@0.1#businessActor')
  const MINE = (title = 'Mine') => parse(proj('people', title, 'yarramate/core@0.1#businessActor'))
  const commit = (viewOperations: readonly unknown[], sourceDigests: Record<string, string> = {}) =>
    input('changeset.commit', { operations: [], viewOperations, sourceDigests })
  const applied = (frames: readonly VisualServerFrame[]) => {
    const frame = frames.find((f) => f.kind === 'apply-result')
    if (frame?.kind !== 'apply-result') throw new Error('no apply-result')
    return frame.result
  }
  const send = (w: ReturnType<typeof start>, frame: VisualBrowserInput) => {
    const before = w.frames.length
    w.host.send(frame)
    return w.frames.slice(before)
  }
  const CREATED = `View "${PATH}" was created elsewhere after this view was staged. Nothing was written, and the other version is shown. Discard the staged change, then make it again if you still want it.`

  it('refused, nothing written, the other writer\'s file is kept and is listed in the model that follows', () => {
    const w = start()
    w.elsewhere(PATH, THEIRS)
    const answered = send(w, commit([{ op: 'write-view', path: PATH, projection: MINE() }]))
    const outcome = applied(answered)
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.diagnostics).toHaveLength(1)
    expect(outcome.diagnostics[0]).toMatchObject({ code: 'YMVS312', message: CREATED })
    expect(w.batches).toEqual([])
    expect(w.held.get(PATH)).toBe(THEIRS)
    expect(answered.map((f) => f.kind)).toEqual(['apply-result', 'model'])
    const model = answered[1]
    if (model?.kind !== 'model') return
    expect(model.views.find((view) => view.path === PATH)?.title).toBe('Theirs')
    expect(model.model.projectionDigests[PATH]).toBe('1')
  })

  it('with nobody else writing, it lands as it always did', () => {
    const w = start()
    const outcome = applied(send(w, commit([{ op: 'write-view', path: PATH, projection: MINE() }])))
    expect(outcome.ok).toBe(true)
    expect(w.held.get(PATH)).toContain('Mine')
    expect(w.batches).toHaveLength(1)
  })

  it('after the refusal the same view staged again pins the file it was shown, and lands; one at another path lands too', () => {
    const w = start()
    w.elsewhere(PATH, THEIRS)
    send(w, commit([{ op: 'write-view', path: PATH, projection: MINE() }]))
    const model = w.lastModel()
    expect(model.projectionDigests[PATH]).toBe('1')
    const again = applied(
      send(w, commit([{ op: 'write-view', path: PATH, projection: MINE('Mine again') }], { [PATH]: model.projectionDigests[PATH] ?? '' })),
    )
    expect(again.ok).toBe(true)
    expect(w.held.get(PATH)).toContain('Mine again')
    const elsewhereAgain = 'projections/others.yaml'
    const fresh = applied(
      send(w, commit([{ op: 'write-view', path: elsewhereAgain, projection: parse(proj('others', 'Others', 'yarramate/core@0.1#businessActor')) }])),
    )
    expect(fresh.ok).toBe(true)
    expect(w.held.has(elsewhereAgain)).toBe(true)
  })

  it('a file created elsewhere that does not load as a view is refused and stays unlisted', () => {
    const w = start()
    w.elsewhere(PATH, 'not: a view\n')
    const answered = send(w, commit([{ op: 'write-view', path: PATH, projection: MINE() }]))
    const outcome = applied(answered)
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    // Nothing can be shown, so it does not say so: it says what to do.
    expect(outcome.diagnostics[0]).toMatchObject({
      code: 'YMVS312',
      message: `A file that is not a view is in the way of "${PATH}". Nothing was written. Discard the staged change and stage the view under another name.`,
    })
    expect(outcome.diagnostics[0]?.message).not.toContain('is shown')
    expect(w.held.get(PATH)).toBe('not: a view\n')
    const model = answered.find((f) => f.kind === 'model')
    if (model?.kind !== 'model') return
    expect(model.views.map((view) => view.path)).not.toContain(PATH)
  })

  it('a refresh lists a file created since, which is the premise the editor guard rests on (#701)', () => {
    let listed = WORKSPACE
    const w = start(FILES, () => listed)
    expect(w.host.refresh({})).toEqual({ applied: true })
    expect(w.lastModel().projectionDigests[PATH]).toBeUndefined()
    // Another writer adds the file and the manifest that names it.
    w.elsewhere(PATH, THEIRS)
    listed = { ...WORKSPACE, projections: [...WORKSPACE.projections, PATH] }
    expect(w.host.refresh({})).toEqual({ applied: true })
    expect(w.lastModel().projectionDigests[PATH]).toBe('1')
  })

  it('a delete with no pin of a file that exists is left to its own rule and lands', () => {
    const w = start()
    w.elsewhere(PATH, THEIRS)
    expect(applied(send(w, commit([{ op: 'delete-view', path: PATH }]))).ok).toBe(true)
    expect(w.held.has(PATH)).toBe(false)
  })

  it('a delete of a file already gone is still YMVS314', () => {
    const w = start()
    const outcome = applied(send(w, commit([{ op: 'delete-view', path: PATH }])))
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.diagnostics[0]).toMatchObject({ code: 'YMVS314' })
  })

  it('a write to a view the model lists, with no pin, is left as it was', () => {
    const w = start()
    const write = { op: 'write-view', path: 'projections/actors.yaml', projection: MINE('Unpinned') }
    expect(applied(send(w, commit([write]))).ok).toBe(true)
    expect(w.held.get('projections/actors.yaml')).toContain('Unpinned')
  })

  it('a view the model lists, staged against a stale pin, is still refused as changed elsewhere', () => {
    const w = start()
    w.elsewhere('projections/actors.yaml', proj('actors', 'Everyone', 'yarramate/core@0.1#businessActor'))
    const write = { op: 'write-view', path: 'projections/actors.yaml', projection: MINE() }
    const outcome = applied(send(w, commit([write], { 'projections/actors.yaml': '1' })))
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.diagnostics[0]).toMatchObject({ code: 'YMVS312' })
    expect(outcome.diagnostics[0]?.message).toContain('was changed elsewhere')
  })
})

// #674, the host's half: the file left for a view that was removed is read
// again when the view comes back, and the save after it names that file.
describe('a view that comes back under a removed view\'s id is served the layout file left for it (#674)', () => {
  it('delivers the file, and the next save replaces it knowingly', () => {
    let listed = WORKSPACE
    const w = start(
      { ...FILES, [SIDECAR('actors')]: sidecar('actors', { teller: { x: 402, y: 116 } }) },
      () => listed,
    )
    // Another writer removes the view and leaves its layout file.
    w.elsewhere('projections/actors.yaml', null)
    listed = { ...WORKSPACE, projections: ['projections/apps.yaml'] }
    expect(w.host.refresh({})).toEqual({ applied: true })
    expect(w.lastModel().layouts.actors).toBeUndefined()
    expect(w.held.has(SIDECAR('actors'))).toBe(true)
    // It comes back.
    w.elsewhere('projections/actors.yaml', ACTORS)
    listed = WORKSPACE
    expect(w.host.refresh({})).toEqual({ applied: true })
    expect(w.lastModel().layouts.actors).toEqual({ teller: { x: 402, y: 116 } })
    expect(result(w.save('actors', { teller: { x: 5, y: 6 } })).ok).toBe(true)
    expect(w.batches.at(-1)?.[0]).toMatchObject({ path: SIDECAR('actors'), expected: '1' })
  })
})
