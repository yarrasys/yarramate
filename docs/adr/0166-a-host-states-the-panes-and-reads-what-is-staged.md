# A host states the panes and reads what is staged

Status: accepted

ApertureX mounts the editor in two places that want the canvas alone: a
publish dialog's viewer and a full view of its Canvas tab (#618, #619). Both
got it by pressing "Hide the view tree" and "Hide the session panel" by their
aria-labels after mounting, and read the result back from which button was
drawn. The same host warns before anything that would discard staged work,
and read the count out of the Changes heading, "N staged". That heading is off
the page whenever the session panel is hidden, which is exactly when the
canvas-only view is in use. All three readings break silently on a relabel or a
layout change, and the first one flashes the tree and the stack before the
clicks land.

## Decision

The mount takes the panes, and the handle reads and sets them and reads the
staged count. "Tree" is the view tree on the left and "stack" the section stack
on the right; those are the host's words, and the state underneath keeps its
own names.

- `panes?: Partial<EditorPanes>` at mount, applied to the state the first
  render draws, so `{ tree: 'collapsed', stack: 'collapsed' }` is a
  canvas-only editor that never shows either.
- `panes()` and `setPanes(partial)` on the handle. `setPanes` merges: a pane
  left out keeps its value. A width goes through the separator drag's clamp,
  and a width set while the stack is collapsed is kept for the reopen.
- `onPanesChange` hears every settled change, the reviewer's and the host's
  alike, so one listener sees all of them. A drag is heard when the pointer
  lets go, not on every move (rarely twice; the last is the settled width).
- `stagedCount()` and `onStagedChange` read the number the Changes heading
  shows from state, so they answer with the panel hidden. The count moves on
  stage, unstage, discard, undo, redo and commit; a refresh never moves it, as
  a clean one keeps the staged rows and one over moved content refuses.

These are a public seam onto state that already existed: the rail's hidden
flag, the conversation column's hidden flag and width, and the changeset.
Nothing is new state, and the reviewer's own buttons and drag change the same
values the host sets.

`setPanes` follows `setDecorations`: it needs no model and no pen, so it works
in a viewer and before the first model, and answers false only before the
shell's first render or after `unmount`.

## Why a handle and not the DOM

The DOM is the editor's to change between releases, and a host reading it has
bound itself to labels and layout nobody promised. The handle is the
promise. It is also the only place that can answer while the panel is hidden,
because the panel that would carry the answer is not on the page.

## Not taken

- **A `chrome: 'canvas'` shorthand.** `panes: { tree: 'collapsed', stack:
  'collapsed' }` says the same thing in the words the rest of the seam uses,
  and a shorthand would be a second name for one state.
- **Persisting the panes** across visits, as the style preset is. A host that
  wants that can store what `onPanesChange` tells it and pass it back as
  `panes`. What it reads back may be anything: `JSON.parse` of a key a first
  visit has not written is `null`. So `panes` and `setPanes` take anything that
  is not an object as naming no panes, and drop any value a pane cannot take,
  rather than throwing. Whether the engine should persist itself is the next
  slice's question. It now does, under a key the host names:
  [ADR 0167](0167-the-editor-keeps-its-panes-where-the-host-names-a-key.md).
- **Container queries** in place of the 899px viewport breakpoint. Below it the
  editor stacks its panes in rows; the state is kept and drawn that way, a
  collapsed pane as its reopen strip, and `panes()` reports the state, not the
  drawing.

## Follow-ups

- **`fit()` (#619).** The handle also carries `fit()`, the "Fit diagram"
  button's own fit, on the same terms as `setPanes`: reading, so a viewer
  takes it, and nothing before the canvas or after `unmount`. Unlike its
  siblings it returns nothing, because there is nothing a host could do with
  "no canvas to fit" that it cannot do by calling it again. With it, a canvas
  still in its layout's framing refits when a pane change resizes it, which is
  what a host collapsing both panes was missing; no ADR of its own, since it
  adds no decision beyond this one's.
