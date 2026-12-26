# A layout save writes the view's arrangement, not the canvas

Status: accepted. Amends ADR 0085, ADR 0113 and ADR 0143.

> Amends [ADR 0085](0085-a-dragged-position-is-presentation-the-repository-keeps.md)
> (what a save contains), [ADR 0113](0113-a-saved-layout-is-visible-and-view-scoped.md)
> (what Discard does and what a save copies forward) and
> [ADR 0143](0143-a-folded-instance-is-a-node-and-the-view-says-the-default.md)
> (how a fold keeps its place). Each of those carries a pointer back here.

A drag is saved half a second after the drop. What was written was a reading of
the canvas at the moment the save went out: every box on screen, at the place
it had then. That is right only while the canvas is in a state that means
something, and the editor has many states where it does not: a layout still
running, a canvas rebuilt since the drop, a quick filter hiding everything, a
view whose matches have not arrived, a layout that failed. Measured in Chrome
on `6b15e7eb`, then reopened from the file, in a 15-box view arranged by hand,
there were fourteen situations in which the file was not the person's
arrangement:

| # | Situation | What the file got |
|---|---|---|
| 1 | Refresh right after a drop, slow layout | every box at (0,0) |
| 2 | Refresh right after a drop, fast layout | the layout's place, not the drop |
| 3 | Quick filter hides everything, refresh, clear it | every box at (0,0) |
| 4 | Fold right after a drop, slow layout | the layout's places, junk for the parts |
| 5 | Drag while a box is folded | its parts on one point |
| 6 | Reload after 5 (#646) | the fold is saved and never read back |
| 7 | Query narrowed, or Responsibility flipped | only the boxes shown |
| 8 | Drop before this view's matches arrive (also open B then C) | the last picture's boxes under this view's name |
| 9 | Layout fails on opening a view | the last view's positions |
| 10 | A late layout of the last view | the last view's positions |
| 11 | Leave, return, drag again (#645) | the arrangement from before the first drag |
| 12 | Drop, change direction, drag, view never arranged | everything laid out again |
| 13 | A refused save, then another drag | the first drag is missing |
| 14 | A save with no routes (#650) | old routes come back on the next model |

The attempts before this one (#644, #649) added guards that asked whether the
canvas was fit to be read: a settled mark, a mark per box, a queue of saves
waiting for an answer. Repeated rounds of review found another state in which the guard stuck or
let a bad save through. The fault is not in any one guard. It is that a save
reads the canvas at all.

## Decision

**A save writes the view's arrangement record, never a reading of the canvas.
Only two things change a record: a finished layout over the view's whole own
picture places the boxes nobody has pinned, and a drop moves the boxes that were
dropped.**

- **The record.** Each view has a record in the editor of where its boxes are:
  the saved positions, the routes and the fold state of its sidecar, and
  whatever the person has done since. A save writes that record out. It does not
  look at the canvas.
- **Own picture.** A view's own picture is what its own query and its
  Responsibility setting draw, with no quick filter. A picture belongs to the
  view whose query it answers. The filter answer already repeats the query it
  answers, so the editor can tell whose picture arrived without any change to
  the frames.
- **A finished layout** over the view's own picture places the boxes nobody has
  pinned. A layout over a narrowed query, a quick-filtered picture or another
  view's picture changes nothing in this view's record.
- **A drop** moves the boxes that were dropped, in the record of the view the
  picture belongs to. It is recorded whatever state the canvas is in.
- **No "may I save" check.** There is no condition under which a drop is held
  back, so no state can stick. A layout worker that dies, a model that stops
  compiling, a visit to another view and back: the drops made are all sent. The
  one drop not saved is before a view's first answer, when no view's picture is
  on screen at all, and it ends when any answer arrives.

What the rule does to the rest of what a save carries:

- **Routes** are kept with the record. A drop removes the routes of the boxes it
  moved, because they were computed for where those boxes were.
- **Folds.** The parts of a folded box keep their places in the record and move
  with their box. Dragging a folded box carries its parts.
- **Boxes deleted from the model** are dropped from the record at the next save.
  Boxes that left the view go when the view's own picture is next laid out.
- **Discard** empties the record. The next drop starts a new one. The sidecar on
  disk is as ADR 0113 left it.
- **A first save** is the whole laid-out view plus the drop, as today. If no
  layout has finished, it is only the dropped box.
- **Hosts** keep what they wrote. After a save, what a host holds for the view
  (positions, routes, folds) is exactly what it wrote (#650), so a later `model`
  frame cannot bring back what the file no longer has. A `model` frame replaces
  the editor's record only if it says something the editor neither loaded nor
  sent.

## The four decisions of the owner, and what each costs

The owner approved the design and these four answers on 2026-12-18.

1. **#645 lands inside the record slice.** A save that leaves every other box as
   it was needs a copy that includes the drags already made, and that copy is
   #645 (a saved drag is undone by leaving the view and returning). Building the
   record without it would mean writing code that throws the record away on every
   view switch, and then removing that code. The cost is that the record slice is the larger change, and PR #649 is
   closed: its test sequences and its description of what the person sees are
   kept, its guards are not.
2. **After the first drag the whole view is pinned.** The first drag makes the
   whole view's arrangement the person's, not only the dragged box. The cost is
   that opening a folded box can then cover a neighbour: one overlap in the test
   fixture, none on `6b15e7eb` until a reload, and one there too after it. A drop
   in a narrowed query, in a view never arranged, can likewise overlap a
   neighbour when the full view returns (3 of 4 variants in the prototype). The
   other way, pinning only the dropped boxes until a reload, makes the view
   change when it is reloaded, which is worse. Also visible: after the first
   drag, Layout and Direction stop moving that view until Discard, as `6b15e7eb`
   already does after a reload (ADR 0113's pill says so), and a refused drag
   stays on screen and goes out with the next save.
3. **Damaged entries in old files are ignored.** Two boxes on exactly the same
   point are treated as unsaved and laid out again. The cost is that a
   deliberate arrangement with two boxes on one point is laid out again, which
   cannot be told from the damage. A file that `6b15e7eb` had put at (0,0)
   opened with 0 overlaps instead of 105, and the arrangement the damage
   replaced cannot be recovered by anyone.
4. **Dragging a folded box carries its parts.** On `6b15e7eb` the parts of a
   dragged folded box were saved on one point (row 5). They now move with the
   box and keep their offsets from it.

## What does not change

- **The frames and the sidecar's shape.** Both are as they were:
  `yarramate/visual-layout/v1`, with positions, optional folds and optional
  routes. Ordinary saves were byte-identical to those of `6b15e7eb` in all six
  cases compared.
- **What a host may notice.** A save can name a view the person has just left
  (the drop belongs to the view whose picture was dropped on, not to the view
  now open), and a first save can hold one box. A host that treats a save as
  "the open view's layout" should not.
- **The answer to a save** is still `ok` and a `path` naming the view's sidecar,
  or a refusal.

## Slices

The change is built in four slices, each measured on the rows above before the
next starts.

| Slice | Contents | Measured on |
|---|---|---|
| 1 | #650 in both hosts. A fold keeps its place by moving the viewport, not the boxes. | Rows 4, 5 and 14; the folded box's screen position |
| 2 | The record: the rule for #647, #645 and the writing half of #646. Ignores damaged entries. | Every row; "nothing can stick"; ordinary saves byte-identical; 28 real views; both hosts |
| 3 | Reading folds back (the rest of #646). | Row 6; views that fold by default |
| 4 | `saveLayout()` (#642): the record saved on request. | That issue's cases |

Slice 1 puts rows 4 and 5 in one coordinate frame. It does not finish them: the
parts of a folded box are still saved on one point, (0,0), until slice 2.

**Why the fold moves the viewport (slice 1).** ADR 0143 says a folded box stays
under the reader's eye, and it kept that promise by moving every box by one
offset after the layout. That breaks the record twice: positions saved before
and after a fold are then in two coordinate frames, so a merge of them is wrong,
and the offset restored the box's old place in the drawing, which is its old
place on screen only if the viewport has not moved, and the layout's own fit
moves it. Measured on `6b15e7eb`, a folded box went from (95,205) to (-42,154),
off the canvas. The boxes now stay where the layout put them and the viewport
moves by the difference, so the box is under the same screen position it was
(and saved positions stay in the layout's own frame). The zoom is the layout's
fit, as it was. A fold with no single box to keep, such as Fold every instance,
is not panned. A run that a newer layout superseded while it waited moves
nothing either.

**Build state when this was written.** The hosts' half of slice 1 (#650) and the
viewport move are written, and so is slice 2: the record
(`src/visual-app/arrangements.ts`), the filter answer's picture, the layout
ticket, and the drop that goes into the record.
The prototype was a reference for slice 2, not a patch, and slice 2 changed its
shape in three places. A model frame is compared with the record by content,
folds included, not by JSON text. The first drop pins the whole view at once, not
at the save, so a layout that lands in the half second before the save cannot
re-place the other boxes. And the early send at a view switch or an unmount has
no canvas check, because a drop is always in the record. Three decisions of the
lead's review are built in too. A drop before any layout of the view has landed
records the dropped box alone, and the layout that lands next places the rest
around it and pins the view. An answer is tied to its ask by the query it
repeats (the newest ask with that query, older ones forgotten), never by its
place in a queue; an answer nobody asked for belongs to no view, two asks that
differ only in the Responsibility setting cannot be told apart so neither is the
view's own, and every waiting ask is forgotten when the connection goes. A model
frame that differs from what the editor sent wins for every box except those
dropped since the last save.

Slice 3 is built too (#646): the record's folds are applied over the view's
default when a view is applied and when a host copy that is news is taken for the
view on screen, never straight from the model frame, so Discard empties them with
the positions. The person's unsaved fold change (a toggle, Fold all, Unfold
everything) stands over a host copy until a fold.set, a save sent (accepted or not), Discard or leaving
the view clears it; the host's positions are taken either way and drawn under the
person's folds. Ids no longer in the model stay in the lists. A fold alone still
saves nothing (#658).

Slice 4 is built too (#642), and it is the last: `MountedEditor.saveLayout()`
saves the record of the view whose picture is on screen, through the same send a
drop's save goes through. It reaches the record from the mount handle through
the shell's pointer to a function the canvas hands up, and what it writes comes
from `arrangements.pinWhole`, which pins a never-arranged view as its last
layout drew it (as a first drop with nothing moved does) and refuses where the
record has no whole view to save: no layout over the view's whole own picture has
landed in this editor yet (a flag `placed` sets, whatever a sidecar held), which
covers a first layout still running, a view dropped on before any layout landed
and a layout Discard just asked for. That refusal is the record's own state; no
question is asked of the canvas. Every `false` leaves the record as it was: it is
snapshotted before the call and put back when the send throws or goes nowhere. A picture that is a
view's but not its own (an edited query) saves, because the record is the view's
whole arrangement whatever the canvas shows. A queued drag save for the view is
taken out of the queue only after the send has gone, so a failed send loses
nothing. The return value is whether a frame went to a connected host; a
dropped socket answers `false` because the session client keeps no queue for it.
All four slices are built.

**Amended after slice 4 (#662).** "Own picture" is decided by what the answer
says, not by what asked for it: an answer from the query panel whose query
equals the open view's, asked with the view's Responsibility setting, is the
view's own picture, and a layout over it places boxes in the record. Before
this, a panel answer was never the view's own, so a view whose query was edited
before its first layout landed had no layout that counted until it was opened
again, and `saveLayout()` answered `false` for as long. A panel answer with any
other query, another setting, or an ask that cannot be told apart is still not
the view's own. The quick filter is unchanged.

**Amended after #662, second half.** A layout still places nothing in the record
while a quick filter hides boxes, but a filter that says nothing (blank) hides
nothing and is no filter for the record. And clearing a quick filter, which ran
no layout, now lays the view out once when this editor has not yet laid it out
(the record's `laid`), over the view's own picture, with the pins the record
holds. Before this, a view first opened under a filter was left with a record no
layout had filled and a canvas in which the hidden boxes had never been placed,
and `saveLayout()` answered `false` until a control re-ran the layout. A view
that has a layout is still never moved by a filter.

**Amended after #670.** Older asks are no longer forgotten outright when a newer
one is answered first: the last 8 passed over are remembered, with their query,
Responsibility setting and view. A late answer that matches no waiting ask but a
remembered one is that ask's (its setting, its view, used up once), so it is no
longer read as an answer nobody asked for; an answer matching neither is a push,
as before. A remembered ask is forgotten when the connection goes.

## 2026-12-23: an overlapping saved centre at an explicit cut (#734)

A narrow exception to keeping a saved place applies when a box is drawn
without children, is not folded, and an explicit exclusion lies between it
and a drawn descendant in the model's containment tree. If its box at the
saved place overlaps any such detached descendant's final drawn box, the
ancestor's pin is not applied. The descendant keeps its own pin, or the
layout's place if unpinned. Ordinary leaves, folded boxes, ancestors that
still contain drawn children, and saved places with no overlap keep the
existing rule.

This is a landing rule. The view-switch paint wait in the 2026-12-26 note
below covers the intermediate carried centre before this rule is applied.

Overlap means positive area between shape bounding boxes, excluding labels
and overlays. A detached descendant may itself be a drawn container. The
existing layout's automatic place is used for the released ancestor when
clear of every other drawn shape except its drawn ancestors. All retained pins
are applied before releases are resolved, descendants before ancestors, and
each release sees earlier releases' final bounds. On collision, only the
released box moves past the rightmost other drawn shape with 20 px clearance.
After the landing, each released box clears its cut-away drawn descendants,
every drawn childless or folded box, and the other released boxes. A drawn
container that grows to hold a moved part can reach across a neighbour, as it
does when a part is dragged. This does not clear overlaps belonging to boxes
whose pins were not released. It requires no second layout. At a whole landing
over the view's own query the record takes the ancestor's resulting place, so the next ordinary save writes it. Its old
incident routes, and those of any resized drawn ancestors, are dropped as
after a drag; unrelated routes remain. Reading
a view still writes nothing, and the sidecar's shape and save contents do
not change.

The reason is that the file stores x and y, not whether the coordinate was a
derived parent centre or a hand placement. Two histories can save identical
bytes and reopen with identical records. The owner accepted the cost: a box
someone deliberately dropped onto its own cut-away part is moved clear too.
Keeping parent coordinates remains necessary for later folded pictures and
for carrying hidden parts when the folded box is dragged; they are not
removed from future saves.

## Rules for slice 2

These are rules the build must follow that the design left unstated. They are the
reviewer's recommendations, not separate decisions of the owner.

1. The filter answer repeats the query but not the Responsibility setting. The
   editor must remember which setting it asked with, or it will take a
   Responsibility picture for the view's own.
2. If two views have the same query, the answer belongs to the open one.
3. A layout's result belongs to the view it was started for, even when it lands
   after a switch.
4. A layout never moves a pinned box, even if the layout started before the drop.
5. "Two boxes on one point" means two boxes that contain nothing. A container and
   its only part share a centre legitimately.
6. A folded box with one hidden part leaves one entry at (0,0), and the damage
   rule cannot see it. `6b15e7eb` has the same gap at a different point. It
   affects old files only, because slice 2 stops writing such entries.
7. Compare `model` frames by content: positions, routes and folds.
8. A read-only editor records no drops.

## Rejected

- **The guard list of PR #649** (a mark on each box a layout placed, the canvas's
  answer to "may the editor keep this save", a queue of saves awaiting their
  answer). Each guard decides whether a reading of the canvas can be trusted, and
  each round of review found a state where it could not be told. None
  survives.
- **A snapshot of the canvas at the drop.** It fixes the saves that went out late
  (rows 1 and 2) and still reads a canvas that may have been rebuilt, and it has
  no copy of the drags made before, which is what "leave every other box as it
  was" needs.
- **A gate on the drop, from #644.** Refusing to save while the canvas looks
  wrong loses the drag, and a gate that sticks loses every drag after it. The
  early send of a pending save when the view is switched or the editor unmounted
  stays, because it sends a drop that was made. The four checks of the canvas
  that decided whether to send do not.
- **Pinning only the dropped boxes until a reload** (question 2 above). The view
  would change when it was reloaded.
- **A `visual-layout/v2`.** Nothing in the file changes shape.

## Consequences

- The file a save writes is the person's arrangement in every state of the
  editor listed above, because it is not read from a state.
- After the first drag in a view the whole view is the person's, and a relayout
  needs Discard.
- A drop can arrive at a host for a view that is no longer open. Hosts must key
  it by the projection id it carries.
- The record is new state in the editor, and it has to be right when a model
  arrives that says something new: another editor wrote the sidecar, a commit
  changed the model. A frame that adds nothing the editor did not load or send
  leaves the record alone.

## Not decided here

- **Not tested:** a host pushing a changed sidecar while the editor is open, two
  tabs on one view, a view that folds every instance by default (slice 3), the
  focus and chat filters, browsers other than Chrome, and a hardware mouse.
- **What a fold does to the zoom.** The layout's fit sets it, so folding a view
  down to one box zooms that box in to the limit (3.2 in the harness), where it
  was already so before this decision. Keeping the reader's zoom is a separate
  question from keeping the box's place, and it is left for its own slice.
  (Settled by #636: an anchored fold keeps the scale the reader has.)


## 2026-12-26: withhold an incoming view's paint until placement (#727)

A requested-view switch retains the coherent old drawing until the first
operation would alter it. The incoming picture is then unpainted until the
latest valid layout has applied placement, pins, framing and routes. This
also covers a presentation rebuild before the filter answer and an explicit
cut that turns a carried parent centre into a standalone box.

The wait is paint-only. A placed box still has its carried place, so refresh
and fold rebuilds keep reading the same places as before. It is not marked as
having no place. The canvas uses the existing single bounded wait and its
current-generation completion, including replacement and destroy cleanup.
No layout is added, no record is changed by waiting, and no save is caused.
First open keeps its existing reveal policy. A same-view answer, query edit,
ordinary fold, refresh or quick filter does not start this wait. An unowned
Focus or panel query is not itself a requested view; returning to a named view
or unfiltered All subjects is.

Incoming nodes and edges cannot take pointer input. Export returns no image,
and Fit has no incoming picture to fit. A rail fold still updates the picture
but has no stale screen anchor, and its ordinary run becomes the current one.
A pointer already held before the switch keeps the old picture and drop
ownership until release, as before. This adds no input queue or save guard.

The owner accepted a blank for the layout time. The existing 3000 ms bound and
ordinary layout-error path still fail open, revealing what is there if the
layout never finishes. The timeout reveals the current picture without reframing it. Normal
viewport controls and quick-filter changes can reframe it before the layout lands. This is not an indefinite blank or a new loading cue.
No public API, protocol, schema or sidecar key changes.

An empty layout collection ends an ordinary wait as before. It ends a switch
paint wait only after the destination has answered and its structural picture
has no members. The existing view-members set is computed before quick-filter
narrowing: a temporary zero-visible Direction run still belongs to the switch.
No extra fact or generation advancement is needed. The next valid landing
ends the wait; a real empty destination, the bound, an error or destruction
also ends it. A newer scene replacement carries the mode into its existing
replacement wait. No empty run supersedes an outstanding placement.

Before the first scene change only an arm exists, so a missing structural
answer keeps the old coherent picture. This introduces no host-answer timeout.
