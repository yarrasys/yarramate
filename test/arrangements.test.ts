import { describe, expect, it } from 'vitest'
import {
  contentKey,
  createArrangements,
  FLIGHTS_KEPT,
  layoutPayload,
  settleLayoutSave,
  unpiled,
  viewsThatLeft,
  type BoxInfo,
} from '../src/visual-app/arrangements.js'

// The record a save writes (ADR 0170). Everything here is pure: the canvas
// hands in what a layout placed and what a drop moved, and a save reads only
// what was handed in.
const PLAIN: BoxInfo = { members: () => [], isBox: () => false }
const FOLDS = { folded: [], unfolded: [] }
const at = (x: number, y: number) => ({ x, y })
const ORDER = ['a', 'b', 'c', 'd', 'e']
const laid = {
  a: at(10, 10),
  b: at(20, 20),
  c: at(30, 30),
  d: at(40, 40),
  e: at(50, 50),
}
const none = new Set<string>()

describe('the arrangement record', () => {
  it('has nothing to save until a drop or a hosted copy has said something', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    // A layout alone pins nothing and is not a save.
    expect(arrangements.pins('v')).toBeNull()
    expect(arrangements.save('v', ORDER, FOLDS)).toBeNull()
  })

  it('first save: the whole laid-out view, with the dropped box where it was dropped', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { c: at(300, 301) }, none, PLAIN)
    expect(arrangements.save('v', ORDER, FOLDS)?.positions).toEqual({
      ...laid,
      c: at(300, 301),
    })
  })

  it('a drop before any layout landed pins the dropped box only; the layout that lands next places the rest and pins the view', () => {
    const arrangements = createArrangements()
    arrangements.dropped('v', { c: at(300, 301) }, none, PLAIN)
    expect(arrangements.pins('v')?.positions).toEqual({ c: at(300, 301) })
    // The save that goes out between the two holds the dropped box alone.
    expect(arrangements.save('v', ORDER, FOLDS)!.positions).toEqual({ c: at(300, 301) })
    // The layout lands, wanting `c` elsewhere: it keeps c and places the others around it.
    arrangements.placed('v', { ...laid, c: at(0, 0) }, null, {}, PLAIN)
    expect(arrangements.pins('v')?.positions).toEqual({ ...laid, c: at(300, 301) })
    // From then the view is pinned: the next layout moves nothing.
    arrangements.placed('v', Object.fromEntries(ORDER.map((id) => [id, at(0, 0)])), null, {}, PLAIN)
    expect(arrangements.pins('v')?.positions).toEqual({ ...laid, c: at(300, 301) })
  })

  it('first save with no layout finished: only the box that was dropped', () => {
    const arrangements = createArrangements()
    arrangements.dropped('v', { c: at(300, 301) }, none, PLAIN)
    expect(arrangements.save('v', ORDER, FOLDS)?.positions).toEqual({ c: at(300, 301) })
  })

  it('the first drop pins the whole view, so a later layout cannot move any of it', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { c: at(300, 301) }, none, PLAIN)
    expect(arrangements.pins('v')?.positions).toEqual({ ...laid, c: at(300, 301) })
  })

  it('a layout over a pinned view leaves every pinned box and places only the new ones', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { c: at(300, 301) }, none, PLAIN)
    // The layout, run again with a new subject `f`, wants everything elsewhere.
    arrangements.placed(
      'v',
      { ...Object.fromEntries(ORDER.map((id) => [id, at(0, 0)])), f: at(60, 60) },
      null,
      {},
      PLAIN,
    )
    const saved = arrangements.save('v', [...ORDER, 'f'], FOLDS)!.positions
    expect(saved.c).toEqual(at(300, 301))
    expect(saved.f).toEqual(at(60, 60))
    expect(saved.a).toEqual(laid.a)
  })

  it('a save pins what a layout placed since the drop, so the next layout cannot move it', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', { a: laid.a }, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    // A box the first layout never drew arrives, and the save goes out with it.
    arrangements.placed('v', { a: at(1, 1), f: at(60, 60) }, null, {}, PLAIN)
    arrangements.save('v', ['a', 'f'], FOLDS)
    arrangements.placed('v', { a: at(0, 0), f: at(0, 0) }, null, {}, PLAIN)
    expect(arrangements.save('v', ['a', 'f'], FOLDS)!.positions).toEqual({
      a: at(1, 1),
      f: at(60, 60),
    })
  })

  it('a save pins the record as sent, so a refused save is sent again with the next one (row 13)', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    arrangements.save('v', ORDER, FOLDS) // the host never accepts it
    arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
    const second = arrangements.save('v', ORDER, FOLDS)!.positions
    expect(second.a).toEqual(at(1, 1))
    expect(second.b).toEqual(at(2, 2))
  })

  it('never writes a box the model no longer has, and keeps the order of the model', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const saved = arrangements.save('v', ['e', 'c', 'a'], FOLDS)!.positions
    expect(Object.keys(saved)).toEqual(['e', 'c', 'a'])
  })

  it('a layout over the whole own picture drops the entries of boxes that left the view', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    // `e` is no longer in the view's matches; the next whole layout forgets it.
    const { e: _gone, ...rest } = laid
    arrangements.placed('v', rest, new Set(Object.keys(rest)), {}, PLAIN)
    expect(Object.keys(arrangements.save('v', ORDER, FOLDS)!.positions).sort()).toEqual([
      'a',
      'b',
      'c',
      'd',
    ])
  })

  it('keeps the entry of a box the picture does not draw but the view still holds', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    // A later layout placed fewer boxes (a fold hides two) but the view holds all five.
    arrangements.placed('v', { a: at(1, 1), b: at(20, 20), c: at(30, 30) }, new Set(ORDER), {}, PLAIN)
    expect(Object.keys(arrangements.save('v', ORDER, FOLDS)!.positions).sort()).toEqual(ORDER)
  })

  it('keeps each view in a record of its own', () => {
    const arrangements = createArrangements()
    arrangements.placed('one', laid, null, {}, PLAIN)
    arrangements.dropped('one', { a: at(1, 1) }, none, PLAIN)
    expect(arrangements.pins('two')).toBeNull()
    expect(arrangements.save('two', ORDER, FOLDS)).toBeNull()
  })

  describe('routes', () => {
    const route = (n: number) => ({ points: [at(n, n), at(n + 1, n + 1)], labelAt: null })
    const routes = { ab: route(1), bc: route(2), cd: route(3) }

    it('are kept with the record', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', laid, null, routes, PLAIN)
      arrangements.dropped('v', { e: at(5, 5) }, new Set(), PLAIN)
      expect(arrangements.save('v', ORDER, FOLDS)!.routes).toEqual(routes)
    })

    it('go for the edges of the boxes a drop moved, and only those', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', laid, null, routes, PLAIN)
      arrangements.dropped('v', { b: at(5, 5) }, new Set(['ab', 'bc']), PLAIN)
      expect(Object.keys(arrangements.save('v', ORDER, FOLDS)!.routes)).toEqual(['cd'])
    })

    it('are left out of the frame where there are none, so a layered save is as it was', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      const frame = layoutPayload(arrangements, 'v', ORDER, FOLDS)!
      expect(frame).not.toHaveProperty('routes')
      expect(Object.keys(frame)).toEqual(['projectionId', 'positions', 'folded', 'unfolded'])
    })
  })

  describe('a folded box (row 4, row 5, #646 writing half)', () => {
    // `fb` folds `m1` and `m2`; the layout, run unfolded, gave all three places.
    const open = { fb: at(100, 100), m1: at(90, 100), m2: at(110, 100), z: at(500, 500) }
    const folded: BoxInfo = {
      members: (id) => (id === 'fb' ? ['m1', 'm2'] : []),
      isBox: () => false,
    }

    it('keeps its hidden parts where they were when a layout places the folded box alone', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', open, null, {}, PLAIN)
      arrangements.dropped('v', { z: at(501, 501) }, none, PLAIN)
      arrangements.placed('v', { fb: at(100, 100), z: at(501, 501) }, new Set(Object.keys(open)), {}, folded)
      const saved = arrangements.save('v', ['fb', 'm1', 'm2', 'z'], FOLDS)!.positions
      expect(saved.m1).toEqual(at(90, 100))
      expect(saved.m2).toEqual(at(110, 100))
    })

    it('moves its hidden parts with it when the layout moves the folded box', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', open, null, {}, PLAIN)
      arrangements.placed('v', { fb: at(160, 130), z: at(500, 500) }, new Set(Object.keys(open)), {}, folded)
      // Not pinned yet (no drop), so the record is the layout's: parts follow.
      arrangements.dropped('v', { z: at(501, 501) }, none, PLAIN)
      const saved = arrangements.save('v', ['fb', 'm1', 'm2', 'z'], FOLDS)!.positions
      expect(saved.m1).toEqual(at(150, 130))
      expect(saved.m2).toEqual(at(170, 130))
    })

    it('carries its parts when the folded box is dragged, so they are not left on one point (row 5)', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', open, null, {}, PLAIN)
      arrangements.dropped('v', { fb: at(200, 250) }, none, folded)
      const saved = arrangements.save('v', ['fb', 'm1', 'm2', 'z'], FOLDS)!.positions
      expect(saved.fb).toEqual(at(200, 250))
      expect(saved.m1).toEqual(at(190, 250))
      expect(saved.m2).toEqual(at(210, 250))
      // Three different places: the parts are not piled on the box.
      expect(new Set([saved.fb, saved.m1, saved.m2].map((p) => `${p!.x},${p!.y}`)).size).toBe(3)
    })

    it('does not invent parts for a folded box that moves, when no layout ever drew them (rule 6)', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', { fb: at(100, 100), z: at(500, 500) }, null, {}, folded)
      // The next layout moves the folded box; its parts have no place to carry.
      arrangements.placed('v', { fb: at(160, 130), z: at(500, 500) }, null, {}, folded)
      arrangements.dropped('v', { z: at(501, 501) }, none, folded)
      const saved = arrangements.save('v', ['fb', 'm1', 'm2', 'z'], FOLDS)!.positions
      expect(saved).not.toHaveProperty('m1')
      expect(saved).not.toHaveProperty('m2')
    })

    it('writes no entry for a part the layout never drew, so there is no junk at the origin (rule 6)', () => {
      const arrangements = createArrangements()
      // Laid out folded from the start: `m1` was never drawn.
      arrangements.placed('v', { fb: at(100, 100), z: at(500, 500) }, null, {}, folded)
      arrangements.dropped('v', { z: at(501, 501) }, none, folded)
      const saved = arrangements.save('v', ['fb', 'm1', 'z'], FOLDS)!.positions
      expect(saved).not.toHaveProperty('m1')
    })
  })

  describe('discard', () => {
    it('empties the record, so there is nothing to pin and nothing to save', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      arrangements.discard('v')
      expect(arrangements.pins('v')).toBeNull()
      expect(arrangements.save('v', ORDER, FOLDS)).toBeNull()
    })

    it('a drop right after a discard, before any layout has finished, starts a record of that box alone', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      arrangements.discard('v')
      arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
      expect(arrangements.save('v', ORDER, FOLDS)!.positions).toEqual({ b: at(2, 2) })
    })

    it('the next drop starts a new record from the layout that followed the discard', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      arrangements.discard('v')
      const fresh = { ...laid, a: at(77, 77) }
      arrangements.placed('v', fresh, null, {}, PLAIN)
      arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
      expect(arrangements.save('v', ORDER, FOLDS)!.positions).toEqual({ ...fresh, b: at(2, 2) })
    })

    it('is undone by genuinely new content from the host, which is taken', () => {
      const arrangements = createArrangements()
      const copy = { positions: laid, routes: {}, folds: undefined }
      arrangements.hosted('v', copy, () => false)
      arrangements.discard('v')
      arrangements.hosted('v', { ...copy, positions: { ...laid, c: at(777, 777) } }, () => false)
      expect(arrangements.pins('v')?.positions.c).toEqual(at(777, 777))
    })

    it('forgets what had been dropped and not saved, so the host\'s new content is not overlaid with it', () => {
      const arrangements = createArrangements()
      const copy = { positions: laid, routes: {}, folds: undefined }
      arrangements.hosted('v', copy, () => false)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      arrangements.discard('v')
      arrangements.hosted('v', { ...copy, positions: { ...laid, c: at(777, 777) } }, () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(laid.a)
    })

    it('forgets which edges the unsaved drop had touched, so new content from the host keeps its routes', () => {
      const arrangements = createArrangements()
      const hostRoutes = { ab: { points: [at(1, 1), at(2, 2)], labelAt: null } }
      arrangements.hosted('v', { positions: laid, routes: hostRoutes, folds: undefined }, () => false)
      arrangements.dropped('v', { a: at(1, 1) }, new Set(['ab']), PLAIN)
      arrangements.discard('v')
      arrangements.hosted(
        'v',
        { positions: { ...laid, c: at(777, 777) }, routes: hostRoutes, folds: undefined },
        () => false,
      )
      expect(arrangements.pins('v')?.routes).toEqual(hostRoutes)
    })

    it('is not undone by the host handing back the copy it already held', () => {
      const arrangements = createArrangements()
      const copy = { positions: laid, routes: {}, folds: undefined }
      arrangements.hosted('v', copy, () => false)
      arrangements.discard('v')
      arrangements.hosted('v', { ...copy }, () => false)
      expect(arrangements.pins('v')).toBeNull()
    })
  })
})

// A model frame replaces the record only if it says something the editor
// neither loaded nor sent, compared by what it says (rule 7).
describe('the host copy', () => {
  const copy = (positions: Record<string, { x: number; y: number }>) => ({
    positions,
    routes: undefined,
    folds: undefined,
  })

  it('is adopted the first time it is seen', () => {
    const arrangements = createArrangements()
    arrangements.hosted('v', copy(laid), () => false)
    expect(arrangements.pins('v')?.positions).toEqual(laid)
  })

  it('does not replace a drop with the copy the editor loaded before the drop', () => {
    const arrangements = createArrangements()
    arrangements.hosted('v', copy(laid), () => false)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    // A later model frame carries the same file, keys written in another order.
    arrangements.hosted('v', copy(Object.fromEntries(Object.entries(laid).reverse())), () => false)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(1, 1))
  })

  it('does not replace the record with the copy it sent', () => {
    const arrangements = createArrangements()
    arrangements.hosted('v', copy(laid), () => false)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
    const sent = arrangements.save('v', ORDER, FOLDS)!
    arrangements.dropped('v', { c: at(3, 3) }, none, PLAIN)
    arrangements.hosted('v', copy(sent.positions), () => false)
    expect(arrangements.pins('v')?.positions.c).toEqual(at(3, 3))
  })

  it('is adopted when it says something new: the host wins for every box this editor has not just dropped', () => {
    // Another tab, or a hand edit of the file, moved `d` and `e`. The file is
    // what is on disk, so it is the newer word on every box the person has not
    // touched since the last save. The one box they dropped since is theirs.
    const arrangements = createArrangements()
    arrangements.hosted('v', copy(laid), () => false)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    arrangements.hosted('v', copy({ ...laid, d: at(999, 999), e: at(998, 998) }), () => false)
    const pins = arrangements.pins('v')!.positions
    expect(pins.d).toEqual(at(999, 999))
    expect(pins.e).toEqual(at(998, 998))
    expect(pins.a).toEqual(at(1, 1))
    // And the unsent drop goes out with the next save, on top of the host's copy.
    expect(arrangements.save('v', ORDER, FOLDS)!.positions).toEqual({
      ...laid,
      a: at(1, 1),
      d: at(999, 999),
      e: at(998, 998),
    })
  })

  it('after an accepted save, a different copy from the host wins outright: nothing of this editor is unsent', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    arrangements.save('v', ORDER, FOLDS)
    // Accepted is the host's word, not the send (#660).
    arrangements.settled('v', true)
    arrangements.hosted('v', copy({ ...laid, a: at(500, 500), b: at(501, 501) }), () => false)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
    expect(arrangements.pins('v')?.positions.b).toEqual(at(501, 501))
  })

  it('a refresh after an accepted save, with the same content, changes nothing and sends nothing (host that refreshes after every save)', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const sent = arrangements.save('v', ORDER, FOLDS)!
    const before = JSON.stringify(arrangements.pins('v'))
    // The host's model frame carries what it was sent, with the folds the save carried.
    arrangements.hosted('v', { positions: sent.positions, routes: sent.routes, folds: FOLDS }, () => false)
    arrangements.hosted('v', { positions: sent.positions, routes: undefined, folds: undefined }, () => false)
    expect(JSON.stringify(arrangements.pins('v'))).toBe(before)
    // A drop made between the save and the refresh survives the refresh.
    arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
    arrangements.hosted('v', { positions: sent.positions, routes: sent.routes, folds: FOLDS }, () => false)
    expect(arrangements.pins('v')?.positions.b).toEqual(at(2, 2))
  })

  it('counts a change of folds alone as news, since the content differs (rule 7)', () => {
    const base = { positions: laid, routes: undefined }
    const same = contentKey(laid, undefined, { folded: ['x'], unfolded: [] })
    expect(same).not.toBe(contentKey(laid, undefined, { folded: [], unfolded: ['x'] }))
    expect(same).not.toBe(contentKey(laid, undefined, undefined))
    // No folds and two empty lists are one copy.
    expect(contentKey(laid, undefined, { folded: [], unfolded: [] })).toBe(
      contentKey(laid, undefined, undefined),
    )
    // The order a host listed the folds in is not content.
    expect(contentKey(laid, undefined, { folded: ['x', 'y'], unfolded: [] })).toBe(
      contentKey(laid, undefined, { folded: ['y', 'x'], unfolded: [] }),
    )
    const arrangements = createArrangements()
    arrangements.hosted('v', { ...base, folds: { folded: [], unfolded: [] } }, () => false)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    arrangements.hosted('v', { ...base, folds: { folded: ['x'], unfolded: [] } }, () => false)
    // New, so adopted (the host's copy replaces the record); the unsent drop stays.
    expect(arrangements.pins('v')?.positions.a).toEqual(at(1, 1))
    expect(arrangements.pins('v')?.positions.b).toEqual(laid.b)
  })

  it('compares routes by content, not by the order a host wrote their keys', () => {
    const r1 = {
      ab: { points: [at(1, 1), at(2, 2)], labelAt: null },
      bc: { points: [at(3, 3), at(4, 4)], labelAt: null },
    }
    const r2 = { bc: r1.bc, ab: r1.ab }
    expect(contentKey(laid, r1, undefined)).toBe(contentKey(laid, r2, undefined))
    // A host that holds no routes says the same as one that holds an empty map.
    expect(contentKey(laid, undefined, undefined)).toBe(contentKey(laid, {}, undefined))
  })

  describe('damaged entries an older save wrote (rule 5)', () => {
    const leaves = (id: string) => id === 'box'

    it('treats two boxes that contain nothing on one point as unsaved', () => {
      const arrangements = createArrangements()
      arrangements.hosted(
        'v',
        copy({ a: at(0, 0), b: at(0, 0), c: at(30, 30), d: at(40, 40) }),
        () => false,
      )
      expect(arrangements.pins('v')?.positions).toEqual({ c: at(30, 30), d: at(40, 40) })
    })

    it('does not count a container and its only part, which share a centre legitimately', () => {
      const arrangements = createArrangements()
      arrangements.hosted(
        'v',
        copy({ box: at(50, 50), only: at(50, 50), c: at(30, 30) }),
        leaves,
      )
      expect(arrangements.pins('v')?.positions).toEqual({
        box: at(50, 50),
        only: at(50, 50),
        c: at(30, 30),
      })
    })

    it('leaves a file with no damage as it is', () => {
      const arrangements = createArrangements()
      arrangements.hosted('v', copy(laid), () => false)
      expect(arrangements.pins('v')?.positions).toEqual(laid)
    })

    it('does not see one folded box with one hidden part at (0,0), which is what the ADR says (rule 6)', () => {
      expect(unpiled({ fb: at(0, 0), m1: at(100, 100) }, () => false)).toEqual({
        fb: at(0, 0),
        m1: at(100, 100),
      })
    })

    it('drops the entries a damaged file shares and nothing else', () => {
      const result = unpiled(
        { a: at(1, 1), b: at(1, 1), c: at(2, 2), box: at(1, 1) },
        leaves,
      )
      expect(Object.keys(result).sort()).toEqual(['box', 'c'])
    })
  })
})

// Review of #657, should-fix 1 to 3.
describe('what a save remembers and what the host may take back', () => {
  const route = { points: [at(1, 1), at(2, 2)], labelAt: null }

  it('remembers the folds it actually sends, so the host\'s echo after a fold change is recognised', () => {
    const arrangements = createArrangements()
    // A file saved folded: the host's copy holds fold `x`.
    arrangements.hosted('v', { positions: laid, routes: undefined, folds: { folded: ['x'], unfolded: [] } }, () => false)
    // The person changed the fold: the workspace's lists are what a save sends.
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const changed = { folded: [], unfolded: ['x'] }
    const sent = arrangements.save('v', ORDER, changed)!
    expect(sent.folds).toEqual(changed)
    expect((arrangements.pins('v') as { folds?: unknown } | null)?.folds).toEqual(changed)
    // The host echoes what it was sent. A second drop is not yet saved.
    arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
    arrangements.hosted('v', { positions: sent.positions, routes: undefined, folds: changed }, () => false)
    // Recognised: nothing replaced, so the drop's neighbours are exactly as they were.
    expect(arrangements.pins('v')?.positions).toEqual({ ...sent.positions, b: at(2, 2) })
    expect((arrangements.pins('v') as { folds?: unknown } | null)?.folds).toEqual(changed)
  })

  it('takes a copy the host goes back to: A, B, A adopts the second A', () => {
    const arrangements = createArrangements()
    const A = { positions: laid, routes: undefined, folds: undefined }
    const B = { positions: { ...laid, c: at(500, 500) }, routes: undefined, folds: undefined }
    arrangements.hosted('v', A, () => false)
    arrangements.hosted('v', B, () => false)
    expect(arrangements.pins('v')?.positions.c).toEqual(at(500, 500))
    arrangements.hosted('v', A, () => false)
    expect(arrangements.pins('v')?.positions.c).toEqual(laid.c)
  })

  it('takes a copy reverted to what was opened, even after saves and their echoes', () => {
    const arrangements = createArrangements()
    const opened = { positions: laid, routes: undefined, folds: undefined }
    arrangements.hosted('v', opened, () => false)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const s1 = arrangements.save('v', ORDER, FOLDS)!
    arrangements.hosted('v', { positions: s1.positions, routes: undefined, folds: FOLDS }, () => false)
    // The file is put back to what it was when the editor opened it.
    arrangements.hosted('v', opened, () => false)
    expect(arrangements.pins('v')?.positions.a).toEqual(laid.a)
  })

  it('still changes nothing for a host that shows every save back, however often', () => {
    const arrangements = createArrangements()
    arrangements.hosted('v', { positions: laid, routes: undefined, folds: undefined }, () => false)
    for (let i = 1; i <= 4; i += 1) {
      arrangements.dropped('v', { a: at(i, i) }, none, PLAIN)
      const s = arrangements.save('v', ORDER, FOLDS)!
      const before = JSON.stringify(arrangements.pins('v'))
      for (let again = 0; again < 2; again += 1) {
        arrangements.hosted('v', { positions: s.positions, routes: undefined, folds: FOLDS }, () => false)
      }
      expect(JSON.stringify(arrangements.pins('v'))).toBe(before)
    }
  })

  // A copy this editor sent is never news, however late its echo arrives (S1 of
  // the review of #657): only a copy it never sent replaces the record.
  const echo = (arrangements: ReturnType<typeof createArrangements>, s: { positions: Record<string, { x: number; y: number }> }) =>
    arrangements.hosted('v', { positions: s.positions, routes: undefined, folds: FOLDS }, () => false)

  it('S1 and S2 sent, the host shows S2 then S1: the record stays at S2', () => {
    const arrangements = createArrangements()
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const s1 = arrangements.save('v', ORDER, FOLDS)!
    arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
    const s2 = arrangements.save('v', ORDER, FOLDS)!
    echo(arrangements, s2)
    echo(arrangements, s1)
    expect(arrangements.pins('v')?.positions).toEqual(s2.positions)
    expect(arrangements.pins('v')?.positions.b).toEqual(at(2, 2))
  })

  it('the same with a drop between the two echoes: S2 and the drop are both kept', () => {
    const arrangements = createArrangements()
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const s1 = arrangements.save('v', ORDER, FOLDS)!
    arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
    const s2 = arrangements.save('v', ORDER, FOLDS)!
    echo(arrangements, s2)
    arrangements.dropped('v', { c: at(3, 3) }, none, PLAIN)
    echo(arrangements, s1)
    expect(arrangements.pins('v')?.positions).toEqual({ ...s2.positions, c: at(3, 3) })
  })

  it('20 saves unechoed, then the echoes in order: the record never moves off save 20, and a late echo of 1 later changes nothing', () => {
    const arrangements = createArrangements()
    const saves: { positions: Record<string, { x: number; y: number }> }[] = []
    for (let i = 1; i <= 20; i += 1) {
      arrangements.dropped('v', { a: at(i, i) }, none, PLAIN)
      saves.push(arrangements.save('v', ORDER, FOLDS)!)
    }
    for (const s of saves) {
      echo(arrangements, s)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(20, 20))
    }
    echo(arrangements, saves[0]!)
    arrangements.dropped('v', { b: at(5, 5) }, none, PLAIN)
    const next = arrangements.save('v', ORDER, FOLDS)!
    expect(next.positions.a).toEqual(at(20, 20))
    expect(next.positions.b).toEqual(at(5, 5))
  })

  it('two unechoed sends and their echoes in order change nothing', () => {
    const arrangements = createArrangements()
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const s1 = arrangements.save('v', ORDER, FOLDS)!
    arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
    const s2 = arrangements.save('v', ORDER, FOLDS)!
    echo(arrangements, s1)
    expect(arrangements.pins('v')?.positions).toEqual(s2.positions)
    echo(arrangements, s2)
    expect(arrangements.pins('v')?.positions).toEqual(s2.positions)
  })

  it('a copy this editor never sent is still news, however many it has sent since', () => {
    const arrangements = createArrangements()
    for (let i = 1; i <= 30; i += 1) {
      arrangements.dropped('v', { a: at(i, i) }, none, PLAIN)
      echo(arrangements, arrangements.save('v', ORDER, FOLDS)!)
    }
    arrangements.hosted('v', { positions: { ...laid, a: at(900, 900) }, routes: undefined, folds: FOLDS }, () => false)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(900, 900))
  })

  it('a copy sent earlier is still not news after the host showed a copy this editor never sent', () => {
    const arrangements = createArrangements()
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const s1 = arrangements.save('v', ORDER, FOLDS)!
    arrangements.hosted('v', { positions: { ...laid, d: at(999, 999) }, routes: undefined, folds: FOLDS }, () => false)
    expect(arrangements.pins('v')?.positions.d).toEqual(at(999, 999))
    echo(arrangements, s1)
    expect(arrangements.pins('v')?.positions.d).toEqual(at(999, 999))
  })

  it('what is remembered is capped, oldest first: past the cap the recent saves are still recognised, late', () => {
    const arrangements = createArrangements()
    const saves: { positions: Record<string, { x: number; y: number }> }[] = []
    for (let i = 1; i <= 1100; i += 1) {
      arrangements.dropped('v', { a: at(i, i) }, none, PLAIN)
      saves.push(arrangements.save('v', ORDER, FOLDS)!)
    }
    // The newest, and one from the middle of the last thousand, show late.
    echo(arrangements, saves[1099]!)
    echo(arrangements, saves[1050]!)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(1100, 1100))
  })

  it('a save sent after the one being shown is still waited for: its echo changes nothing either', () => {
    const arrangements = createArrangements()
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const s1 = arrangements.save('v', ORDER, FOLDS)!
    arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
    const s2 = arrangements.save('v', ORDER, FOLDS)!
    arrangements.hosted('v', { positions: s1.positions, routes: undefined, folds: FOLDS }, () => false)
    arrangements.hosted('v', { positions: s2.positions, routes: undefined, folds: FOLDS }, () => false)
    expect(arrangements.pins('v')?.positions).toEqual(s2.positions)
  })

  it('a host copy replaces the layout the last finished layout drew: the next save has none of the drawn places the copy lacks', () => {
    // `drawn` held `z`; the host's copy has no `z`. It must not come back. (`a` is the unsent drop, which stays.)
    const arrangements = createArrangements()
    arrangements.placed('v', { ...laid, z: at(60, 60) }, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    arrangements.hosted('v', { positions: { a: at(7, 7), b: at(8, 8) }, routes: undefined, folds: undefined }, () => false)
    expect(arrangements.save('v', [...ORDER, 'z'], FOLDS)!.positions).toEqual({ a: at(1, 1), b: at(8, 8) })
  })

  it('a save clears what the last layout drew: a box that left the model and came back is not written at its old place', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', { ...laid, gone: at(70, 70) }, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    // `gone` is no longer in the model: the save leaves it out.
    expect(arrangements.save('v', ORDER, FOLDS)!.positions.gone).toBeUndefined()
    // A layout that does not place it passes, and the box returns to the model.
    arrangements.placed('v', laid, null, {}, PLAIN)
    expect(arrangements.save('v', [...ORDER, 'gone'], FOLDS)!.positions.gone).toBeUndefined()
  })

  it('a layout that lands over a view dropped on before it was ever laid out drops the routes of the edges the drop touched', () => {
    const arrangements = createArrangements()
    arrangements.dropped('v', { c: at(300, 300) }, new Set(['ab']), PLAIN)
    arrangements.placed('v', { ...laid, c: at(0, 0) }, null, { ab: route, bc: route }, PLAIN)
    // `ab` was computed for where `c` was before the drop; `bc` was not touched.
    expect(Object.keys(arrangements.pins('v')!.routes)).toEqual(['bc'])
  })

  it('a layout over a view that was already pinned leaves the pinned routes as they were', () => {
    const arrangements = createArrangements()
    arrangements.hosted('v', { positions: laid, routes: { ab: route }, folds: undefined }, () => false)
    arrangements.placed('v', laid, null, { ab: { points: [at(9, 9), at(8, 8)], labelAt: null }, bc: route }, PLAIN)
    expect(arrangements.pins('v')!.routes).toEqual({ ab: route })
  })
})

// Slice 3 (#646): the record is where saved folds are read from.
describe('the folds the record holds', () => {
  const A = { positions: laid, routes: undefined, folds: { folded: ['fb'], unfolded: ['u'] } }

  it('a copy that is news says so, and its folds are the record\'s', () => {
    const arrangements = createArrangements()
    expect(arrangements.hosted('v', A, () => false)).toBe(true)
    expect(arrangements.foldsOf('v')).toEqual({ folded: ['fb'], unfolded: ['u'] })
  })

  it('a copy that is not news says so: the same copy, an echo of a save, an old echo', () => {
    const arrangements = createArrangements()
    arrangements.hosted('v', A, () => false)
    expect(arrangements.hosted('v', { ...A }, () => false)).toBe(false)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const sent = arrangements.save('v', ORDER, { folded: ['x'], unfolded: [] })!
    const echo = { positions: sent.positions, routes: undefined, folds: { folded: ['x'], unfolded: [] } }
    expect(arrangements.hosted('v', echo, () => false)).toBe(false)
    expect(arrangements.hosted('v', echo, () => false)).toBe(false)
  })

  it('a copy that changes only the folds is news, and the folds follow', () => {
    const arrangements = createArrangements()
    arrangements.hosted('v', A, () => false)
    expect(
      arrangements.hosted('v', { ...A, folds: { folded: [], unfolded: ['u', 'w'] } }, () => false),
    ).toBe(true)
    expect(arrangements.foldsOf('v')).toEqual({ folded: [], unfolded: ['u', 'w'] })
  })

  it('what a save sent is what the record holds, so a return to the view reads the folds that went out', () => {
    const arrangements = createArrangements()
    arrangements.hosted('v', A, () => false)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    arrangements.save('v', ORDER, { folded: ['fb', 'g'], unfolded: [] })
    expect(arrangements.foldsOf('v')).toEqual({ folded: ['fb', 'g'], unfolded: [] })
  })

  it('a view with no record holds no folds, and Discard takes them away; the old copy does not bring them back', () => {
    const arrangements = createArrangements()
    expect(arrangements.foldsOf('v')).toBeNull()
    arrangements.hosted('v', A, () => false)
    arrangements.discard('v')
    expect(arrangements.foldsOf('v')).toBeNull()
    expect(arrangements.hosted('v', { ...A }, () => false)).toBe(false)
    expect(arrangements.foldsOf('v')).toBeNull()
    // New content from the host is taken, folds with it.
    expect(
      arrangements.hosted('v', { ...A, folds: { folded: ['other'], unfolded: [] } }, () => false),
    ).toBe(true)
    expect(arrangements.foldsOf('v')).toEqual({ folded: ['other'], unfolded: [] })
  })

  it('a copy without folds holds none: the view goes back to its default', () => {
    const arrangements = createArrangements()
    arrangements.hosted('v', A, () => false)
    arrangements.hosted('v', { positions: { ...laid, c: at(1, 1) }, routes: undefined, folds: undefined }, () => false)
    expect(arrangements.foldsOf('v')).toBeNull()
    expect(arrangements.pins('v')).not.toBeNull()
  })

  it('a sidecar that names folds but pins nothing leaves no record, so its folds are not held (a hand-written file)', () => {
    const arrangements = createArrangements()
    // `positions: {}` is a valid file; every entry taken for damage is the same.
    expect(arrangements.hosted('v', { positions: {}, routes: undefined, folds: { folded: ['fb'], unfolded: [] } }, () => false)).toBe(true)
    expect(arrangements.pins('v')).toBeNull()
    expect(arrangements.foldsOf('v')).toBeNull()
    const piled = { a: at(5, 5), b: at(5, 5) }
    arrangements.hosted('w', { positions: piled, routes: undefined, folds: { folded: ['fb'], unfolded: [] } }, () => false)
    expect(arrangements.foldsOf('w')).toBeNull()
  })

  it('no sidecar at all is not news', () => {
    const arrangements = createArrangements()
    expect(arrangements.hosted('v', { positions: undefined, routes: undefined, folds: undefined }, () => false)).toBe(false)
  })
})

// `saveLayout()` (#642): a save on request needs a record, and a view nobody
// has dragged on holds only what its last layout drew.
describe('pinning the whole view on request (#642)', () => {
  it('a view never arranged is pinned as its last layout drew it, and the save names every box', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    expect(arrangements.pins('v')).toBeNull()
    expect(arrangements.pinWhole('v')).toBe(true)
    expect(arrangements.pins('v')?.positions).toEqual(laid)
    expect(arrangements.save('v', ORDER, FOLDS)?.positions).toEqual(laid)
    // Laid out again after the save: the view is pinned, the layout moves nothing.
    arrangements.placed('v', Object.fromEntries(ORDER.map((id) => [id, at(0, 0)])), null, {}, PLAIN)
    expect(arrangements.pins('v')?.positions).toEqual(laid)
  })

  it('a record that holds only some of the boxes is saved whole: the rest come from the layout, and all are pinned', () => {
    const arrangements = createArrangements()
    // The file has two entries of five; the layout over it drew all five.
    arrangements.hosted('v', { positions: { a: at(1, 1), b: at(2, 2) }, routes: undefined, folds: undefined }, () => false)
    arrangements.placed('v', laid, null, {}, PLAIN)
    expect(Object.keys(arrangements.pins('v')!.positions).sort()).toEqual(['a', 'b'])
    expect(arrangements.pinWhole('v')).toBe(true)
    const saved = arrangements.save('v', ORDER, FOLDS)!
    expect(saved.positions).toEqual({ a: at(1, 1), b: at(2, 2), c: at(30, 30), d: at(40, 40), e: at(50, 50) })
    expect(Object.keys(arrangements.pins('v')!.positions).sort()).toEqual(ORDER)
  })

  it('a view dropped on before any layout landed has no whole record: false, and the record is untouched', () => {
    const arrangements = createArrangements()
    arrangements.dropped('v', { c: at(300, 301) }, none, PLAIN)
    expect(arrangements.pinWhole('v')).toBe(false)
    expect(arrangements.pins('v')?.positions).toEqual({ c: at(300, 301) })
    // The drop's own save still goes out as it did.
    expect(arrangements.save('v', ORDER, FOLDS)!.positions).toEqual({ c: at(300, 301) })
  })

  it('nothing pinned and no layout finished (still running, or just discarded): false until one lands', () => {
    const arrangements = createArrangements()
    expect(arrangements.pinWhole('never-seen')).toBe(false)
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { c: at(1, 2) }, none, PLAIN)
    arrangements.discard('v')
    expect(arrangements.pinWhole('v')).toBe(false)
    expect(arrangements.pins('v')).toBeNull()
    // The relayout Discard started lands: there is a record to save again.
    arrangements.placed('v', { ...laid, c: at(9, 9) }, null, {}, PLAIN)
    expect(arrangements.pinWhole('v')).toBe(true)
    expect(arrangements.save('v', ORDER, FOLDS)?.positions.c).toEqual(at(9, 9))
  })

  it('asked again after a save it saves the same record again, and the host showing it back changes nothing', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.pinWhole('v')
    const first = arrangements.save('v', ORDER, FOLDS)!
    expect(arrangements.pinWhole('v')).toBe(true)
    const second = arrangements.save('v', ORDER, FOLDS)!
    expect(second).toEqual(first)
    // The host shows it back, once or on every save: not news.
    expect(arrangements.hosted('v', { positions: first.positions, routes: undefined, folds: undefined }, () => false)).toBe(false)
    expect(arrangements.pins('v')?.positions).toEqual(laid)
  })

  it('pinning leaves the folds to the save that goes out', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.pinWhole('v')
    const folds = { folded: ['x'], unfolded: [] }
    expect(arrangements.save('v', ORDER, folds)?.folds).toEqual(folds)
    expect(arrangements.foldsOf('v')).toEqual(folds)
  })

  it('a file naming some of the boxes is not the whole view until a layout has landed in this editor', () => {
    const arrangements = createArrangements()
    arrangements.hosted('v', { positions: { a: at(1, 1), b: at(2, 2) }, routes: undefined, folds: undefined }, () => false)
    expect(arrangements.pinWhole('v')).toBe(false)
    arrangements.placed('v', laid, null, {}, PLAIN)
    expect(arrangements.pinWhole('v')).toBe(true)
    // A later host copy does not make the view unlaid: the screen is laid out.
    arrangements.hosted('v', { positions: { a: at(7, 7) }, routes: undefined, folds: undefined }, () => false)
    expect(arrangements.pinWhole('v')).toBe(true)
    // Discard empties the record and the wait begins again.
    arrangements.discard('v')
    expect(arrangements.pinWhole('v')).toBe(false)
  })

  it('a snapshot puts the record back exactly: pins, unsent drops, remembered sends, folds', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { c: at(300, 301) }, new Set(['e1']), PLAIN)
    const snap = arrangements.snapshot('v')
    const pins = arrangements.pins('v')
    arrangements.pinWhole('v')
    const saved = arrangements.save('v', ORDER, { folded: ['x'], unfolded: [] })!
    arrangements.restore('v', snap)
    expect(arrangements.pins('v')).toEqual(pins)
    expect(arrangements.foldsOf('v')).toBeNull()
    expect(arrangements.snapshot('v')).toEqual(snap)
    // What was never sent is news again if a host shows it, and the unsent drop still wins over a differing copy.
    expect(arrangements.hosted('v', { positions: saved.positions, routes: saved.routes, folds: saved.folds ?? undefined }, () => false)).toBe(true)
    expect(arrangements.pins('v')?.positions.c).toEqual(at(300, 301))
    // A view with no record is left alone.
    expect(arrangements.snapshot('nobody')).toBeNull()
    expect(() => arrangements.restore('nobody', null)).not.toThrow()
  })
})

describe('which views left the list (#668)', () => {
  it('names the ones that were listed and are not, and hands back the list now in force', () => {
    const next = viewsThatLeft(new Set(['a', 'b', 'c']), ['b', 'c', 'd'])
    expect(next.left).toEqual(['a'])
    expect([...next.known].sort()).toEqual(['b', 'c', 'd'])
  })

  it('names nothing for the first list, for the same list, a renamed view (same id) or a view removed and re-added in one frame', () => {
    expect(viewsThatLeft(new Set(), ['a']).left).toEqual([])
    expect(viewsThatLeft(new Set(['a', 'b']), ['b', 'a']).left).toEqual([])
    expect(viewsThatLeft(new Set(['a']), ['a']).left).toEqual([])
  })

  it('names every view when the list empties', () => {
    expect(viewsThatLeft(new Set(['a', 'b']), []).left).toEqual(['a', 'b'])
  })
})

// #660: a drop is written when its save lands, not when it is sent. Until the
// host answers, and after it refuses, a copy the host comes back with is drawn
// under the drop instead of over it. Only for a host known to answer: one that
// has not answered yet is taken to land a save when it is sent (the review of
// #684, B1).
describe('a drop is written when its save lands (#660)', () => {
  const copy = (positions: Record<string, { x: number; y: number }>) => ({
    positions,
    routes: undefined,
    folds: undefined,
  })
  const other = { ...laid, a: at(500, 500), b: at(501, 501) }
  /** A host that has answered a save on this connection. */
  const answering = () => {
    const arrangements = createArrangements()
    arrangements.settled(undefined, true)
    return arrangements
  }
  const dropped = (arrangements = answering(), view = 'v') => {
    arrangements.placed(view, laid, null, {}, PLAIN)
    arrangements.hosted(view, copy(laid), () => false)
    arrangements.dropped(view, { a: at(1, 1) }, new Set(['e1']), PLAIN)
    arrangements.save(view, ORDER, FOLDS)
    return arrangements
  }

  it('a save nobody has answered yet keeps its drop over a different copy from the host', () => {
    const arrangements = dropped()
    arrangements.hosted('v', copy(other), () => false)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(1, 1))
    expect(arrangements.pins('v')?.positions.b).toEqual(at(501, 501))
  })

  it('a refused save hands its drops back: the host copy is drawn under them and the next save carries them', () => {
    const arrangements = dropped()
    arrangements.settled('v', false)
    expect(arrangements.flying()).toEqual([])
    arrangements.hosted(
      'v',
      { positions: other, routes: { e1: { points: [at(0, 0)], labelAt: null }, e2: { points: [at(1, 1)], labelAt: null } }, folds: undefined },
      () => false,
    )
    expect(arrangements.pins('v')?.positions.a).toEqual(at(1, 1))
    // The route of an edge the drop touched is not taken from the other copy.
    expect(Object.keys(arrangements.pins('v')!.routes)).toEqual(['e2'])
    expect(arrangements.save('v', ORDER, FOLDS)!.positions).toEqual({ ...other, a: at(1, 1) })
    // That save landing is what makes the drop written.
    arrangements.settled('v', true)
    arrangements.hosted('v', copy({ ...laid, a: at(9, 9) }), () => false)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(9, 9))
  })

  it('the edges a save in the air carried are not taken from a copy, nor are its boxes', () => {
    const arrangements = dropped()
    const routes = { e1: { points: [at(0, 0)], labelAt: null }, e2: { points: [at(1, 1)], labelAt: null } }
    arrangements.hosted('v', { positions: other, routes, folds: undefined }, () => false)
    expect(Object.keys(arrangements.pins('v')!.routes)).toEqual(['e2'])
    // Once it landed the host's route is the host's.
    arrangements.settled('v', true)
    arrangements.hosted('v', { positions: { ...other, c: at(5, 5) }, routes, folds: undefined }, () => false)
    expect(Object.keys(arrangements.pins('v')!.routes).sort()).toEqual(['e1', 'e2'])
  })

  it('the host handing a save back says it landed: it holds nothing off, and stays in the queue for its answer', () => {
    const arrangements = answering()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const sent = arrangements.save('v', ORDER, FOLDS)!
    expect(arrangements.flying()).toEqual(['v'])
    arrangements.hosted('v', { positions: sent.positions, routes: sent.routes, folds: sent.folds ?? undefined }, () => false)
    expect(arrangements.flying()).toEqual([])
    expect(arrangements.queued()).toBe(1)
    arrangements.hosted('v', copy(other), () => false)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
  })

  it('answers are taken oldest first, one per save', () => {
    const arrangements = dropped()
    arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
    arrangements.save('v', ORDER, FOLDS)
    // The first save landed, the second was refused: only b is unwritten.
    arrangements.settled('v', true)
    arrangements.settled('v', false)
    arrangements.hosted('v', copy({ ...laid, a: at(500, 500), b: at(501, 501) }), () => false)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
    expect(arrangements.pins('v')?.positions.b).toEqual(at(2, 2))
    // An answer with no save waiting changes nothing.
    expect(() => arrangements.settled('v', false)).not.toThrow()
    expect(() => arrangements.settled('nobody', false)).not.toThrow()
  })

  it('a connection that went leaves every unanswered save unwritten, and the host unproven', () => {
    const arrangements = dropped()
    arrangements.unanswered()
    expect(arrangements.flying()).toEqual([])
    expect(arrangements.queued()).toBe(0)
    // A late answer for it has nothing to take the drop away with.
    arrangements.settled('v', true)
    arrangements.hosted('v', copy(other), () => false)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(1, 1))
    // On the new connection a save is kept only once the host has answered.
    const fresh = dropped()
    fresh.unanswered()
    fresh.dropped('v', { b: at(2, 2) }, none, PLAIN)
    fresh.save('v', ORDER, FOLDS)
    expect(fresh.queued()).toBe(0)
  })

  it('a send put back by restore is not waiting for an answer, and a discard hands nothing back', () => {
    const arrangements = answering()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
    const before = arrangements.snapshot('v')
    arrangements.save('v', ORDER, FOLDS)
    arrangements.restore('v', before)
    expect(arrangements.flying()).toEqual([])
    expect(arrangements.queued()).toBe(0)
    arrangements.save('v', ORDER, FOLDS)
    arrangements.discard('v')
    // The answer still has a save to answer, so a later one stays in step.
    expect(arrangements.queued()).toBe(1)
    arrangements.settled('v', false)
    arrangements.hosted('v', copy(other), () => false)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
  })

  it('Discard with a save unanswered: a refusal hands back nothing, and the next answers stay in step', () => {
    const arrangements = dropped()
    arrangements.discard('v')
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { c: at(3, 3) }, none, PLAIN)
    arrangements.save('v', ORDER, FOLDS)
    arrangements.settled('v', false)
    arrangements.settled('v', false)
    arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
    arrangements.hosted('v', copy({ ...laid, a: at(500, 500), c: at(502, 502) }), () => false)
    // The discarded drop of a is not the reviewer's any more; the second save's c is.
    expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
    expect(arrangements.pins('v')?.positions.c).toEqual(at(3, 3))
  })

  describe('a host that never answers (the review of #684, B1)', () => {
    it('is not asked to: a save is landed when it is sent, and a copy the host shows next is drawn', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.hosted('v', copy(laid), () => false)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      expect(arrangements.flying()).toEqual([])
      expect(arrangements.queued()).toBe(0)
      // Another writer moved a box this editor dropped, and the host shows it.
      arrangements.hosted('v', copy(other), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
      // The next save does not write the old position over theirs.
      arrangements.dropped('v', { c: at(7, 7) }, none, PLAIN)
      expect(arrangements.save('v', ORDER, FOLDS)!.positions).toEqual({ ...other, c: at(7, 7) })
    })

    it('stays that way however many saves go unanswered: nothing is kept', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', laid, null, {}, PLAIN)
      for (let i = 0; i < FLIGHTS_KEPT * 3; i += 1) {
        arrangements.dropped('v', { a: at(i, i) }, none, PLAIN)
        arrangements.save('v', ORDER, FOLDS)
      }
      expect(arrangements.queued()).toBe(0)
    })

    it('is trusted from its first answer: what is sent after it is kept, and the answers owed for what went before are let by', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      // The answer to the first, which was not kept: the host answers.
      arrangements.settled('v', true)
      arrangements.dropped('v', { c: at(3, 3) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      expect(arrangements.queued()).toBe(1)
      // The second save's answer is not the third's, even refused.
      arrangements.settled('v', false)
      expect(arrangements.flying()).toEqual(['v'])
      // The third's own answer, refused, hands c back.
      arrangements.settled('v', false)
      expect(arrangements.flying()).toEqual([])
      arrangements.hosted('v', copy({ ...laid, a: at(500, 500), b: at(501, 501), c: at(502, 502) }), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
      expect(arrangements.pins('v')?.positions.b).toEqual(at(501, 501))
      expect(arrangements.pins('v')?.positions.c).toEqual(at(3, 3))
    })

    it('a connection that went owes nothing from before: the answers of the next one are counted afresh', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      arrangements.unanswered()
      arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      arrangements.settled('v', true)
      arrangements.dropped('v', { c: at(3, 3) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      // The answer to the third is its own, not one left over from before.
      arrangements.settled('v', false)
      expect(arrangements.flying()).toEqual([])
      arrangements.hosted('v', copy({ ...laid, c: at(502, 502) }), () => false)
      expect(arrangements.pins('v')?.positions.c).toEqual(at(3, 3))
    })

    it('the first save of a connection has that behaviour even on a host that answers: refused, its drops are not kept', () => {
      const arrangements = createArrangements()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      arrangements.settled('v', false)
      arrangements.hosted('v', copy(other), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
    })
  })

  describe('a host that declares it answers every save in its ready frame', () => {
    const firstSave = (arrangements: ReturnType<typeof createArrangements>) => {
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.hosted('v', copy(laid), () => false)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      return arrangements.save('v', ORDER, FOLDS)!
    }

    it('keeps the first save of the connection for its answer, and a refusal hands its drops back', () => {
      const arrangements = createArrangements()
      arrangements.declared()
      firstSave(arrangements)
      expect(arrangements.queued()).toBe(1)
      arrangements.hosted('v', copy(other), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(1, 1))
      arrangements.settled('v', false)
      arrangements.hosted('v', copy({ ...other, c: at(5, 5) }), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(1, 1))
      // The next save writes it, over what the other writer left.
      expect(arrangements.save('v', ORDER, FOLDS)!.positions).toEqual({ ...other, c: at(5, 5), a: at(1, 1) })
      arrangements.settled('v', true)
      arrangements.hosted('v', copy({ ...laid, a: at(9, 9) }), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(9, 9))
    })

    it('owes nothing: the answer to a save is its own, from the first', () => {
      const arrangements = createArrangements()
      arrangements.declared()
      firstSave(arrangements)
      arrangements.settled('v', true)
      expect(arrangements.queued()).toBe(0)
      arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      arrangements.settled('v', false)
      arrangements.hosted('v', copy({ ...laid, b: at(501, 501) }), () => false)
      expect(arrangements.pins('v')?.positions.b).toEqual(at(2, 2))
    })

    it('a save the host echoed is not handed back when the connection drops: the other writer\'s move of its box stands', () => {
      const arrangements = createArrangements()
      arrangements.declared()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.hosted('v', copy(laid), () => false)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      const sent = arrangements.save('v', ORDER, FOLDS)!
      // The host hands back exactly what was sent: the save landed, its answer is still to come.
      arrangements.hosted('v', { positions: sent.positions, routes: sent.routes, folds: sent.folds ?? undefined }, () => false)
      expect(arrangements.flying()).toEqual([])
      arrangements.unanswered()
      // On the new connection another writer has moved the box.
      arrangements.declared()
      arrangements.hosted('v', copy(other), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
      // And nothing of the old drop goes out with the next save.
      arrangements.dropped('v', { c: at(7, 7) }, none, PLAIN)
      expect(arrangements.save('v', ORDER, FOLDS)!.positions.a).toEqual(at(500, 500))
    })

    it('does not survive the connection: the next one is unproven until its ready declares again', () => {
      const arrangements = createArrangements()
      arrangements.declared()
      arrangements.unanswered()
      firstSave(arrangements)
      expect(arrangements.queued()).toBe(0)
      arrangements.declared()
      arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      expect(arrangements.queued()).toBe(1)
    })

    it('a host that never declares is as it was: unproven until it answers', () => {
      const arrangements = createArrangements()
      firstSave(arrangements)
      expect(arrangements.queued()).toBe(0)
      arrangements.settled('v', false)
      arrangements.hosted('v', copy(other), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
    })

    it('declaring and then never answering costs B1 again, bounded: a drop is held off until 64 saves have followed it', () => {
      const arrangements = createArrangements()
      arrangements.declared()
      firstSave(arrangements)
      arrangements.hosted('v', copy(other), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(1, 1))
      for (let i = 0; i < FLIGHTS_KEPT; i += 1) {
        arrangements.dropped('v', { b: at(2 + i, 2 + i) }, none, PLAIN)
        arrangements.save('v', ORDER, FOLDS)
      }
      expect(arrangements.queued()).toBe(FLIGHTS_KEPT)
      // The first save has left the queue, taken as landed: its box follows the other writer again.
      arrangements.hosted('v', copy({ ...other, a: at(600, 600) }), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(600, 600))
    })
  })

  describe('an answer that names no view (the review of #684, S1)', () => {
    it('is for the oldest save unanswered, whatever view it was for', () => {
      const arrangements = answering()
      dropped(arrangements, 'v')
      dropped(arrangements, 'w')
      expect([...arrangements.flying()].sort()).toEqual(['v', 'w'])
      arrangements.settled(undefined, false)
      expect(arrangements.flying()).toEqual(['w'])
      arrangements.settled(undefined, true)
      expect(arrangements.flying()).toEqual([])
      // v was refused, w landed.
      arrangements.hosted('v', copy(other), () => false)
      arrangements.hosted('w', copy(other), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(1, 1))
      expect(arrangements.pins('w')?.positions.a).toEqual(at(500, 500))
    })

    it('one that names a view is for the oldest save of that view', () => {
      const arrangements = answering()
      dropped(arrangements, 'v')
      dropped(arrangements, 'w')
      settleLayoutSave(arrangements, { ok: false, projectionId: 'w' })
      expect(arrangements.flying()).toEqual(['v'])
      settleLayoutSave(arrangements, { ok: true })
      expect(arrangements.flying()).toEqual([])
      arrangements.hosted('w', copy(other), () => false)
      arrangements.hosted('v', copy(other), () => false)
      expect(arrangements.pins('w')?.positions.a).toEqual(at(1, 1))
      expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
    })

    it('a view forgotten keeps its place in the queue, and hands nothing to one that returns under its id', () => {
      const arrangements = answering()
      dropped(arrangements, 'v')
      dropped(arrangements, 'w')
      arrangements.forget('v')
      expect(arrangements.flying()).toEqual(['w'])
      // The view comes back under its id, then the answer to its old save comes.
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.settled(undefined, false)
      expect(arrangements.queued()).toBe(1)
      arrangements.hosted('v', copy(other), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
    })
  })

  describe('an echo before the answer (the review of #684, S2)', () => {
    it('leaves the answers in step: a later refusal still hands its drop back', () => {
      const arrangements = answering()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.hosted('v', copy(laid), () => false)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      const one = arrangements.save('v', ORDER, FOLDS)!
      // The host's next copy is exactly what the first save sent.
      arrangements.hosted('v', { positions: one.positions, routes: one.routes, folds: one.folds ?? undefined }, () => false)
      arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      // The answers come: the first landed, the second was refused.
      arrangements.settled('v', true)
      arrangements.settled('v', false)
      arrangements.hosted('v', copy({ ...laid, a: at(500, 500), b: at(501, 501) }), () => false)
      expect(arrangements.pins('v')?.positions.b).toEqual(at(2, 2))
      expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
    })

    it('a save an echo landed is not handed back by a refusal that follows it', () => {
      const arrangements = answering()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      const one = arrangements.save('v', ORDER, FOLDS)!
      arrangements.hosted('v', { positions: one.positions, routes: one.routes, folds: one.folds ?? undefined }, () => false)
      arrangements.settled('v', false)
      arrangements.hosted('v', copy(other), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
    })

    it('lands the saves before it on its own view, and only those', () => {
      const arrangements = answering()
      dropped(arrangements, 'w')
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      arrangements.dropped('v', { b: at(2, 2) }, none, PLAIN)
      const two = arrangements.save('v', ORDER, FOLDS)!
      arrangements.dropped('v', { c: at(3, 3) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      expect(arrangements.queued()).toBe(4)
      // The copy of v that is the second save: the first and second landed.
      arrangements.hosted('v', { positions: two.positions, routes: two.routes, folds: two.folds ?? undefined }, () => false)
      expect([...arrangements.flying()].sort()).toEqual(['v', 'w'])
      arrangements.hosted('v', copy({ ...laid, a: at(500, 500), b: at(501, 501), c: at(502, 502) }), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
      expect(arrangements.pins('v')?.positions.b).toEqual(at(501, 501))
      // The third is still in the air, and so is w's.
      expect(arrangements.pins('v')?.positions.c).toEqual(at(3, 3))
      arrangements.hosted('w', copy(other), () => false)
      expect(arrangements.pins('w')?.positions.a).toEqual(at(1, 1))
    })
  })

  describe('how many saves may wait (the review of #684)', () => {
    it('never more than FLIGHTS_KEPT: past it the oldest is taken as landed, and its answer is let by', () => {
      const arrangements = answering()
      arrangements.placed('v', laid, null, {}, PLAIN)
      arrangements.dropped('v', { a: at(1, 1) }, none, PLAIN)
      arrangements.save('v', ORDER, FOLDS)
      for (let i = 0; i < FLIGHTS_KEPT; i += 1) {
        arrangements.dropped('v', { b: at(2 + i, 2 + i) }, none, PLAIN)
        arrangements.save('v', ORDER, FOLDS)
        expect(arrangements.queued()).toBeLessThanOrEqual(FLIGHTS_KEPT)
      }
      expect(arrangements.queued()).toBe(FLIGHTS_KEPT)
      // The first save's answer, refused, is the one let by: a is not handed back.
      arrangements.settled('v', false)
      expect(arrangements.queued()).toBe(FLIGHTS_KEPT)
      arrangements.hosted('v', copy({ ...laid, a: at(500, 500), b: at(501, 501) }), () => false)
      expect(arrangements.pins('v')?.positions.a).toEqual(at(500, 500))
      // The next answer is the second save's own.
      arrangements.settled('v', false)
      expect(arrangements.queued()).toBe(FLIGHTS_KEPT - 1)
    })
  })
})

// #674: a view that left is forgotten whole, so the file left for a view that
// comes back under its id is taken like any first copy. Discard must not do
// this, or the next refresh would bring back what the reviewer discarded.
describe('forgetting a view that left (#674)', () => {
  const file = { positions: { ...laid, a: at(402, 116) }, routes: undefined, folds: undefined }

  it('takes the same copy again once the view is forgotten', () => {
    const arrangements = createArrangements()
    expect(arrangements.hosted('v', file, () => false)).toBe(true)
    arrangements.forget('v')
    expect(arrangements.pins('v')).toBeNull()
    expect(arrangements.hosted('v', file, () => false)).toBe(true)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(402, 116))
  })

  it('forgets what this editor sent too', () => {
    const arrangements = createArrangements()
    arrangements.placed('v', laid, null, {}, PLAIN)
    arrangements.dropped('v', { a: at(402, 116) }, none, PLAIN)
    const sent = arrangements.save('v', ORDER, FOLDS)!
    arrangements.forget('v')
    expect(arrangements.flying()).toEqual([])
    expect(arrangements.hosted('v', { positions: sent.positions, routes: undefined, folds: undefined }, () => false)).toBe(true)
    expect(arrangements.pins('v')?.positions.a).toEqual(at(402, 116))
  })

  it('a discard still keeps what was shown, so the same copy does not come back', () => {
    const arrangements = createArrangements()
    arrangements.hosted('v', file, () => false)
    arrangements.discard('v')
    expect(arrangements.hosted('v', file, () => false)).toBe(false)
    expect(arrangements.pins('v')).toBeNull()
  })
})
