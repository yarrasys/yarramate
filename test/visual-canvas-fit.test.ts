import cytoscape from 'cytoscape'
import { describe, expect, it } from 'vitest'
import {
  fitViewport,
  fitVisible,
  framingIsOurs,
  LAYOUT_FRAMED,
  relayoutVisible,
} from '../src/visual-app/graph-canvas.js'

/**
 * #619: a canvas whose framing is still the layout's refits when it changes
 * size, and the Fit button agrees with a layout's fit. The refit itself runs
 * in a ResizeObserver and a band effect, which no test here can drive; the
 * browser pass (`.scratch/fit.html` and its driver) is the proof of those.
 * These pin the two pure decisions and the one ordering they rest on.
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
