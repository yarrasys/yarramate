import { describe, expect, it } from 'vitest'
import {
  LAYOUT_SIDECAR_DIR,
  isLayoutSidecarPath,
  layoutSidecarPath,
  readLayoutSidecars,
  refusedLayoutSave,
  withReadSidecar,
  withSavedSidecar,
} from '../src/adapters/visual/layout-sidecar.js'

// One reader for both hosts (#503). What it accepts is the sidecar schema;
// what it yields is exactly what the session server used to build for itself.
const sidecar = (extra = '') => `format: yarramate/visual-layout/v1
projectionId: apps
positions:
  checkout: { x: 1, y: 2 }
  ledger: { x: 300, y: 60 }
${extra}`

describe('readLayoutSidecars', () => {
  it('yields positions, routes and a stated fold, keyed by the projection each sidecar names', () => {
    const read = readLayoutSidecars([
      {
        path: layoutSidecarPath('apps'),
        source: sidecar(`folded: [checkout]
unfolded: []
routes:
  checkout-serves-ledger:
    points: [{ x: 86, y: 2 }, { x: 150, y: 2 }, { x: 150, y: 60 }]
    labelAt: 64
`),
      },
      {
        path: layoutSidecarPath('other'),
        source: `format: yarramate/visual-layout/v1\nprojectionId: other\npositions:\n  a: { x: 0, y: 0 }\n`,
      },
    ])
    expect(read.layouts).toEqual({
      apps: { checkout: { x: 1, y: 2 }, ledger: { x: 300, y: 60 } },
      other: { a: { x: 0, y: 0 } },
    })
    expect(read.routes).toEqual({
      apps: {
        'checkout-serves-ledger': {
          points: [{ x: 86, y: 2 }, { x: 150, y: 2 }, { x: 150, y: 60 }],
          labelAt: 64,
        },
      },
    })
    expect(read.folds).toEqual({ apps: { folded: ['checkout'], unfolded: [] } })
  })

  // A sidecar written before #473 says nothing about folding, not "fold
  // nothing": the view's default decides. Only a stated list yields an entry.
  it('yields no fold entry for a sidecar that states none, and one for a sidecar that states one list', () => {
    expect(readLayoutSidecars([{ path: layoutSidecarPath('apps'), source: sidecar() }]).folds).toEqual({})
    expect(
      readLayoutSidecars([{ path: layoutSidecarPath('apps'), source: sidecar('unfolded: [ledger]\n') }]).folds,
    ).toEqual({ apps: { folded: [], unfolded: ['ledger'] } })
  })

  it('skips a sidecar that does not parse or does not validate, and keeps the rest', () => {
    const read = readLayoutSidecars([
      { path: layoutSidecarPath('broken'), source: 'format: [unclosed' },
      {
        path: layoutSidecarPath('short'),
        source: sidecar(`routes:\n  e:\n    points: [{ x: 0, y: 0 }]\n    labelAt: null\n`).replace('projectionId: apps', 'projectionId: short'),
      },
      { path: layoutSidecarPath('stray'), source: sidecar('bend: true\n').replace('projectionId: apps', 'projectionId: stray') },
      { path: layoutSidecarPath('apps'), source: sidecar() },
    ])
    expect(Object.keys(read.layouts)).toEqual(['apps'])
  })
})

describe('the sidecar path', () => {
  it('is one file per projection under the sidecar directory, in yaml', () => {
    expect(layoutSidecarPath('apps')).toBe(`${LAYOUT_SIDECAR_DIR}/apps.yaml`)
    expect(isLayoutSidecarPath(layoutSidecarPath('apps'))).toBe(true)
    expect(isLayoutSidecarPath(`${LAYOUT_SIDECAR_DIR}/apps.yml`)).toBe(true)
  })

  it('refuses anything else the store may hold', () => {
    expect(isLayoutSidecarPath('architecture/main.yaml')).toBe(false)
    expect(isLayoutSidecarPath(`${LAYOUT_SIDECAR_DIR}/nested/apps.yaml`)).toBe(false)
    expect(isLayoutSidecarPath(`${LAYOUT_SIDECAR_DIR}/notes.md`)).toBe(false)
    expect(isLayoutSidecarPath(`${LAYOUT_SIDECAR_DIR}-old/apps.yaml`)).toBe(false)
  })
})

// What a host holds for a view after a save is what the save wrote (#650).
describe('withSavedSidecar', () => {
  const route = { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], labelAt: null }
  const held = (extra = {}) =>
    ({
      layouts: { apps: { a: { x: 1, y: 1 } }, other: { b: { x: 2, y: 2 } } },
      folds: { apps: { folded: ['a'], unfolded: [] }, other: { folded: [], unfolded: ['b'] } },
      routes: { apps: { 'a-b': route }, other: { 'b-c': route } },
      ...extra,
    }) as unknown as Parameters<typeof withSavedSidecar>[0]
  const positions = { a: { x: 9, y: 9 } }

  it('replaces the view\'s entries with what the save carried and leaves the other view alone', () => {
    const next = withSavedSidecar(held(), {
      projectionId: 'apps',
      positions,
      folded: [],
      unfolded: ['a'],
      routes: { 'a-c': route },
    })
    expect(next.layouts).toEqual({ apps: positions, other: { b: { x: 2, y: 2 } } })
    expect(next.folds).toEqual({ apps: { folded: [], unfolded: ['a'] }, other: { folded: [], unfolded: ['b'] } })
    expect(next.routes).toEqual({ apps: { 'a-c': route }, other: { 'b-c': route } })
  })

  it('drops the routes a save did not carry, and the fold state it did not carry', () => {
    const next = withSavedSidecar(held(), { projectionId: 'apps', positions })
    expect(next.routes).toEqual({ other: { 'b-c': route } })
    expect(next.folds).toEqual({ other: { folded: [], unfolded: ['b'] } })
  })

  it('treats one fold list as a stated fold, as a reload does', () => {
    const next = withSavedSidecar(held(), { projectionId: 'apps', positions, folded: ['a'] })
    expect(next.folds?.apps).toEqual({ folded: ['a'], unfolded: [] })
  })

  it('leaves a map out once it is empty, as a reload leaves it out', () => {
    const only = held({
      folds: { apps: { folded: ['a'], unfolded: [] } },
      routes: { apps: { 'a-b': route } },
    })
    const next = withSavedSidecar(only, { projectionId: 'apps', positions })
    expect(next).not.toHaveProperty('routes')
    expect(next).not.toHaveProperty('folds')
  })
})

// What a host holds for a view after it read that view's file again is what the
// file says, and nothing where it says nothing (#665).
describe('withReadSidecar', () => {
  const route = { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], labelAt: null }
  const held = () =>
    ({
      layouts: { apps: { a: { x: 1, y: 1 } }, other: { b: { x: 2, y: 2 } } },
      folds: { apps: { folded: ['a'], unfolded: [] }, other: { folded: [], unfolded: ['b'] } },
      routes: { apps: { 'a-b': route }, other: { 'b-c': route } },
    }) as unknown as Parameters<typeof withReadSidecar>[0]

  it('replaces the view\'s entries with what the file says and leaves the other view alone', () => {
    const read = readLayoutSidecars([{ path: 'x', source: sidecar('folded: [ledger]\nunfolded: []\n') }])
    const next = withReadSidecar(held(), 'apps', read)
    expect(next.layouts.apps).toEqual({ checkout: { x: 1, y: 2 }, ledger: { x: 300, y: 60 } })
    expect(next.folds?.apps).toEqual({ folded: ['ledger'], unfolded: [] })
    expect(next.routes?.apps).toBeUndefined()
    expect(next.layouts.other).toEqual({ b: { x: 2, y: 2 } })
    expect(next.routes?.other).toEqual({ 'b-c': route })
  })

  it('drops everything held for a view the file says nothing of', () => {
    const next = withReadSidecar(held(), 'apps', { layouts: {}, folds: {}, routes: {} })
    expect(next.layouts).toEqual({ other: { b: { x: 2, y: 2 } } })
    expect(next.folds).toEqual({ other: { folded: [], unfolded: ['b'] } })
    expect(next.routes).toEqual({ other: { 'b-c': route } })
  })

  it('a file that names another view says nothing of this one', () => {
    const read = readLayoutSidecars([
      { path: 'x', source: sidecar().replace('projectionId: apps', 'projectionId: elsewhere') },
    ])
    expect(withReadSidecar(held(), 'apps', read).layouts.apps).toBeUndefined()
  })

  it('leaves a map out once it is empty, as a reload leaves it out', () => {
    const only = {
      layouts: { apps: { a: { x: 1, y: 1 } } },
      folds: { apps: { folded: ['a'], unfolded: [] } },
      routes: { apps: { 'a-b': route } },
    } as unknown as Parameters<typeof withReadSidecar>[0]
    const next = withReadSidecar(only, 'apps', { layouts: {}, folds: {}, routes: {} })
    expect(next).not.toHaveProperty('routes')
    expect(next).not.toHaveProperty('folds')
  })
})

// What both hosts say, and read, when a layout save is refused because the file
// moved (#665, #693). One function, so the wording cannot drift between them.
describe('refusedLayoutSave', () => {
  it('says the other arrangement is shown and that boxes and folds stay, for a file that changed', () => {
    const refused = refusedLayoutSave('apps', { source: sidecar(), revision: 'r2' })
    expect(refused.message).toBe(
      'The layout of "apps" was changed elsewhere. The other arrangement is shown. The boxes and folds you changed stay as you left them and are not saved yet; the next change saves them.',
    )
    expect(refused.reread.layouts.apps).toEqual({ checkout: { x: 1, y: 2 }, ledger: { x: 300, y: 60 } })
    expect(refused.revision).toBe('r2')
  })

  it('says a removed file was removed, and reads nothing', () => {
    const refused = refusedLayoutSave('apps', undefined)
    expect(refused.message).toBe(
      'The saved layout of "apps" was removed elsewhere. Your last changes are not saved yet; the next change saves them.',
    )
    expect(refused.reread).toEqual({ layouts: {}, folds: {}, routes: {} })
    expect(refused.revision).toBeUndefined()
  })

  it('says a file with no arrangement for the view replaced it', () => {
    const refused = refusedLayoutSave('apps', { source: 'not: a layout', revision: 'r3' })
    expect(refused.message).toBe(
      'The saved layout of "apps" was replaced elsewhere by a file with no arrangement in it. Your last changes are not saved yet; the next change saves them.',
    )
    expect(refused.revision).toBe('r3')
  })
})
