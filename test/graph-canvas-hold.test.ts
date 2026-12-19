import { readFileSync } from 'node:fs'
import cytoscape from 'cytoscape'
import { describe, expect, it } from 'vitest'
import {
  drawnWhileHeld,
  recordDrop,
  registerDragSave,
  watchHold,
} from '../src/visual-app/graph-canvas.js'
import { createArrangements, type Picture } from '../src/visual-app/arrangements.js'

// #667: a model change that arrived while a box was held cleared the boxes and
// built them again under the pointer. The held box snapped back, and the
// release recorded a box that was gone, or nothing.
//
// The suite has no DOM to mount the component in, so this drives the two parts
// the component is made of the way it drives them (`watchHold` on the canvas,
// `drawnWhileHeld` in front of the props) and pins the wiring from the source,
// as `graph-canvas-effect-deps.test.ts` does.

const SOURCE = readFileSync(
  new URL('../src/visual-app/graph-canvas.tsx', import.meta.url),
  'utf8',
)

const A: Picture = { viewId: 'A', own: true }

const canvas = () =>
  cytoscape({
    styleEnabled: true,
    layout: { name: 'null' },
    style: [{ selector: 'node', style: { width: 10, height: 10 } }],
    elements: ['a', 'b', 'c'].map((id, i) => ({
      data: { id },
      group: 'nodes' as const,
      position: { x: 100 * i, y: 100 * i },
    })),
  })

/** The release as the canvas says it: `free`, then `dragfree`, in one go. */
const release = (cy: cytoscape.Core, id: string): void => {
  cy.getElementById(id).emit('free')
  cy.getElementById(id).emit('dragfree')
}

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

interface Props {
  readonly graph: { readonly rev: number }
  readonly counts: ReadonlyMap<string, number>
  readonly onSelect: () => string
  readonly onKindDrop?: () => string
}

/**
 * The component, as far as a model change goes: the wrapper decides what is
 * drawn, and the elements effect clears and rebuilds when the graph it is
 * handed is another one. `rebuilds` counts those.
 */
const mounted = (first: Props) => {
  const cy = canvas()
  const arrangements = createArrangements()
  const log: string[] = []
  let held = false
  let latest = first
  let drawn = first
  let applied = first.graph
  let rebuilds = 0
  const render = (): void => {
    drawn = drawnWhileHeld(held, latest, drawn)
    if (drawn.graph === applied) return
    applied = drawn.graph
    rebuilds += 1
    const elements = cy.elements().jsons()
    cy.elements().remove()
    cy.add(elements as cytoscape.ElementDefinition[])
    log.push(`rebuilt for ${applied.rev}`)
  }
  const handle = registerDragSave(
    cy,
    (node) => {
      log.push(`dropped ${node.id()}`)
      return recordDrop(cy, arrangements, A, true, node)
    },
    () => {},
  )
  const stop = watchHold(cy, (next) => {
    held = next
    log.push(next ? 'held' : 'let go')
    render()
  })
  return {
    cy,
    arrangements,
    log,
    rebuilds: () => rebuilds,
    drawn: () => drawn,
    send: (next: Props) => {
      latest = next
      render()
    },
    dispose: () => {
      stop()
      handle.dispose()
      cy.destroy()
    },
  }
}

const props = (rev: number, more: Partial<Props> = {}): Props => ({
  graph: { rev },
  counts: new Map(),
  onSelect: () => `select ${rev}`,
  ...more,
})

describe('a model change while a box is held waits for the release (#667)', () => {
  it('does not rebuild under the pointer, records the drop where it was let go, then draws the change once', async () => {
    const m = mounted(props(1))
    const box = m.cy.getElementById('c')
    box.emit('grab')
    box.position({ x: 640, y: 480 })

    m.send(props(2))
    expect(m.rebuilds()).toBe(0)
    // The very box the pointer holds is still on the canvas, where it was put.
    expect(box.removed()).toBe(false)
    expect(m.cy.getElementById('c').same(box)).toBe(true)

    box.position({ x: 777, y: 888 })
    release(m.cy, 'c')
    await settled()

    expect(m.log).toEqual(['held', 'dropped c', 'let go', 'rebuilt for 2'])
    expect(m.arrangements.pins('A')?.positions.c).toEqual({ x: 777, y: 888 })
    expect(m.rebuilds()).toBe(1)
    m.dispose()
  })

  it('draws only the newest of several changes, and none of them twice', async () => {
    const m = mounted(props(1))
    m.cy.getElementById('a').emit('grab')
    m.send(props(2))
    m.send(props(3))
    m.send(props(4))
    expect(m.rebuilds()).toBe(0)
    release(m.cy, 'a')
    await settled()
    expect(m.log.filter((line) => line.startsWith('rebuilt'))).toEqual(['rebuilt for 4'])
    // Nothing is left over for the next hold to replay.
    m.cy.getElementById('b').emit('grab')
    release(m.cy, 'b')
    await settled()
    expect(m.rebuilds()).toBe(1)
    m.dispose()
  })

  it('a hold with no change behind it rebuilds nothing, and a change with no hold is drawn at once', async () => {
    const m = mounted(props(1))
    m.cy.getElementById('a').emit('grab')
    m.cy.getElementById('a').emit('free')
    await settled()
    expect(m.rebuilds()).toBe(0)
    m.send(props(2))
    expect(m.rebuilds()).toBe(1)
    m.dispose()
  })
})

describe('watchHold', () => {
  it('says held at the grab, and let go only after the drop of that release was heard', async () => {
    const cy = canvas()
    const log: string[] = []
    cy.on('dragfree', 'node', () => log.push('dragfree'))
    const stop = watchHold(cy, (held) => log.push(held ? 'held' : 'let go'))
    cy.getElementById('a').emit('grab')
    expect(log).toEqual(['held'])
    release(cy, 'a')
    // Still inside the release: the drop has been heard, the hold not yet ended.
    expect(log).toEqual(['held', 'dragfree'])
    await settled()
    expect(log).toEqual(['held', 'dragfree', 'let go'])
    stop()
    cy.destroy()
  })

  it('says each once for a set of boxes moved together, and nothing after it is stopped', async () => {
    const cy = canvas()
    const log: boolean[] = []
    const stop = watchHold(cy, (held) => log.push(held))
    cy.nodes().emit('grab')
    cy.nodes().emit('free')
    await settled()
    expect(log).toEqual([true, false])
    cy.getElementById('a').emit('grab')
    cy.getElementById('a').emit('free')
    stop()
    await settled()
    // The grab was heard; the release landed after the stop and says nothing.
    expect(log).toEqual([true, false, true])
    cy.getElementById('a').emit('grab')
    expect(log).toEqual([true, false, true])
    cy.destroy()
  })
})

describe('drawnWhileHeld', () => {
  it('hands the newest props through untouched when nothing is held', () => {
    const before = props(1)
    const after = props(2)
    expect(drawnWhileHeld(false, after, before)).toBe(after)
  })

  it('keeps what was drawn while held, and the callbacks current', () => {
    const before = props(1, { onKindDrop: () => 'drop 1' })
    const after = props(2)
    const drawn = drawnWhileHeld(true, after, before)
    expect(drawn.graph).toBe(before.graph)
    expect(drawn.counts).toBe(before.counts)
    expect(drawn.onSelect()).toBe('select 2')
    // A callback the shell no longer passes is gone, not left at the old one.
    expect('onKindDrop' in drawn).toBe(false)
    // And one that arrives during the hold is there.
    const withDrop = drawnWhileHeld(true, props(3, { onKindDrop: () => 'drop 3' }), drawn)
    expect(withDrop.onKindDrop?.()).toBe('drop 3')
    expect(withDrop.graph).toBe(before.graph)
  })
})

describe('the component is wired to both (#667)', () => {
  it('the shell can only mount the canvas through the wrapper that holds the props', () => {
    expect(SOURCE).toContain('export function GraphCanvas(props: GraphCanvasProps): React.ReactElement {')
    expect(SOURCE).toContain('drawnRef.current = drawnWhileHeld(held, props, drawnRef.current)')
    expect(SOURCE).toContain('<GraphCanvasDrawing {...drawnRef.current} onHold={setHeld} />')
    expect(SOURCE).not.toContain('export function GraphCanvasDrawing')
    expect(SOURCE.split('<GraphCanvasDrawing').length - 1).toBe(1)
  })

  it('the mount watches the hold on its own canvas and stops watching when it goes', () => {
    expect(SOURCE).toContain('const disposeHold = watchHold(cy, (held) => onHoldRef.current?.(held))')
    const cleanup = SOURCE.slice(SOURCE.indexOf('disposeRoutes()\n'), SOURCE.indexOf('cy.destroy()'))
    expect(cleanup).toContain('disposeHold()')
  })
})
