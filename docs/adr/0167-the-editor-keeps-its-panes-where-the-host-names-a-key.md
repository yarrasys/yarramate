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
without one keeps nothing.

- **Read** once, when the editor opens, by the one function the shell's first
  render and the handle's `panes()` both use, so the two cannot disagree.
- **Written** at the moments `onPanesChange` is told, by the same watcher: once
  per settled change, never at mount, never during a drag, and when a stack
  hidden mid-drag releases the hold. The reviewer's own changes and the host's
  `setPanes` are kept alike.
- **Precedence**, key by key: the editor's defaults, then what is kept, then the
  host's `panes`. A host that says `panes: { stack: 'collapsed' }` gets that on
  every open, and the kept tree and width still apply.
- **Read as host input.** What comes back goes through the validation
  `setPanes` applies: text that is not JSON, `null`, wrong types and keys that
  are not panes are dropped key by key, never thrown. A kept width is clamped to
  the window it opens in, and the kept value is left alone until the panes next
  change.
- **Guarded** as the style preset is: no storage, a sandboxed frame that refuses
  it, a private window that throws on write or a full quota leave an editor that
  works and keeps nothing.
- A viewer keeps its panes too: how a reviewer likes to look at a diagram does
  not depend on whether they may change it.

The session server's own page passes `session`, so the standalone editor keeps
its panes as it keeps its style.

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
