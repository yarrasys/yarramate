# The editor keeps its panes where the host names a key

Status: accepted

A reviewer who puts the view tree away, hides the session panel or drags the
stack to a width lost all three on the next visit and on every remount: the
style preset was the only thing the editor kept in the browser (#619). ADR 0166
gave a host the panes and left keeping them to it, or to the engine in a later
slice. This is that slice.

## Decision

A mount that passes `panesKey` keeps its panes in the browser's storage under
`yarramate-visual.panes.<key>`, as JSON `{ tree, stack, stackWidth }`. A mount
without one, or with `''` or a key that is not a string, keeps nothing.

**Storage keeps what the reviewer or the host set, key by key. The window's
clamp changes what is drawn, never what is kept.**

- **Read** when the editor opens, by the same function at both places that need
  it: `mountEditor`, for the handle's `panes()` before the first render, and the
  shell's first render. They read the key at two moments, so a write between
  them (another tab, say) can make `panes()` before the first render briefly
  answer something the shell does not draw.
- **Written** at the moments `onPanesChange` is told, by the same watcher: never
  at mount, never during a drag, and when a stack hidden mid-drag releases the
  hold. Only the panes that changed are written, over what is kept at that
  moment; if that changes nothing kept, nothing is written. The reviewer's own
  changes and the host's `setPanes` are kept alike. What is kept is only what
  has been set: the first write holds only the pane that changed, and a pane
  never set (the window's default width, or a pane the host forced through
  `panes` at mount) is never kept, so it opens on the editor's default, or the
  host's `panes`, each time.
- **The window is not kept.** A window resize that clamps the width is drawn and
  told to `onPanesChange`, and not kept: a width counts as set only when the
  clamp of the width before does not explain it, which accounts for every
  window resize. A reviewer who drags on a narrow window keeps that width, even
  one a wider kept width would clamp to; it is theirs. The width is kept rounded to a whole pixel, and the clamp
  comparisons round both sides.
- **Two tabs, or two mounts on one key,** each read the key when they open and
  write only the panes they change, so neither undoes the other's choice. Neither
  follows the other live: there is no `storage` listener, because moving a
  reviewer's panes under them while they work is worse than a stale tab.
- **Precedence**, key by key: the editor's defaults, then what is kept, then the
  host's `panes`. A host that says `panes: { stack: 'collapsed' }` gets that on
  every open, and the kept tree and width still apply.
- **Read as host input.** What comes back goes through the validation
  `setPanes` applies: text that is not JSON, `null`, wrong types and keys that
  are not panes are dropped key by key, never thrown. A kept width is clamped to
  the window it opens in, for drawing; what is kept changes only when the
  reviewer or the host changes that pane.
- **Guarded** as the style preset is: no storage, a sandboxed frame that refuses
  it, a private window that throws on write or a full quota leave an editor that
  works and keeps nothing.
- A viewer keeps its panes too: how a reviewer likes to look at a diagram does
  not depend on whether they may change it.

The session server's own page passes `session`, so the standalone editor keeps
its panes as it keeps its style. Storage is per origin, and that page is served
from the session server's own, so no embedder's mount shares its key.

## Why a key and not a default

A page can hold two editors: ApertureX has a Canvas tab and, in a dialog, a
canvas-only viewer. With one default key the viewer's collapsed panes would open
the tab collapsed the next time, and the tab's would undo the viewer's. A key
the host names is a statement of which editors are one place for a reviewer;
two mounts share panes only when the host gives them the same one.

## Not kept

Only the panes. Section collapse and heights in the stack, branches folded in
the tree and the bottom panel are not kept: each is a smaller choice, made
often within one visit, and none was asked for.
