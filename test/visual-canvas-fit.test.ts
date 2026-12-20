import cytoscape from 'cytoscape'
import { describe, expect, it } from 'vitest'
import {
  decideLanding,
  fitViewport,
  fitVisible,
  framesWhileOurs,
  framingIsOurs,
  holdNoticeBand,
  noticeHoldsABox,
  LAYOUT_FRAMED,
  type LandingMemory,
  noticeBand,
  nothingInView,
  NO_LANDING_MEMORY,
  rescueIfOffScreen,
  relayoutAfterFold,
  relayoutVisible,
  reserveBottom,
  trackFraming,
} from '../src/visual-app/graph-canvas.js'

/**
 * #619: a canvas whose framing is still the layout's refits when it changes
 * size, and the Fit button agrees with a layout's fit. The refit itself runs
 * is `trackFraming`'s, driven here on a headless cytoscape; what calls it (the
 * canvas's ResizeObserver and its band effect) runs only in a browser, and the
 * browser pass (`.scratch/fit.html` and its driver) is the proof of that.
 */
describe('whether the framing on screen is ours (#619)', () => {
  const ours = { zoom: 0.494, pan: { x: 320.3, y: 38.8 } }

  it('is ours when it is the framing last remembered, within rounding', () => {
    expect(framingIsOurs({ zoom: 0.494, pan: { x: 320.6, y: 38.5 } }, ours)).toBe(true)
  })

  it("is the reviewer's after any zoom or pan", () => {
    expect(framingIsOurs({ zoom: 0.5, pan: ours.pan }, ours)).toBe(false)
    expect(framingIsOurs({ zoom: ours.zoom, pan: { x: 321, y: 38.8 } }, ours)).toBe(false)
    expect(framingIsOurs({ zoom: ours.zoom, pan: { x: 320.3, y: 40 } }, ours)).toBe(false)
  })

  it('is never ours when nothing was remembered', () => {
    expect(framingIsOurs(ours, null)).toBe(false)
  })
})

describe('the framing a fit gives depends on the box alone (#619)', () => {
  const box = { x1: 0, y1: 0, x2: 200, y2: 1500 }
  const limits = { minZoom: 0.05, maxZoom: 4 }

  it('so a grow and then a shrink lands back on the starting framing', () => {
    const start = fitViewport(box, 763, 699, 20, 44, limits)
    fitViewport(box, 1396, 819, 20, 44, limits)
    expect(fitViewport(box, 763, 699, 20, 44, limits)).toEqual(start)
  })

  it('and a band measured after the first fit changes it, which is why the band refits', () => {
    const without = fitViewport(box, 1008, 433, 20, 0, limits)!
    const withBand = fitViewport(box, 1008, 433, 20, 44, limits)!
    // The consumer's mounted-collapsed row: 0.191 without the band, 0.170 with it.
    expect(withBand.zoom / without.zoom).toBeCloseTo((433 - 44 - 40) / (433 - 40), 6)
  })
})

describe('a layout run says which framing it left (#619)', () => {
  const chain = () => {
    const cy = cytoscape({
      styleEnabled: true,
      style: [{ selector: 'node', style: { width: 120, height: 60 } }],
      layout: { name: 'null' },
      elements: [
        ...['a', 'b', 'c', 'd'].map((id) => ({ data: { id }, group: 'nodes' as const })),
        { data: { id: 'ab', source: 'a', target: 'b' }, group: 'edges' as const },
        { data: { id: 'bc', source: 'b', target: 'c' }, group: 'edges' as const },
        { data: { id: 'cd', source: 'c', target: 'd' }, group: 'edges' as const },
      ],
    })
    // Headless cytoscape has no box; the fit needs one.
    cy.width = () => 763
    cy.height = () => 699
    return cy
  }
  const framing = (cy: cytoscape.Core) => ({ zoom: cy.zoom(), pan: { ...cy.pan() } })

  it('emits LAYOUT_FRAMED after its fit, with the framing it leaves on screen', async () => {
    const cy = chain()
    let atStop: ReturnType<typeof framing> | null = null
    let atFramed: ReturnType<typeof framing> | null = null
    cy.on('layoutstop', () => { atStop = framing(cy) })
    cy.on(LAYOUT_FRAMED, () => { atFramed = framing(cy) })
    await relayoutVisible(cy, 'top-down', 'layered')
    expect(atFramed).toEqual(framing(cy))
    expect(framingIsOurs(framing(cy), atFramed)).toBe(true)
    // `layoutstop` comes before the fit: what main remembered, never on screen.
    expect(framingIsOurs(framing(cy), atStop)).toBe(false)
  })

  it('and the Fit button lands on that same framing, so pressing it moves nothing', async () => {
    const cy = chain()
    await relayoutVisible(cy, 'top-down', 'layered')
    const laidOut = framing(cy)
    expect(fitVisible(cy)).toBe(true)
    expect(framingIsOurs(framing(cy), laidOut)).toBe(true)
  })
})

describe('the canvas keeps its own framing and no one else\'s (#619)', () => {
  // A chain laid out top-down in a 763x699 box, tracked the way the canvas tracks it.
  const tracked = async () => {
    const cy = cytoscape({
      styleEnabled: true,
      style: [{ selector: 'node', style: { width: 120, height: 60 } }],
      layout: { name: 'null' },
      elements: [
        ...['a', 'b', 'c', 'd'].map((id) => ({ data: { id }, group: 'nodes' as const })),
        { data: { id: 'ab', source: 'a', target: 'b' }, group: 'edges' as const },
        { data: { id: 'bc', source: 'b', target: 'c' }, group: 'edges' as const },
        { data: { id: 'cd', source: 'c', target: 'd' }, group: 'edges' as const },
      ],
    })
    const box = { width: 763, height: 699 }
    cy.width = () => box.width
    cy.height = () => box.height
    const framing = trackFraming(cy)
    await relayoutVisible(cy, 'top-down', 'layered')
    return { cy, box, framing }
  }
  const viewport = (cy: cytoscape.Core) => ({ zoom: cy.zoom(), pan: { ...cy.pan() } })
  const grow = (box: { width: number; height: number }) => {
    box.width = 1396
    box.height = 819
  }

  it('refits a layout\'s framing when the canvas grows, and lands back on it when it shrinks', async () => {
    const { cy, box, framing } = await tracked()
    const laidOut = viewport(cy)
    expect(framing.remembered()).toEqual(laidOut)
    grow(box)
    framing.refitIfOurs()
    expect(cy.zoom()).toBeGreaterThan(laidOut.zoom)
    box.width = 763
    box.height = 699
    framing.refitIfOurs()
    expect(framingIsOurs(viewport(cy), laidOut)).toBe(true)
  })

  it('keeps the reviewer\'s zoom and the reviewer\'s pan', async () => {
    const zoomed = await tracked()
    zoomed.cy.zoom(zoomed.cy.zoom() * 1.5)
    const mine = viewport(zoomed.cy)
    grow(zoomed.box)
    zoomed.framing.refitIfOurs()
    expect(viewport(zoomed.cy)).toEqual(mine)

    const panned = await tracked()
    panned.cy.panBy({ x: 40, y: 0 })
    const theirs = viewport(panned.cy)
    grow(panned.box)
    panned.framing.refitIfOurs()
    expect(viewport(panned.cy)).toEqual(theirs)
  })

  it('remembers a Fit, so a framing the reviewer gave up is ours again', async () => {
    const { cy, box, framing } = await tracked()
    cy.zoom(cy.zoom() * 1.5)
    framing.fitAndRemember()
    expect(framing.remembered()).toEqual(viewport(cy))
    const fitted = cy.zoom()
    grow(box)
    framing.refitIfOurs()
    expect(cy.zoom()).toBeGreaterThan(fitted)
  })

  it('does not count a drag as the reviewer\'s: the next refit frames the dragged node too', async () => {
    const { cy, box, framing } = await tracked()
    const dragged = cy.getElementById('d')
    dragged.position({ x: dragged.position().x + 400, y: dragged.position().y })
    dragged.emit('dragfree')
    expect(framing.remembered()).not.toBeNull()
    grow(box)
    framing.refitIfOurs()
    const extent = cy.extent()
    const node = dragged.boundingBox()
    expect(node.x2).toBeLessThanOrEqual(extent.x2)
    expect(node.x1).toBeGreaterThanOrEqual(extent.x1)
  })

  it('forgets the framing after an anchored fold, and keeps it after one with no anchor', async () => {
    const anchoredRun = await tracked()
    await relayoutAfterFold(anchoredRun.cy, 'top-down', 'layered', false, 'b')
    expect(anchoredRun.framing.remembered()).toBeNull()
    const anchors = viewport(anchoredRun.cy)
    grow(anchoredRun.box)
    anchoredRun.framing.refitIfOurs()
    expect(viewport(anchoredRun.cy)).toEqual(anchors)
    // Fit makes it ours again.
    anchoredRun.framing.fitAndRemember()
    expect(anchoredRun.framing.remembered()).toEqual(viewport(anchoredRun.cy))

    const all = await tracked()
    await relayoutAfterFold(all.cy, 'top-down', 'layered', false, null)
    expect(all.framing.remembered()).toEqual(viewport(all.cy))
  })

  // A fold keeps the toggled box under the reader's eye by moving the VIEWPORT
  // and never a box (#647, ADR 0170). Sliding the boxes put the box back at its
  // old place in the drawing, which is its old place on screen only while the
  // viewport has not moved, and the layout's fit moves it: measured in Chrome
  // the folded box went from (95,205) to (-42,154), off the canvas.
  describe('a fold keeps the box under the reader\'s eye by moving the viewport (#647)', () => {
    const laidOutTwin = async () => {
      const twin = await tracked()
      await relayoutVisible(twin.cy, 'left-right', 'layered', false)
      return twin.cy
    }
    const where = (cy: cytoscape.Core) =>
      Object.fromEntries(cy.nodes().map((n) => [n.id(), { ...n.position() }]))

    it('puts the box where it was on screen, and moves no box', async () => {
      const { cy } = await tracked()
      // The reader has zoomed and panned: the screen place is not the fit's.
      cy.zoom(cy.zoom() * 1.4)
      cy.panBy({ x: -37, y: 23 })
      const eye = { ...cy.getElementById('b').renderedPosition() }
      const reference = where(await laidOutTwin())
      await relayoutAfterFold(cy, 'left-right', 'layered', false, 'b')
      expect(where(cy)).toEqual(reference)
      const now = cy.getElementById('b').renderedPosition()
      expect(now.x).toBeCloseTo(eye.x, 6)
      expect(now.y).toBeCloseTo(eye.y, 6)
    })

    it('puts the box where the caller says it was, which a rebuilt box cannot', async () => {
      const { cy } = await tracked()
      const was = { x: 211.5, y: 144.25 }
      await relayoutAfterFold(cy, 'left-right', 'layered', false, 'b', undefined, was)
      const now = cy.getElementById('b').renderedPosition()
      expect(now.x).toBeCloseTo(was.x, 6)
      expect(now.y).toBeCloseTo(was.y, 6)
    })

    it('moves nothing when a newer layout took over while it waited', async () => {
      const { cy } = await tracked()
      const fold = relayoutAfterFold(cy, 'left-right', 'layered', false, 'b', undefined, { x: 5, y: 6 })
      const newer = relayoutVisible(cy, 'top-down', 'layered', false)
      await Promise.all([fold, newer])
      // The newer run framed the canvas, and nothing panned it afterwards.
      const reference = await tracked()
      expect(viewport(cy)).toEqual(viewport(reference.cy))
      expect(where(cy)).toEqual(where(reference.cy))
    })

    it('does not pan a fold with no single box to keep', async () => {
      const { cy } = await tracked()
      await relayoutAfterFold(cy, 'left-right', 'layered', false, null)
      const reference = await laidOutTwin()
      expect(viewport(cy)).toEqual(viewport(reference))
    })
  })

  it('stops listening once disposed', async () => {
    const { cy, framing } = await tracked()
    framing.forget()
    framing.dispose()
    cy.emit(LAYOUT_FRAMED)
    expect(framing.remembered()).toBeNull()
  })

  it('does nothing on a canvas that has been destroyed', async () => {
    const { cy, framing } = await tracked()
    const before = framing.remembered()
    cy.destroy()
    expect(() => framing.fitAndRemember()).not.toThrow()
    expect(() => framing.refitIfOurs()).not.toThrow()
    expect(framing.remembered()).toEqual(before)
  })
})

/**
 * #666: the "Saved layout in force" notice sits over the bottom-left of the
 * canvas, above the boxes, so a box a fit leaves under it cannot be grabbed:
 * the press lands on the notice. Every fit keeps clear of the band the notice
 * holds, the way it keeps clear of the toolbar's (#533). The band is measured
 * and handed to the canvas by an effect that runs only in a browser
 * (`graph-canvas-effect-deps.test.ts` pins it from the source); what a fit
 * does with it is driven here on a headless cytoscape.
 */
describe('a fit keeps clear of the saved-layout notice (#666)', () => {
  // A canvas 1440 wide and 700 high, and the notice where the stylesheet puts
  // it: 8 px in from the left and the bottom, about 30 px high.
  const WIDTH = 1440
  const HEIGHT = 700
  const NOTICE = { x1: 8, x2: 220, y1: HEIGHT - 38, y2: HEIGHT - 8 }
  const BAND = noticeBand(HEIGHT, NOTICE.y1)
  // Four boxes at the corners of a tall drawing, so the fit is bound by the
  // height and `sw` lands in the bottom-left corner.
  const corners = () => {
    const cy = cytoscape({
      styleEnabled: true,
      style: [{ selector: 'node', style: { width: 120, height: 60 } }],
      layout: { name: 'preset' },
      elements: [
        { data: { id: 'nw' }, position: { x: 0, y: 0 }, group: 'nodes' as const },
        { data: { id: 'ne' }, position: { x: 1150, y: 0 }, group: 'nodes' as const },
        { data: { id: 'sw' }, position: { x: 0, y: 540 }, group: 'nodes' as const },
        { data: { id: 'se' }, position: { x: 1150, y: 540 }, group: 'nodes' as const },
      ],
    })
    cy.width = () => WIDTH
    cy.height = () => HEIGHT
    return cy
  }
  const underNotice = (cy: cytoscape.Core, id: string): boolean => {
    const box = cy.getElementById(id).renderedBoundingBox({ includeLabels: false })
    return box.x1 < NOTICE.x2 && box.x2 > NOTICE.x1 && box.y1 < NOTICE.y2 && box.y2 > NOTICE.y1
  }
  const lowest = (cy: cytoscape.Core): number =>
    Math.max(...cy.nodes().map((node) => node.renderedBoundingBox({ includeLabels: false }).y2))

  it('the band is the notice\'s height from the canvas\'s lower edge, with the toolbar\'s 8 px of air', () => {
    expect(BAND).toBe(46)
    expect(noticeBand(HEIGHT, null)).toBe(0)
    // A notice measured below the canvas reserves nothing rather than a negative band.
    expect(noticeBand(HEIGHT, HEIGHT + 100)).toBe(0)
  })

  it('with no band, Fit leaves the bottom-left box under the notice: the defect', () => {
    const cy = corners()
    expect(fitVisible(cy)).toBe(true)
    expect(underNotice(cy, 'sw')).toBe(true)
  })

  it('with the band, Fit leaves no box under the notice, and none below its upper edge', () => {
    const cy = corners()
    reserveBottom(cy, BAND)
    expect(fitVisible(cy)).toBe(true)
    for (const id of ['nw', 'ne', 'sw', 'se']) expect(underNotice(cy, id)).toBe(false)
    expect(lowest(cy)).toBeLessThanOrEqual(NOTICE.y1)
    // Nothing is pushed off the top to make the room.
    expect(cy.getElementById('nw').renderedBoundingBox({ includeLabels: false }).y1).toBeGreaterThanOrEqual(0)
  })

  it('a layout\'s own fit keeps clear of it too', async () => {
    const cy = corners()
    reserveBottom(cy, BAND)
    await relayoutVisible(cy, 'top-down', 'layered')
    expect(lowest(cy)).toBeLessThanOrEqual(NOTICE.y1)
  })

  // The notice as the browser reports it: client rectangles, the canvas at the origin.
  const CONTAINER = { left: 0, top: 0, bottom: HEIGHT }
  const PILL = { left: NOTICE.x1, top: NOTICE.y1, right: NOTICE.x2, bottom: NOTICE.y2 }
  const viewportOf = (cy: cytoscape.Core) => ({ zoom: cy.zoom(), pan: { ...cy.pan() } })
  const countViewportMoves = (cy: cytoscape.Core) => {
    const moves = { n: 0 }
    cy.on('viewport', () => (moves.n += 1))
    return moves
  }
  // The same tall drawing with nothing in its bottom-left corner: it binds on
  // height, so it is centred with room to spare at the left.
  const clearOfCorner = () => {
    const cy = cytoscape({
      styleEnabled: true,
      style: [{ selector: 'node', style: { width: 120, height: 60 } }],
      layout: { name: 'preset' },
      elements: [
        { data: { id: 'a' }, position: { x: 0, y: 0 }, group: 'nodes' as const },
        { data: { id: 'b' }, position: { x: 1150, y: 0 }, group: 'nodes' as const },
        { data: { id: 'c' }, position: { x: 1150, y: 540 }, group: 'nodes' as const },
        { data: { id: 'd' }, position: { x: 575, y: 270 }, group: 'nodes' as const },
      ],
    })
    cy.width = () => WIDTH
    cy.height = () => HEIGHT
    return cy
  }

  it('the notice appearing over a box refits a framing that is ours, once, and the box is clear', () => {
    const cy = corners()
    const framing = trackFraming(cy)
    framing.fitAndRemember()
    expect(underNotice(cy, 'sw')).toBe(true)
    const moves = countViewportMoves(cy)
    holdNoticeBand(cy, framing, CONTAINER, PILL)
    expect(moves.n).toBe(1)
    expect(underNotice(cy, 'sw')).toBe(false)
    expect(lowest(cy)).toBeLessThanOrEqual(NOTICE.y1)
    framing.dispose()
  })

  it('reads the notice in the canvas\'s own pixels when the canvas is not at the window\'s corner', () => {
    const cy = corners()
    const framing = trackFraming(cy)
    framing.fitAndRemember()
    const at = { left: 264, top: 48 }
    const container = { left: at.left, top: at.top, bottom: at.top + HEIGHT }
    const pill = { left: PILL.left + at.left, top: PILL.top + at.top, right: PILL.right + at.left, bottom: PILL.bottom + at.top }
    const moves = countViewportMoves(cy)
    holdNoticeBand(cy, framing, container, pill)
    expect(moves.n).toBe(1)
    expect(underNotice(cy, 'sw')).toBe(false)
    framing.dispose()
  })

  it('the notice appearing where no box is leaves pan and zoom exactly where they were', () => {
    const cy = clearOfCorner()
    const framing = trackFraming(cy)
    framing.fitAndRemember()
    for (const id of ['a', 'b', 'c', 'd']) expect(underNotice(cy, id)).toBe(false)
    const before = viewportOf(cy)
    const moves = countViewportMoves(cy)
    holdNoticeBand(cy, framing, CONTAINER, PILL)
    expect(viewportOf(cy)).toEqual(before)
    expect(moves.n).toBe(0)
    // The band is recorded all the same: the next Fit keeps clear of it.
    framing.fitAndRemember()
    expect(lowest(cy)).toBeLessThanOrEqual(NOTICE.y1)
    framing.dispose()
  })

  it('a group frame around the boxes does not count as a box under the notice', () => {
    const cy = cytoscape({
      styleEnabled: true,
      style: [{ selector: 'node', style: { width: 120, height: 60 } }],
      layout: { name: 'preset' },
      elements: [
        { data: { id: 'g' }, group: 'nodes' as const },
        { data: { id: 'a', parent: 'g' }, position: { x: 0, y: 100 }, group: 'nodes' as const },
        { data: { id: 'b', parent: 'g' }, position: { x: 1300, y: 700 }, group: 'nodes' as const },
      ],
    })
    cy.width = () => WIDTH
    cy.height = () => HEIGHT
    cy.viewport({ zoom: 1, pan: { x: 0, y: 0 } })
    // The group's frame reaches over the notice's rectangle; no box inside it does.
    const frame = cy.getElementById('g').renderedBoundingBox({ includeLabels: false })
    expect(frame.x1 < NOTICE.x1 && frame.x2 > NOTICE.x2 && frame.y1 < NOTICE.y1 && frame.y2 > NOTICE.y2).toBe(true)
    expect(underNotice(cy, 'a')).toBe(false)
    expect(underNotice(cy, 'b')).toBe(false)
    expect(noticeHoldsABox(cy, NOTICE)).toBe(false)
  })

  it('a box that is hidden (filtered out) is not under the notice', () => {
    const cy = corners()
    cy.viewport({ zoom: 1, pan: { x: 0, y: 0 } })
    cy.getElementById('sw').position({ x: 100, y: HEIGHT - 60 })
    expect(noticeHoldsABox(cy, NOTICE)).toBe(true)
    cy.getElementById('sw').style('visibility', 'hidden')
    expect(noticeHoldsABox(cy, NOTICE)).toBe(false)
  })

  it('a framing the reviewer has moved is left alone, over a box or not', () => {
    const cy = corners()
    const framing = trackFraming(cy)
    framing.fitAndRemember()
    cy.pan({ x: cy.pan().x + 40, y: cy.pan().y })
    const theirs = viewportOf(cy)
    const moves = countViewportMoves(cy)
    holdNoticeBand(cy, framing, CONTAINER, PILL)
    expect(viewportOf(cy)).toEqual(theirs)
    expect(moves.n).toBe(0)
    framing.dispose()
  })

  it('the notice going away refits nothing, and the band it held is let go for the next fit', () => {
    const cy = corners()
    const framing = trackFraming(cy)
    framing.fitAndRemember()
    holdNoticeBand(cy, framing, CONTAINER, PILL)
    const held = viewportOf(cy)
    const moves = countViewportMoves(cy)
    holdNoticeBand(cy, framing, CONTAINER, null)
    expect(viewportOf(cy)).toEqual(held)
    expect(moves.n).toBe(0)
    framing.fitAndRemember()
    // Fitted with no band again: the corner box is back under where the notice was.
    expect(underNotice(cy, 'sw')).toBe(true)
    framing.dispose()
  })

  it('the 8 px of air counts: a box 6 px above the notice is held, one 12 px above is not', () => {
    const cy = clearOfCorner()
    cy.viewport({ zoom: 1, pan: { x: 0, y: 0 } })
    cy.add({ data: { id: 'low' }, position: { x: 100, y: 0 }, group: 'nodes' })
    cy.getElementById('low').style({ width: 120, height: 60 })
    const at = (bottom: number) => {
      // The box is 60 tall: centre it so its lower edge is at `bottom`.
      cy.getElementById('low').position({ x: 100, y: bottom - 30 })
    }
    at(NOTICE.y1 - 6)
    expect(noticeHoldsABox(cy, NOTICE)).toBe(true)
    at(NOTICE.y1 - 12)
    expect(noticeHoldsABox(cy, NOTICE)).toBe(false)
  })

  it('the arithmetic: both bands come off the height, and the box is centred in what is left', () => {
    const limits = { minZoom: 0.1, maxZoom: 10 }
    const tall = { x1: 0, y1: 0, x2: 100, y2: 400 }
    const v = fitViewport(tall, 640, 400, 20, 44, limits, 46)!
    expect(v.zoom).toBe((400 - 44 - 46 - 40) / 400)
    // Its lower edge sits the padding above the bottom band.
    expect(v.pan.y + v.zoom * tall.y2).toBeCloseTo(400 - 46 - 20, 6)
    expect(v.pan.y).toBeCloseTo(44 + 20, 6)
    // No bottom band is the fit as it was.
    expect(fitViewport(tall, 640, 400, 20, 44, limits, 0)).toEqual(fitViewport(tall, 640, 400, 20, 44, limits))
    // Bands taller than the canvas leave no negative height.
    expect(fitViewport(tall, 640, 400, 20, 300, limits, 900)!.zoom).toBe(limits.minZoom)
  })
})

/**
 * #636: a layout landing, a refresh and a fold keep the viewport the reviewer
 * made. What each trigger passes is decided by the canvas's effects, which run
 * only in a browser (`graph-canvas-effect-deps.test.ts` pins that wiring and
 * the browser pass is the proof of it); what a landing does with the answer it
 * is given is `runLayout`'s, driven here on a headless cytoscape.
 */
describe('a layout landing does not overwrite the reviewer\'s viewport (#636)', () => {
  const tracked = async () => {
    const cy = cytoscape({
      styleEnabled: true,
      style: [{ selector: 'node', style: { width: 120, height: 60 } }],
      layout: { name: 'null' },
      elements: [
        ...['a', 'b', 'c', 'd'].map((id) => ({ data: { id }, group: 'nodes' as const })),
        { data: { id: 'ab', source: 'a', target: 'b' }, group: 'edges' as const },
        { data: { id: 'bc', source: 'b', target: 'c' }, group: 'edges' as const },
        { data: { id: 'cd', source: 'c', target: 'd' }, group: 'edges' as const },
      ],
    })
    const box = { width: 763, height: 699 }
    cy.width = () => box.width
    cy.height = () => box.height
    const framing = trackFraming(cy)
    const ref = { current: framing as ReturnType<typeof trackFraming> | null }
    await relayoutVisible(cy, 'top-down', 'layered')
    return { cy, box, framing, ref }
  }
  const viewport = (cy: cytoscape.Core) => ({ zoom: cy.zoom(), pan: { ...cy.pan() } })
  const where = (cy: cytoscape.Core) =>
    Object.fromEntries(cy.nodes().map((n) => [n.id(), { ...n.position() }]))
  // The layout the same graph gets with nothing in the way: the positions a
  // landing must still produce when it leaves the viewport alone.
  const reference = async () => {
    const twin = await tracked()
    await relayoutVisible(twin.cy, 'left-right', 'layered', false)
    return twin.cy
  }
  const framed = (cy: cytoscape.Core) => {
    let count = 0
    cy.on(LAYOUT_FRAMED, () => { count += 1 })
    return () => count
  }

  it('keeps a zoom and a pan made while the layout waited for ELK, and places the boxes', async () => {
    const { cy } = await tracked()
    const said = framed(cy)
    const run = relayoutVisible(cy, 'left-right', 'layered', false, undefined, () => 'keep')
    // The reviewer acts after the call and before the answer lands.
    cy.zoom(cy.zoom() * 1.6)
    cy.panBy({ x: -75, y: 31 })
    const theirs = viewport(cy)
    await run
    expect(viewport(cy)).toEqual(theirs)
    expect(said()).toBe(0)
    expect(where(cy)).toEqual(where(await reference()))
  })

  it('reads the answer when the layout lands, not when it is asked for', async () => {
    const { cy } = await tracked()
    let answer: 'frame' | 'keep' = 'frame'
    const run = relayoutVisible(cy, 'left-right', 'layered', false, undefined, () => answer)
    cy.zoom(cy.zoom() * 1.6)
    const theirs = viewport(cy)
    answer = 'keep'
    await run
    expect(viewport(cy)).toEqual(theirs)
  })

  it('frames, and says so, when it is told to frame or told nothing', async () => {
    for (const answer of [undefined, () => 'frame' as const]) {
      const { cy, framing } = await tracked()
      cy.zoom(cy.zoom() * 1.6)
      const said = framed(cy)
      await relayoutVisible(cy, 'left-right', 'layered', false, undefined, answer)
      expect(said()).toBe(1)
      expect(framing.remembered()).toEqual(viewport(cy))
      expect(framing.isOurs()).toBe(true)
    }
  })

  describe('rescue: the viewport stays unless the result would be entirely off screen', () => {
    it('leaves a viewport that still shows a box', async () => {
      const { cy } = await tracked()
      cy.zoom(cy.zoom() * 1.5)
      const theirs = viewport(cy)
      await relayoutVisible(cy, 'top-down', 'layered', false, undefined, () => 'rescue')
      const extent = cy.extent()
      const shows = cy.nodes().some((n) => {
        const b = n.boundingBox()
        return !(b.x2 < extent.x1 || b.x1 > extent.x2 || b.y2 < extent.y1 || b.y1 > extent.y2)
      })
      expect(shows).toBe(true)
      expect(viewport(cy)).toEqual(theirs)
    })

    it('fits the result when the reviewer is looking where nothing is any more', async () => {
      const { cy, framing } = await tracked()
      cy.zoom(3)
      cy.pan({ x: -90000, y: -90000 })
      const said = framed(cy)
      await relayoutVisible(cy, 'top-down', 'layered', false, undefined, () => 'rescue')
      const extent = cy.extent()
      for (const n of cy.nodes()) {
        const b = n.boundingBox()
        expect(b.x1).toBeGreaterThanOrEqual(extent.x1)
        expect(b.x2).toBeLessThanOrEqual(extent.x2)
      }
      // A rescue is no layout framing: the canvas does not come to think the
      // viewport is its own, so a resize does not refit it.
      expect(said()).toBe(0)
      expect(framing.isOurs()).toBe(false)
    })
  })

  describe('whether a framing is ours is the tracker\'s to say', () => {
    it('is ours after a layout and after a Fit, and not after a zoom, a pan or forget()', async () => {
      const { cy, framing } = await tracked()
      expect(framing.isOurs()).toBe(true)
      cy.zoom(cy.zoom() * 1.2)
      expect(framing.isOurs()).toBe(false)
      framing.fitAndRemember()
      expect(framing.isOurs()).toBe(true)
      cy.panBy({ x: 10, y: 0 })
      expect(framing.isOurs()).toBe(false)
      framing.fitAndRemember()
      framing.forget()
      expect(framing.isOurs()).toBe(false)
    })

    it('is never ours on a canvas that is gone', async () => {
      const { cy, framing } = await tracked()
      cy.destroy()
      expect(framing.isOurs()).toBe(false)
    })

    it('frames while ours and rescues once it is not, and with no tracker at all', async () => {
      const { cy, ref } = await tracked()
      expect(framesWhileOurs(ref)()).toBe('frame')
      cy.zoom(cy.zoom() * 1.2)
      expect(framesWhileOurs(ref)()).toBe('rescue')
      expect(framesWhileOurs({ current: null })()).toBe('rescue')
    })
  })

  it('a refresh by a reviewer who has not touched the viewport frames as it did', async () => {
    const { cy, ref } = await tracked()
    const twin = await reference()
    await relayoutVisible(cy, 'left-right', 'layered', false, undefined, framesWhileOurs(ref))
    expect(viewport(cy)).toEqual(viewport(twin))
  })

  it('a refresh by one who has zoomed keeps the zoom, and the next resize does not refit it', async () => {
    const { cy, box, framing, ref } = await tracked()
    cy.zoom(cy.zoom() * 1.5)
    cy.panBy({ x: -40, y: 12 })
    const theirs = viewport(cy)
    await relayoutVisible(cy, 'left-right', 'layered', false, undefined, framesWhileOurs(ref))
    expect(viewport(cy)).toEqual(theirs)
    box.width = 1396
    box.height = 819
    framing.refitIfOurs()
    expect(viewport(cy)).toEqual(theirs)
  })

  it('Fit after a kept viewport reframes, and the framing is ours again', async () => {
    const { cy, framing, ref } = await tracked()
    cy.zoom(cy.zoom() * 1.5)
    await relayoutVisible(cy, 'left-right', 'layered', false, undefined, framesWhileOurs(ref))
    expect(framing.isOurs()).toBe(false)
    framing.fitAndRemember()
    expect(framing.isOurs()).toBe(true)
    // So the next refresh frames again, as for a reviewer who has not touched it.
    const twin = await reference()
    await relayoutVisible(cy, 'left-right', 'layered', false, undefined, framesWhileOurs(ref))
    expect(viewport(cy)).toEqual(viewport(twin))
    expect(framing.isOurs()).toBe(true)
  })

  describe('a fold', () => {
    it('keeps the scale the reviewer has, and the box where it was on screen', async () => {
      const { cy, framing } = await tracked()
      cy.zoom(cy.zoom() * 1.4)
      cy.panBy({ x: -37, y: 23 })
      const zoom = cy.zoom()
      const eye = { ...cy.getElementById('b').renderedPosition() }
      await relayoutAfterFold(cy, 'left-right', 'layered', false, 'b', undefined, undefined, framesWhileOurs({ current: framing }))
      expect(cy.zoom()).toBe(zoom)
      const now = cy.getElementById('b').renderedPosition()
      expect(now.x).toBeCloseTo(eye.x, 6)
      expect(now.y).toBeCloseTo(eye.y, 6)
    })

    it('keeps the scale at rest too: an anchored fold never fits', async () => {
      const { cy, framing } = await tracked()
      expect(framing.isOurs()).toBe(true)
      const zoom = cy.zoom()
      await relayoutAfterFold(cy, 'left-right', 'layered', false, 'b', undefined, undefined, framesWhileOurs({ current: framing }))
      expect(cy.zoom()).toBe(zoom)
    })

    it('a series keeps the scale from one fold to the next', async () => {
      const { cy, framing } = await tracked()
      cy.zoom(cy.zoom() * 1.4)
      const zoom = cy.zoom()
      for (const id of ['b', 'c']) {
        await relayoutAfterFold(cy, 'left-right', 'layered', false, id, undefined, undefined, framesWhileOurs({ current: framing }))
        expect(cy.zoom()).toBe(zoom)
      }
    })

    it('with no anchor (fold all) frames while the framing is ours, and keeps a reviewer\'s zoom', async () => {
      const ours = await tracked()
      const twin = await reference()
      await relayoutAfterFold(ours.cy, 'left-right', 'layered', false, null, undefined, undefined, framesWhileOurs(ours.ref))
      expect(viewport(ours.cy)).toEqual(viewport(twin))

      const theirs = await tracked()
      theirs.cy.zoom(theirs.cy.zoom() * 1.4)
      const zoomed = viewport(theirs.cy)
      await relayoutAfterFold(theirs.cy, 'left-right', 'layered', false, null, undefined, undefined, framesWhileOurs(theirs.ref))
      expect(viewport(theirs.cy)).toEqual(zoomed)
    })
  })
})

describe('a rescue asks what is in view, box by box (#636)', () => {
  const extentOf = (x1: number, x2: number, y1 = -100, y2 = 100) => ({ x1, x2, y1, y2 })
  const box = (x1: number, x2: number, y1 = -30, y2 = 30) => ({ x1, x2, y1, y2 })

  it('nothing is in view when no box meets the viewport; a box touching it is', () => {
    expect(nothingInView([], extentOf(0, 100))).toBe(true)
    expect(nothingInView([box(200, 300)], extentOf(0, 100))).toBe(true)
    expect(nothingInView([box(50, 150)], extentOf(0, 100))).toBe(false)
    // One pixel inside the edge is in view, one pixel outside is not.
    expect(nothingInView([box(99, 150)], extentOf(0, 100))).toBe(false)
    expect(nothingInView([box(101, 150)], extentOf(0, 100))).toBe(true)
    expect(nothingInView([box(-50, 1)], extentOf(0, 100))).toBe(false)
    expect(nothingInView([box(-50, -1)], extentOf(0, 100))).toBe(true)
    expect(nothingInView([box(10, 20, 99, 140)], extentOf(0, 100))).toBe(false)
    expect(nothingInView([box(10, 20, 101, 140)], extentOf(0, 100))).toBe(true)
    // One box in view among many far off is enough.
    expect(nothingInView([box(900, 950), box(40, 60), box(-900, -800)], extentOf(0, 100))).toBe(false)
  })

  // A checkout compound with two parts far apart, and a box outside it, placed
  // by hand so the gaps are exact: cart at 0, pay at 3000, store at -1000.
  const drawing = () => {
    const cy = cytoscape({
      styleEnabled: true,
      style: [{ selector: 'node', style: { width: 120, height: 60 } }],
      layout: { name: 'null' },
      elements: [
        { data: { id: 'checkout' }, group: 'nodes' as const },
        { data: { id: 'cart', parent: 'checkout' }, group: 'nodes' as const },
        { data: { id: 'pay', parent: 'checkout' }, group: 'nodes' as const },
        { data: { id: 'store' }, group: 'nodes' as const },
        { data: { id: 'e1', source: 'store', target: 'pay' }, group: 'edges' as const },
      ],
    })
    cy.width = () => 763
    cy.height = () => 699
    cy.getElementById('cart').position({ x: 0, y: 0 })
    cy.getElementById('pay').position({ x: 3000, y: 0 })
    cy.getElementById('store').position({ x: -1000, y: 0 })
    return cy
  }
  const lookAt = (cy: cytoscape.Core, x: number, y: number, zoom: number) =>
    cy.viewport({ zoom, pan: { x: 763 / 2 - zoom * x, y: 699 / 2 - zoom * y } })
  const body = (cy: cytoscape.Core, id: string) =>
    cy.getElementById(id).boundingBox({ includeLabels: false, includeOverlays: false })
  const leavesInView = (cy: cytoscape.Core) => {
    const extent = cy.extent()
    return cy
      .nodes()
      .filter((n) => !n.isParent())
      .filter((n) => !nothingInView([n.boundingBox({ includeLabels: false })], extent))
      .map((n) => n.id())
  }
  // What the rescue used to ask: whether the drawing's one bounding box meets the viewport.
  const drawingMeetsViewport = (cy: cytoscape.Core) =>
    !nothingInView([cy.elements(':visible').boundingBox()], cy.extent())

  it('rescues a reviewer zoomed into the gap between boxes, though the whole drawing box meets the viewport', () => {
    const cy = drawing()
    lookAt(cy, 1500, 0, 2.5)
    expect(drawingMeetsViewport(cy)).toBe(true)
    expect(leavesInView(cy)).toEqual([])
    expect(rescueIfOffScreen(cy)).toBe(true)
    expect(leavesInView(cy).length).toBe(3)
  })

  it('leaves a reviewer who can see a box alone, the viewport exactly as it was', () => {
    const cy = drawing()
    lookAt(cy, 10, 0, 2.5)
    const was = { zoom: cy.zoom(), pan: { ...cy.pan() } }
    expect(leavesInView(cy)).toEqual(['cart'])
    expect(rescueIfOffScreen(cy)).toBe(false)
    expect({ zoom: cy.zoom(), pan: { ...cy.pan() } }).toEqual(was)
  })

  it('a box touching the viewport by a pixel is in view; one a pixel short is not', () => {
    for (const [dx, rescued] of [[-1, false], [0, false], [1, true]] as const) {
      const cy = drawing()
      const edge = body(cy, 'cart').x2
      const zoom = 2
      // The viewport's left edge at the box's right edge, moved by dx.
      cy.viewport({ zoom, pan: { x: -(edge + dx) * zoom, y: 699 / 2 } })
      expect(cy.extent().x1).toBeCloseTo(edge + dx, 6)
      expect(rescueIfOffScreen(cy), `${dx}`).toBe(rescued)
    }
  })

  it('an edge alone in view is not a box: it is rescued', () => {
    const cy = drawing()
    lookAt(cy, 1500, 0, 2.5)
    const edge = cy.getElementById('e1').boundingBox()
    const extent = cy.extent()
    // The edge from store to pay does cross the viewport.
    expect(edge.x1 <= extent.x2 && edge.x2 >= extent.x1).toBe(true)
    expect(rescueIfOffScreen(cy)).toBe(true)
  })

  it('an expanded compound is not a box (its box spans the gap); a folded one, or one with no part showing, is', () => {
    const cy = drawing()
    lookAt(cy, 1500, 0, 2.5)
    expect(cy.getElementById('checkout').isParent()).toBe(true)
    expect(nothingInView([cy.getElementById('checkout').boundingBox({ includeLabels: false })], cy.extent())).toBe(false)
    expect(rescueIfOffScreen(cy)).toBe(true)

    const hidden = drawing()
    hidden.getElementById('cart').style('display', 'none')
    hidden.getElementById('pay').style('display', 'none')
    // Its parts are hidden, so what is drawn of it is itself.
    expect(hidden.getElementById('checkout').children(':visible').empty()).toBe(true)
    const own = hidden.getElementById('checkout').boundingBox({ includeLabels: false })
    lookAt(hidden, (own.x1 + own.x2) / 2, (own.y1 + own.y2) / 2, 2.5)
    expect(rescueIfOffScreen(hidden)).toBe(false)
  })

  it('E3: another writer removes the box the reviewer was on, then a refresh lands', async () => {
    const cy = drawing()
    const pins = { store: { x: -1000, y: 0 }, pay: { x: 3000, y: 0 } }
    cy.getElementById('cart').remove()
    // Where they were looking is empty space inside the drawing.
    lookAt(cy, 0, 0, 2.5)
    expect(leavesInView(cy)).toEqual([])
    await relayoutVisible(
      cy,
      'left-right',
      'layered',
      false,
      { pins: () => ({ positions: pins, routes: {} }), landed: () => {} },
      () => 'rescue',
    )
    expect(leavesInView(cy).length).toBeGreaterThan(0)
  })

  it('E5: the compound the reviewer was zoomed into is folded', async () => {
    const cy = drawing()
    lookAt(cy, 0, 0, 2.5)
    const anchor = { ...cy.getElementById('checkout').renderedPosition() }
    const before = { zoom: cy.zoom(), pan: { ...cy.pan() } }
    // The fold rebuilds the compound as one box at its own place.
    cy.getElementById('cart').remove()
    cy.getElementById('pay').remove()
    const pins = { store: { x: -1000, y: 0 }, checkout: { x: 1500, y: 0 } }
    await relayoutAfterFold(
      cy,
      'left-right',
      'layered',
      false,
      'checkout',
      { pins: () => ({ positions: pins, routes: {} }), landed: () => {} },
      anchor,
    )
    // Not rescued before this change, because the drawing's box held the viewport.
    expect(cy.zoom()).not.toBe(before.zoom)
    expect(leavesInView(cy).length).toBeGreaterThan(0)
  })

  it('an anchored fold rescues after its pan, not before: the pan would strand the folded box off screen at the fit\'s scale', async () => {
    // Zoomed onto the part `cart`; its parent `checkout` is folded, which leaves
    // the folded box at the compound's centre, 360 model units to the right of
    // where they were looking and off the screen at this scale.
    const cy = drawing()
    cy.getElementById('pay').position({ x: 720, y: 0 })
    lookAt(cy, 0, 0, 2.5)
    const anchor = { ...cy.getElementById('checkout').renderedPosition() }
    expect(anchor.x).toBeGreaterThan(763)
    cy.getElementById('cart').remove()
    cy.getElementById('pay').remove()
    // The relayout leaves nothing in view at the scale they have.
    expect(leavesInView(cy)).toEqual([])
    const pins = { store: { x: -1000, y: 0 }, checkout: { x: 360, y: 0 } }
    const rescued = await relayoutAfterFold(
      cy,
      'left-right',
      'layered',
      false,
      'checkout',
      { pins: () => ({ positions: pins, routes: {} }), landed: () => {} },
      anchor,
    )
    // Rescued once, after the pan: every box is in view. A rescue asked before
    // the pan fits at a smaller scale, and the pan then puts the folded box back
    // at its old screen place, off screen, with `store` alone in view, which is
    // in view, so nothing rescues it again.
    expect(rescued).toBe(true)
    expect(leavesInView(cy).sort()).toEqual(['checkout', 'store'])
  })
})

describe('the rescue counts bodies: a label or a container\'s title alone is not a box in view (#636)', () => {
  // A headless cytoscape measures no labels (the renderer does) and leaves them
  // out of every bounding box. What the renderer would have measured is given
  // to it here: a label's size and place on the elements that have one, and the
  // instance is told it is not headless, so `boundingBox` includes them as it
  // does in a browser. A test of the rescue, not of cytoscape: the claim is that
  // the rescue asks for the body, whatever the box says about the label.
  const labelled = () => {
    const cy = cytoscape({
      styleEnabled: true,
      style: [{ selector: 'node', style: { width: 120, height: 60 } }],
      layout: { name: 'null' },
      elements: [
        { data: { id: 'far' }, group: 'nodes' as const },
        { data: { id: 'other' }, group: 'nodes' as const },
        { data: { id: 'billing' }, group: 'nodes' as const },
        { data: { id: 'a', parent: 'billing' }, group: 'nodes' as const },
        { data: { id: 'b', parent: 'billing' }, group: 'nodes' as const },
      ],
    })
    cy.width = () => 763
    cy.height = () => 699
    cy.getElementById('far').position({ x: 0, y: 0 })
    cy.getElementById('other').position({ x: -3000, y: 0 })
    cy.getElementById('a').position({ x: 0, y: 2000 })
    cy.getElementById('b').position({ x: 4000, y: 2000 })
    cy.style().selector('#far, #billing').style({ label: 'a long name' }).update()
    const measured = (id: string, x: number, y: number, width: number) => {
      const rstyle = (cy.getElementById(id) as unknown as { _private: { rstyle: Record<string, number> } })._private.rstyle
      Object.assign(rstyle, { labelWidth: width, labelHeight: 14, labelX: x, labelY: y })
    }
    // `far`'s label runs 3000 units either way from its centre, over the body's top edge.
    measured('far', 0, -30, 3000)
    // `billing`'s title sits above the container, 400 units wide, over empty space.
    measured('billing', 2000, 1900, 400)
    ;(cy as unknown as { headless: () => boolean }).headless = () => false
    // What a box asks the renderer for besides labels: a node's shape, a plain
    // rectangle with no border or outline to widen it.
    Object.assign((cy as unknown as { renderer(): object }).renderer(), { getNodeShape: () => 'rectangle', nodeShapes: { rectangle: {} } })
    return cy
  }
  const look = (cy: cytoscape.Core, x: number, y: number, zoom: number) =>
    cy.viewport({ zoom, pan: { x: 763 / 2 - zoom * x, y: 699 / 2 - zoom * y } })
  const meets = (box: { x1: number; x2: number; y1: number; y2: number }, cy: cytoscape.Core) =>
    !nothingInView([box], cy.extent())

  it('rescues a reviewer who is looking at the overhang of a long label and no box', () => {
    const cy = labelled()
    look(cy, 1400, -35, 2.5)
    const far = cy.getElementById('far')
    // The fixture says what it means to: the label is in view, no body is.
    expect(meets(far.boundingBox({ includeLabels: true }), cy)).toBe(true)
    expect(meets(far.boundingBox({ includeLabels: false }), cy)).toBe(false)
    expect(meets(cy.getElementById('other').boundingBox({ includeLabels: false }), cy)).toBe(false)
    expect(rescueIfOffScreen(cy)).toBe(true)
    expect(cy.zoom()).toBeLessThan(2.5)
  })

  it('rescues a reviewer who is looking at an expanded container\'s title and none of its parts', () => {
    const cy = labelled()
    look(cy, 2000, 1900, 20)
    const billing = cy.getElementById('billing')
    expect(billing.isParent()).toBe(true)
    expect(meets(billing.boundingBox({ includeLabels: true }), cy)).toBe(true)
    expect(meets(cy.getElementById('a').boundingBox({ includeLabels: false }), cy)).toBe(false)
    expect(meets(cy.getElementById('b').boundingBox({ includeLabels: false }), cy)).toBe(false)
    expect(rescueIfOffScreen(cy)).toBe(true)
    expect(cy.zoom()).toBeLessThan(20)
  })

  it('leaves a reviewer alone who can see the body of a box with a label', () => {
    const cy = labelled()
    look(cy, 10, 0, 2.5)
    const was = { zoom: cy.zoom(), pan: { ...cy.pan() } }
    expect(rescueIfOffScreen(cy)).toBe(false)
    expect({ zoom: cy.zoom(), pan: { ...cy.pan() } }).toEqual(was)
  })
})

describe('whether a landing keeps the viewport is decided from the picture on screen (#636)', () => {
  // The canvas's two effects, with their bookkeeping, as one object: what they
  // remember between events and what they hand `decideLanding`.
  const canvas = (picture: string, query: string | undefined) => {
    let memory: LandingMemory = NO_LANDING_MEMORY
    let pictureView = picture
    let answered = query
    const decisions: boolean[] = []
    const ask = (event: Parameters<typeof decideLanding>[1]) => {
      const decision = decideLanding(memory, event)
      memory = decision.memory
      decisions.push(decision.keeps)
      return decision.keeps
    }
    return {
      decisions,
      get framedView() { return memory.framedView },
      /** The graph effect: a first paint, or a model that moved. */
      model: () => ask({ kind: 'graph', pictureView }),
      /** The filter effect, run because the view or direction moved. */
      armed: (key: string | undefined = answered) =>
        ask({ kind: 'matched', pictureView, previousPictureView: pictureView, queryKey: key, previousQueryKey: answered, viewChanged: true }),
      /** The filter effect, run because an answer landed, for `view`. */
      answer: (view: string, key: string | undefined) => {
        const keeps = ask({ kind: 'matched', pictureView: view, previousPictureView: pictureView, queryKey: key, previousQueryKey: answered, viewChanged: false })
        pictureView = view
        answered = key
        return keeps
      },
    }
  }

  it('a first paint frames, and so does opening a view and its first answer', () => {
    const c = canvas('', undefined)
    expect(c.model()).toBe(false)
    expect(c.armed()).toBe(false)
    expect(c.answer('apps', 'q')).toBe(false)
    expect(c.framedView).toBe('apps')
  })

  it('then the first refresh keeps, whichever of the model and the answer lands first, however late', () => {
    for (const order of ['model first', 'answer first'] as const) {
      const c = canvas('', undefined)
      c.model()
      c.armed()
      c.answer('apps', 'q')
      const landed = order === 'model first' ? [c.model(), c.answer('apps', 'q')] : [c.answer('apps', 'q'), c.model()]
      expect(landed, order).toEqual([true, true])
      // And a second one.
      expect([c.model(), c.answer('apps', 'q')], order).toEqual([true, true])
    }
  })

  it('the first refresh after a SWITCH keeps too, and after a switch and back', () => {
    const c = canvas('', undefined)
    c.model(); c.armed(); c.answer('apps', 'q')
    // Switch to people: armed with the old picture still on screen, then its answer.
    expect(c.armed()).toBe(false)
    expect(c.answer('people', 'p')).toBe(false)
    expect([c.model(), c.answer('people', 'p')]).toEqual([true, true])
    expect(c.armed()).toBe(false)
    expect(c.answer('apps', 'q')).toBe(false)
    expect([c.model(), c.answer('apps', 'q')]).toEqual([true, true])
  })

  it('a refresh while the next view is still being answered keeps the picture on screen, then the answer frames', () => {
    const c = canvas('', undefined)
    c.model(); c.armed(); c.answer('apps', 'q')
    c.armed()
    expect(c.model()).toBe(true)
    expect(c.answer('people', 'p')).toBe(false)
  })

  it('a different query for the same view frames; the same query again does not', () => {
    const c = canvas('', undefined)
    c.model(); c.armed(); c.answer('apps', 'q')
    expect(c.answer('apps', 'other')).toBe(false)
    expect(c.answer('apps', 'other')).toBe(true)
  })

  it('the same query answered for ANOTHER view frames: two views can ask the same thing', () => {
    const c = canvas('', undefined)
    c.model(); c.armed(); c.answer('apps', 'q')
    expect(c.answer('people', 'q')).toBe(false)
    expect(c.framedView).toBe('people')
    expect(c.answer('people', 'q')).toBe(true)
  })

  it('a graph landing for a picture that was not the one framed frames it, and stamps it', () => {
    expect(decideLanding({ framedView: 'apps' }, { kind: 'graph', pictureView: 'people' })).toEqual({
      keeps: false,
      memory: { framedView: 'people' },
    })
    expect(decideLanding({ framedView: 'people' }, { kind: 'graph', pictureView: 'people' })).toEqual({
      keeps: true,
      memory: { framedView: 'people' },
    })
    expect(decideLanding(NO_LANDING_MEMORY, { kind: 'graph', pictureView: '' })).toEqual({
      keeps: false,
      memory: { framedView: '' },
    })
  })

  it('an answer with no query to compare (a host with no active filter) always frames', () => {
    const c = canvas('', undefined)
    c.model(); c.armed()
    expect(c.answer('apps', undefined)).toBe(false)
    expect(c.answer('apps', undefined)).toBe(false)
  })

  it('Direction and Layout mode (the filter effect armed again) frame, and stamp the same view', () => {
    const c = canvas('', undefined)
    c.model(); c.armed(); c.answer('apps', 'q')
    expect(c.armed('q')).toBe(false)
    expect(c.framedView).toBe('apps')
    expect(c.model()).toBe(true)
  })
})

