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

- **The floor is 600px wide.** The shell's column is
  `minmax(var(--editor-floor), 1fr)`, named instead of implicit. The shell stays
  the host's size and is the one scroller (`overflow: auto`), so a host needs no
  CSS of its own and sees nothing cut off. At and above the floor no track grows
  and nothing scrolls; the boxes of a host 900px and wider are as they were, in
  both engines.
- **The stacked layout has floors.** The canvas row is 240px (the open panel on
  top of it), the tree 72px and the stack its rim and four headings. When they
  and the host's height do not fit, the rows keep their floors and run past the
  workspace's foot, which is not clipped there, so the shell scrolls down. (A
  `min-height: min-content` on the workspace did this in Chromium and nothing in
  WebKit.) The 17% and 55% ceilings (#627) stand where there is room. The wide
  layout has no floor.
- **The layout switch follows the shell.** The shell writes
  `data-layout="stacked" | "wide"` on itself, in its layout effect and in its
  resize observer's callback, from its own border-box width (scrollbars
  included, so one appearing does not flip it). The stacked rules are the old
  media block, selector by selector, behind `:where(.visual-shell[data-layout="stacked"])`,
  which adds no specificity. Written before the frame paints: no sampled frame
  of the hosts we mount in had a layout other than its final one. A shell never
  measured has no attribute and draws the wide layout, so static markup is wide
  now (it was the window's); it is never painted.
- **A stacked shell is read as the wide layout would be.** A host that sizes to
  its content gives a shell only as wide as its layout, and the stacked layout
  is under 900px, so reading it as it stood kept it stacked at any window. The
  observer takes the attribute off for the read and puts back what it finds: one
  layout, and the same answer for a host with a definite width.

## Consequences

- A host under 600px sees the editor at 600px and scrolls. That is a pain on a
  phone, and accepted.
- A host that sizes to its content gets an editor 600px wide at least. At a
  narrow window that overflows the page, which scrolls, not the editor. In
  windows under about 1400px its conversation column also opens at 320px, not
  the 28% of the window it opened at, because its first measurement is the
  floor's 600px (the stack is clamped to the viewport it first sees).
- At a host 600 to 614px wide with a classic 15px scrollbar and an editor that
  scrolls down, the scrollbar takes the room under the floor and the editor
  scrolls sideways as well.
- The observer's write of the layout can resize a shell that sizes to its
  content, once, on the frame it crosses 900px.
- `--shell-height` and the viewport sizes are the shell's client box: they
  follow a scrollbar when one is there.
