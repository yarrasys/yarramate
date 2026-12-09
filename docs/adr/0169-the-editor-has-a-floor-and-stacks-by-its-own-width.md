# The editor has a floor and stacks by its own width

Status: accepted

The editor was meant for a full page, and #627 made its sizes follow its host.
Two things were still the window's. The switch to the stacked layout was a
media query on the window (`max-width: 899px`), so a 700px host in a 1440px
window got the wide layout and a canvas 106px across, and 600px got 6px. And
below some width the editor did not shrink, it overflowed: the shell's one
grid column was implicit and `auto`, so the command strip's min-content (379px
at a 340px host in our fixture, 477px for the consumer who reported it) set the
editor's width, and `overflow: hidden` cut off the rest (#637).

## Decision

**The editor is not designed for small screens. Below a floor it stops
shrinking and scrolls, and it stacks by its own width.**

- **The floor is 600px wide.** A `.shell-scroll` element inside the shell holds
  the strip and the workspace in one column, `minmax(var(--editor-floor), 1fr)`,
  named instead of implicit, and is the one scroller (`overflow: auto`): its
  scrollbars sit at the host's edges, so a host needs no CSS of its own. The
  shell itself clips as it did. It cannot be the scroller: a scroll container
  with a percentage `max-height` collapsed to 0px in a table cell in WebKit (the
  first version, `overflow: auto` on the shell, rendered that host blank).
  At and above the floor nothing scrolls, and the boxes of a host 900px and
  wider are those of 1.43.0, in both engines.
- **The stacked layout has floors.** The canvas row is 240px (the open panel on
  top of it), the tree 72px and the stack its rim and four headings. When they
  and the host's height do not fit, the rows keep their floors and run past the
  workspace's foot, which is not clipped there, so the scroller scrolls down. (A
  `min-height: min-content` on the workspace did this in Chromium and nothing in
  WebKit.) The canvas is `contain: size` in the stacked layout: cytoscape writes
  an inline pixel height on the element it draws into, and as the cell's
  min-content that height kept the row at the tallest it had ever been. (The
  cell is not contained: the panel under the canvas went to 1px.) The 17% and
  55% ceilings (#627) stand where there is room. The wide layout has no floor
  and no containment.
- **The layout switch follows the shell, or the window where the shell cannot
  say.** The shell writes `data-layout="stacked"` on itself (the wide layout is
  the shell without the attribute: `data-layout="wide"` made WebKit keep the
  width a table-cell host had before the model arrived), from `settleLayout`.
  The stacked rules are the old media block, selector by selector, behind
  `:where(.visual-shell[data-layout="stacked"])`, which adds no specificity. A
  shell never measured has no attribute and draws the wide layout, so static
  markup is wide now (it was the window's); it is never painted.
- **Two kinds of host, told apart on mount and on every window resize, outside
  any observer.** `settleLayout` asks whether the host's width follows the
  shell's: the shell is made 1px wide for one synchronous read and the host
  measured before and after (`hostFollowsContent`). A host that does not shrink
  has a width of its own: a block, a grid track, a `flex: 1` item, a
  `min-width: auto` item (its automatic minimum is the shell's 1px), the apx
  host. The layout follows the shell's measured width, so a 700px host in a
  1440px window is stacked. A host that shrinks sizes to its content
  (inline-block, a table cell, an absolute or shrink-to-fit flex child, capped
  with `max-width` or not): its shell is 600 to 701px stacked and as wide as
  the room wide, so it has no width of its own to decide from, and the layout
  follows the window, `innerWidth < 900`, the rule the media query had.
- **The answer does not depend on the layout.** The first probe made the shell
  wider (`min-width: 10000px`) and asked whether the host grew. A host at its
  cap (`inline-block; max-width: 100%` in an 840px box) grows from its stacked
  701px and not from its capped 840px, so the answer followed the layout, and
  the layout then followed the answer: at a 1440 window every resize event,
  height-only ones too, alternated stacked@701 and wide@840. A `min-width:
  auto` item also grows when the shell's minimum does, so `flex: 1`, a `1fr`
  track and apx's host were taken for content-sized and kept a 106px canvas.
  Shrinking answers for both, in both layouts, in both engines, and the class
  table is asserted in a test and measured in the browser. The probe is
  synchronous, so nothing paints between its two writes, and it calls no
  observer; the shell's own inline `width` is put back.
- **A host that changes kind after mount keeps its answer until the next
  window resize.** An inline-block that becomes `width: 800px`, or the reverse,
  is read again only when the window resizes. Left as it is: on main such a host
  also ended away from a fresh load.
- **The observer writes only where it cannot move the shell.** A layout change
  inside the callback of the observer that watches the shell resizes the shell
  there for a content-sized host, which the browser reports as the
  "ResizeObserver loop completed with undelivered notifications" window `error`
  event. So `settleInObserver` does nothing for a host classed content-sized,
  and for a host with a width of its own it flips the attribute before the frame
  paints, which leaves the shell's box as it was. A shell not yet classified
  (the host was hidden at mount) is classified by the probe in the callback,
  which writes nothing, and the layout is written a frame later.
- **Why the window, not a second observer.** The first answer here read the
  shell as the wide layout would be, one frame after the observer, from
  `requestAnimationFrame`, `resize` and an observer on the shell's parent. In a
  resized iframe that left content-sized hosts stuck stacked in WebKit and raised
  one loop error per run in Chromium. The window's width is what the media query
  used, so a content-sized host now draws what main did at every window width.
- **The shell is a block, the scroller its grid.** WebKit does not re-measure
  a grid that holds another grid for a host that sizes to its content: a table
  cell kept the 926px it measured before the model arrived and never grew to
  1268px. A block shell holding the `.shell-scroll` grid (`height: 100%`) does.

## Consequences

- A host under 600px sees the editor at 600px and scrolls, and the drawing is
  framed for the 600px canvas, part of it past the host's edge until the reader
  scrolls. That is a pain on a phone, and accepted.
- An open palette or properties section in the stacked layout can still have a
  0px body until other sections are shut, as on main. The palette has less than
  it had with every other section shut (57px against 140px at 340x700) because
  the canvas row keeps 240px of the shell's height. No body floor is added.
- A host that sizes to its content gets an editor 600px wide at least. At a
  narrow window that overflows the page, which scrolls, not the editor. A
  `min-width: auto` item beside a 600px sidebar in a window under 900px gets 600px
  too, where main left it at 379px clipped.
- Measured against main (17 host shapes, 13 sequences, top window and a resized
  iframe, Chromium and WebKit, 884 runs): after a sequence of window sizes
  (shrink, grow, drag across 900, a keyboard opening, 20 one-pixel resizes in a
  row, a host hidden at mount shown at 860, 390 and 1440) every shape ends
  where a fresh load at the final size would, except the conversation column,
  which a smaller window clamps and a larger one does not restore, on main too
  (148 such rows in both builds, none new). 0 window `error` events, and 0
  layout changes between one-pixel steps. That is what was measured, not a proof
  for every host a consumer can write.
- The probe leaves the page as it found it: no paint between its two writes, no
  observer callback (the editor's, the host's, its parent's, cytoscape's), no
  scroll position changed (a page scrolled to its foot, the editor above the
  fold and below it, inline-block host in wrapping text included; WebKit clamped
  the page's scroll for one read there, and the probe puts every position above
  the host back), under 1.1ms per resize event in Chromium and 4ms in WebKit.
- A host classed content-sized is decided by the window, so under a window
  900px and wider it is wide even where the host is narrower. Give such a host a
  `width` for the editor to follow it.
- At a host 600 to 614px wide with a classic 15px scrollbar and an editor that
  scrolls down, the scrollbar takes the room under the floor and the editor
  scrolls sideways as well. In WebKit with classic scrollbars a horizontal bar
  also adds 15px of vertical scroll.
- `--shell-height` and the viewport sizes are the shell's box, which the
  scrollbars (in `.shell-scroll`) do not reduce.
