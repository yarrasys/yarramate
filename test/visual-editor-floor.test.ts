import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  hostFollowsContent,
  layoutFor,
  settleInObserver,
  settleLayout,
  STACKED_BELOW,
  type LayoutShell,
} from '../src/visual-app/workspace-state.js'

/**
 * #637: the editor has a floor. Below 600px wide it stops shrinking and its
 * shell, which stays the host's size, scrolls; the stacked layout has floors
 * for its canvas, tree and stack and follows the shell's width, not the
 * window's. There is no layout engine here, so the stylesheet half pins the
 * declarations' text (a rule changed or undone, not a layout that is wrong);
 * the browser pass (`.scratch/637/`) is the proof of behaviour, and the only
 * proof for the shell writing `data-layout` on itself, which no test here can
 * run (the render test runs no effects).
 */
const styles = readFileSync(
  new URL('../src/visual-app/styles.css', import.meta.url),
  'utf8',
)
const STACKED_SCOPE = ':where(.visual-shell[data-layout="stacked"]) '

const strip = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '')
const begin = styles.indexOf('/* stacked:begin */')
const end = styles.indexOf('/* stacked:end */')
const stacked = strip(styles.slice(begin, end))
const rest = strip(styles.slice(0, begin) + styles.slice(end))

/** Every value of `property` in rules whose selector list holds exactly `selector`. */
const valuesOf = (scope: string, selector: string, property: string): string[] =>
  [...scope.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((rule) =>
      rule[1]!.split(',').map((one) => one.trim()).includes(selector),
    )
    .flatMap((rule) =>
      rule[2]!
        .split(';')
        .map((declaration) => declaration.split(':'))
        .filter(([name]) => name!.trim() === property)
        .map(([, ...value]) => value.join(':').trim()),
    )

describe('the editor decides its layout from its own width (#637)', () => {
  it('stacks below 900px and not at 900px, the old media query\'s edge', () => {
    expect(STACKED_BELOW).toBe(900)
    expect(layoutFor(340)).toBe('stacked')
    expect(layoutFor(599)).toBe('stacked')
    expect(layoutFor(600)).toBe('stacked')
    expect(layoutFor(899)).toBe('stacked')
    expect(layoutFor(900)).toBe('wide')
    expect(layoutFor(1440)).toBe('wide')
  })

  it('says nothing for a shell with no width, so a hidden host keeps its layout', () => {
    expect(layoutFor(0)).toBeNull()
    expect(layoutFor(-1)).toBeNull()
  })

  it('has no window-width media query left: the stacked rules sit behind the shell\'s attribute', () => {
    expect(styles).not.toMatch(/@media\s*\(max-width:\s*899px\)/)
    expect(begin).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(begin)
    for (const rule of stacked.matchAll(/([^{}]+)\{/g)) {
      for (const selector of rule[1]!.split(',')) {
        expect(selector.trim().startsWith(STACKED_SCOPE), selector.trim()).toBe(true)
      }
    }
  })
})

describe('the editor has a floor (#637)', () => {
  it('names the scroller\'s one column, 600px at least, instead of leaving it to the strip\'s min-content', () => {
    expect(valuesOf(rest, '.visual-shell', '--editor-floor')).toEqual(['600px'])
    expect(valuesOf(rest, '.shell-scroll', 'grid-template-columns')).toEqual([
      'minmax(var(--editor-floor), 1fr)',
    ])
  })

  it('keeps the shell a block holding the scroller: a grid holding a grid is not re-measured by WebKit in a table cell', () => {
    expect(valuesOf(rest, '.visual-shell', 'display')).toEqual(['block'])
    expect(valuesOf(rest, '.visual-shell', 'grid-template-columns')).toEqual([])
    expect(valuesOf(rest, '.shell-scroll', 'height')).toEqual(['100%'])
  })

  it('scrolls inside the shell, and the shell itself clips as it did: a scroll container with a percentage max-height collapsed in a WebKit table cell', () => {
    expect(valuesOf(rest, '.shell-scroll', 'overflow')).toEqual(['auto'])
    expect(valuesOf(rest, '.visual-shell', 'overflow')).toEqual(['hidden'])
    expect(valuesOf(rest, '.visual-shell', 'max-height')).toEqual(['100%'])
    expect(valuesOf(stacked, '.visual-shell', 'overflow')).toEqual([])
  })

  it('lets the strip wrap inside the column: no min-content of its own', () => {
    expect(valuesOf(rest, '.command-strip', 'min-width')).toEqual(['0'])
  })
})

describe('the stacked layout has floors (#637)', () => {
  const inStacked = (selector: string, property: string) =>
    valuesOf(stacked, STACKED_SCOPE + selector, property)

  it('gives the canvas 240px, plus whatever the open panel takes', () => {
    expect(valuesOf(rest, '.visual-shell', '--canvas-floor')).toEqual(['240px'])
    expect(inStacked('.diagram-workspace', 'grid-template-rows')).toEqual([
      'minmax(var(--canvas-floor), 1fr) auto',
    ])
    expect(inStacked('.workspace', 'grid-template-rows')).toEqual([
      'auto minmax(min-content, 1fr) auto',
    ])
  })

  it('gives the cell no size from the canvas: cytoscape\'s inline pixel height ratcheted the row', () => {
    expect(inStacked('.canvas', 'contain')).toEqual(['size'])
    // Not the cell: contained, the panel under the canvas went to 1px.
    expect(inStacked('.diagram-workspace', 'contain')).toEqual([])
    // And not in the wide layout, whose rows are definite.
    expect(valuesOf(rest, '.canvas', 'contain')).toEqual([])
  })

  it('lets what does not fit run past the workspace, so the scroller scrolls to it', () => {
    expect(inStacked('.workspace', 'overflow')).toEqual(['visible'])
  })

  it('keeps the tree and the stack from shrinking to a sliver', () => {
    expect(valuesOf(rest, '.visual-shell', '--tree-floor')).toEqual(['72px'])
    expect(inStacked('.view-tree', 'min-height')).toEqual(['var(--tree-floor)'])
    expect(inStacked('.section-stack', 'min-height')).toEqual([
      'calc(var(--stack-rim) + 4 * var(--section-head))',
    ])
  })

  it('puts none of those floors in the wide layout', () => {
    for (const property of ['min-height', 'grid-template-rows']) {
      expect(valuesOf(rest, '.view-tree', property)).not.toContain('var(--tree-floor)')
      expect(valuesOf(rest, '.diagram-workspace', property)).not.toContain(
        'minmax(var(--canvas-floor), 1fr) auto',
      )
    }
  })
})

/**
 * A shell and its host as a layout engine would give them. `widthOf` says how
 * wide the shell is for the layout it has (the attribute, or none for the wide
 * layout). A host with a definite width is that width whatever the shell asks;
 * one that sizes to its content is as wide as the shell, at least what the shell
 * asks for (its `min-width`).
 */
const shellOf = (
  widthOf: (layout: string | null) => number,
  layout: string | null = null,
  host: 'definite' | 'content' = 'definite',
) => {
  const attributes = new Map<string, string>()
  if (layout !== null) attributes.set('data-layout', layout)
  const style = { minWidth: '' }
  const own = () => {
    const width = widthOf(attributes.get('data-layout') ?? null)
    return host === 'content' && style.minWidth !== '' ? Math.max(width, Number.parseFloat(style.minWidth)) : width
  }
  const shell: LayoutShell & { layout: () => string | null } = {
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => void attributes.set(name, value),
    removeAttribute: (name) => void attributes.delete(name),
    get offsetWidth() {
      return host === 'content' ? own() : widthOf(attributes.get('data-layout') ?? null)
    },
    style,
    parentElement: {
      get offsetWidth() {
        return host === 'content' ? own() : 1000
      },
    },
    layout: () => attributes.get('data-layout') ?? null,
  }
  return shell
}

const definite = (width: number) => () => width
// A host that sizes to its content: 701px stacked, the room (the window) wide.
const contentSized = (room: number) => (layout: string | null) =>
  layout === 'stacked' ? Math.min(701, room) : Math.min(1295, room)

describe('the shell writes its layout on itself (#637)', () => {
  it('decides a host with a definite width from the shell, whatever the window', () => {
    for (const [width, layout] of [[340, 'stacked'], [699, 'stacked'], [899, 'stacked'], [900, 'wide'], [1440, 'wide']] as const) {
      for (const from of [null, 'stacked', 'wide'] as const) {
        for (const window of [500, 899, 1440]) {
          const settled = settleLayout(shellOf(definite(width), from), window)
          expect(settled, `${width} in a ${window} window from ${from}`).toEqual({ layout, followsContent: false })
        }
      }
    }
  })

  it('decides a host that sizes to its content from the window, the rule the media query had', () => {
    for (const [window, layout] of [[899, 'stacked'], [900, 'wide'], [1000, 'wide'], [1440, 'wide']] as const) {
      for (const from of [null, 'stacked', 'wide'] as const) {
        const shell = shellOf(contentSized(window), from, 'content')
        expect(settleLayout(shell, window), `${window} from ${from}`).toEqual({ layout, followsContent: true })
        expect(shell.layout()).toBe(layout === 'wide' ? null : layout)
      }
    }
  })

  it('leaves the shell\'s own min-width as it found it after the probe', () => {
    const shell = shellOf(contentSized(1440), 'stacked', 'content')
    settleLayout(shell, 1440)
    expect(shell.style.minWidth).toBe('')
    expect(hostFollowsContent(shell)).toBe(true)
    expect(hostFollowsContent(shellOf(definite(700)))).toBe(false)
  })

  it('keeps the layout of a shell with no width, and writes none for one never measured', () => {
    expect(settleLayout(shellOf(definite(0), 'stacked'), 1440)).toEqual({ layout: 'stacked', followsContent: false })
    expect(settleLayout(shellOf(definite(0), 'wide'), 300)).toEqual({ layout: null, followsContent: false })
    const unmeasured = shellOf(definite(0))
    expect(settleLayout(unmeasured, 1440)).toEqual({ layout: null, followsContent: false })
    expect(unmeasured.layout()).toBeNull()
  })
})

describe('the observer\'s settle writes only where it cannot move the shell (#637)', () => {
  it('flips a host with a definite width, before the frame paints', () => {
    const wide = shellOf(definite(700))
    expect(settleInObserver(wide, false)).toBe(true)
    expect(wide.layout()).toBe('stacked')
    const back = shellOf(definite(1000), 'stacked')
    expect(settleInObserver(back, false)).toBe(true)
    expect(back.layout()).toBeNull()
  })

  it('leaves a layout that is already right alone', () => {
    const shell = shellOf(definite(700), 'stacked')
    expect(settleInObserver(shell, false)).toBe(false)
    expect(shell.layout()).toBe('stacked')
  })

  it('does nothing for a shell whose width follows its content: the window decides there', () => {
    // 1000px wide would flip it to wide for a host with a definite width.
    const shell = shellOf(definite(1000), 'stacked')
    expect(settleInObserver(shell, true)).toBe(false)
    expect(shell.layout()).toBe('stacked')
  })

  it('does nothing for a shell with no width', () => {
    const shell = shellOf(definite(0), 'stacked')
    expect(settleInObserver(shell, false)).toBe(false)
    expect(shell.layout()).toBe('stacked')
  })
})
