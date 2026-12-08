# Sizes inside the editor follow its shell

Status: accepted

#618 made the shell fill its host, but everything inside it still measured the
window. The open bottom panel (`42dvh`), the query document (`22dvh`) and the
narrow layout's rows (`34dvh`, `30dvh`, `56dvh`) were shares of the viewport,
and the separators' bounds were clamped against `window.innerWidth` and
`innerHeight`. In a 500px host on a 900px window the open panel took 378px of
the shell's 452px of workspace and left the canvas 41px. Below 900px wide the
rows would not fit a short shell at all, so the narrow layout lifted the shell's
cap and spilled past its host's bottom (#627).

## Decision

**Every size inside the shell is a share of the shell's measured height or a
clamp against the shell's measured box. The shell is measured, not contained.**

- **No size containment.** A first version made the shell a size container
  (`container: … / size`, lengths in `cqh`). Containment gives an element no
  intrinsic size of its own, so a host that sizes to its content (an
  inline-block, a table cell, an absolutely placed box with no width, a flex
  item that does not grow) got a shell 0px wide, in Chromium, WebKit and
  Firefox alike. `contain-intrinsic-inline-size` only sets a floor. So there
  is no `container` and no container unit anywhere in the sheet.
- **`--shell-height`, written on the shell.** The shell's `ResizeObserver`
  writes its measured height onto the shell element as `--shell-height`, in
  the observer's callback, so it lands before the frame paints rather than a
  render later, and dispatches the same box to the state. The first render
  writes it from the opening box, so the first paint is right too. The
  shell's own height is explicit (`100dvh`, capped at `100%` of the host) and
  reads none of the lengths below, so nothing feeds back.
- **The shares:** `calc(var(--shell-height, 100dvh) * share)`: open bottom
  panel 0.42, query document 0.22, and in the narrow layout tree 0.17, open
  panel 0.24, stack 0.55. The fallback is the viewport, which is what these
  lengths were before #627, for static markup and a shell not yet measured.
  The only other viewport units left are the shell's own `100dvh` (a host
  with no height gets a full-screen editor) and the context menu's `70vh` (a
  fixed overlay over the window, not part of the shell).
- **The narrow block no longer lifts the cap.** It holds at every width. This
  reverses #625's narrow rule: a narrow embedded host now gets the editor
  inside its box, with a scrolling stack where it does not fit, where it used
  to spill past the host's bottom.
- **`viewport.resized` carries the shell's box.** A box with no size (a
  hidden or detached shell) dispatches and writes nothing, so it cannot clamp
  the reviewer's widths to zero; a `display: none` host shown later is
  measured then. The state's `viewportWidth`/`viewportHeight` keep their
  names and now mean the shell's.
- **The opening box is the host's layout size.** The mount measures its host
  once (`clientWidth`/`clientHeight` less padding, the size the observer will
  report as `contentRect`) and hands it to the shell, so `panes()` before the
  first render and the first render agree. Not `getBoundingClientRect`: a host
  under a transform (a dialog scaling in as it opens) paints smaller than it
  lays out, and an opening clamped to the painted box is never confirmed by
  the observer and never comes back. A host that measures 0 in a dimension (no
  definite height, before the first render) falls back to the window in that
  dimension, which is what the shell's `100dvh` will draw; a host taller than
  the window is held to the window's height.
- **The narrow shares** (#537): tree 17% (was 34), stack 55% (was up to 56, and
  now a height rather than a ceiling), open bottom panel 24% (was 30). With the
  old shares inside a shell, both panes open left the map 56px on a 900px page
  and 2px in a 500px host. At 760x900 the map now has 204px, the tree four
  full rows, the questions 77px of body, and the composer is in view.
- **The narrow stack is a height, not a ceiling.** With only a ceiling it
  shrank to what its sections asked for, and the questions, which ask for
  nothing (flex basis 0), got no more than their floor: 0 to 5px of body in
  every state, with nothing the reviewer did making it taller. As a height,
  shutting a section gives the questions its room.
- **The stack keeps the composer, the questions and every heading in reach.**
  Its floors are custom properties declared once on `.section-stack` and used
  by the rules they floor: the rim (23px), a section's heading (33px), a
  splitter (7px), the questions' floor (128px, #515) and the open chat's
  (248px: heading, a line of talk, the composer). Two reserves are sums of
  them, so a changed floor changes its sums.
  - Every section is at least its heading, the heading being how a squeezed
    section is opened again.
  - The chat keeps its dragged height while there is room, but takes no more
    than the stack less `--chat-reserve` (264px), and no less than
    `--chat-floor` while open. Its composer is sticky at the section's foot,
    so the talk scrolls above it; before, a long transcript pushed the
    composer out of the section even on a full page.
  - The questions give way first: their floor is the stack's height less
    `--questions-reserve`, between `--questions-least` and 128px. A
    percentage of the stack, not of the shell, so one rule serves both
    layouts. `--questions-least` is the heading beside a wide diagram and a
    row more (76px, a question at a phone's width) in the narrow layout,
    whose stack scrolls anyway when it is short.
  - The chat reserves its floor only while it is open: `--chat-share` in the
    questions' reserve is the chat's floor while open (384px in all), its
    heading while shut (169px), and nothing in a stack without a chat
    (136px). With the chat shut in a 500px host the questions have their
    128px again rather than the 68px an open chat leaves.
  - Below all the floors the stack scrolls rather than clipping.

## Not decided here

**The breakpoint stays a media query on the window.** Which layout a host gets
(wide four columns or narrow stacked rows) is unchanged: a 620px host in a
1440px window still gets the wide layout. Moving the breakpoint to the host's
width changes which layout embedded hosts get, which is a different question
from how big things are inside a layout, and it is left for its own slice.

## Consequences

- Fixed overlays place against the window, as before: nothing in the shell
  contains layout or paint.
- A mount narrower than the window opens already clamped and says nothing: the
  shell's first measurement finds the box it opened on, and the reducer returns
  the same state.
- A shell resize that clamps the stack is told and drawn, never kept (ADR 0167):
  the kept width is the reviewer's.
- Every wide host measured, down to 500px tall, has the composer in view.
- A host below 900px wide and shorter than the window keeps a scrolling stack,
  its composer a scroll away, until #537 redesigns the narrow layout.
- Where the Properties heading was already clipped on a full page (13px of 32
  at 900px tall, 8 at 720), it is now whole, and the palette above it is 20 to
  25px shorter.
