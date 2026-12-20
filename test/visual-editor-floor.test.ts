import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  createLayoutSettler,
  EDITOR_FLOOR,
  FLOOR_SLACK,
  hostFollowsContent,
  type ProbedHost,
  type ScrollBox,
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
 * A shell and its host as a layout engine would give them. `widthOf` is the
 * shell's width in the layout it has (the attribute, or none for the wide
 * layout). A shell given `width: 1px` is 1px, as a real one is. `hostOf` is the
 * host's width for a shell of a given width: a host with a definite width is
 * that width whatever the shell is; one that sizes to its content follows it;
 * a capped one follows it up to its cap.
 */
const shellOf = (
  widthOf: (layout: string | null) => number,
  layout: string | null = null,
  hostOf?: (shellWidth: number) => number,
  scrollTop = 0,
  inside: { top: number; left: number }[] = [],
  scrollLeft = 0,
  // A host with a border, padding and a scrollbar of its own, as a layout
  // engine reports them: `clientWidth` is inside the border and outside the bar.
  chrome?: { border: number },
) => {
  const attributes = new Map<string, string>()
  if (layout !== null) attributes.set('data-layout', layout)
  const style = { width: '' }
  const own = () =>
    style.width === '1px' ? 1 : style.width === '41px' ? 41 : widthOf(attributes.get('data-layout') ?? null)
  // The page above the host is shorter for a read made with the shell at 1px,
  // and an engine clamps a scroll position when it lays out then, for good.
  // The host and the page each have a position of their own; `scrollTo` is
  // instant and clamps to the room there is when it is called.
  // Horizontally the same: a box scrolled sideways loses it when the content
  // beside it is narrower for the read. The scrollers inside the shell have
  // range to scroll in the stacked layout and almost none in the wide one,
  // which the read is made in, so the engine clamps them (and keeps it).
  let probed = 0
  const reads: string[] = []
  const behaviors: (string | undefined)[] = []
  const positions = { host: scrollTop, page: scrollTop, hostLeft: scrollLeft }
  const inner = inside.map((box) => ({ ...box }))
  const rangeInside = () => (attributes.has('data-layout') ? 500 : 45)
  const clampForRead = () => {
    if (style.width === '1px' || style.width === '41px') {
      positions.host = Math.min(positions.host, 100)
      positions.page = Math.min(positions.page, 100)
      positions.hostLeft = Math.min(positions.hostLeft, 100)
    }
    for (const box of inner) {
      box.top = Math.min(box.top, rangeInside())
      box.left = Math.min(box.left, rangeInside() === 45 ? 0 : 500)
    }
  }
  const scrollerOf = (box: { top: number; left: number }): ScrollBox => ({
    get scrollTop() {
      return box.top
    },
    get scrollLeft() {
      return box.left
    },
    scrollTo: ({ top, left, behavior }) => {
      behaviors.push(behavior)
      box.top = Math.min(top ?? 0, rangeInside())
      box.left = Math.min(left ?? 0, rangeInside() === 45 ? 0 : 500)
    },
  })
  const scrollers = inner.map(scrollerOf)
  const page: ProbedHost = {
    offsetWidth: 0,
    get scrollTop() {
      return positions.page
    },
    scrollLeft: 0,
    scrollTo: ({ top, behavior }) => void (behaviors.push(behavior), (positions.page = Math.min(top ?? 0, 500))),
    parentElement: null,
  }
  const hostWidth = () =>
    hostOf === undefined ? widthOf(attributes.get('data-layout') ?? null) : hostOf(own())
  const shell: LayoutShell & {
    layout: () => string | null
    scrolled: () => { host: number; page: number; hostLeft: number }
    scrolledInside: () => { top: number; left: number }[]
    behaviors: () => (string | undefined)[]
    probes: () => number
    reads: () => string[]
  } = {
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => void attributes.set(name, value),
    removeAttribute: (name) => void attributes.delete(name),
    get offsetWidth() {
      return own()
    },
    style,
    getElementsByTagName: () => scrollers,
    parentElement: {
      get offsetWidth() {
        clampForRead()
        reads.push(style.width)
        if (style.width === '1px') probed += 1
        return hostWidth()
      },

      get scrollTop() {
        return positions.host
      },
      get scrollLeft() {
        return positions.hostLeft
      },
      scrollTo: ({ top, left, behavior }) =>
        void (behaviors.push(behavior), (positions.host = Math.min(top ?? 0, 500)), (positions.hostLeft = Math.min(left ?? 0, 500))),
      parentElement: page,
    },
    layout: () => attributes.get('data-layout') ?? null,
    scrolled: () => ({ ...positions }),
    scrolledInside: () => inner.map((box) => ({ ...box })),
    behaviors: () => behaviors,
    probes: () => probed,
    // The reads the probe takes (natural, 1px, 41px): not the flush after it.
    reads: () => reads.slice(0, -1).map((width) => (width === '1px' || width === '41px' ? width : 'natural')),
  }
  // Getters, read when asked (a spread would read them once, here).
  if (chrome !== undefined) {
    Object.defineProperty(shell.parentElement, 'clientWidth', { get: () => hostWidth() - chrome.border })
    Object.defineProperty(shell.parentElement, 'clientHeight', { get: () => 400 })
  }
  return shell
}

const definite = (width: number) => () => width
// A host that sizes to its content: 701px stacked, the room (the window) wide.
const contentSized = (room: number) => (layout: string | null) =>
  layout === 'stacked' ? Math.min(701, room) : Math.min(1295, room)
const follows = (width: number) => width
// The same, capped at `cap` (max-width: 100% of an 840px box).
const capped = (cap: number, room: number) => (layout: string | null) =>
  Math.min(cap, layout === 'stacked' ? Math.min(701, room) : Math.min(1295, room))
const cappedHost = (cap: number) => (width: number) => Math.min(cap, width)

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
        const shell = shellOf(contentSized(window), from, follows)
        expect(settleLayout(shell, window), `${window} from ${from}`).toEqual({ layout, followsContent: true })
        expect(shell.layout()).toBe(layout === 'wide' ? null : layout)
      }
    }
  })

  it('leaves the shell\'s own min-width as it found it after the probe', () => {
    const shell = shellOf(contentSized(1440), 'stacked', follows)
    shell.style.width = '300px'
    expect(hostFollowsContent(shell)).toBe(true)
    expect(shell.style.width).toBe('300px')
    settleLayout(shell, 1440)
    expect(hostFollowsContent(shellOf(definite(700)))).toBe(false)
  })

  it('puts back the scroll position of the page above the host, which a shorter page clamps for one read', () => {
    const shell = shellOf(contentSized(1440), 'stacked', follows, 400)
    expect(hostFollowsContent(shell)).toBe(true)
    expect(shell.scrolled()).toEqual({ host: 400, page: 400, hostLeft: 0 })
    // Restored with behavior "instant": assigning scrollTop would glide under
    // `scroll-behavior: smooth`, which WebKit does on every resize event.
    expect(shell.behaviors().length).toBeGreaterThan(0)
    expect(new Set(shell.behaviors())).toEqual(new Set(['instant']))
  })

  it('puts back the scroll positions inside a stacked shell, which the wide layout of the read clamps', () => {
    const shell = shellOf(contentSized(1440), 'stacked', follows, 0, [
      { top: 339, left: 0 },
      { top: 220, left: 90 },
      { top: 0, left: 0 },
    ])
    hostFollowsContent(shell)
    expect(shell.scrolledInside()).toEqual([
      { top: 339, left: 0 },
      { top: 220, left: 90 },
      { top: 0, left: 0 },
    ])
    expect(new Set(shell.behaviors())).toEqual(new Set(['instant']))
  })

  it('puts back a horizontal position too: a box scrolled sideways loses it when the content beside it is narrower', () => {
    const host = shellOf(contentSized(1440), 'stacked', follows, 0, [], 300)
    hostFollowsContent(host)
    expect(host.scrolled().hostLeft).toBe(300)
  })

  it('takes nothing off, so restores nothing, in the wide layout', () => {
    const shell = shellOf(contentSized(1440), null, follows, 0, [{ top: 30, left: 0 }])
    hostFollowsContent(shell)
    expect(shell.scrolledInside()).toEqual([{ top: 30, left: 0 }])
    expect(shell.behaviors()).toEqual([])
  })

  it('leaves the layout attribute and the width as it found them, whatever the answer', () => {
    for (const from of [null, 'stacked'] as const) {
      const shell = shellOf(contentSized(1440), from, follows)
      shell.style.width = '300px'
      hostFollowsContent(shell)
      expect(shell.layout(), `from ${from}`).toBe(from)
      expect(shell.style.width).toBe('300px')
    }
  })

  it('puts back a scroll position nothing moved without touching it', () => {
    const shell = shellOf(definite(700), null, undefined, 50)
    hostFollowsContent(shell)
    expect(shell.behaviors()).toEqual([])
  })

  it('takes a host that grows when the shell shrinks for one with a width of its own', () => {
    const odd = (shellWidth: number) => 2000 - shellWidth
    expect(hostFollowsContent(shellOf(definite(700), null, odd))).toBe(false)
  })

  it('answers the same in both layouts, for every shape: a host at its cap is content-sized in the wide layout too', () => {
    const shapes: [string, (layout: string | null) => number, ((w: number) => number) | undefined, boolean][] = [
      ['definite block, flex:1, 1fr, apx shape', definite(840), undefined, false],
      ['inline-block, table cell, absolute, flex child', contentSized(1440), follows, true],
      ['capped inline-block max-width:100% in 840', capped(840, 1440), cappedHost(840), true],
      ['inline-block with min-width:800px: at its minimum in the stacked layout', contentSized(1440), (w: number) => Math.max(800, w), true],
    ]
    for (const [name, widthOf, hostOf, want] of shapes) {
      for (const layout of [null, 'stacked', 'wide'] as const) {
        expect(hostFollowsContent(shellOf(widthOf, layout, hostOf)), `${name} from ${layout}`).toBe(want)
      }
    }
  })

  it('does not flip a capped content-sized host on a window resize event, however many arrive', () => {
    const shell = shellOf(capped(840, 1440), null, cappedHost(840))
    const seen = new Set<string | null>()
    for (let i = 0; i < 20; i++) {
      settleLayout(shell, 1440 - (i % 3))
      seen.add(shell.layout())
    }
    expect(seen.size).toBe(1)
  })

  it('keeps the layout of a shell with no width, and writes none for one never measured', () => {
    expect(settleLayout(shellOf(definite(0), 'stacked'), 1440)).toEqual({ layout: 'stacked', followsContent: false })
    expect(settleLayout(shellOf(definite(0), 'wide'), 300)).toEqual({ layout: null, followsContent: false })
    const unmeasured = shellOf(definite(0))
    expect(settleLayout(unmeasured, 1440)).toEqual({ layout: null, followsContent: false })
    expect(unmeasured.layout()).toBeNull()
  })
})

describe('a host with a share under the floor and an automatic minimum (#639)', () => {
  // `flex: 1` beside a sidebar, a `1fr` track, a `min-width: auto` grid item:
  // the shell's floor is its minimum, so with the shell at its natural width it
  // is pushed to the floor, and with the shell at 1px or 41px it is at its share.
  const atFloor = () => EDITOR_FLOOR
  const shareHost = (share: number) => (shellWidth: number) => Math.max(share, shellWidth)

  it('has a width of its own: the editor stacks it whatever the window, as it does a 620px host', () => {
    for (const share of [599, 500, 300, 100]) {
      for (const from of [null, 'stacked', 'wide'] as const) {
        expect(hostFollowsContent(shellOf(atFloor, from, shareHost(share))), `${share} from ${from}`).toBe(false)
        for (const window of [500, 899, 900, 1000, 1199, 1440]) {
          const shell = shellOf(atFloor, from, shareHost(share))
          expect(settleLayout(shell, window), `${share} in ${window} from ${from}`).toEqual({ layout: 'stacked', followsContent: false })
          expect(shell.layout()).toBe('stacked')
        }
      }
    }
  })

  it('leaves a host that sizes to its content, in a room at the floor, following the window', () => {
    // An inline-block in a 500px box is at the floor too, and follows the shell.
    for (const [window, layout] of [[899, 'stacked'], [900, 'wide'], [1440, 'wide']] as const) {
      const shell = shellOf(atFloor, null, follows)
      expect(settleLayout(shell, window), `${window}`).toEqual({ layout, followsContent: true })
    }
  })

  it('leaves a content-sized host with a min-width of its own alone: it is far above the floor in the wide layout', () => {
    const wide = (layout: string | null) => (layout === 'stacked' ? 701 : 1000)
    const minWidth = (width: number) => Math.max(400, width)
    for (const from of [null, 'stacked', 'wide'] as const) {
      const shell = shellOf(wide, from, minWidth)
      expect(hostFollowsContent(shell), `from ${from}`).toBe(true)
      expect(shell.reads(), `from ${from}`).toEqual(['natural', '1px'])
    }
    expect(settleLayout(shellOf(wide, null, minWidth), 1440)).toEqual({ layout: 'wide', followsContent: true })
  })

  it('reads a second time only for a host that shrank and sits at the floor, up to the slack', () => {
    const slack = EDITOR_FLOOR + FLOOR_SLACK
    expect(FLOOR_SLACK).toBe(20)
    for (const [at, second] of [[600, true], [619, true], [slack, true], [slack + 1, false]] as const) {
      const shell = shellOf(() => at, null, (w) => Math.max(500, w))
      // 500 is the share: it stays when the shell is 41px, so a host at the
      // slack is a share host and one a pixel over is not read again.
      expect(hostFollowsContent(shell), `at ${at}`).toBe(!second)
      expect(shell.reads(), `at ${at}`).toEqual(second ? ['natural', '1px', '41px'] : ['natural', '1px'])
    }
  })

  it('makes no second read for a host that did not shrink, however wide', () => {
    for (const width of [500, 599, 600, 620, 700, 1000]) {
      const shell = shellOf(definite(width))
      expect(hostFollowsContent(shell), `${width}`).toBe(false)
      expect(shell.reads(), `${width}`).toEqual(['natural', '1px'])
    }
  })

  it('puts back the shell\'s width, its layout and every scroll position after the second read', () => {
    for (const from of [null, 'stacked'] as const) {
      const shell = shellOf(atFloor, from, shareHost(500), 400, [{ top: 30, left: 20 }, { top: 0, left: 10 }], 25)
      shell.style.width = '300px'
      const host = shell.scrolled()
      const inside = shell.scrolledInside()
      expect(hostFollowsContent(shell), `from ${from}`).toBe(false)
      expect(shell.reads(), `from ${from}`).toEqual(['natural', '1px', '41px'])
      expect(shell.style.width).toBe('300px')
      expect(shell.layout()).toBe(from)
      expect(shell.scrolled()).toEqual(host)
      if (from === 'stacked') expect(shell.scrolledInside()).toEqual(inside)
      expect(shell.behaviors().every((behavior) => behavior === 'instant')).toBe(true)
    }
  })

  it('keeps its layout through a window resize and the observer, and probes once per window width', () => {
    const shell = shellOf(atFloor, null, shareHost(599))
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    expect(shell.layout()).toBe('stacked')
    for (let i = 0; i < 10; i++) {
      settler.settle(1440)
      expect(settler.observe(1440)).toBe(false)
      expect(shell.layout()).toBe('stacked')
    }
    expect(shell.probes()).toBe(1)
    settler.settle(1000)
    expect(shell.layout()).toBe('stacked')
    expect(shell.probes()).toBe(2)
  })

  it('names the floor the stylesheet names', () => {
    expect(valuesOf(rest, '.visual-shell', '--editor-floor')).toEqual([`${EDITOR_FLOOR}px`])
  })
})

describe('a resize that did not change the window\'s width does not probe (#637)', () => {
  it('probes the first settle, then not again at the same width, and still decides the layout', () => {
    const shell = shellOf(contentSized(1440), null, follows)
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    expect(shell.probes()).toBe(1)
    for (let i = 0; i < 5; i++) settler.settle(1440)
    expect(shell.probes()).toBe(1)
    expect(shell.layout()).toBeNull()
  })

  it('probes again when the width changes, in an iframe\'s window as in any other', () => {
    const shell = shellOf(contentSized(1440), null, follows)
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    settler.settle(850)
    expect(shell.probes()).toBe(2)
    expect(shell.layout()).toBe('stacked')
    settler.settle(850)
    settler.settle(1440)
    expect(shell.probes()).toBe(3)
    expect(shell.layout()).toBeNull()
  })

  it('keeps the class it read, so a height-only resize decides the same layout for either kind of host', () => {
    const definiteShell = shellOf(definite(700))
    const sized = createLayoutSettler(definiteShell)
    sized.settle(1440)
    sized.settle(1440)
    expect(definiteShell.layout()).toBe('stacked')
    const contentShell = shellOf(contentSized(1440), null, follows)
    const content = createLayoutSettler(contentShell)
    content.settle(1440)
    content.settle(1440)
    expect(contentShell.layout()).toBeNull()
  })

  it('probes a shell hidden at mount when it is first laid out, and a shell shown again at a width it was read at', () => {
    let visible = 0
    const shell = shellOf(() => visible, null, follows)
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    expect(shell.probes()).toBe(0)
    expect(shell.layout()).toBeNull()
    visible = 1180
    settler.settle(1440)
    expect(shell.probes()).toBe(1)
  })

  it('classifies a shell shown by the observer once, and the frame after it does not probe again', () => {
    let visible = 0
    const shell = shellOf((layout) => (visible === 0 ? 0 : layout === 'stacked' ? 701 : visible), null, follows)
    const settler = createLayoutSettler(shell)
    settler.settle(860)
    expect(settler.observe(860)).toBe(false)
    visible = 1180
    expect(settler.observe(860)).toBe(true)
    const probes = shell.probes()
    settler.settle(860)
    expect(shell.probes()).toBe(probes)
    expect(shell.layout()).toBe('stacked')
  })

  it('asks for a frame when a shell hidden for a resize is shown at a width it was not classed at, and not at the width it was', () => {
    let visible = 1180
    const shell = shellOf((layout) => (visible === 0 ? 0 : layout === 'stacked' ? 701 : visible), null, follows)
    const settler = createLayoutSettler(shell)
    settler.settle(850)
    expect(shell.layout()).toBe('stacked')
    visible = 0
    settler.settle(1440)
    visible = 1180
    expect(settler.observe(1440)).toBe(true)
    // the frame reads it again and decides from the window: wide, as a fresh load
    settler.settle(1440)
    expect(shell.layout()).toBeNull()
    // shown again at the width it was classed at, as a height-only resize: nothing to ask for
    expect(settler.observe(1440)).toBe(false)
  })

  it('keeps the class when the shell is hidden for a resize and shown again at the same width', () => {
    let visible = 1180
    const shell = shellOf((layout) => (visible === 0 ? 0 : layout === 'stacked' ? 701 : visible), null, follows)
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    visible = 0
    settler.settle(1440)
    visible = 1180
    settler.settle(1440)
    // still a host that follows its content: the window decides, not the shell
    expect(settler.observe(1440)).toBe(false)
    expect(shell.layout()).toBeNull()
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

/**
 * #639, after review: the second read cannot tell a share host from a
 * content-sized host with a width floor of its own, in a room at the floor. The
 * stacked shell of the second is 600 to 701px, so nothing the observer sees
 * would ever move it; the class is dropped when the shell leaves the band, and
 * the host is read again a frame later, in a room where it can be told.
 */
describe('a class the second read decided is kept only while the shell sits at the floor (#639)', () => {
  // `min-width: 400px` on an inline-block, or a card with a 200px header: the
  // host is its room when it is wider than that, and at its own floor when the
  // shell is 1px or 41px. The shell is the room, 600 at least; stacked, 701 at most.
  const contentWithFloor = (room: () => number) => ({
    widthOf: (layout: string | null) =>
      layout === 'stacked' ? Math.min(701, Math.max(600, room())) : Math.max(600, room()),
    hostOf: (shellWidth: number) => Math.max(400, shellWidth),
  })
  // A `flex: 1` item beside a sidebar: its share, and the shell's floor if the
  // shell is wider.
  const shareHost = (share: () => number) => ({
    widthOf: () => Math.max(EDITOR_FLOOR, share()),
    hostOf: (shellWidth: number) => Math.max(share(), shellWidth),
  })
  // What the page does for a frame: the observer on the shell, and the frame it
  // asked for. Returns the layout the shell ends in.
  const frame = (shell: ReturnType<typeof shellOf>, settler: ReturnType<typeof createLayoutSettler>, window: number) => {
    if (settler.observe(window)) settler.settle(window)
    return shell.layout()
  }

  it('stacks a content-sized host with a floor of its own at mount in a room of 610, and makes it wide again when the room grows', () => {
    for (const window of [900, 1440]) {
      let room = 610
      const { widthOf, hostOf } = contentWithFloor(() => room)
      const shell = shellOf(widthOf, null, hostOf)
      const settler = createLayoutSettler(shell)
      settler.settle(window)
      expect(shell.layout(), `mount in ${window}`).toBe('stacked')
      room = 1200
      expect(frame(shell, settler, window), `room 1200 in ${window}`).toBeNull()
      expect(settler.observe(window)).toBe(false)
    }
  })

  it('does the same from under the floor, and in a hidden room that is shown', () => {
    let room = 500
    const { widthOf, hostOf } = contentWithFloor(() => room)
    const shell = shellOf(widthOf, null, hostOf)
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    expect(shell.layout()).toBe('stacked')
    room = 1200
    expect(frame(shell, settler, 1440)).toBeNull()
    room = 1300
    expect(frame(shell, settler, 1440)).toBeNull()

    let hidden = true
    let shown = 610
    const inHidden = contentWithFloor(() => (hidden ? 0 : shown))
    const late = shellOf((layout) => (hidden ? 0 : inHidden.widthOf(layout)), null, inHidden.hostOf)
    const lateSettler = createLayoutSettler(late)
    lateSettler.settle(1440)
    hidden = false
    expect(frame(late, lateSettler, 1440)).toBe('stacked')
    shown = 1200
    expect(frame(late, lateSettler, 1440)).toBeNull()
  })

  it('does not ratchet or flip when the room goes 610, 1200, 610, 1200, nor across 620 a pixel at a time', () => {
    let room = 610
    const { widthOf, hostOf } = contentWithFloor(() => room)
    const shell = shellOf(widthOf, null, hostOf)
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    const seen: (string | null)[] = [shell.layout()]
    for (const next of [1200, 610, 1200, 610, 1200]) {
      room = next
      seen.push(frame(shell, settler, 1440))
    }
    // Stacked at mount, and wide from the first time the room grew: it does not
    // go back to stacked when the room shrinks, as it never did before #639.
    expect(seen).toEqual(['stacked', null, null, null, null, null])
    const probes = shell.probes()
    for (let i = 0; i < 20; i++) frame(shell, settler, 1440)
    expect(shell.probes()).toBe(probes)

    // An animation from 600 to 700 and back in one-pixel steps: the layout
    // changes at most once, and the probes are a handful.
    room = 600
    const walk = shellOf(widthOf, null, hostOf)
    const walker = createLayoutSettler(walk)
    walker.settle(1440)
    const layouts: (string | null)[] = []
    for (const r of [...Array.from({ length: 101 }, (_, i) => 600 + i), ...Array.from({ length: 100 }, (_, i) => 699 - i)]) {
      room = r
      layouts.push(frame(walk, walker, 1440))
    }
    const changes = layouts.filter((layout, i) => i > 0 && layout !== layouts[i - 1]).length
    expect(changes).toBeLessThanOrEqual(1)
    expect(layouts[layouts.length - 1]).toBeNull()
    expect(walk.probes()).toBeLessThanOrEqual(3)
  })

  it('leaves a real share host dragged 599, 1000, 450 as it was: stacked, wide, stacked', () => {
    let share = 599
    const { widthOf, hostOf } = shareHost(() => share)
    const shell = shellOf(widthOf, null, hostOf)
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    const seen = [shell.layout()]
    for (const next of [640, 800, 1000, 700, 450, 1000, 450]) {
      share = next
      seen.push(frame(shell, settler, 1440))
    }
    expect(seen).toEqual(['stacked', 'stacked', 'stacked', null, 'stacked', 'stacked', null, 'stacked'])
    // One read at mount, one when it left the floor, one on the way back to 1000
    // is not needed: a class from a read above the floor is kept.
    expect(shell.probes()).toBeLessThanOrEqual(3)
    const probes = shell.probes()
    for (let i = 0; i < 20; i++) frame(shell, settler, 1440)
    expect(shell.probes()).toBe(probes)
  })

  it('drops the class at the slack\'s edge and not before: a shell of 620 is at the floor, one of 621 is not', () => {
    for (const [room, dropped] of [[600, false], [620, false], [621, true], [650, true]] as const) {
      let now = 610
      const { widthOf, hostOf } = contentWithFloor(() => now)
      const shell = shellOf(widthOf, null, hostOf)
      const settler = createLayoutSettler(shell)
      settler.settle(1440)
      now = room
      expect(settler.observe(1440), `room ${room}`).toBe(dropped)
    }
  })

  it('keeps a content-sized host that follows, read at the floor, as it is: nothing to read again when the room grows', () => {
    let room = 610
    const shell = shellOf((layout) => (layout === 'stacked' ? Math.min(701, Math.max(600, room)) : Math.max(600, room)), null, follows)
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    expect(shell.layout()).toBeNull()
    expect(shell.reads()).toEqual(['natural', '1px', '41px'])
    room = 1200
    expect(settler.observe(1440)).toBe(false)
    expect(shell.probes()).toBe(1)
  })

  it('does not read a host above the floor a second time when its shell grows: a class from above the floor stays', () => {
    const shell = shellOf(definite(700))
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    for (let i = 0; i < 10; i++) expect(settler.observe(1440)).toBe(false)
    expect(shell.probes()).toBe(1)
  })

  it('reads the host again, and not the shell, at the width it was read at: a read at the floor is dropped, not the window\'s class', () => {
    let room = 610
    const { widthOf, hostOf } = contentWithFloor(() => room)
    const shell = shellOf(widthOf, null, hostOf)
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    expect(shell.probes()).toBe(1)
    room = 1200
    expect(settler.observe(1440)).toBe(true)
    // The observer did not probe: that is the frame's.
    expect(shell.probes()).toBe(1)
    settler.settle(1440)
    expect(shell.probes()).toBe(2)
  })

  it('also drops it on a frame that settles without the observer, when the shell is past the floor', () => {
    let room = 610
    const { widthOf, hostOf } = contentWithFloor(() => room)
    const shell = shellOf(widthOf, null, hostOf)
    const settler = createLayoutSettler(shell)
    settler.settle(1440)
    room = 1200
    settler.settle(1440)
    expect(shell.layout()).toBeNull()
  })
})

describe('the band is the host\'s content box (#639)', () => {
  const padded = (own: number, share = 500) => ({
    // A `flex: 1` item with `own` px of padding, border and scrollbar in all:
    // its share is its border box, the shell's floor is its content minimum.
    widthOf: () => EDITOR_FLOOR,
    hostOf: (shellWidth: number) => Math.max(share, shellWidth + own),
  })
  const stub = (padding: number) =>
    vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: `${padding}px`, paddingRight: `${padding}px`, paddingTop: '0px', paddingBottom: '0px' }))

  it('stacks a share host with more than 20px of its own padding, border and scrollbar at the floor', () => {
    try {
      // [padding a side, border and scrollbar in all]: 628 and 623 at the floor.
      for (const [padding, other] of [[9, 4], [10, 4], [12, 4], [12, 0], [4, 19], [0, 28]] as const) {
        stub(padding)
        const { widthOf, hostOf } = padded(2 * padding + other)
        const shell = shellOf(widthOf, null, hostOf, 0, [], 0, { border: other })
        expect(hostFollowsContent(shell), `padding ${padding}, other ${other}`).toBe(false)
        expect(shell.reads(), `padding ${padding}, other ${other}`).toEqual(['natural', '1px', '41px'])
        expect(settleLayout(shellOf(widthOf, null, hostOf, 0, [], 0, { border: other }), 1440)).toEqual({ layout: 'stacked', followsContent: false })
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('leaves a padded host alone that is not at the floor, and a padded content-sized host', () => {
    try {
      stub(12)
      // A share host of 700 content with 28px of its own: 728 border box.
      const above = shellOf(() => 700, null, () => 728, 0, [], 0, { border: 4 })
      expect(hostFollowsContent(above)).toBe(false)
      expect(above.reads()).toEqual(['natural', '1px'])
      // A content-sized host with padding in a room of 1200: it shrinks, from far above.
      const sized = shellOf((layout) => (layout === 'stacked' ? 701 : 1176), null, (w) => w + 28, 0, [], 0, { border: 4 })
      expect(hostFollowsContent(sized)).toBe(true)
      expect(sized.reads()).toEqual(['natural', '1px'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('measures the host\'s content box, not the shell: a host at the floor is read once more whatever the shell says', () => {
    try {
      stub(12)
      // A host whose content box is 620 (border box 648) is read again; one a pixel over is not.
      for (const [content, second] of [[620, true], [621, false]] as const) {
        const shell = shellOf(() => content, null, (w) => Math.max(500, w + 28), 0, [], 0, { border: 4 })
        hostFollowsContent(shell)
        expect(shell.reads(), `content ${content}`).toEqual(second ? ['natural', '1px', '41px'] : ['natural', '1px'])
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('has no layout to ask in a test with no styles: the border box stands', () => {
    const shell = shellOf(() => EDITOR_FLOOR, null, (w) => Math.max(500, w))
    expect(hostFollowsContent(shell)).toBe(false)
    expect(shell.reads()).toEqual(['natural', '1px', '41px'])
  })
})
