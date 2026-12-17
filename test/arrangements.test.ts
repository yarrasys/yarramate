import { describe, expect, it } from 'vitest'
import {
  contentKey,
  createArrangements,
  layoutPayload,
  unpiled,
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
