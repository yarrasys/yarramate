import cytoscape from 'cytoscape'
import { describe, expect, it } from 'vitest'
import {
  fitViewport,
  fitVisible,
  framingIsOurs,
  LAYOUT_FRAMED,
  relayoutAfterFold,
  relayoutVisible,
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
