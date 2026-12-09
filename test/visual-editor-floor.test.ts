import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  layoutFor,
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
  it('names the shell\'s one column, 600px at least, instead of leaving it to the strip\'s min-content', () => {
    expect(valuesOf(rest, '.visual-shell', '--editor-floor')).toEqual(['600px'])
    expect(valuesOf(rest, '.visual-shell', 'grid-template-columns')).toEqual([
      'minmax(var(--editor-floor), 1fr)',
    ])
  })

  it('scrolls the shell, and nowhere does it clip it', () => {
    expect(valuesOf(rest, '.visual-shell', 'overflow')).toEqual(['auto'])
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

  it('lets what does not fit run past the workspace, so the shell scrolls to it', () => {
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
 * A shell as a layout engine would give one: `widthOf` says how wide it is for
 * the layout it has (the attribute, or none for the wide layout).
 */
const shellOf = (widthOf: (layout: string | null) => number, layout: string | null = null) => {
  const attributes = new Map<string, string>()
  if (layout !== null) attributes.set('data-layout', layout)
  const shell: LayoutShell & { layout: () => string | null } = {
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => void attributes.set(name, value),
    removeAttribute: (name) => void attributes.delete(name),
    get offsetWidth() {
      return widthOf(attributes.get('data-layout') ?? null)
    },
    layout: () => attributes.get('data-layout') ?? null,
  }
  return shell
}

describe('the shell writes its layout on itself (#637)', () => {
  it('reads a host with a definite width, stacked or not, as that width', () => {
    for (const [width, layout] of [[340, 'stacked'], [899, 'stacked'], [900, 'wide'], [1440, 'wide']] as const) {
      expect(settleLayout(shellOf(() => width)), `${width} from none`).toBe(layout)
      expect(settleLayout(shellOf(() => width, 'stacked')), `${width} from stacked`).toBe(layout)
      expect(settleLayout(shellOf(() => width, 'wide')), `${width} from wide`).toBe(layout)
    }
  })

  it('reads a stacked shell as the wide layout would be, so a host that sizes to its content can leave it', () => {
    // A host that is as wide as its content: 701px stacked, the window's
    // 1100px wide. Read as it stands, 701 keeps it stacked at any window.
    const contentSized = (layout: string | null) => (layout === 'stacked' ? 701 : 1100)
    expect(settleLayout(shellOf(contentSized, 'stacked'))).toBe('wide')
    // And one whose wide layout is narrow stays stacked.
    const narrow = (layout: string | null) => (layout === 'stacked' ? 701 : 760)
    const shell = shellOf(narrow, 'stacked')
    expect(settleLayout(shell)).toBe('stacked')
    expect(shell.layout()).toBe('stacked')
  })

  it('takes a given width as it is, without the read', () => {
    const shell = shellOf(() => 1100, 'stacked')
    expect(settleLayout(shell, 500)).toBe('stacked')
    expect(settleLayout(shell, 1000)).toBe('wide')
    expect(shell.layout()).toBe('wide')
  })

  it('keeps the layout of a shell with no width, stacked or not, and writes none for one never measured', () => {
    expect(settleLayout(shellOf(() => 0, 'stacked'))).toBe('stacked')
    expect(settleLayout(shellOf(() => 0, 'wide'))).toBe('wide')
    const unmeasured = shellOf(() => 0)
    expect(settleLayout(unmeasured)).toBeNull()
    expect(unmeasured.layout()).toBeNull()
  })
})
