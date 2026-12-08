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

**The shell is a size container, and every size inside it is a share of the
shell or a clamp against the shell's box.**

- `.visual-shell` declares `container: visual-shell / size`. Its height is
  always explicit (`100dvh`, capped at `100%` of the host) and its width is its
  host's, so containing its size changes nothing about how big it is.
- The five `dvh` lengths inside it become `cqh` (the wide ones with the same
  numbers; the narrow ones change, below). The only
  viewport units left are the shell's own `100dvh` (a host with no height gets
  a full-screen editor) and the context menu's `70vh` (a fixed overlay over the
  window, not part of the shell).
- The narrow block no longer lifts the cap. It holds at every width.
- **The narrow shares change** (#537): tree `17cqh` (was 34), stack `47cqh`
  (was 56), open bottom panel `24cqh` (was 30). With the old shares inside a
  shell, both panes open left the map 10% of the shell less the strip: 56px on
  a 900px full page, 2px in a 500px host, worse than before the cap held. The
  new shares leave about a third (276px at 900, 132px at 500). At 900 the tree
  shows four full rows (16cqh showed three) and the stack holds every floor
  below, so the narrow full page has its composer in view. The tree and the
  stack scroll inside their rows. This moves the full-page narrow layout; that
  is intended. It is a rebalance, not the narrow redesign #537 asks for.
- **The stack keeps the composer and every heading in reach.** Its floors are
  custom properties declared once on `.section-stack` and used by the rules
  they floor: the rim (23px), a section's heading (33px), a splitter (7px),
  the questions' floor (128px, #515) and the open chat's (248px: heading, a
  line of talk, the composer). Two reserves are sums of them, so a changed
  floor changes its sums.
  - Every section is at least its heading, the heading being how a squeezed
    section is opened again.
  - The chat keeps its dragged height while there is room, but takes no more
    than the stack less `--chat-reserve` (264px: the rim, three headings, the
    questions' floor, two splitters), and no less than `--chat-floor` while
    open. Its composer is sticky at the section's foot, so the talk scrolls
    above it; before, a long transcript pushed the composer out of the
    section even on a full page.
  - The questions give way first: their floor is the stack's height less
    `--questions-reserve` (384px: the same, with the chat's floor in place of
    the questions'), between their heading and 128px. A percentage of the
    stack, not of the shell, so one rule serves both layouts and the strip
    above the stack and its border need no constant. A composer in view
    matters more than two rows of questions in a host under about 560px.
  - Below all the floors the stack scrolls rather than clipping.
- `viewport.resized` carries the shell's box, from a `ResizeObserver` on the
  shell. A box with no size (a hidden or detached shell) dispatches nothing, so
  it cannot clamp the reviewer's widths to zero. The state's
  `viewportWidth`/`viewportHeight` keep their names and now mean the shell's.
- The opening state is clamped against the host's content box, measured once by
  the mount and handed to the shell, so `panes()` before the first render and
  the first render agree. A host that measures 0 in a dimension (no definite
  height, before the first render) falls back to the window in that dimension,
  which is what the shell's `100dvh` will draw; a host taller than the window
  is held to the window's height.

## Not decided here

**The breakpoint stays a media query on the window.** Which layout a host gets
(wide four columns or narrow stacked rows) is unchanged: a 620px host in a
1440px window still gets the wide layout. Moving the breakpoint to a container
query changes which layout embedded hosts get, which is a different question
from how big things are inside a layout, and it is left for its own slice.

## Consequences

- Fixed overlays are not captured: size containment is not layout containment,
  so the save-view control, the confirm backdrop and the context menu still
  place against the window. Measured in Chromium and WebKit.
- A mount narrower than the window opens already clamped and says nothing: the
  shell's first measurement finds the box it opened on, and the reducer returns
  the same state.
- A shell resize that clamps the stack is told and drawn, never kept (ADR 0167):
  the kept width is the reviewer's.
- With the questions at their heading the floors need 417px of stack. Every
  wide host measured (down to 500px tall) has the composer in view, as does
  the narrow full page at 900.
- A host below 900px wide and shorter than the window keeps a scrolling stack,
  its composer a scroll away, until #537 redesigns the narrow layout; this
  slice makes it fit the host instead of spilling past it.
- Where a properties heading was already clipped (13px of 32 on a 900px full
  page), it is now whole, and the palette above it is 20px shorter.
