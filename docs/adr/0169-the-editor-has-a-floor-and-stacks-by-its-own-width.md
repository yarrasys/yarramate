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
- **Two kinds of host, told apart once, outside any observer.** `settleLayout`
  runs on mount and on the window's `resize` and asks whether the host's width
  depends on the shell's: the shell is given `min-width: 10000px` for one read
  and the host measured before and after (`hostFollowsContent`). A host with a
  definite width does not move, and the layout follows the shell's width as
  measured: a 700px host in a 1440px window is stacked. A host that sizes to
  its content (inline-block, a table cell, an absolute or flex child that does
  not grow) grows, and its shell is 600 to 701px stacked and as wide as the
  room wide, so it has no width of its own to decide from: the layout follows
  the window, `innerWidth < 900`, the rule the media query had, and nothing but
  the window moves it, so it cannot cycle.
- **The observer writes only where it cannot move the shell.** A layout change
  inside the callback of the observer that watches the shell resizes the shell
  there for a content-sized host, which the browser reports as the "ResizeObserver
  loop completed with undelivered notifications" window `error` event. So
  `settleInObserver` does nothing for a content-sized host, and for a definite
  one it flips the attribute before the frame paints, which leaves the shell's
  own box as it was. Both ran with 0 error events across every host shape, both
  engines, for a top-window resize and an iframe resize.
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
  narrow window that overflows the page, which scrolls, not the editor. After a
  sequence of window sizes (shrink, grow, drag across 900, a keyboard opening)
  every host shape ends where a fresh load at the final size would, except the
  conversation column, which a smaller window clamps and a larger one does not
  restore, on main too; no window `error` event was raised on any crossing, in
  either engine.
- A content-sized host's layout is decided in the window's resize handler, not the observer, so it is right when the window's resize settles.
- At a host 600 to 614px wide with a classic 15px scrollbar and an editor that
  scrolls down, the scrollbar takes the room under the floor and the editor
  scrolls sideways as well. In WebKit with classic scrollbars a horizontal bar
  also adds 15px of vertical scroll.
- `--shell-height` and the viewport sizes are the shell's box, which the
  scrollbars (in `.shell-scroll`) do not reduce.
