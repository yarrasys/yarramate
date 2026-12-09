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
  is taken to have a width of its own: a block, a grid track, a `flex: 1` item
  or a `min-width: auto` item (its automatic minimum is the shell's 1px), the apx
  host. The layout follows the shell's measured width, so a 700px host of
  those shapes in a 1440px window is stacked. That holds while the host's
  share is 600px or more: the floor makes the shell 600px, the 1px read lets
  the host fall back to its share, and a host whose share is under 600px is
  classed as sizing to its content (see Consequences). A host that shrinks sizes
  to its content (inline-block, a table cell, an absolute or shrink-to-fit
  flex child, capped with `max-width` or not, with a `min-width` of its own or
  not): its shell is 600 to 701px stacked and as wide as the room wide, so it
  has no width of its own to decide from, and the layout follows the window,
  `innerWidth < 900`, the rule the media query had.
- **The read is made in the wide layout.** The first probe made the shell
  wider (`min-width: 10000px`) and asked whether the host grew. A host at its
  cap (`inline-block; max-width: 100%` in an 840px box) grows from its stacked
  701px and not from its capped 840px, so the answer followed the layout, and
  the layout then followed the answer: at a 1440 window every resize event,
  height-only ones too, alternated stacked@701 and wide@840. The 1px read
  fixed that, and left a host with a `min-width` of its own (800px): the
  stacked shell is only 701px, so the host sits at its minimum, does not
  shrink for the read, and was classed as having a width of its own, and after
  one dip under 900 the layout stuck stacked until reload. So the attribute is
  taken off for the read and put back with the width, all synchronously: the
  answer was the same in both layouts for the 19 shapes the reviewer measured, and
  21 shapes started from either layout, at three window widths in both engines (126
  cells), settle to the same layout and width. That is measured, not proved: a host
  can still be written whose width depends on the layout the shell is in. Nothing paints
  between the writes, no observer is called, and the shell's own inline `width`
  is put back.
- **The window's settle runs once per frame, and probes only when the window's
  width has changed.** The read costs a layout. Measured as the gap a
  `requestAnimationFrame` queued before the editor's sees to one queued after
  it, in a resize that changes the width with the editor stacked. On the test
  fixture (about 500 elements) that was 2 to 5ms in Chromium and 7 to 17ms in
  WebKit, and it grows with the editor's DOM:

  | elements in the editor | Chromium | WebKit |
  |---|---|---|
  | about 500 | 2 to 5ms | 7 to 17ms |
  | 3,502 | 7 to 16ms | 19 to 32ms |
  | 10,502 | 22 to 46ms | 44 to 60ms |

  The cost is the two extra layouts, not the walk over the elements (1 to 3ms
  at 10,502), and it is paid only when the width changes, once a frame; main
  costs nothing. A drag in WebKit can spend most of a frame on it. So the window's `resize` asks for one frame and a
  burst of events is one probe, and a resize that leaves the width as it was (a
  phone's toolbar showing or hiding, a keyboard opening) does not probe at all:
  a height does not change what kind of host it is, so the answer from the last
  read stands and the layout is decided from it as before (0 to 1ms, no
  `data-layout` write). The probe runs for the first settle, for a width not
  read yet (an iframe's own window counts like any other), and for a shell that
  had no width when it was last settled (hidden at mount). A shell hidden for a
  resize keeps the class it had; one shown at a window width it was not classed
  at (the window moved while it was hidden) is read again on the next frame, and
  decides its layout from the window then. Without that, a content-sized host
  hidden while stacked and shown in a wider window stayed stacked, where main and
  a fresh load are wide. The callback runs
  before the frame paints, so the layout it writes is the one painted, and
  outside the observer's delivery, so it is not a loop error: measured on six
  host shapes, no frame painted in the wrong layout and no error.
- **Scroll positions change for the read, and are put back.** The wide layout
  gives the editor's own scrollers (the scroll area, the tree, the section stack,
  the section bodies) little or no range, so with the editor stacked the read
  clamps their positions and both engines keep the clamp. A host that shrinks
  can also make the page around it shorter (text that wraps beside an
  inline-block, a `flex-wrap` row whose 900px sibling joins the host's line), and
  a box above the host that scrolls sideways loses its position when the content
  beside it is narrower for the read (900 to 301 in both engines, for a bare
  read). So before the attribute comes off the probe records `scrollTop` and
  `scrollLeft` of the host, of everything above it and, for a stacked shell, of
  every scrolled element in it, and puts back the ones that moved with
  `scrollTo({ top, left, behavior: "instant" })`: assigning `scrollTop` follows
  `scroll-behavior: smooth` and glides. In the wide layout nothing is taken off
  and nothing is restored. A smooth scroll that was running can be cancelled by
  the clamp; it is not resumed (in the runs, in-flight scrolls still landed at
  their target). Where a clamp is undone the box can get `scroll` events at the
  restored position: WebKit sent about four per probe with the editor stacked,
  Chromium none in what was measured.
- **A host that changes kind after mount keeps its answer until the window's
  width next changes.** An inline-block that becomes `width: 800px`, or the
  reverse, is read again only when the window's width changes (a resize that
  changes only the height does not read). Left as it is: on main such a host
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
  narrow window that overflows the page, which scrolls, not the editor.
- Measured against main (22 host shapes, 16 sequences, top window and a resized
  iframe, Chromium and WebKit): no error event, no layout change between
  one-pixel steps, and a host's layout after a sequence of window sizes is the
  layout a fresh load at the final size gives, for every shape measured. The
  widths are not always the fresh ones: a host sized to its max-content (a
  `min-width: 800px` inline-block is 1394px after a dip and 1180px fresh)
  ends wider than a fresh load, on main too. That is what was measured, not a
  proof for every host a consumer can write.
- The probe leaves the page as it found it in what was measured: no paint
  between its writes, no observer callback (the editor's, the host's, its
  parent's, cytoscape's), the scroll positions of the page, of boxes above the
  editor and of the editor's own scrollers kept, in both engines, also under
  `scroll-behavior: smooth`, and cytoscape's pan and zoom kept. WebKit sends
  `scroll` events at the restored positions where the read clamped them, and a
  smooth scroll in flight at that moment can be cancelled. A host that watches
  the shell with a `MutationObserver` sees, per probe with the editor stacked,
  `data-layout` go stacked, null, stacked, and two `style` records.
- **Known limit: a host whose share is under 600px.** A `flex: 1` item, a `1fr`
  track or the apx host that the floor pushes to 600px is classed as sizing to
  its content at any window, so in a window of 900px or more it gets the wide
  layout at 600px, with a canvas track of 10px. Main gave the wide layout at the
  host's share, as bad. The visible case: an apx editor pane narrowed from 620px
  to 599px in a 1440px window goes from a stacked layout with a full-width canvas
  to the wide layout with a 10px canvas column. A `min-width: auto` item beside a
  600px sidebar does the same in every window under 1200px. A host that adds
  `min-width: 0` (or `minmax(0, 1fr)`) has its share as its width and stacks
  below 900px of it. Left as it is: deciding from the host's share would change
  hosts with a `min-width` from main. A follow-up issue records it.
- At a host 600 to 614px wide with a classic 15px scrollbar and an editor that
  scrolls down, the scrollbar takes the room under the floor and the editor
  scrolls sideways as well. In WebKit with classic scrollbars a horizontal bar
  also adds 15px of vertical scroll.
- In the stacked layout a section stack scrolled to its very end loses 10 to 13px
  once on a height-only round trip (900, 860, 820, 900): the layout's reflow
  moves it, not the probe, which does not run for a height-only resize. Main
  does not do it, and it does not accumulate.
- `--shell-height` and the viewport sizes are the shell's box, which the
  scrollbars (in `.shell-scroll`) do not reduce.
