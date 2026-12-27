# Changelog

## Unreleased

### Edits of one view build on its staged version (#736)

**fix:** query-panel Stage, Rename, Save over and membership edits compose on
an existing staged write for the view, carrying everything the new edit does
not own. Untouched query-panel controls show that staged version. Panel badge
toggles also retain incoming declarations until the reviewer actually edits
them; an idle panel no longer stages an older canvas flag over a peer change.
An owned Subjects list replaces `subjects`, including an intentional clear, while the staged
`exclude` is kept. Undo or Discard of a staged Add does not remove it from a
Subjects list the reviewer has since edited. Save over starts from the current staged or saved query
and overlays only this panel's owned controls that have actually been applied,
including intentional clears. The panel's chips and document preview show
staged membership, while Apply sends only saved query values plus owned edits
to the canvas; while Subjects is untouched, staged Add/Remove are not previewed
there until commit. Save As New still copies the live canvas query. Borrowed canvas values and edits still waiting
for Apply cannot overwrite that base. An applied value whose current owned
value differs is omitted at Save: the staged or saved base supplies that key
until the next Apply. Unrelated applied controls and explicit clears remain.
Applied ownership ends on navigation or persisted acknowledgement. Save's
layout, direction and badges, Save As New and Duplicate keep their existing
rules. Save metadata stays based on persisted data: after a staged Rename,
the form still shows the saved title, while an untouched Save over keeps the
staged one. Save As New keeps its original metadata source.

A write after a staged Delete is refused: "This view is staged for deletion.
Discard that change to edit the view. Nothing was staged." The deletion and
its revision pin remain; no Undo step is added, Stage does not claim success,
and Save and Rename stay open. The full refusal wraps inside the open dialog,
in the panel's receipt position, or over the canvas's lower edge for membership,
clear of zoom controls without resizing the drawing. It is scoped to its target
and initiating surface and clears on dismissal or opening another form. The overlay
has a Dismiss button that clears only the notice. Panel
refusal scrolls the full status into view. A Stage receipt ends when
its write is replaced, discarded or undone. A confirmed Delete still replaces a staged
write. One Changes row holds the combined edits: Undo unwinds each staging
action and Discard removes the whole row. No wire operation or file format
changes.

### View forms retain edited query fields and Save metadata (#736, part A)

**fix:** the View query form, document preview, queued Apply and Stage take
incoming persisted values for the 13 query fields the reviewer has not edited.
Edited query fields keep their intent, including an empty list or cleared choice,
until a persisted value acknowledges it. Apply and Stage do not acknowledge
it. The Save form follows the same rule for Title and Description, so editing
one cannot silently restore an older value of the other. Navigation discards
the query form's local ownership; closing the Save form discards its own.
A Save field with focus keeps the text on screen; typing edits that text. An
untouched field adopts the latest value after focus stays elsewhere through
the next render. A script that moves focus out and back in one call keeps the
displayed text. Focus alone is not an edit: an untouched field submits the
latest persisted value even while its older text is displayed.
Save's presentation settings still follow the local canvas. The panel's badge
ownership is completed by the entry above.

The staging rule is completed by the entry above.
A refresh or model commit still re-asks the saved query while an unsaved query
edit remains in the form (#722).

### View switches wait for the incoming picture (#727)

**fix:** a view switch keeps the old coherent picture until the first operation
that would alter it, then leaves the canvas blank until the incoming view's
latest layout has placed, pinned and framed it. Incoming nodes and edges take
no pointer input, and Export PNG produces no image during that wait. A rail
fold still updates the requested picture without anchoring to a stale place.
The existing 3 s bound and layout-error behavior remain fail-open: they reveal
what is there if placement does not finish. The timeout reveals the current picture without reframing it. Normal
viewport controls and quick-filter changes can reframe it before the layout lands. No save is sent by waiting.
First open, ordinary refreshes, folds, query edits, quick filters and drags
retain their existing behavior outside a view switch.
An empty intermediate run keeps the wait while the destination answer is out
or a quick filter hides its structural members. An answered empty destination
ends cleanly. Before any scene change, a missing filter answer keeps the old
picture; this adds no structural-answer timeout.
This also closes the window 1.52.0 documented, in which a container cut away
by an exclusion could sit on its detached part until the layout landed.

## 1.52.0

### Removing a subject from a listed view records an exclusion (#734, part A)

**fix:** Remove from view now appends the subject to `query.exclude` in every
view, retaining its `subjects`, `instances` and facets. A connected walk cannot
bring the removed leaf back, and removing the last seed remains schema-valid.
Add to this view on a listed view ensures a seed and lifts its exclusion;
faceted views still only lift the exclusion. The menu reads the active view's
own resolved membership with pending intent first. A walked-in non-seed offers
Add before that answer arrives or under an edited query, and Remove once the
view's own answer arrives. Successive
removals share one view row and each exclusion is reported once.
Editing the view query also carries every dimension without a panel control,
including `exclude` and `instances`, through live Apply, Stage and Save as new
view. An unchanged panel no longer stages their accidental removal. Changing
or clearing a controlled field cannot silently remove those dimensions.

**fix:** View query also retains `instances`, a selector the panel has no
control for. On an instance view, an unrelated panel edit previously changed
6 → 1 drawn boxes; it now keeps 6 → 6. This loss also affected earlier versions.

**fix:** a pending View query edit is cancelled when its panel unmounts or its
view changes. A quick navigation within the 300 ms debounce no longer applies
the previous view's controlled fields to the next view, a leak present in
earlier versions, or transfers its exclusions and instance selectors through
Save or Save As New.

**fix:** when a queued View query edit fires, it reads the latest values for
the fields the panel has no control for, `exclude` and `instances` included.
The fields the panel does show are still written from the draft, the ones the
reviewer did not touch too. A membership commit or refresh inside the debounce cannot restore an
obsolete exclusion or drop a newly committed one. Stage and the document
preview use the same current base query.

**fix:** the public `canonicalProjection` helper now retains and lexically sorts
`query.exclude`, matching its ordering of `subjects` and `instances`.
Canonicalising a projection no longer removes its exclusion and brings its
subjects back.

Add can widen a connected view rather than undo its whole picture: on A–B–C,
`subjects: [A]` draws two concepts and one edge; excluding B draws one concept
and no edges; Add names B as a seed and draws three concepts and two edges.
Existing documents are not rewritten. A removal saved by an older version that
only deleted a seed is repaired by Remove on the walked-in subject.

### Explicit exclusions also cut canvas context and folds (#734, part B)

**fix:** an excluded container or instance root no longer reappears as context
for its selected parts or as their folded proxy. The shared scene cuts the
containment tree at the veto before counting descendants, folding or lifting
edges. Selected descendants keep their surviving subtree, detached at that
boundary. No unmatched ancestor is pulled across an excluded one. Ordinary
unmatched ancestors without an explicit veto behave as before.

Exporters of the canvas picture can pass `excluded: new Set(query.exclude ?? [])`
in the existing third argument to `canvasSceneInput`. This field is optional;
a call without it retains the old context behavior and cannot infer a veto
from the match set alone. Both editor hosts use that same scene path.

Changing the explicit exclusion set preserves fault highlights, host decorations
and selection on the replacement elements. Repeating the same exclusions in a
new array does not rebuild the picture. Local unfold commands and rail fold
counts use the same cut tree as the canvas; fold choices outside the requested
subtree, including excluded ids, are preserved. Global commands retain their
whole-model scope and remain available when the view cuts every containment
link.

A saved place has one narrow exception: an unfolded box made childless by an
explicit cut is placed clear if its saved shape bounds overlap any drawn
cut-away descendant's final bounds, including a descendant container. The
ancestor moves; surviving pins stay. After the landing, every released box clears
its cut-away drawn descendants, all drawn childless or folded boxes, and the
other released boxes. A drawn container that grows to hold a moved part can
reach across a neighbour, as it does when a part is dragged. Retained pins keep
any overlaps they already had. The current layout's automatic place is used if
clear; otherwise the box moves past the rightmost other drawn shape with a
20 px gap. Old incident routes are dropped as after a drag,
including those of resized drawn ancestors.
A whole landing over the view's own query records that new place; a subsequent
ordinary save writes it. A deliberately overlapping drop is moved clear too,
because the file cannot distinguish it from a derived parent centre. Ordinary
leaves, folded boxes and non-overlapping pins keep their existing behavior.
During a view switch, a newly standalone box can still show its carried derived centre over
a detached part before the replacement layout lands; this landing rule does
not suppress that intermediate picture (#727).

Cost: switching into or out of a view with an explicit exclusion requests two
layouts where it requested one, and one lands; on the session server a Remove
and commit requests three where it requested two.

Reading the view writes no layout sidecar and keeps stored fold preferences.
A position for a box that disappears is inert. The next whole layout landing
over the view's own query prunes it from the live record, and a subsequent
ordinary save writes that result; surviving leaf pins remain applied. Add restores membership, not a
promise of an earlier coordinate after the live record or a later save prunes
it. Once committed, an excluded root is absent from the drawing, so Part A's
interim drawn-root with Add label no longer occurs. A pending membership edit
still leaves the committed picture on screen until commit.

## 1.51.0

### A rebuild of the canvas keeps the previous drawing until the layout answers (#726, part of)

**fix:** every rebuild of the canvas (a host's `refresh()`, a commit's redraw,
a fold or unfold) removed the boxes and added them again with no position, and
the layout that places them is asynchronous, so every frame drawn before it
answered showed the visible boxes stacked at the model origin, and a canvas
zoomed so that the origin was off screen showed nothing. Measured on 1.50.0 in
Chromium and WebKit: 20 of 20 refreshes in Chromium showed it for one to three
frames, and a layout answer delayed by 300 or 1500 ms showed it for the whole
wait. A fit, a fold or an export inside that window read the stack.

Each box is now added where it already was: the place the arrangement record
pins for the view on screen, else the place it had on the canvas before the
rebuild, and its edges are routed again as they were. The frames before the
layout answers are the previous drawing, and the layout moves what it moves when
it lands. A box with no place in either, a new subject or one whose id changed (a
changed display name keeps the box drawn), is not drawn until the layout places
it, with its edges, and takes no pointer events meanwhile: a drag begun on a
waiting box reaches whatever is underneath and can pan the canvas. A first open draws nothing until its first layout has placed the
boxes, where it used to show the stack at the corner of the canvas.

A box the filter hides when the canvas is rebuilt is left on the origin, as it
has always been, and the place it had is kept as the rebuild's own record
(never written to a file) for a filter answer that shows it while the layout is
out: it is then drawn where it was, or where the arrangement record pins it. A
box that has no place anywhere and is shown that way (a subject new to the
view is hidden at the rebuild, because the standing answer predates it) waits
unpainted, parked in this order: among its placed siblings, else at the place
its container had (a leaf that gains its first parts keeps its place, and the
box that was the leaf is not moved), else at the mean of the drawing, until the
layout that answer asks for has placed it. Those places are read from the
record made before the rebuild, never from a live position the rebuild has
touched. A leaf that becomes a container still takes the padding of a container
around its parts: its centre stays, its box grows, and so does the box around
it, once, before the layout lands. A run that finds nothing to lay out ends
the wait. Export PNG takes the picture of what is drawn when it is asked: the
boxes still waiting are left out of its bounds so it has no blank margin for
them, only the elements that are drawn are touched and each gets back the
display it had (a box the filter hides stays hidden, and a picture that fails
gives them back too), and with nothing drawn it writes no file: under a filter that matches
nothing it used to download an empty one, and during a first open 1.50.0
wrote a picture of the stack. What
a layout computes, the viewport rules of 1.50.0, the drop hold and what a save
writes are unchanged. No second layout is asked for.

### A first open draws once, and a layout that never answers cannot leave boxes unpainted (#726)

**fix:** a first open used to show up to three pictures before the view the
host opened was on screen: the whole model laid out, then the opening view's
boxes at those places, then the view's own layout. The host opens its view a
commit after the canvas has its model, and the view's boxes follow once its
query is answered, so the first layout over the whole model landed in between.
A layout that lands while a view is asked for and its own picture is not on
screen now positions and frames the boxes as it did, and leaves them unpainted
for the view's own landing. The same holds for a refresh or a fold that lands in
that state: its new boxes wait for the view. Measured on the code before this
change with a worker layout, in WebKit: 6 frames in 5 of 60 library-host opens,
and 23 frames in 19 of 20 session-server opens, showed a drawing with a
different shape from the final one (a different count of painted pixels or a
different outline); both are 0 now. Chromium showed none to begin with.

Every wait is bounded, first open included. The boxes that wait for a layout
are drawn where they are 3000 ms after the rebuild that made them wait, if no
layout has landed by then, and a layout that answers later lands as usual: at
most one more move per box. Without the bound, a layout engine that never answers would leave the whole
canvas blank at a first open and the new boxes missing after a refresh, for
good. With it, a first open shows its boxes stacked at the origin after 3 s
(1.50.0 drew that stack at once), and a refresh shows the previous drawing
with the new boxes parked among their siblings. The bound is above the slowest layout measured
working (1500 ms with the layout slowed in tests; a 200-box model takes 113 to
174 ms), so a layout that is merely slow is not cut short. When the layout answers but the
view the host asked for never does, the canvas is blank until the same bound
and then shows the whole model laid out, subjects outside that view included.
The bound runs from the latest rebuild. One timer ends with the wait: when a
layout lands (a landing held for the view that was asked for keeps it running),
throws, finds nothing to lay out, is replaced by a newer rebuild, or the canvas
unmounts.

What a layout computes, the viewport rules of 1.50.0 and the sidecar a first
open, a view switch, a fold and a refresh write are unchanged, and no second
layout is asked for.

## 1.50.0

### A host with a share under 600px is stacked, not drawn wide with a 6px canvas (#639)

**fix:** a `flex: 1` item beside a sidebar, a `1fr` or `600px 1fr` track or a
`min-width: auto` grid item whose own share is under 600px is pushed to 600px by
the editor's floor. The editor took it for a host that sizes to its content, so
the window's width decided the layout: in a window of 900px or more it drew the
wide layout at 600px with a canvas column 6px across (10px in the issue's
setup), and a pane narrowed from 620px to 599px went from a full-width canvas
to that. Measured on 1.49.0 in Chromium: 14 of 14 such cases at windows 1000,
1199 and 1440 were wide with a 6px canvas, and a window resized from 1440 to
1000 and back flipped a `flex: 1` host between a 620px canvas and 6px.

The editor now reads a host that shrank for its probe and sits at the floor a
second time, with the shell at 41px. "At the floor" is the host's content box,
the room the shell has: within 20px of 600px, less the host's own padding,
border and scrollbar, so a share host with 28px of padding is at the floor at a
border box of 628px. One that sizes to the shell follows it; one that only had
the floor for its automatic minimum stays at its share, has a width of its own,
and is stacked at the floor. The same cases are stacked with a canvas as wide as
the shell. Hosts with a definite width, hosts with `min-width: 0`, and hosts that
size to their content (an inline-block, a table cell, an absolutely placed box,
a flex item that does not grow, capped with a `max-width` or not) are read as
before, with one exception: 110 of 127 measured shapes and windows are
identical, and the 17 that changed are these.

The exception is a content-sized host with a width floor of its own, a
`min-width` of 41px or more or other content 41px or wider beside the shell (a
card with a 200px header), that is mounted or first shown in a room of 620px or
less in a window of 900px or more. Its width does not follow the shell either,
so the second read takes it for a share host and it is stacked there (it was
drawn wide with a canvas 6 to 26px across). When its room grows past 620px the
editor reads it again on the next frame, finds it content-sized, and it follows
the window as before: wide. It is not stacked again when the room shrinks
afterwards, until the window's width next changes: the editor then reads the host
again, and in a room of 620px or less it is stacked as at mount. Nothing flips
per frame. A content-sized host in a room of
its own under 900px but in a window of 900px or more, with no width floor, is
still drawn wide, as documented.

One case is still read as before: a share under 41px at mount (a collapsed pane
opened later) is taken for a host that sizes to its content until the window's
width changes.

The page still scrolls sideways where a host is pushed to 600px and its
siblings cannot shrink (a 500px share beside a fixed sidebar): that is the
floor, not this. `min-width: 0` keeps the host at its share and the editor
scrolls inside it. A host with a `MutationObserver` on the shell sees one more
`style` record on a read of a host at the floor that shrank, and one more read
of such a host, once, when its share grows past 620px. No option, export or
protocol change.

### A layout that lands, a refresh and a fold keep the viewport the reviewer made (#636)

**fix:** a layout always ended by fitting the drawing, so a zoom or pan the
reviewer made was thrown away whenever one landed: a host `refresh()`, a commit
that redrew the same view, a fold. `mount().refresh()` is documented to keep the
reviewer's zoom, and a fold to leave the framing alone; neither was true. Both
are now.

- A `refresh()`, a commit that redraws the same view and a fold or unfold of
  every instance re-frame the drawing only while the framing on screen is still
  the one the canvas left. Once the reviewer has panned or zoomed, the boxes are
  laid out under their viewport and it stays. If no box of the drawing would be
  left in view (what they were looking at is gone, or they were zoomed into a
  gap), it is fitted with the rescue margin; that fit does not count as the
  canvas's own, so a resize does not refit it. This is asked of each box, not of
  the drawing's outline, which contains the viewport of a reviewer zoomed into a
  gap: a leaf, a folded box and a compound with no part showing count, an
  expanded compound (its box spans the gaps) and an edge alone do not, nor does
  a label or a container's title alone (a box counts by its body), and a box
  touching the viewport by a pixel is in view. The same rescue follows an
  anchored fold.
- Folding or unfolding one box keeps the box where it was on screen, as 1.45.0
  did, and now keeps the scale as well. A run of folds keeps the scale the
  reviewer has instead of re-fitting each time. The viewport a fold leaves is not
  the canvas's own, so for a reviewer who never touched the viewport the next
  `refresh()` keeps the fold's pan and a resize does not refit it, until
  Direction, Layout mode, Discard, a view switch, Fit or `fit()`.
- Unchanged, and re-framing as before: the first open, a switch of view,
  Direction, Layout mode, Discard, and a quick filter cleared on a view this
  editor has not laid out (#662). The Fit button and a host's `fit()` re-frame
  and make the framing the canvas's own again, so the next refresh re-frames.
  The rule for a resize (#619) is as it was.
- The first `refresh()` or commit after a view opens or is switched to keeps a
  zoomed reviewer's viewport too, whether the filter's answer lands in the same
  render as the model or later (a slow host, a large re-ask). The canvas
  remembers the view it last framed, not the view its graph was last built for.
- Nothing changes for a host: no new option, frame or call.

### A stage can open on one particular pair: `exists-linkage` and `no-linkage-exists` take `subjectKinds` (#648)

**feat:** the two workspace-scope linkage conditions name the kinds of the
FAR end of a link (`counterpartKinds`) and never the near end, and a wave gate
may only use workspace-scope conditions, so no condition a stage could use
could name both ends of one link. Two conditions were met by two different
links and the stage opened with no such pair in the model. Measured on 1.49.0:
a "Runtime plane" stage gated on "something is served by a technology service"
and "something serves an application component" opened on a model where a
technology service served only a business actor and an unrelated application
service served the component.

Both conditions now take an optional `subjectKinds`, the kinds the near end may
be, matched exactly as `counterpartKinds` is (lineage, and `kindMatching`):

```yaml
opensWhen:
  - condition: exists-linkage
    kinds: ["yarramate/core@0.1#serving"]
    direction: outgoing
    subjectKinds: ["yarramate/core@0.1#technologyService"]
    counterpartKinds: ["yarramate/core@0.1#applicationComponent"]
```

- **Absent means any kind**, which is what both conditions have always meant.
  No catalogue changes meaning, the shipped `core-enrichment` is unchanged
  (its four `exists-linkage` uses give identical answers before and after, on
  this repository's own workspace and on a model that opens all four), and
  `INTERROGATION_SEMANTICS_VERSION` stays `2`.
- **`direction: either`** tries the pair both ways round, and `subjectKinds`
  names the near end of whichever way is tried, so
  `subjectKinds: [A]` with `counterpartKinds: [B]` finds a link between an A and
  a B whichever way it points.
- **`has-linkage` and `missing-linkage` do not take it.** Their near end is the
  question's own subject, which `subjects.kinds` already narrows, and a second
  way to say it would let the two sets fail to meet and the question never fire.
  The closed schema refuses the field there.
- It gets the checks `counterpartKinds` has: a kind of a loaded profile that
  does not exist is `YM914`, and a kind of a profile that is not selected makes
  the question dormant.
- The interrogation report and the design step echo the field, so
  `yarramate/interrogation-report/v1` and `yarramate/design-step/v1` accept it.
  A question catalogue that uses it is refused by versions before this one
  (`YM201`), and a consumer validating a report against an older copy of either
  schema will refuse an echo of it.

### The workspace manifest has one map for the adopter's own keys (#640)

**feat:** `workspace.yaml` accepts an optional top-level `adopter:` map.
Everything under it belongs to whoever adopted the workspace: YarraMate never
reads, validates, resolves or reports anything inside it, and never defines a
key in it. Before this, an adopter that listed its own files in the manifest
(`templates: [a.md]`, say) had the whole workspace refused with `YM201`, by
every command, the MCP tools, the editor and a host calling the library, so a
workspace it exported could not be opened with the CLI at all.

```yaml
adopter:
  templates:
    - templates/hld.md
```

- The value must be a plain map. An empty map (`adopter: {}`) is accepted
  because an empty map is a map. A string, a list, a number, a boolean or null is
  refused (`YM201` at `/adopter`), and so is a YAML tag that makes the loader
  build something else: `!!set`, `!!omap`, `!!binary` and `!!pairs` on the value
  itself. **`adopter:` with every entry commented out is null and is refused;
  write `adopter: {}`.**
- What is under it is any YAML map the loader accepts (a duplicate key is
  refused, `YM101`). Plain maps, lists, strings, numbers, booleans and null
  inside it come back as written, and a key written as a string comes back as a
  string. A value under a YAML tag, a merge key (`<<`) and a key that is not a
  string are passed through as the YAML loader produces them today and may
  change with the loader: do not use them.
- Every other unknown top-level key is still `YM201`: `templates`, `extensions`,
  `x-templates`, `Adopter`, `adopters` and a misspelled real key are refused as
  before. The message on the manifest now ends with where a key of your own
  goes: `Property "templates" is not allowed (keys of your own go under
  "adopter:")`. Nothing else changes about a diagnostic.
- A typo INSIDE the map is not caught, because nothing inside it is looked at.
- `loadWorkspaceManifest` and `resolveWorkspaceFrom` return the map in
  `WorkspaceManifestResult.manifest` (`WorkspaceManifest.adopter`, typed
  `Readonly<Record<string, unknown>>`), never in `ResolvedWorkspace`.
- No command writes the manifest on its own, so the map and its comments stay
  as written. An export writes the output path it is given, even when that path
  is the manifest (`--out workspace.yaml` replaces it, as in every earlier
  version; #716). A file that should not depend on the YarraMate version can sit
  beside the manifest instead; YarraMate ignores anything there its patterns do
  not name, except the layout sidecars and views the editor keeps there.
- **The published JSON Schema `yarramate/schema/workspace` changes** (a new
  optional property). A manifest that uses `adopter:` is refused by every
  earlier version of YarraMate and by an older copy of the schema, as
  `Property "adopter" is not allowed`.

ADR 0173; ADR 0012 is amended.

### `successionPairs`: what replaces what, as pairs a host can draw (part of #643)

**feat:** `yarramate/adapter/visual-graph` exports `successionPairs(graph)`. A
succession is recorded on the successor and is a field of a node
(`supersedes`), so the graph has no edge for it and a view shows nothing that
says one subject replaces another. The function reads that field into the pairs
a host drawing its own picture needs: for every node and every predecessor it
names that is also in the graph, one `{ from, to, inRespectOf? }`, from the
successor to what it replaces, with the respect of a partial succession and no
`inRespectOf` key for a total one.

- Both ends or nothing: a predecessor that is not among the nodes passed gives
  no pair, so pass the nodes the view draws.
- A repeated predecessor gives one pair and a subject naming itself gives none
  (the compiler already refuses both, `YM316` and `YM313`; this keeps a host's
  graph from drawing a loop or the same line twice).
- Order is the successor's position in `graph.nodes`, then predecessor id, so
  equal graphs give equal arrays.
- It is pure and imports nothing, so the subpath stays runtime-neutral.

**The editor draws no line.** Nothing changes in any view, projection or
schema; `graph.edges`, `yarramate/graph/v2` and `visual-graph/v1` are as they
were, and a pair is not a relationship (no id, not selectable, in no count or
export). Whether the editor should draw the line, behind which switch, stays
open. `docs/CONSUMING-YARRAMATE.md` has a short section on drawing it from the
pairs.

## 1.49.0

### A list edited more than once before a commit keeps what it should, and Undo and Discard take a whole list edit (#697, #698)

**fix:** on the canvas, an edit to a list field (Aka, Distinct from, Present
in, References, Supersedes, Constraints, Attestations, and a relationship's
References and Present in) is a retraction of the whole field followed by the
list written again. Two things went wrong because the two halves were
separate rows.

- **#697.** The form worked out each edit against the list as already staged,
  so removing a row and then adding one before a single commit staged an
  addition on top of a retraction and the commit left only the added row:
  every other entry of the list was gone, and a Supersedes list lost its
  recorded respects with them. A removal in one list and then a removal in
  another replaced the first, because both retractions were keyed alike, and
  a Description cleared before an Aka edit was put back the same way (the
  Aka removal replaced the clear). Now a list edit is stated once, whole, against the list the model
  holds, and replaces whatever was staged for that field.
- **#698.** Undo and Discard took one half of the pair. Undoing or discarding
  the last row left the retraction staged, so a commit emptied the field;
  discarding the retraction left a list write that the commit refused
  (YM201). A list edit is now one
  tray row, labelled `(list replaced)`, and one Undo step.

**What a host sees.** `stagedCount()` and `onStagedChange(count)` count a list
edit **once**, as they now count the rows the Changes heading shows: a
rewritten list that used to read as 2 reads as 1. Nothing else about them
moves, and the commit payload is unchanged: the same ordinary
`update-concept` and `update-relationship` operations, in the same shapes, so
a session that edits no list sends the bytes it sent before. A diagnostic
still points at `/operations/N`, and the row carries the diagnostics of both
halves.

**An agent's proposal that also sets a list stays whole and is its own row.** A
proposal that sets a list beside other fields (or retracts it beside another
retraction) is not touched by the reviewer's list edit of that field. The
edit is stated against the list as it stands with the proposal applied, so
adding to the list after the proposal is one append of the reviewer's entries
only, and Discard takes one row or the other as on 1.48.0: the proposal's
entries go with the proposal's row, and the reviewer's addition with the
reviewer's. Removing or retyping an entry is the retraction plus the whole list
after the proposal, which applies in order.

Known, and the same shape as #702: when the reviewer REWRITES (removes or
retypes, not only adds to) a list that a kept proposal also sets, the rewritten
list states the proposal's entries again, so discarding the proposal's row
afterwards takes its other fields but not those entries. The same happens to a
reviewer who only adds, when the proposal arrives between two of their
additions: the second addition is then a rewrite (#710).

**fix (#704):** editing a Constraints row in the inspector no longer crashes
the editor. A constraint staged without an expectation was shown as a row whose
`expects` was missing rather than `null`, and the form read `expects.provider`
of it; removing a constraint, or adding one and moving on, took the tray and
the canvas down with it, on 1.48.0 too. It is shown as a row with no
expectation, as the model's own are.

Not fixed here (#702): an agent that proposes an append onto a list the
reviewer has already edited still replaces the reviewer's edit. The field then
commits as exactly what the agent appended, so the reviewer's other entries, and any
an earlier proposal added, go with their addition; it does the same after a reviewer's plain append, and is
the same on 1.48.0.

### `saveLayout()` answers `true` once a quick filter that was on when a view opened is cleared (#662)

**fix:** a view first opened with a quick filter on answered `false` to
`saveLayout()` after the filter was cleared, until Layout or Direction was
changed or the view was opened again. The layout the view opened with was
drawn under the filter, so it placed nothing in the view's record (it did not
draw the whole view), and clearing a filter ran no layout, so nothing ever
did. Worse, what was on screen after the clear was two layouts: the boxes the
filter had hidden still sat where an earlier picture (for example "All
subjects") had put them, beside the boxes the filtered layout placed.

- **Clearing the filter now lays the view out, once, when this editor has not
  yet laid it out** and the picture is the view's own. The layout runs with the
  record's pins, so a box dragged under the filter stays where it was put and
  the rest is laid out around it; a save of that drag still waiting, sent or
  unanswered, still names it where it was put. The view is re-fitted as any
  layout does. After it, `saveLayout()` answers `true` and writes every box, except the hidden children of a folded
  box, as any save does.
- **A view that already has a layout is never moved by a filter**, typed or
  cleared (#307 is unchanged): nothing is laid out and nothing is written.
- **While a box is held** nothing changes (#667): a filter cleared meanwhile
  reaches the canvas with the first draw after the release, by which time the
  drop is in the record.
- **A filter that is only blank** (spaces) hides nothing and is no longer
  counted as one: a layout drawn under it is the whole view and fills the
  record.
- A query still edited, or a panel or chat picture, is not the view's own and
  is not laid out on a clear, as before.

For a host: the one rule is unchanged (`false` until a layout over the view's
whole own picture has landed). What changes is that clearing the filter is now
such a layout for a view opened under one. No new call, frame or file field; a
session that never uses the quick filter writes the same sidecars as before.

### The session server stops overwriting layouts, and a fold survives a refused save (#693, #691)

**fix:** the session server wrote a layout sidecar with no check, so a change
another writer made to the file was replaced without a word, and it served a
browser that reconnected the copy it read at start. It now does what the local
host does (#665):

- A save names the revision the browsers were last shown for that file. A file
  that moved since is **refused**: nothing is written, the save is answered
  `layout-save-result { ok: false }` with the same notice the local host uses,
  the file is read again, and every attached browser is sent a `model` frame
  carrying it. A file that did not exist is create-only. Two saves from one
  editor in a row never conflict.
- The sidecars are read again before every recompile and before every `ready`.
  A reconnecting browser is handed what is on disk, a commit's `model` frame
  carries it, and when that read finds a file another writer changed, the
  browsers already attached are sent a `model` frame too, so a save sent after
  that frame names what each of them has been shown.
- The bytes a save writes are unchanged.
- Not covered, two ways (#699). The server holds one revision per file and the
  save frame does not say which one the browser drew, so a save the browser
  sent **before** it was shown a re-read can still land over another writer's
  change: a commit that lands while a save is on the wire, or a second browser
  connecting then. It is answered `ok: true` with no notice, and the browser's
  next save puts the change back. And two browsers on one session: each is told
  about a change a different writer makes, but a save one browser lands is not
  sent to the other, so a browser that was not shown it can still replace it
  with its next save. Closing both takes the revision in the `model` and `ready`
  frames and in `layout.save`; that is not in this change.

**What a host sees differently.** A browser on the session server now receives
refusals and the layout notice it never received, and `ready` after a reconnect
carries the layouts on disk. A host that embeds the library over its own
socket host is not affected by the server change; the fold rule below is in the
library, so any host that answers layout saves gets it.

**fix:** a fold made with a layout save that is refused is kept (#691). The
editor marked folds as settled when the save was sent, so a refusal let the
other writer's folds replace the reviewer's, and the next save carried theirs;
the 1.48.0 note that "a fold made with the refused save is still not kept" is
retired by this. The folds are now settled when the save **lands**, only if
nothing has changed them since and no later save of the view is still
unanswered; a refused save leaves them as the reviewer's latest word, over the
other writer's, as it leaves their boxes. A host that is not known to answer
saves (no `layoutSaveResults` declared and none answered) keeps the old rule and
has them settled when the save is sent. A fold made with a save that a view
switch flushed, and that was then refused (or lost with the connection), is kept
too: the view's record holds the folds the reviewer **changed** in that save
until a later save carries them, and they win over the other writer's when the
view is opened again. A refused save that carried no fold change hands none
back: those folds were the view's own, and the other writer's stay theirs, as
on 1.48.0. A fold changed after the hand-back replaces it, so the reviewer's
latest word is the one kept and written; a fold change alone still sends no
save. **The refusal notice changes** for a
file that was changed or created elsewhere: `The layout of "<id>" was changed
elsewhere. The other arrangement is shown. The boxes and folds you changed stay
as you left them and are not saved yet; the next change saves them.` A host
that shows the message verbatim shows the new text.

### A staged new view no longer replaces a file another writer created since (#692, #701)

**fix:** a view staged as new carries no pin, so nothing compared it with the
file at its path, and the store's compare-and-swap was asked against the
revision read a moment before, which always matches. A file another writer
created at that path after the view was staged was replaced without a word.
Two guards now stand in front of that write.

- **The editor holds the commit back.** When a model frame lists the path of a
  view that was staged as new, the row is marked, Commit is disabled, and
  nothing else in the changeset is written while that row is staged. Discarding
  the row frees the commit, and staging the view again pins the file it was
  shown. A view this session has just written itself is not flagged: the next
  model frame pins it. That frame pins whatever file is then at the path, so if
  another writer replaces the file before it arrives the view is pinned to
  theirs, and if a reconnect comes first the view is flagged until the next
  model frame; neither can happen on the local host, which answers a commit and
  sends its model frame together. Staging, discarding or undoing other rows never pins a
  view that was staged as new to a file the reviewer has not seen.
- **The local host refuses it too, as a backstop.** The whole batch is refused
  with `YMVS312` (`View "<path>" was created elsewhere after this view was
  staged. Nothing was written, and the other version is shown. Discard the
  staged change, then make it again if you still want it.`), nothing is
  written, and the file is listed in the `model` frame that follows. A file
  that is there but does not load as a view cannot be shown, so it says so
  instead: `A file that is not a view is in the way of "<path>". Nothing was
  written. Discard the staged change and stage the view under another name.`
  It stays unlisted, and the path stays refused until the view is staged under
  another one (it used to be overwritten).

**What a host sees differently:** the editor no longer sends a commit that
holds such a view, so a host that is only ever driven by the editor sees no
change except fewer such commits. A client that builds its own batch gets the
local host's refusal (`apply-result` with the diagnostic) where the commit used
to land. A write with no pin to a view the model lists, and a delete, are
unchanged, and the frame the editor sends is byte-identical. The session
server is not changed.

### Editing the Supersedes list keeps the respect of the entries it does not touch (#620)

**fix:** on the canvas, removing or retyping a row in a concept's
Supersedes list wrote every entry back as a bare id, so each recorded respect
(`inRespectOf`, ADR 0109) was lost without a diagnostic, and
`succession-unscoped` could reopen for a succession that had been answered.
A list edit is a retraction of the whole field followed by the list written
again, and the node held only the predecessor ids, so there was nothing to
write back. A pure append was never affected.

- A canvas node now carries `supersedesRespect`, the respect of each scoped
  entry keyed by the predecessor the list names. It is **absent when no entry
  is scoped**, so a node without a scoped succession, and a graph made only of
  such nodes, serialises exactly as it did before.
- The Supersedes row writes untouched entries back with their respect. A row
  whose id is retyped names another predecessor and is written bare. A pending
  list edit keeps the respects too, so a second edit before the commit does not
  drop what the first kept, and a predecessor named again (retyped away and
  back, or removed and added again) gets the respect the model recorded for it
  back. A predecessor that was never scoped stays bare.

**This is a wire change to `yarramate/visual-graph/v1`.** `supersedesRespect`
is optional: reading a graph is unaffected and a `CanvasNode` object literal
needs nothing. But the node schema is closed, so a consumer validating against
a pinned older copy of the visual-graph schema will refuse a node that has a
scoped succession until it upgrades the schema together with the package.
Nodes without a scoped succession still validate against the old copy.

## 1.48.0

### A save never replaces what it should not: drops kept until they land, staged views checked at commit, a returning view reads its layout file (#660, #673, #674)

**fix:** a drop is now written when its save lands, not when it is sent (#660).
A drag's save that fired while the host connection was down went nowhere, but
the editor counted the drop as saved; a host that came back with a different
copy then moved the box back, and no file ever held the drop. A save whose send
threw, and a save the local host refused because another writer had changed the
layout file (#665), lost their drops the same way. Now:

- While the connection is down nothing is sent and the drop stays as not yet
  written. Once the host is back and has delivered its copies, the save goes
  out: over the same copy it is simply saved; over a different one, the other
  arrangement is drawn under the boxes the reviewer moved, and that is what is
  saved, so nothing the editor has not read is replaced.
- A send that throws leaves the drop unwritten and the save queued for the next
  flush (the next drop, a view switch, `unmount()`).
- A refused save on the local host no longer costs the boxes it carried. They
  stay where the reviewer put them, over the other writer's arrangement, and
  the next change saves them. The notice now reads `The layout of "<id>" was
  changed elsewhere. The other arrangement is shown, with its folds. The boxes
  you moved stay where you put them and are not saved yet; the next change
  saves them.` A fold made with the refused save is still not kept. The refused
  save is still not tried again.
- `layout-save-result` names the view it answers (`result.projectionId`,
  optional). The local host and the session server send it. A host of your own
  should answer every `layout.save` once, in order, and name the view; an answer
  that names none is for the oldest save still unanswered, across views. Until a
  save is answered, a layout copy the host delivers is drawn under the boxes
  that save carried. At most 64 saves wait at once; past that the oldest is
  taken as landed and its answer is let by.
- **A host can say it answers:** `capabilities.layoutSaveResults` (optional,
  additive) on the snapshot a `ready` frame carries. Declaring it promises one
  `layout-save-result` per `layout.save`, in the order sent, naming the view
  (`projectionId`, recommended). The local host and the session server declare
  it, so a first save that is refused (another writer changed the layout file
  after the editor read it) keeps its drops, and the next save writes them. The
  declaration is read from each connection's `ready`; a dropped connection
  starts over, and answers to saves sent before the drop must not be delivered
  on the new connection. Answering once is the same promise as declaring: a host
  that answers some saves and not others is trusted after its first answer, and
  its unanswered saves then hold boxes off other writers' copies. A host that
  declares it and never answers costs what an unanswering host cost before this
  change: the boxes of the last 64 saves are held over the host's copies until
  64 later saves push them out, and the next save writes the reviewer's position
  over another writer's change to them. The bound is 64 saves, not 64 boxes and
  not a time: a box moved in every save is held for as long as the host stays
  silent. The field is typed on `VisualSnapshotCapabilities`; the started
  descriptor and the status keep the closed `VisualCapabilities`.
- **A host that says nothing gets what it had before, until it answers:** a save
  counts as landed when it is sent, and the next copy it delivers is drawn as it
  is, whatever another writer did to a box the reviewer moved. The editor keeps
  saves for an answer only once the host has answered one on this connection.
  So **for a host that does not declare it, the first save of a connection has
  the old behaviour even if the host answers**: if that save is refused, its
  drops are not kept. A dropped connection starts over. A copy that hands back
  exactly what a save sent says that save, and every earlier save of the view,
  landed; it stays in line for its own answer, so a refusal after it does not
  take a later save's drops with it.
- "The host's copy" is whatever the host delivers. The session server delivers
  its memory, not the disk, so a disk edit made while the editor was away is not
  in it and is replaced by the save that follows a reconnect; no notice is
  raised on that path.
- "The boxes you moved stay where you put them" is true of the record. If the
  other writer folded a container that holds one of those boxes, the fold hides
  it on screen; it is still kept and written with the next save.
- On the local host, a view whose file another writer removed is no longer
  listed once the commit that named it is refused with `YMVS312` (the tree used
  to keep naming a file that was gone until the next refresh).

**fix:** on the local host, a staged view change (a delete or a rewrite) is no
longer committed over a view file another writer changed after it was staged
(#673). The commit named the revision the file had at commit time, which always
matched, so the other writer's change was deleted or replaced without a word.
The commit now checks the revision the change was staged against. If the file
moved, the whole batch is refused with `YMVS312`, nothing is written, the
commit diagnostics say `View "<path>" was changed elsewhere after this change
to it was staged. Nothing was written, and the other version is shown. Discard
the staged change, then make it again if you still want it.`, and the host
reads the changed view files again and sends a `model` frame, so a host that
never calls `refresh()` is not left refusing. A staged rewrite of a view another
writer removed is refused the same way. The session server already refused
these; model documents are unchanged.

**fix:** a view that comes back under a removed view's id, while the same editor
is mounted, now opens on the layout file left for it, as an editor mounted later
does (#674). The editor forgot a view that left through the reset Discard uses,
which keeps what was last shown and sent, so the unchanged file was "not news":
the view opened on a fresh layout and the next drag replaced the file unseen. A
view that leaves is now forgotten whole. Discard is unchanged.

### A late filter answer for a view already left is no longer drawn (#670)

**fix:** a host may answer a view's query late, or out of the order it was asked
in. The editor drew whatever came last, so the canvas could end on the boxes of
a view the reviewer had left while the tree marked the view they were on. Two
ways were measured: the host's opening `view` answered before the view the
session opened on, and a view removed while its answer was on its way, whose
boxes were then drawn under "All subjects". Now an answer for a view that is not
the open one is not drawn, with no view open included.

- Each ask of a view's query, or of an edit of it in the query panel, remembers
  the view that was open when it was asked. Its answer is drawn only while that
  view is still the open one.
- When a newer ask is answered first, the asks it passes over are remembered,
  the last 8, each with its query, Responsibility setting and view. A late
  answer that matches no waiting ask but a remembered one is that ask's: it is
  drawn only while the view it was asked for is the open one, and the ask is
  used up by it, so it counts once. A late answer to a remembered panel or
  focus ask is drawn, under the Responsibility setting that ask carried.
- Not changed: a panel, chat or focus filter is drawn as before, and so is a
  result a host pushes that nobody asked for: an answer that matches no waiting
  ask and no remembered one is a push, drawn whatever views ask its query. Known
  and accepted: a push identical to an ask that was just passed over reads as
  that ask's late answer, once. An ask passed over more than 8 asks ago, or
  before the connection dropped, is not remembered, so its answer reads as a
  push. A host that answers in order never sees any of it.
- `onViewChange` is unaffected: it already told only the view shown.

### Fit keeps boxes clear of the "Saved layout in force" notice (#666)

**fix:** the notice sits over the bottom-left corner of the canvas, above the
boxes, and a fit took no account of it. A box fitted into that corner was under
the notice: a press there landed on the notice, so the box could not be dragged
or opened until the reviewer panned. Every fit (the "Fit diagram" button,
`fit()`, a layout's own fit, a resize, a quick filter) now keeps the drawing
above the notice while it shows, the way it keeps it below the toolbar.

- The band is measured from the notice itself, and is there only while the
  notice is.
- When the notice appears (a first drag in a view, `saveLayout()`), the drawing
  is refitted only if a box is under it: a box whose bounds on screen meet the
  notice's rectangle, widened by 8 px (a group's frame around other boxes does
  not count). A drawing with nothing under the notice does not move when the
  notice appears, so the first drag in a view moves the box and nothing else.
  Where a box is under it, a framing the reviewer has not panned or zoomed is
  refitted once and the box is clear; a viewport the reviewer has changed is left
  alone, so a box they pan under the notice stays there.
- When the notice goes (Discard) nothing is refitted: the band is let go and the
  next fit uses the whole canvas. Every later fit (Fit, `fit()`, a layout's own
  fit, a resize) keeps clear of the notice for as long as it shows, so Fit
  places the drawing a little higher than it would without the notice, whether
  or not a box would have been under it.
- The zoom buttons in the bottom-right corner are not accounted for; that is as
  it was.

### `saveLayout()` answers `true` once an edited query is put back (#662)

**fix:** `saveLayout()` answers `false` until a layout over the view's own
picture has landed. An answer that came from the query panel was never counted
as the view's own picture, even when its query and Responsibility setting were
the view's. So when the query was edited before the view's first layout landed,
or just after Discard, nothing the reviewer did in the view made the call answer
`true`, not even putting the query back: only leaving the view and returning
did. Now the picture is the view's own whenever the query equals the view's and
the Responsibility setting is the view's, whatever asked for it, and the layout
that follows counts (ADR 0170, amended).

- A query still edited, or the view's query under another Responsibility
  setting, is not the view's own, as before.
- A view first opened with a quick filter on still answers `false` until the
  filter is cleared and Layout or Direction changed, or the view is opened
  again. Clearing a quick filter runs no layout, and that is not changed here.
- The same rule decides which layouts place boxes in the view's record, so a
  layout over a query put back now places the boxes nobody has pinned, as the
  layout on opening the view does.

### A model change waits while a box is held (#667)

**fix:** a model change that reached the canvas while a person was still
holding a box (a `refresh()` that applied, or any other change to what is
drawn) cleared the boxes and built them again under the pointer. The held box
snapped back, and letting go recorded a box that was no longer there, or
nothing.

- While a box is held, changes to the model wait: no box is added, removed or
  rebuilt. The viewport is not held, so Fit still moves it. When the box is let
  go the drop is recorded first, where the person left it, and then the newest
  state is drawn, once. Several changes during one hold draw as one.
- A hold also ends when the release is never heard: the window loses focus,
  the page is hidden, a touch is cancelled, or any pointer is released
  anywhere on the page (a second finger, a click elsewhere while a touch
  holds). The waiting changes are drawn then, so a lost release cannot leave
  the canvas behind the model. A hold ended this way while the box is in fact
  still held behaves as before this release: the drawing is rebuilt under the
  pointer, and a drag that was cancelled is not recorded.
- `onViewChange` is not held back. During a hold it can name a view whose
  boxes are drawn only when the box is let go.
- The rest of the editor (panels, the view list, the staged changes) follows
  the change at once, as before. Only the drawing waits, and only for the hold.
- A host that held back its `refresh()` while a pointer was down on the canvas
  no longer needs to.

### Attestation claim ids changed: each sign-off now has its own identity (#679)

**fix:** an attestation's claim id was `<subject>~attestation-<topic>`, so two
authorities who each signed off one topic of one concept got the same id, and
anything matching claims by id kept one and lost the other. The id is now
`<subject>~attestation-<topic>-<hex of the authority>`: a sign-off is its
subject, its topic and its authority. This is a compiler defect fix under the
Compatibility clause of `docs/SEMANTIC-GRAPH.md` (ADR 0172), and it changes
every attestation claim id in every graph.

- **What did not change:** the predicate `yarramate/attestation/<topic>`, the
  packed value (`<authority> <day>[ <recorder>]`), the claim's subject and where
  it was written. Every other claim id is unchanged, and so is every report
  (RTM, governance, responsibility, markdown, briefs, `ask`, `interrogate`,
  `reconcile`) wherever it does not print an attestation claim id; `ask` prints
  one when its answer cites an attestation. One ordering can move: claims are
  sorted by id, so when one topic of a concept is the other plus a hyphen and
  more (`review` and `review-2`), the order of their two claims can depend on
  the authority's id. It moves the claim order in `export graph`, the order of
  an `ask <subject>` answer, and the order of a cell's sources in
  `responsibility --json`. It does not move RTM, governance, markdown, briefs,
  `reconcile`, `ask --open` or `ask --next`.
- **What must be read again:** anything that stored or targeted an attestation
  claim id. An evidence observation with `claim: <subject>~attestation-<topic>`
  now fails with `YM802` (the claim does not exist): point it at the new id,
  which ends in `-<hex>`. A ledger keyed by claim id, or a graph snapshot taken
  before this change, holds the old form, and so does anything else that
  matches by claim id: read it again. `compareWorkspaces` is the exception: it
  reads a sign-off by its subject, topic and authority, so a graph from before
  this change against one from after shows no attestation fact that is not a
  real change, with or without moves.
- **How to tell the new form:** the id ends in `-` and the lowercase hex of the
  authority's id (`pm` is `706d`).
- **`YM317`, new:** a second entry by the same authority on the same topic of
  one concept is refused, whatever its day or recorder, anchored at the repeat's
  `by` and naming the first. Before, the compiler wrote both under one id. To
  change the day, change the entry that is there. A document with such a repeat
  compiled before and does not now.
- **Two authorities on one topic** compile to two claims. `missing-attestation`
  stays satisfied by one authority; that is the rule. `stale-attestation` and
  `unconfirmed-attestation` report one finding per entry, ordered by topic, then
  authority, then day. The governance log's latest review is the latest day,
  and on one day the authority that sorts first.
- `compareWorkspaces` identifies every attestation claim by its subject, topic
  and authority, whatever id its graph held and with or without moves: an
  authority renamed with its move passed costs no fact, a changed day by one
  authority is one changed fact, and the fact's `claim` is the derived id (the
  `from` side still shows the id its graph held where that differs). A graph from
  before this change in which two authorities shared one id is comparable; the
  same authority twice is still `YMW108`.

## 1.47.0

### `compareWorkspaces` compares two compiled graphs claim by claim (#677)

**feat:** the engine could compare two architecture states inside one workspace
(`ask --compare`) and name the subjects a git range touched (`ask --changed`),
and nothing could say what differs between two whole workspaces. The new
`compareWorkspaces(from, to, { moves? })`, exported from the package root, takes
two compiled graphs and returns `yarramate/workspace-comparison/v1` (schema
exported as `yarramate/schema/workspace-comparison`): `subjects` added, removed
and moved, and `facts`, one flat list sorted by subject, predicate and claim id,
byte-identical across runs.

- A fact is a claim, matched by claim id; `changed` is the same id with another
  subject, predicate or object. Where a claim was written is never compared, so
  a subject moved to another document reports nothing. A graph that holds one
  claim id more than once is refused (`YMW108`, with the id and the graph): the
  compiler accepts two attestations on one topic and gives both one id, which is
  the owner's decision (#679) and not changed here.
- Every claim in the graph is compared, pattern-minted ones included: graph v2
  cannot tell them from authored ones. What the graph does not carry is not
  seen: a change to a `forbids` rule, a profile or a pattern definition reports
  nothing. Both graphs must be compiled by the same engine version; the graph
  carries none, so this is a rule and not a check.
- An attestation comes apart into `topic`, `by`, `on` and `recordedBy`; a
  relationship says what it is (`kind`, `source`, `target`); a changed
  description carries both texts.
- Renames are input, never guessed: with `moves`, a rename is reported once and
  costs no fact, including the claims whose ids are made from the renamed id and
  the authority of an attestation. A relationship a pattern mints is renamed
  with its instance only if it is listed too. Inputs that cannot be a rename
  (`YMW101` to `YMW107`, and `YMW109` for a `moves` that is not a list) come back as a
  typed result, not a throw. A move listed twice is one move.
- It reads no file and runs no git, so it is not `ask --compare` (states in one
  workspace) or `ask --changed` (a git range of one workspace); the library
  function only, no command.

## 1.46.0

### `showView(null)` opens "All subjects", and so does `view: null` at mount (#654)

**feat:** a host that lists the views in its own menu had no way to open the
tree's "All subjects" row except pressing it through the DOM: `showView('')`
is refused and the types named no id for it. Now `MountedEditor.showView(viewId:
string | null)` takes `null`, the value `view()` and `onViewChange` already use
for it (so a host can hand back what it was told), opens it as the row does and
returns `true` when it did. The `view` mount option takes `null` too and opens
on "All subjects": `onViewChange`'s first call is then `{ viewId: null, title:
"All subjects" }`, once, never the view the session opened on, and a filter the
host pushed right after `ready` is cleared with it. Omitted, `view` still means
the host's own opening view, as before.

- A saved layout waiting out its half second is written for the view left, and
  staged work and a draft stay, exactly as clicking the row does.
- One difference from the row: with a **focus** standing, the row goes back to
  the view the focus narrowed (the focus's one escape). `showView(null)` clears
  the focus to the whole model, because a host that asked for "All subjects"
  should get it.
- Already on "All subjects": `true`, and nothing is told twice (as for the view
  already open). `showView('')` and an unknown id are still `false`. A viewer
  accepts it; before the first model and after `unmount` it answers `false`.

### `refresh()` takes in the views the store now holds, and a deleted open view falls back to All subjects (#656, #668)

**feat:** the local host built its list of views once, from the workspace it was
given, and only a commit through it ever changed that list. A view another
writer saved, changed or deleted while the editor was mounted was invisible to
`refresh()`: the tree kept the old row, `showView` answered for the old
content, and an added view could not be opened without a remount (which
discards staged work). Now, after `{ applied: true }`, the canvas follows the
store:

- A changed view (title, query, presentation) and a deleted one are taken in by
  every refresh, with no new option. The open view's changed query is asked
  again.
- A view or document another writer ADDED needs the host to say where to look:
  the new option **`resolveWorkspace?: () => ResolvedWorkspace`** on
  `createLocalHost` and `mountEditor` (`MountOptions`), called at the start of
  `refresh()`. The usual one is the `workspace` of
  `resolveWorkspaceFrom(manifest, store.list())` once its `ok` is checked (the
  example is in CONSUMING). It must return a fresh object each call, and an
  answer that is not a workspace refuses the refresh like a throw. What it
  returns replaces the workspace: added documents and profiles are compiled in,
  and views follow the new list. A view this editor created itself is kept even
  where the manifest's patterns do not match it.
- A view file that exists but does not load (a writer caught mid-save) keeps its
  last good summary; a new file that does not load is skipped, as at mount.
  Neither makes the refresh refuse.
- All or nothing: if the resolver throws or answers something that is not a
  workspace (`refused`, diagnostic `YMVS320`), the store no longer compiles
  (`refused`), or staged work pins content that moved or that the resolver's
  answer no longer names (`staged-against-changed-documents`), the views, the
  workspace and the model stay exactly as they were, views still open from the
  last good compile, and nothing is sent to the editor.

**fix:** when the open view is gone from a new model (its file deleted by
someone else, found gone by a refresh, or removed by the reviewer's own commit)
the editor used to keep drawing its last picture with no row highlighted
(#668). It now falls back to "All subjects" and drops that picture; a focus that
came from the view returns to "All subjects" too. Staged work, the changeset
and every other view are untouched. This reaches every host, the session
server's page included: an agent deleting the open view's file now takes the
reviewer to "All subjects". `onViewChange` is told `{ viewId: null, title:
"All subjects" }`.
A view that leaves the list also takes its unsent drops and its queued layout
save with it, so a view later added under the same id starts from a fresh layout
and no refused-save notice appears for a view the editor itself just left.

### Layout files: `refresh()` reads them again, and a save never overwrites what it has not read (#665)

**fix:** on the local host, `refresh()` re-read documents and views but never a
view's layout file, and a save named the revision it read at the moment it
saved. So when another writer (a person, an agent, a git checkout) changed or
removed a layout file while the editor was mounted, `refresh()` did not show it
and the next drag replaced the file with no word, however recent the other
writer's arrangement was. Now:

- `refresh()` reads every layout file again inside the same all-or-nothing step
  as the views and the workspace, and the `model` frame carries them. A file
  another writer changed is shown (under the boxes the reviewer has dropped and
  not yet saved, which stay, as ADR 0170 says); one they deleted is gone from
  the host's copy, while the screen keeps what it shows and the next save writes
  it back. A copy the editor itself sent is not news, so a refresh
  right after your own save changes nothing on screen. A refresh that is
  refused changes no layout the host holds.
- A save names the revision the host **last read or wrote** for that file (when
  it opened, at a refresh that applied, after its own save), never one read at
  save time, and a file that did not exist is create-only. Two saves in a row
  never conflict with each other.
- **A refused save.** When the file moved since, nothing is written, and the
  file is never overwritten. The host answers `layout-save-result { ok: false }`
  with a notice that says what happened on screen, reads THAT ONE file again, and
  sends a `model` frame carrying it. **What a refused save costs:** everything it
  carried, that is every drop since the last landed save and a fold made with
  them. If the other writer changed or created the file, the notice is `The
  layout of "<id>" was changed elsewhere. Your last changes were not saved, and
  the other arrangement is shown.` and the other arrangement replaces the
  picture. If they removed it, it is `The saved layout of "<id>" was removed
  elsewhere. Your last changes are not saved yet; the next change saves them.`
  and the reviewer's boxes stay, because the editor has no other copy to show;
  the next save recreates the file. The next drag lands, knowing what it
  replaces. The refused save is not tried again, and a host that never calls
  `refresh()` is not left refusing every save. This is the first time the local host can refuse a layout save for
  this reason; the session server's own file write is unchanged.
- `saveLayout()` still answers `true` when it handed the save to a connected
  host. That is the host's receipt, not the file's: a refusal arrives after it,
  as the notice above.
- **A view deleted through the editor** (a committed `delete-view`) now takes
  its layout file with it in the same write, and the host stops serving that
  arrangement, so a view added later under the same id starts from a fresh
  layout. A view another writer removed has its held arrangement dropped at the
  refresh that finds it gone; its layout file, if they left one, is theirs and
  stays in the store. A view that comes back under that id in the same session
  opens on a fresh layout, and its next save replaces that file; an editor
  mounted later reads the file and shows it.

### A host is told which view is open: `onViewChange` and `view()` (#655)

**feat:** a host that shows its own menu of views can now mark the one that is
open, and no longer has to read the title off the screen (which cannot tell two
views with the same title apart). Pass `onViewChange(view)` at mount, or ask the
handle with `view()`; both give `{ viewId: string | null, title: string }`.

- `viewId` is a saved view's id, or `null` when no saved view is open: "All
  subjects", a query an agent applied from the chat, and a view the new model no
  longer lists. A focus ("Focus on this") does not change it: `viewId` keeps
  naming the view it came from, and nothing is told for the focus or for
  clearing it. Editing the query in the Query tab does not change it either:
  the view is still the open one, though the canvas then draws the edited query,
  not the saved one, and nothing is told. Once the editor has asked for its
  first view, a filter answer your host pushes that the editor did not ask for
  is not reported, and `view()` keeps its value.
  `title` is what the tree shows (the id for a view with no title), and `"All
  subjects"` for `null`.
- It is told when the view is shown, not when it is asked for: its boxes are on
  the canvas, though their positions may still be settling. One call after mount
  with the first view shown, then one call per change, none when nothing changed
  (same id and same title). A view opened with `showView`, one picked in the
  tree, a new view saved from the editor and shown, and a rename of the open
  view are all told. A view asked for and then another before the first is drawn
  is told once, for the second.
- `view()` gives the value last told, `null` before the first view is shown and
  after `unmount`. Never called after `unmount`. The object is yours to keep: it
  is a new one each time.
- A callback that throws is reported (`reportError`, else the console) and does
  not stop the editor.
- When the open view is deleted from the workspace (its file removed, or a
  commit deleting it), the editor falls back to "All subjects" and the host is
  told `{ viewId: null, title: "All subjects" }`.

## 1.45.0

### `saveLayout()`: a host can save the open view's layout (#642, ADR 0170)

**feat:** `MountedEditor.saveLayout(): boolean` saves the open view's arrangement,
through the same `layout.save` a drag goes through. A host with its own Save
button, or one that leaves the Canvas tab, can now ask for the layout to be
written without the person dragging anything. It takes no callback and no mount
option.

What it does:

- It writes the view's arrangement record, every box of the view, with the folds
  in force, never a reading of the canvas. A view nobody has dragged on is saved
  as its last layout drew it, and from then on the whole view is pinned: "Saved
  layout in force" shows, and Layout and Direction leave it where it is until
  Discard. A host that offers a Save button should expect that.
- It does not ask the canvas whether it may, so a layout that is still running
  or a quick filter on never changes what is written. One rule for a host: it
  answers `false` until a layout over the view's whole own picture has landed in
  this editor, whatever a saved file holds, so a file that names only some of the
  boxes is never saved as the whole view. That covers the first layout of a view
  nobody arranged, a view dropped on before any layout landed, and the layout
  Discard just asked for; the next call after that layout lands answers `true`.
  A layout over a query edited in the panel, or under a quick filter, is not
  that layout: a view that has had no other yet answers `false` until the filter
  is cleared and Layout or Direction changed, or, for an edited query, until the
  view is opened again.
- `true` means a frame went to a connected host, never that the host accepted
  it. `false`, with nothing written: before the first render and after
  `unmount`; in a read-only editor; with no saved view open (the unfiltered
  view, a panel or chat filter); with the nothing-whole-yet cases above; and
  while the host connection is down. The editor does not queue a save for a
  dropped socket, as it did not for a drag. A `false` leaves everything the
  editor holds as it was, including when the host's own send throws: the view is
  not pinned and boxes you moved are still marked as not yet written.
- A drag save still waiting out its half second is sent by this call and does
  not send a second identical save. A send that fails leaves that drag save
  queued. A save made this way re-arms a layout you discarded, as a drag does.
- Saving the open view is also a way to save a fold made without a
  drag, which a drag alone does not (#658). That remains open.
- An edited query in the editor saves the view's whole record, not the narrowed
  boxes it shows, as a drop's save does.

Calling it twice sends twice, and a host that shows each save back, however
often, changes nothing.

### A layout save writes the view's arrangement, not a reading of the canvas (#647, #645, #646, ADR 0170)

**fix:** a drag saved whatever the canvas looked like at the moment the save was
sent, and the canvas is only sometimes a faithful picture of the view: while a
layout is running, after a refresh, with a quick filter hiding boxes, with a
narrowed query or the Responsibility setting flipped, with another view's boxes
on screen, or with a box folded. Measured on main in a hand-arranged view of 15
boxes, reopened from the saved file, most of those lost between one and five of
the boxes you had placed or wrote them all at (0,0); leaving a view and coming
back and then dragging again saved a layout without the first drag. Now a save
writes the editor's own record of the view: only a finished layout over the
view's whole own picture (its own query and Responsibility setting, no quick
filter) places boxes nobody has pinned, and a drop moves the boxes you dropped.
Nothing the canvas is doing can stop a save or change what it holds, and a
box you placed is never moved by a layout that was already running. A box that
is folded keeps its hidden parts where they were and they move with it, and
dragging a folded box carries its parts, so they are no longer saved on one
point. Files an earlier version wrote with two boxes that contain nothing
on exactly one point are read as unsaved for those boxes, and they are laid
out again.

What you will see:

- After your first drag in a view, "Saved layout in force" shows at once and
  the whole view is pinned: changing Layout or Direction no longer moves that
  view until you press Discard. Before, it moved the boxes you had not dragged.
- A drag the host refuses stays where you dropped it and goes out with the next
  save, so a refused save no longer drops the first of two drags.
- Dragging in the first view the editor opens, before its boxes have arrived,
  saves nothing for that one drop (there is no picture of the view to record it
  against). After a switch the drop is saved to the view whose boxes
  were on screen.
- A read-only editor records no drops and writes nothing, as before.

The frames, the sidecar's shape and an ordinary save's bytes are unchanged. A
save can name a view the person has just left, and a first save can hold one box
(one dropped before any layout of the view finished; the layout that lands next
places the others around it and pins the view); see
`docs/CONSUMING-YARRAMATE.md`. This also removes #644's four canvas checks on the
early send at a view switch or unmount: a drop is always in the record, so there
is nothing to check.

### A view reopens with the folds it was saved with (#646, ADR 0170)

**fix:** a save has always written which boxes were folded or opened by hand, and
nothing read it back, so a folded box opened unfolded and a box opened by hand in
a view that folds by default shut again. Measured on main in a view of 15 boxes,
reopened from the saved file: fold a box, drag another, reopen, and the box is
open; open one box by hand in a `fold: instances` view, drag, reopen, and it is
shut again. Now the view opens with the folds it was saved with, laid over the
view's own default. The parts of a box that comes back folded are where you
left them when you unfold it, as they already were when it came back open.

What you see:

- A fold alone still saves nothing; only a drag does. Fold a box, do not drag,
  leave the view and come back: the fold is gone, as before. Fold, drag, leave,
  come back, or reopen the file: it is folded. A fold change that is not saved
  is filed as #658.
- A copy of the view's file that another writer changed, with new folds, is
  taken while the view is open, unless you have folded or unfolded something
  since the folds were last applied or saved: then your change stands and goes
  out with your next save, as a box you dropped does. The other writer's box
  positions are taken either way.
- Discard does not change the folds on screen; it forgets the saved arrangement,
  so a view you return to after Discard opens with its own default folds.
- A file that names folds but no boxes to place (`positions: {}`) has nothing
  to arrange, so its folds are not read.

The frames, the file's shape and an ordinary save's bytes are unchanged.

### A fold keeps its box under your eye by moving the view, not the boxes (#647, ADR 0170)

**fix:** folding or unfolding a box laid the view out again and then slid every
box by one offset, meant to put the box you clicked back where you saw it. It put
the box back at its old place in the drawing, which is its old place on screen
only if the view has not moved, and the layout's own fit moves it. Measured in
Chrome, the folded box went from (595,445) to (191,147) on the screen, under the
left panel and out of reach, and after an unfold every box sat in a different
coordinate frame (the boxes of a view laid out at 154 to 402 across ended at
-402 to -154 across), so positions saved before and after a fold did not agree.
Now the boxes stay where the layout put them and the view moves to keep the box
you clicked under the same screen position: fold and unfold both leave it at
(595,445) and the boxes at the layout's own places, with or without a saved
layout in force and after you have zoomed or panned. The zoom is still the
layout's fit, so a view folded down to one box is zoomed in on it as before. A
fold with no single box to keep ("Fold every instance") is not panned, and a
fold whose layout a newer one replaced while it waited moves nothing. No save
rule changes. What a save contains has not changed, but positions saved after a
fold are now in the layout's own coordinates. The parts of a folded box are still
saved on one point, as before; that is the next change (ADR 0170). Keeping the
folded box in place can leave other boxes off the canvas when a fold reorders the
layout, most in a view that folds by default; Fit brings the drawing back.

### A layout save without routes or folds no longer brings the old ones back on the next refresh (#650)

**fix:** both hosts (the local host and the session server) wrote a view's
sidecar without routes when the save carried none, but kept the view's old routes
in memory. The next `model` frame (a refresh, or any commit) handed those old
routes back to the editor, which drew lines for boxes that had since moved, and
the next drag wrote them into the file. The same held for the fold state of a
save that stated neither list, though the editor always sends them. After a save,
what a host holds for that view (positions, routes, folds) is now exactly what it
wrote; other views are untouched. The answer to a save, the file written and the
wire protocol are unchanged. A host that uses `createLocalHost` or the session
server needs nothing. One that answers `layout.save` itself should do the same:
after a save that carries no routes, or neither fold list, drop what it held for
that view. Found in a browser on `6b15e7eb`: after
a refresh, two lines whose boxes had moved got their old routes back.

## 1.44.0

### A layout save waiting out its delay is sent on a view switch and on unmount (#641)

**fix:** a box dropped on the canvas is saved half a second later, and a save
still waiting at that moment was thrown away in two cases: when the editor was
unmounted (`unmount()`), and when the person opened another view. The last drag
was lost without a word, and a host could not see the pending save or ask for it.
Both now send it, against the view that was dragged, unless the canvas was
rebuilt since the drop (its boxes were replaced, a layout was already running at
the drop or was requested after it, or the view on screen is not yet the one
whose matches were drawn), in which case it
is dropped as before. On `unmount()` it goes to the host's `send` before the
host's stop is called, so a host that drops sends once it has stopped still
receives it. Measured in a browser (a drag, then `unmount()` or a view switch
inside the half second): nothing was written before, one save is written now.
Discarding a saved layout still drops the pending save, since the person asked to
be rid of those positions, and a read-only editor still writes nothing. A switch
or an unmount with no drag behind it writes nothing. The half-second save is
unchanged, except that a store that refuses it (a full browser store, say) is
reported with `reportError`, or the console where there is none, and cannot take
the editor down. **Closing or reloading the page inside the half second still
loses the drag:** nothing unmounts there.

### The editor has a floor; below it, it scrolls instead of shrinking (#637)

**fix:** in a host narrower than the editor's content wanted, the editor did not
shrink to the host, it overflowed it and was cut off. At a 340px host the
command strip, workspace and diagram were 379px wide (477px with a longer
strip), `overflow: hidden` took the rest, and nothing past the host's edge could
be reached. The shell's one grid column was implicit and `auto`, so the strip's
min-content set the editor's width. The column is named now,
`minmax(600px, 1fr)`, and a new `.shell-scroll` element inside the shell scrolls
its content (the shell clips as it did: a scroll container with a percentage
`max-height` rendered a table-cell host blank in WebKit). **Below 600px wide the
editor stops shrinking: it lays out as it does at 600px and scrolls sideways,
inside the host, to the rest.** Every control can be reached by scrolling. Under
600px the drawing is framed for the 600px canvas, so part of it sits past the
host's edge until the reader scrolls. At a host 900px and wider the boxes are
those of 1.43.0, to the pixel (bare, definite, dialog, flex, table-cell,
absolute and scaled hosts; Chromium and WebKit), and nothing scrolls. A host that
sizes to its content (inline-block, a table cell) is 600px wide at least, and at
a narrow window its page scrolls, not the editor. It stacks by the window's
width, under 900px, as it did before, and leaves the stacked layout when the
window grows, in a window or an iframe that is resized, with no window `error`
event in either engine.

**fix:** the stacked layout (below 900px) switched on the window's width, so a
600px or 700px host in a 1440px window got the wide layout, with a diagram 6px
and 106px across. It follows the editor's own width now: the editor writes
`data-layout` on itself before the frame paints, the way it writes
`--shell-height`. That holds for a host with a width of its own and a share of
600px or more (a block, a `1fr` or `600px 1fr` grid track, a `flex: 1` item, a
`min-width: auto` item, an element with an explicit width): a 700px host of those
shapes in a 1440px window is stacked now, and kept the wide layout and a 106px
canvas before. A host that sizes to its content (inline-block, a table cell, an
absolutely placed or shrink-to-fit flex child, capped with `max-width` or with a
`min-width` of its own) has no width of its own, so the window's width decides,
as it did; give it a `width` to have the editor follow it. So does a `flex: 1`,
`1fr` or `min-width: auto` host whose share is under 600px, which the floor makes
wider than its share: in a window of 900px or more it is the wide layout at 600px
with a 10px canvas column, as bad as before (add `min-width: 0` or
`minmax(0, 1fr)` to have it measured at its share). The two are told apart by
making the editor 1px wide for one synchronous read, in the wide layout, and
watching whether the host shrinks, on mount and once per frame when the window's
width changes (a height-only resize does not read); a host that changes its kind
in between is read again when the width next changes. The read puts back every
scroll position it moved, the editor's own scrollers included, and costs 2 to 5ms
in Chromium and 7 to 17ms in WebKit per resize with the editor stacked.

**fix:** the canvas row of the stacked layout has a floor. It was 148px at a
600x700 host, 0px with the bottom panel open and 36px at 700x300; it is 240px
(the open panel on top of that), and the tree (72px) and the stack (its
headings, 155px) keep their floors too. When the three and the shell's height do
not fit, the editor scrolls down. Where they fit, the 17% and 55% ceilings are
as they were, on a fresh load and after the window or the height has changed.
An open palette or properties section in the stacked layout can still have a
0px body until other sections are shut, as before; the palette has less than it
did (57px against 140px at 340x700 with every other section shut) because the
canvas keeps its 240px. The wide layout's canvas is unchanged and has no floor:
it is 219px high in a 1200x300 host and 19px in a 1200x100 one.

### The canvas refits when its host grows; a host can ask for a fit (#619)

**fix:** a canvas whose framing was still the layout's did not refit when its
box changed size, so collapsing both panes and growing the host left the
drawing at its old zoom, against the left edge of a canvas nearly twice as
wide. The resize refit has been there since the panels learned to open, but
since 1.30.0's first-paint batch (#538, which moved a layout's fit after the
layout so it could leave room for the toolbar) the canvas remembered the
framing from before that fit, so the framing on screen never counted as the
layout's. It does now: growing the canvas refits it, shrinking it back returns
to the framing it started with, and a reviewer who has panned or zoomed keeps
their viewport, as before. The reviewer's viewport is a pan or a zoom:
dragging a subject or selecting one does not hold the framing, and the next
resize reframes the whole drawing, the dragged subject included. Folding or
unfolding one box does not refit, and a resize after it leaves the framing
alone until the next layout or Fit (where the box itself lands is #635). A framing that is still the layout's also follows
the toolbar's band when that is measured after the layout, so the Fit button
on a freshly laid out canvas no longer moves it.

**feat:** `MountedEditor.fit()` does what the canvas's "Fit diagram" button
does: frames what is visible, below the toolbar, with the margin a layout
uses. It works in a viewer, does nothing before the canvas exists or after
`unmount`, and returns nothing.

## 1.43.0

### Sizes inside the editor follow its shell, not the window (#627, #618)

**fix:** the open bottom panel, the query document and the narrow layout's rows
were sized as shares of the window, and the separators' bounds clamped against
it, so a short host's canvas shrank to a strip when the panel opened (41px in a
500px host on a 900px window; 209px now). They are shares of the editor's own
height now, and the bounds follow the editor's box. A host narrower than the
window opens with the stack already fitted to it, measured by its layout size,
so a dialog that scales in as it opens no longer opens clamped to its scaled
box. Which layout a host gets is unchanged: the 900px is still the window's
width.

For hosts: **below 900px wide the editor is now held to its host.** This
reverses #625's narrow rule. A narrow embedded host used to get an editor as
tall as the window, spilling past the host's bottom; it now gets one inside its
box, with the stack scrolling where it does not fit (#537). A host can drop any
`.visual-shell` height override it kept for narrow windows. Nothing changes for
a host that sizes to its content (an inline-block, a table cell): the editor
still takes its content's width there.

Below 900px wide, with both panes open, the tree now takes up to 17% of the
height and the stack up to 55% (they were 34% and 56%), so the canvas keeps
171px at 760x900 instead of a strip (it had 23), with four rows of the tree
and the open questions in view; the open bottom panel takes 24% (was 30%), and
with it open the narrow canvas is 0px, as before. This changes the full-page
narrow layout on purpose. Shutting a section in the narrow stack gives the open
questions its room, and shutting them all gives the canvas the rest.

The chat's input stays at the foot of its section with the conversation
scrolling above it; a long conversation used to push the input out of sight.
In a short stack the questions give way first, then the chat (down to 248px),
so the input stays in view in every wide host; a shut chat stops holding room
for its input; a stack too short for all of that scrolls instead of cutting
anything off.

**fix:** every section in the stack keeps its heading in view, so a squeezed
section can always be opened again. On a full page the Properties heading was
clipped (to 13px of its 32 at 900px tall, 8px at 720); it is whole now, and
the palette above it is 20 to 25px shorter. ADR 0168.

### A host states the editor's panes and reads what is staged (#619, #618)

**feat:** `mountEditor` and the options form of `mountEditorWith` take `panes`
(`{ tree, stack, stackWidth }`, each optional), applied before the first paint,
so `panes: { tree: 'collapsed', stack: 'collapsed' }` mounts a canvas-only editor
that never draws the view tree or the section stack. The handle gains `panes()`,
`setPanes(partial)` (merges; the width is clamped as the separator drag clamps
it) and `stagedCount()`. Two callbacks, `onPanesChange` and `onStagedChange`,
hear every pane change and every new staged count, the reviewer's and the
host's alike. A drag is heard when it lets go, not on every move. The staged count moves on
stage, unstage, discard, undo, redo and commit. `panes: null`, as a first
visit's stored panes parse to, opens on the defaults.

For hosts: stop pressing "Hide the view tree" and "Hide the session panel" by
their labels, and stop reading "N staged" out of the Changes heading. Both
answers are now on the handle, and the staged count holds with the session panel
hidden. The positional `mountEditorWith(element, host, sections, ...)` form is
unchanged and does not take these; use the options form. ADR 0166.

**fix:** below 900px wide, hiding the view tree broke the layout. The wide
four-column template for a hidden tree outranked the narrow single column, so
the canvas came out a few pixels wide, or under 100px tall with the stack
hidden too. This was old for the reviewer's own "Hide the view tree" click;
the canvas-only mount above made it the default. The narrow layout now stays
one column, the tree's reopen strip lies across the top as the stack's lies
across the foot, and the canvas takes the height a hidden pane gives up.

### The editor fills its host, not the viewport (#618)

**fix:** `.visual-shell` was `height: 100dvh`, so an editor mounted in anything
shorter than the window (a tab, a dialog) ran the viewport's height and spilled
past its host's bottom, over whatever came next. The shell is now held to its
host's height whenever the host has a definite one. A host without one, such as
a full-page mount or the session server's own page, still gets the viewport's
height, so those look as they did. Below 900px wide the editor is held to its host
too, by the #627 change above.

For hosts: give the element you mount into a definite height and the editor is
as tall as its content box, up to the viewport. A flex item needs
`min-height: 0` and a grid row `minmax(0, 1fr)`, or the cell grows to the
viewport. CONSUMING-YARRAMATE.md lists what counts. A host that overrides
`.visual-shell`'s height to `100%` can drop the override at every width: with
the #627 change above the editor is held to its host below 900px as well.

### The editor keeps its panes where the host names a key (#619)

**feat:** a mount that passes `panesKey` keeps its panes (tree, stack, stack
width) in the browser under `yarramate-visual.panes.<key>`, and opens on them
next time: on the next visit and on a remount. Only what the reviewer or the
host set is kept, pane by pane, at the moments `onPanesChange` is told; a pane
never set opens on the editor's default each time, and a window
resize that clamps the width is drawn but not kept, so a width dragged on a wide
screen survives a visit on a narrow one. Two tabs on one key write only the
panes each changes, so neither undoes the other. Widths are kept in whole
pixels. Opening, a host's `panes` wins over what is kept, key by key. A mount
without a key (or with `''`) keeps nothing, so two editors on one page share
panes only when given one key. What is kept is read like `setPanes` input (junk
dropped, the width clamped to the window for drawing), and a browser that
refuses storage gives an editor that keeps nothing. The session server's own
page keeps its panes under `session`, on its own origin. ADR 0167.

## 1.42.0

### A `supersedes` list names each predecessor once (YM316)

**A new refusal.** A concept could name the same predecessor twice in
`supersedes`: bare and scoped, or scoped twice with different respects. It
compiled with exit 0, emitted two succession claims with the same id, and a
brief read `Succeeds "es-indexer" and "es-indexer"`. Found while fixing #606.

The compiler now refuses every repeat with `YM316`, at its line and column,
naming the line and column of the first entry. **A model that did this compiled
before and does not now.** The fix is to keep one entry for that predecessor: the bare form if
the succession is total, or one `{ subject, inRespectOf }` entry if it is
partial (ADR 0109). Two identical entries were already refused by the document
schema (`YM201`) and still are. A name that does not resolve stays `YM312`, and
the concept naming itself stays `YM313`, without a second diagnostic.

`apply` refuses the same thing at its compile gate: an `update-concept` that
appends a predecessor the list already names leaves the file unchanged.

### "Add a subject" offers only the documents that can hold the kind (#611)

**fix:** when a workspace's documents sit on different profiles, the "Add a
subject" form and the pattern form offered every document for every kind, and
opened on the selected subject's document. A kind only the second profile
declares, added to the first document, was refused on commit with
`YM401 Unknown concept kind`.

Both forms now list only the documents whose profile declares the chosen kind or
extends the profile that does. A kind only one document can hold selects that
document. Otherwise the form opens on the selected subject's document, then the
host's default, then the first that can. Changing the kind moves the document
only when the one showing cannot hold the new kind, so a document picked by hand
is kept. A kind no document can hold says so and cannot be staged.

For hosts: `VisualKindOption` gains optional `authorIn`, and
`VisualRenderedModel` gains optional `defaultDocument`. Absent `authorIn` means
the host did not say and every document is offered, as before; present and empty
means no document can hold the kind. A document the host lists but gave the
compile no source for is offered for every kind. `createLocalHost` and
`mountEditor` take an optional `defaultDocument` that lands on the frame, for a
host that wants a form to open on a particular document. `ResolvedProfileContext`
gains the optional `documentConceptKinds` the local host and session server read
`authorIn` from. The
forms' `defaultDocument` prop is now optional, and the instance form takes the
concept `kinds`; a host mounting either panel itself passes them.

### Operations can write a scoped succession (#606)

**fix:** `add-concept` and `update-concept` now take `supersedes` entries in
both shapes the document format takes, a subject id or
`{ subject, inRespectOf }` (ADR 0109). The operations schema typed them as
strings, so the scoped form was refused with `YM201 must be string`, and a
client that writes only through operations could not answer
`succession-unscoped`.

`update-concept` still appends. To record the respect on a bare entry already
written, send two updates in one batch: the first with
`remove: ["supersedes"]`, the second with the whole list again. One update
that both removes and sets the field is refused (`YM912`).

The type of `ConceptFields.supersedes` widens from strings to
`NativeSuccession`. Code that constructs it is unaffected; code that reads it
has to handle both shapes. The canvas now lists a proposed scoped entry by the
predecessor it names.

### A row read from a workbook keeps its spreadsheet row number (#613)

**fix:** `readWorkbook` now places each row by its `<row r="N">` number, so a
row's index is the row number Excel shows, minus one. Excel leaves a wholly
empty row out of the file, and the reader appended rows one after another, so
every row below a blank gap was read too high up and a host reporting
"spreadsheet row N" named the wrong one.

A blank row now reads as an empty row (`[]`) where it used to be absent, and
`WorkbookRead` is otherwise unchanged. A row whose number is missing, repeated,
out of order or not a row number follows the previous row, and is never dropped.

A sheet pads at most 100,000 blank rows in total, so that a small file cannot ask
a host for a million of them. A row whose gap would pass that follows the
previous row, and from there rows are no longer at their row number minus one.
Every blank row a sheet pads is one frozen array: writing to it throws.

Blank rows above the header now read as `[]` too, so a host that takes `rows[0]`
as a header should skip blank rows to find it. `keySheet`, and with it the
merge, now takes the first row with a non-empty cell as the header. That also
fixes an import which dropped every edit, with exit 0, when a formatted empty
row sat above the header.

### The architecture-states guide names states the way the engine does (#605)

`docs/ARCHITECTURE-STATES.md` showed states as `roadmap#target` in a
projection's `query.states` and in `ask --compare`. Nothing accepts that
form: a subject id has been flat and unique across the workspace since 1.0
(ADR 0099), so the projection schema refuses it and the comparison answers
that the state does not exist. A state is named by its id alone: `target`.

The guide, the state examples in `docs/PROJECTIONS.md`,
`docs/ADAPTER-MAPPINGS.md` and `docs/NATIVE-DOCUMENT.md`, and the state
projection example in the skill's authoring reference now show the form that
works. This repository's own `pnpm self:compare` script carried the old form
too and failed with it; it runs again, and a test now holds it to states the
model declares.

## 1.41.1

### `yarramate/adapter/visual-graph` loads again (1.41.0 regression)

**1.41.0 shipped a `yarramate/adapter/visual-graph` that could not be
imported.** The new `canvas-scene` module imported two pure helpers that
lived under `src/visual-app/`, which the package build does not compile, so
the published `dist/` had no such files and importing the subpath threw
`ERR_MODULE_NOT_FOUND`. The whole subpath failed, `foldTree` and
`edgeLabelText` included. Do not use 1.41.0.

The two helpers (`nesting-span`, `subject-filter`) now live beside the
modules that import them, so the package build compiles them. Nothing about
what they do changed.

Every test imported `src/`, which is why verify passed. A new test now
imports every published entry from the built package, the way a consumer
does; on 1.41.0's layout it fails on exactly this subpath.

## 1.41.0

### What the canvas puts on screen, as plain data (#577)

`yarramate/adapter/visual-graph` now exports `canvasSceneInput` and
`resolveCanvasScene`. Given the canvas graph, a view's match set, the fold
state and the quick-filter text, they answer what the canvas shows:

- which subjects are drawn
- which boxes are pulled in only to hold them
- which box each subject sits in while both are on screen
- what a folded box's chip counts
- which edges draw
- how many relationships a lifted edge stands for in this view
- which box-to-member edges are left undrawn because the nesting says it

They are not a description of the canvas; the canvas runs them. `applyFilter`
and `graphToElements` now call these two functions and only apply the answer
to cytoscape, so a host drawing the same picture somewhere else, a
server-side figure renderer, reads the same decisions instead of restating
them. An adopter's restated copy of the edge-label rule alone was found wrong
twice (#576, #587).

**Positions are not included, deliberately.** Every rebuild, view switch and
fold runs ELK over what is visible, and a saved layout is pinned over the
result afterwards. A subject the saved layout does not name sits wherever ELK
put it, and a box's bounds are cytoscape's, derived from its members. Neither
can be reproduced without the layout engine, so a host drawing an unsaved view
places it by its own rules.

**On upgrade:** nothing to do. The canvas draws what it drew before; every
canvas test passes unchanged.

## 1.40.0

### A saved layout names the view's subjects, not the whole model (#578)

The canvas holds the whole model as elements, and a layout save wrote an
entry for every one of them: 306 entries for a six-subject view, measured by
an adopter, nearly all for subjects the view never draws. The canvas never
read those back (#273). A save now writes the view's own subjects and the
boxes that hold them, and nothing else.

Scoped by the view, not by what is on screen at the moment of the save. A
subject the quick filter hides, or a member inside a folded box, keeps its
entry, so a drag made with the filter on does not erase it and opening a box
still puts its members back where they were.

The layout schema now says what each entry is. A leaf's entry and a
**folded** box's entry are input: the canvas pins them there. An **unfolded**
box's entry is testimony: where the canvas drew the box, derived from its
members (#507) and never read back. A reader drawing the same picture places
an unfolded box from its members.

**On upgrade:** nothing to do. Files already on disk still load, and their
extra entries stay inert until the next save rewrites them.

## 1.39.0

### The edge label rule is reachable without the editor (#587)

`yarramate/adapter/visual-graph` now exports `edgeLabelText`, `EdgeLabelData`,
`LAYOUT_MODES`, `DEFAULT_LAYOUT` and `LayoutMode`, beside `foldTree`. The
rule itself is unchanged; it moved into a module that imports nothing with a
runtime of its own.

1.38.0 exported these from `yarramate/visual-app` only (#576), and that entry
is the mounted editor. A server-side renderer importing the one pure function
took React and cytoscape with it: an adopter's SVG Worker grew from 3,490 KiB
to 5,246 KiB and the swap was reverted, so the mirror #576 was meant to retire
stayed. The rule could not simply be re-exported from where it lived, because
that module loads ELK.

`yarramate/visual-app` keeps exporting the same names. Nothing to change on
upgrade; a consumer that wants the rule outside a browser switches its import.

## 1.38.0

### What a view selects is what it draws (#579)

**Behaviour change, in one direction: a canvas draws fewer edges, never more.**

A projection's query says which relationships a view holds, and every read
surface honoured it. The canvas did not: it holds the whole model
(`projectGraphForCanvas` takes no query) and drew an edge whenever both its
ends were visible, whatever the view had said about it. An edge is now drawn
only where the view selected it **and** both its ends are on screen.

Measured across this repository's own projections, eight of twenty-two drew
edges they had not selected, 103 in total:

| projection | `relationships` | selected | extra drawn |
|---|---|---|---|
| starter-information-structure | connected | 117 | 46 |
| starter-landscape | connected | 180 | 33 |
| engine-components | **none** | **0** | 6 |

It is not only `connected` views. A `between` view is narrowed by
`relationshipKinds` while the canvas was not, and both kinds of view show a
box pulled on screen to hold a selected member, whose own edges came with it.

`starter-information-structure` asks for `access`, `aggregation`,
`association` and `composition`, and drew 26 `serving` edges through it.
`engine-components` declares `relationships: none` and drew six.

**What to expect on upgrade.** A view with `relationshipKinds` or
`relationships: none` draws less, and what it stops drawing is what it had
already excluded. A view with no structural filter is untouched. Nothing is
computed that was not computed before and nothing moves on the wire: the
matched relationship ids were already being sent and were being ignored for
visibility. No schema moves, and `check`, `compile` and `apply` are not
involved.

A lifted edge (a folded box's aggregate) draws while the view selected any of
the relationships it stands for, and its `×N` says how many of them the view
selected rather than how many the model holds, restored when the filter goes
(#584): `foldGraph` counts over the whole model, so without this a folding
`connected` view could read `×5` over a canvas drawing two. On the way, an edge
the view named stopped surviving the quick filter taking one of its ends,
which the function had always documented and not done.

See ADR 0164.

### The rule that decides what an edge says now travels with the editor (#576)

`yarramate/visual-app` exports `edgeLabelText` and its `EdgeLabelData` type,
plus `LAYOUT_MODES`, `DEFAULT_LAYOUT` and `LayoutMode`. Nothing is rewritten
and no behaviour changes: `edgeLabelText` was already the one place that
decides an edge's label (ADR 0147) and was already pure, it simply could not
be reached from the entry a consumer mounts.

A product publishing figures from a saved canvas had to restate the whole
chain to make a figure read like the canvas: the name the author gave the
edge, kind labels being off, a reading the endpoints decided, a subkind
spelled out from its own name, the reversed form, the table. The last of those
is the one that bites. The reversed form applies where the mode layers the
target above its source, and a consumer with no access to that predicate has
to test the mode names instead. Those two agree today and would part silently
the moment a mode is added, mislabelling every serving edge drawn.

`LAYOUT_MODES` ships alongside so a consumer can assert against the list
rather than hard-code it. The reading tables stay internal: a table cannot
carry the conditions that pick between them, so exporting one hands over the
ingredients and keeps the recipe.

Reported by an adopter maintaining exactly that mirror.

## 1.37.0

### A word the other name never says is a difference (#570)

The near-duplicate rule no longer reads a shared naming convention as
evidence that two subjects are one. Two changes, both in
`src/subject-identity.ts`, and no threshold moved:

- A type noun is stripped only from the **tail** of a label. The whole
  trailing run still goes, so `order-api-gateway` reduces to `[order]` and
  the motivating `order-gateway` / `orders-service` pair is untouched. A
  type word inside the name stays, because it is part of the name.
- Head tokens are paired one to one, and **two labels that each say a word
  the other never says are two subjects**, scoring zero however close the
  full strings look. Misspellings still correspond, so "component" reaches
  "componant"; the same words in any order still match; and one label that
  says everything the other says and more still fires, which is the shape a
  copy takes.

`visual-session-server-source` and `visual-session-store-source` scored a
flat 1.0 before this: both `server` and `store` are on the type-noun list,
so the one word telling the two files apart was deleted from both, and at
1.0 the pair cleared the strong threshold without any corroboration. Across
this repository's 383 live concepts the rule flagged 25 pairs, none of them
duplicates; it now flags 8, every one a label that contains another.

**`INTERROGATION_SEMANTICS_VERSION` moves to `2`** (ADR 0106): an unchanged
model can answer `near-duplicate` differently. Expect such questions to
close, never to open. Nothing else in the report changes and no schema
moves.

Worth recording for anyone reading #570: its headline of six wrong questions
on this repository's own record was an artifact of the harness that filed
it, which skipped the retired-subject filter the shipped path applies
(ADR 0064). All six named retired commands. The defect is real, and it is
the 25, not the 6.

See ADR 0163, amending ADR 0077.

## 1.36.0

### A free-text `ask` says what else was in the running (#569)

A free-text slice now carries `candidates`: every concept a query term
touched, ranked by how many distinct terms it contains, not only the five
that seeded the slice. `resolveSeeds` returns the same list and takes an
optional cap.

The term count finds the right subject and then buries it. Measured against
32 questions written for the Halcyon showcase by someone other than its
author, the subject the asker meant was inside the candidate list 87% of the
time and was the first seed only 43% of the time: retrieval was not the
weakness, ordering was. Deciding which of several term-matching concepts
actually answers a question is a judgment, and the engine does not make
judgments (ADR 0059), so it hands the ranked list over instead. A caller
that can judge reorders the candidates and asks again by id, which precise
addressing already does; a caller that cannot uses `seeds` exactly as
before. Nothing in the engine calls out, nothing is off by a flag, and the
document is additive.

### The table permits, practice narrows, and the engine says which (#571)

`connectableKinds` answers which relationship kinds the ArchiMate table
permits between two subjects, and between an application component and an
application function it answers with six. Across this repository's own model
and the ApertureX reference, 970 relationships over 72 core-kind pairs, the
author wrote `assignment` there 87 times out of 88, and for 34 of the pairs
the table let them choose among, they used exactly one kind.

`conventionalRelationshipKind(fromKind, toKind)` now answers the other half:
the kind practice expects, the named rule that decided it, and a sentence
saying why, or `null` where the language genuinely permits several readings,
which is the common answer (ADR 0162). It is read off ArchiMate's definitions
rather than fitted to any record, so it stays silent on one adopter's house
conventions; the records are a test, not a source. It never contradicts the
table and `check` never reads it: an unusual kind is a choice, not a finding.

In the editor, the connection panel leads with the expected kind and marks it
`usually`, and the properties form carries it for marking without reordering a
list someone is reading. Every kind the table permits is still offered in both.
Exported from the package root for agents choosing a kind.

## 1.35.0

### A responsibility edge carries the `connected` walk only when the view shows it (#563)

`relationships: connected` no longer takes the far end of a `responsible`,
`consulted` or `informed` edge (or an adopter's subkind of one) unless the
projection's `presentation.showResponsibility` is `true` (ADR 0161). The
canvas hides those edges while the flag is off (ADR 0159), so the walk stood
people in an application landscape with no line to anything; on the ApertureX
reference a 157-subject view read 161. Between two subjects the query chose
on their own merits the edge is selected as before under both modes, so
whole-workspace evaluations, the workbook round trip and the derived matrices
are unchanged. `ask` slices, brief exports and the design step walk them
regardless: prose speaks every relationship. The editor sends the flag with
each filter (`filter.query` gains an optional `showResponsibility`; an older
browser evaluates as off), the rail counts each view under its own flag, and
flipping the toggle re-asks the standing filter, so switching the edges on
brings in the people they lead to. Additive on the wire.

### The unmitigated gap and the five governance questions cover every risk and assumption not retired (#564)

`gaps.unmitigated` in the governance log counted only a risk whose status
was exactly `current`, so a risk nobody had given a status, which is every
freshly authored one, was never in it and `summary.unmitigated` read 0 over
a log where every risk was unmitigated. The five shipped governance
questions had the same blind spot: a catalogue selector's `statuses` matches
only a subject that has one, and each of them selected by status. The gap
and the questions now cover every risk and assumption that is not retired,
the planned and the unstatused included, which is what the interrogation
already applies when a question names no status; a planned risk is asked what
is in place, or planned, to reduce it. The Markdown gap line reads
"Unmitigated risks". Only ever wider: more subjects counted and asked, never
fewer.

## 1.34.0

### Governance: risk and assumption as kinds beside assessment, readings the endpoints decide, and a derived governance log (#560)

`yarramate/policy@0.3` ships beside 0.2 and extends it (ADR 0160), adding
`risk` and `assumption` as subkinds of `assessment`; `extends:
yarramate/policy@0.3` is the whole adoption and the chain rides in behind
it. A risk "threatens" the goal, requirement or constraint it influences,
a work package, deliverable, constraint or decision "mitigates" the risk it
influences, and an assumption "bears on" what it associates: readings the
endpoints decide, resolved through the lineages, spoken by the canvas label
and the brief alike, carried on a canvas edge as the optional `reading`.
`yarramate export governance <workspace> --out <dir>` writes `GOVERNANCE.md`
and `governance.json` (`yarramate/governance/v1`, registered in the Core
contract): one row per risk or assumption with owner, status, what it
threatens or bears on, what mitigates it, the latest `risk-reviewed` or
`assumption-confirmed` attestation, what it supersedes and the groupings
that aggregate it, plus `gaps` (unowned, unmitigated, unconfirmed,
unreviewed). `yarramate_export` takes `kind: governance`; `yarramate/tools`
exports `exportGovernance`, `buildGovernanceLog` and
`renderGovernanceMarkdown`. The shipped catalogue gains five questions,
`risk-threatens-nothing`, `risk-unmitigated`, `risk-unowned`,
`assumption-unconfirmed` and `assumption-bears-on-nothing`, dormant on any
workspace that has not adopted policy@0.3. Decision is the adopter's trial
kind under `courseOfAction` until the trial reports.

## 1.33.0

### Responsibility: three relationship kinds beside the owner claim, and a derived RACI matrix (#557)

`yarramate/policy@0.2` ships beside 0.1 and extends it (ADR 0159), adding
`responsible`, `consulted` and `informed`, each a subkind of `association`
from a person to the subject they answer for; Accountable stays the `owner`
claim. `extends: yarramate/policy@0.2` is the whole adoption, and the
compiler brings 0.1 in behind it. `yarramate export responsibility
<projection> <workspace> --out <dir>` writes `RESPONSIBILITY.md` and
`responsibility.json` (`yarramate/responsibility/v1`, registered in the
Core contract): rows from the projection, a column per person, letters with
the authored line behind each, `gaps` (no A, no R) and `idle` (no letter,
flagged `served`). A person named as `by` on an attestation is consulted on
it, derived with the topic and date and never counted toward a gap.
`yarramate_export` takes `kind: responsibility`, and `yarramate/tools`
exports `exportResponsibility`, `buildResponsibilityMatrix` and
`renderResponsibilityMarkdown`. The shipped catalogue gains
`responsible-missing` and `role-idle`, dormant on any workspace that has not
adopted `yarramate/policy@0.2`, as every question naming an optional
profile's kinds already is. On the canvas the edges read "is responsible for", "is
consulted on", "is informed of" and are hidden until a view's new
`showResponsibility` flag, or the toggle beside the badges, asks for them;
the subject's properties read the letters either way.

## 1.32.0

### White-labelling: one branding value for the editor, the tool list and the exports (#546)

`Branding` is one value a host sets once (ADR 0158): `productName`,
`shortName`, `logo`, `accent`, `docsUrl`, `vendorLine` and `toolPrefix`.
`mountEditor` and `mountEditorWith` take it: the command strip draws the
brand mark before the title, says "Checked <short name> model", and ends
with the vendor line; `accent` sets `--accent` on the shell, which the chrome's
emphasis reads and the notation never does. `yarramate/tools` gains
`toolCatalogueFor(branding)`, `loopFor`, `instructionsFor` and `toolVerbOf`;
`runTool` accepts a name of any prefix and names the tool in a refusal by
the name it was called by. `ToolWorkspace.branding` reaches the two exports
that carry a name: the workbook's cover sheet and the LikeC4 banner and
project name. `workbookFrom` and `buildWorkbookSheets` take `branding` as a
third argument. Absent, every surface reads exactly as before; the CLI
binaries and the `init` pointer are out of scope by decision.

## 1.31.0

### A host-built mount takes options, and a closing frame carries the host's sentence (#545)

`mountEditorWith(element, host, options)` is the second form of the
host-built mount (ADR 0157): every `MountOptions` field that is not the
local host's, `workerFactory` included, so a page that runs its engine on a
server lays out in a worker exactly as the store-backed mount does. The
positional form stands for its callers. The `closing` frame gains
`reason: 'host-ended'` and an optional `message`; the shell shows the host's
sentence in place of its fixed one, and `createSocketHost` treats a close
code in 4000 to 4999 as the server ending the session for good, delivering
`closing` with the close frame's reason text and retrying nothing. Every
other close code stays a drop that reconnects.

### The engine's verbs as path-free functions: `yarramate/tools`, `yarramate/host`, and a socket host with options (#543)

`yarramate/tools` is the engine's path-free entry (ADR 0156): `designStep`,
`askOrientation`, `askSlice`, `askRoster`, `askKinds`, `askNext`, `askOpen`,
`checkWorkspace`, `applyBatch`, `exportMarkdown`, `exportGraph`,
`exportBriefs`, `exportRtm`, `exportLikeC4` and `exportWorkbook`, each over a
`SourceStore` and a resolved workspace, importing no Node built-in, so a
hosted workspace runs them inside a Durable Object. `resolveWorkspaceFrom`
resolves a manifest over a store's file list with the same YM701/YM702/YM703
the filesystem loader reports. The CLI commands `design`, `ask`, `check`,
`export` and `apply` are thin over the same functions, and the stdio adapter
publishes one shared tool table (`TOOL_CATALOGUE`, `runTool`,
`STDIO_PROPERTIES`) and dispatches to it, so the CLI, `yarramate-mcp` and a
hosted server have one semantics by construction. The slice document gains
an additive `rendered` text; the CLI's `--json` output is unchanged.

`yarramate/host` ships `createLocalHost` and the `EditorHost` seam without
the editor bundle. `createSocketHost(options?)` takes its session route, its
socket route (a string, a URL, or a function of the sequence to resume from),
its retry delay and its reconnect window; with no argument it is what
`yarramate-visual` mounts, byte for byte.

The shipped question catalogue and the LikeC4 specification travel as
generated text modules (`pnpm generate:assets`, guarded like the validators),
and `sha256Hex` is a pure SHA-256 pinned to `node:crypto` by test, so a
workbook's provenance and a generated LikeC4 project's marker carry the same
digests from any entry.

## 1.30.1

### The connection dialog clears the toolbar, and the owner hint sits under its field (#540)

The connection dialog opened at the top of the canvas with its first line
under the toolbar band that every fit now respects; it opens below that row,
as the Add-subject panel does. The owner field's shape hint landed in the
form's label column and wrapped to a dozen short lines; it sits under the
field.

## 1.30.0

### The fitted map stays below the toolbar (#533)

Every fit the canvas performs, the first placement included, put the top row
of a view under the canvas toolbar, so the first thing a visitor saw of the
Halcyon landscape was its second row. The app now measures the controls'
lower edge and every fit keeps the graph below that band: the first paint of
a view shows every node, and since 1.29.0 the ringed next-question chip with
it.

### The Open questions footer names every catalogue (#530)

With a workspace catalogue composed onto the shipped one, the footer still
read "Catalogue core-enrichment@2.0". The overlay now carries the composed
set (`catalogues`) when composition happened, and the footer names them all.

### The owner field says what shape an owner has (#531)

The properties form took any text as an owner and the commit refused it with
YM201. The field now says the shape under it (an id, optionally qualified by
its document) and marks the draft while it does not match; the changeset
stays the authority.

### Rail rows and zoom buttons meet the 24 px target (#529)

The last half of #529: rail rows and the zoom cluster's buttons no longer
dip under the 24 px hit target.

### The mount says when the first model has landed (#532)

`onFirstModel` on the mount options is called once when the first model
frame has landed, after the opening view is applied, so a host acts on the
handle then instead of polling `select()`. ADR 0155.

## 1.29.0

### The editor shows the next question (#534)

The interview's first question, the one `design` serves, now shows inside
the editor. The overlay names it (`interrogation.next`, computed beside the
lists by the same walk, so every host agrees), the bottom panel gains a
Next question tab that is the default and whose strip line says the
question while the panel stays shut, the subject it is open for wears its
count chip ringed on the canvas, and the row carries a "next" tag in the
Open questions section. The tab offers the way there, the row's verb and
the assistant door; a viewer keeps only the way there. No mount option:
every host gets it by default. The bottom panel's default tab id moves
from `view-query` to `next-question`, and the strip's status line and
collapse control leave the tablist (the tablist half of #529). ADR 0154.

## 1.28.0

### reconcile speaks to a person behind `--text` (#526)

`yarramate reconcile` printed its report as JSON and nothing else, which is
the contract a harness parses and the wrong thing to put in front of a
person. `--text` says the same report in lines: the summary as labelled
rows, one line per finding with its message beneath, then the subjects
without evidence, the unclaimed artifacts and the notes, each only when it
holds something. The JSON stays the default, `--json` stays the accepted
no-op, and asking for both at once is refused. ADR 0153.

## 1.27.0

### A host can choose the view (#523)

`mountEditor` opens on the view its host names: `view: 'current-state'`
is applied once, when the first model lands, through the same navigation
the rail runs, and ignored when the model lists no such view. The handle
gains `showView(viewId)`, the twin of picking a view in the rail, which
answers `false` for an unlisted id and before the model arrives. A page
that deep-links into the editor passes what its URL says instead of
reaching for the rail's DOM. ADR 0152.

## 1.26.0

### The MCP server lands answers and derives deliverables (#514)

`yarramate-mcp` served four read tools, and `yarramate_design` told the agent
to land answers "through the CLI apply command, not through this server". A
command-line agent could, a desktop app cannot run a command, and the
filesystem-only launch of yarramate.dev names the desktop apps as supported
platforms. So the server now serves the whole loop: `yarramate_apply` takes
one `yarramate/operations/v1` document (YAML or JSON text, or an object) and
lands it as the same atomic batch the CLI lands, refused whole on any invalid
operation; `yarramate_export` returns markdown, the RTM, the graph and briefs
as text and writes xlsx and likec4 where `out` says. `workspace` is optional
on every tool: it falls back to the server's new `--workspace <path>` and
then to `.yarramate/workspace.yaml` under the working directory, and a
workspace named from elsewhere runs the CLI at that repository's root, as a
person would. Every tool description carries the loop in two sentences.
ADR 0149 amends ADR 0044's read-only clause.

### The Open questions section has room, and every question offers its verb (#515)

With four sections mounted, the right column gave the palette a third of its
height, an empty Changes tray a fixed fifth, and the Open questions body
3 px, so a question was there and read as missing. The questions now share
the slack with properties; a section with nothing open, a shut section and a
tray with nothing staged size to their content. Each question row also
carries its answer shape (`scope`, `materiality`, `resolution`, `trigger`)
and offers one verb derived from the trigger: connect, with the kinds the
question named first and the direction the question meant; add, with the
kind preselected; or open the properties. The connection tool learned
`direction` and `kinds` for it, so a question that asks what realizes a goal
drafts the edge that way round. Viewers and hosts without the gestures see
no verbs. ADR 0150.

### A question can be answered via the agent, who proposes and the reviewer commits (#515)

Every question row now has a second button. With an agent on the socket it
reads "Answer via agent": the question goes to the agent as a chat turn by
another door, the transcript shows the hand-over as the reviewer's line, and
the agent answers with a new `operations.propose` response whose operations
are staged into the changeset for the reviewer to commit. The agent never
writes (ADR 0084, 0088); it proposes. A mounted host may pass
`onDelegateQuestion` to route the question to its own assistant ("Answer via
assistant"); a host that passes nothing gets "Copy for my assistant", which
puts the question, why it matters, what closes it and the operations
skeleton the trigger implies on the clipboard. ADR 0151.

### The right-click menu lists a subject's open questions, each with its verb (#516)

Right-click a subject and a "Questions · n open" group sits between the
View and Model groups: one row per open question, first sentence only,
running the gesture its trigger implies; and one door at the foot that
hands the top question to the agent or the assistant, labelled the way the
pane labels it. The canvas menu carries the whole-model questions the same
way. Nothing shows at zero, and a viewer sees none of it. A labelled menu
group now renders as a named group.

## 1.25.2

### A subject added to an undescribed view can be committed again (#509)

Adding a subject to a view staged a rewrite of the view's document with
`description: ""`, because the editor reads an undeclared description back as
an empty string and the composition wrote it back as one. The schema's
`presentation.description` is non-empty text, so the staged document was
refused (YM201) and **Commit changes** went nowhere. Found by ApertureX on
1.25.1; the write dates from 1.0.0. Five of their six reference views declare
no description, so a consultant could not add a subject to any of them.
An empty title or description is now written as no field at all, wherever a
view is composed: the membership write, Save view, the query tab's Stage and
Duplicate. Clearing a description in Save view removes it rather than keeping
the declared one.

### Restoring a saved layout pins the leaves and lets the boxes follow (#507)

Restoring a saved layout positioned the boxes too. A box's centre is derived
from its members, and cytoscape answers a box being positioned by moving every
member by the difference between the derived centre and the asked one; the
sidecar's box entry was read off the canvas when the drag had already changed
the box's extent, so it differed from the centre the pinned members derive by
a few pixels, and pinning the box moved every member by exactly that, off
their saved places and out of their routes. Found by ApertureX on 1.25.1: on
the reference API tiers, 11 members sat 7.8 px off and 28 routes beyond the
dragged subject's own were dropped. The pin now places leaves only, and a box
sits where its members put it. A folded box is a plain node by then and is
pinned like one.

## 1.25.1

### The mounted host reads the layout sidecar back, and a commit forgets neither folds nor routes (#503)

A drag on a host that mounts the editor wrote `.yarramate/visual-layout/<id>.yaml`
faithfully and never read it again: the local host started every session with
no layouts and only the session server read the sidecar directory, so on the
next visit the dragged subject was back at ELK's place and every edge routed
afresh. Found by ApertureX on 1.25.0; the line is the same at 1.23.2. Both
hosts now read the sidecars through one reader, the local host asking its
store for whatever it lists under the directory and for every view's own
sidecar path by name, so a store that cannot enumerate still restores. The
sidecar validator is precompiled with the others, since the browser-side host
runs under policies that forbid Ajv's code generation.

Found on the way: both hosts rebuilt the model after a commit with the
positions carried and the fold state and routes forgotten, so a commit in a
routed view sent every edge back to the stylesheet. Both are carried now.

## 1.25.0

### The served page lays out in a Web Worker (#490)

A routed layout of a large view takes most of a second, and on the calling
thread that was a frozen page: 805 ms for `served-by` on the 157-subject
reference Landscape, 1181 ms for `bands`, and 4.3 s on this repository's
366-subject "All subjects" view. The page `yarramate-visual` serves now runs
ELK in a Web Worker, and that same 366-subject layout leaves the page's
longest main-thread task at 95 ms (measured in Chrome, the two builds side by
side): vite emits the worker as one more flat asset the
session server already serves, the page's policy admits it as a same-origin
worker, and the engine ships once, in the worker, rather than also in the
chunk the page loads first. The library bundle a host mounts cannot promise
what its host's policy admits, so it keeps the engine on the calling thread;
a host that can serve `elkjs/lib/elk-worker.min.js` from its own origin passes
`workerFactory: () => new Worker(thatUrl)` to `mountEditor` and gets the same.
The bundled engine is loaded the first time a layout asks for it, so the
served page never fetches it. ADR 0147 amended.

### A saved layout keeps its routes, and the fold state the browser sends

Dragging one subject on a routed canvas saved every subject's position, and
on the next visit the pin put every subject at its saved place, so no edge's
ends sat where ELK had just put them and every route fell back to the
stylesheet's straight line: one drag undid the routed layout for good. Seen
on the reference model. The layout sidecar now carries `routes` beside the
positions they were computed for, and a route is drawn again wherever both
ends still sit at their saved place; only the moved subject's edges, and its
box's, stay straight. A `layered` save writes the bytes it always did.

The same save now actually carries the fold state. The sidecar could hold
`folded` and `unfolded` since #473 and both hosts wrote them, but the browser
never sent them and the event schema would have refused them if it had. The
schema names the sidecar's own definitions for folds and routes, so what the
browser may send and what the file may hold are one shape.

### The canvas has five dresses, and the reviewer picks

A **Style** select joins Layout and Direction on the canvas: `current` (what
shipped), `drafting`, `ink`, `tinted` and `dark`, all over the same notation,
so a dress changes colour, weight, face and radius and never what a shape
means. The pick is the reviewer's own: remembered by the browser, never
written into a view, untouched by a view switch. The notation's glyphs take a
stroke colour so the dark ground gets light glyphs. ADR 0148.

### Two residues of the routed modes, measured away

Two labelled edges running side by side could still lay their readings over
each other: the lanes between parallel edges go from 30 to 60px in the routed
modes, which measured 0 labels on another label on the reference Landscape
(from 3) for 5% more width; label spacing and placing labels beside the edge
were tried and moved nothing. And a container's title, which sits in the band
above its members, is grounded the way edge labels are, so a route entering
the box from above no longer cuts through the letters.

### Every orthogonal edge turns a square corner

Layered drew its taxi bends with a 25px radius and the routed modes drew
square corners; the difference was noticed on the reference model. Rounding
the routed corners was tried first and withdrawn: at a container's border a
rounded bend reads as the edge swerving into or out of the box. Layered now
draws plain `taxi`, the routed modes plain `segments`, and neither asks for a
radius.

### Save view keeps what the view already declares (#493)

Overwriting a view through **Save view** rebuilt its presentation block from
the form's own fields and dropped every other one: `nesting`, `fold` and
`notation`. Found by ApertureX on 1.24.0, where a saved API tiers view lost
`nesting: [composition, assignment]` and went from 69 subjects and 72 edges to
65 and 105, because nothing contained the members any more. The defect
predates 1.24.0; 1.24.0 made it bite, since Save is now the way to keep a
layout pick. The overwritten view's declaration is now carried underneath
what the form owns; a brand new view still carries nothing.

## 1.24.0

### Four ways to lay a view out, and the reviewer picks (#489)

Edges were drawn through boxes. The `cytoscape-elk` extension handed ELK only
node ids and edge endpoints, applied node positions only, and threw away the
routes and label positions ELK computed; cytoscape's `round-taxi` then drew a
straight line from source to target through whatever sat between them.
Measured on the ApertureX reference Landscape: 127 of 206 drawn edges cut
through a box that was not one of their endpoints. And a top-down layered
layout put the source above the target for every kind, so API tiers drew the
system API above the experience API and said `serving` where a reader expects
"served by".

The canvas now talks to elkjs directly and `presentation.layout` admits four
modes, a ladder where each keeps everything below it: `layered` (what shipped),
`routed` (ELK routes every edge around the nodes and reserves room for each
label), `served-by` (routed, and serving, realization and specialization
layered upward so the served element sits above what serves it; arrowheads
unchanged) and `bands` (served-by, and every element pinned to its ArchiMate
layer's band). Two selects on the canvas, **Layout** and **Direction**, let a
reviewer pick; a view switch restates the view's declaration; **Save view**
writes what is in force. The routed modes measure zero edges through boxes on
every view tried, crossings roughly halved. ADR 0147.

**Which way this cuts.** Readers: every existing projection stays valid.
Constructors: nothing required was added. Rendering: **a view that declares no
`layout` now draws `served-by`**, routed edges and all; declare
`layout: layered` to keep the old picture. A host on an older yarramate
refuses a projection saved with one of the new values, since its schema does
not know them. `cytoscape-elk` is no longer a dependency.

### An unnamed relationship says its reading, and the words can be turned off (#489)

An edge used to be labelled with its kind id, `serving`. It now says the same
thing the brief says, "serves", from one shared table; where the layout draws
the served element above, it reads from that end, "served by", "realized by",
"specialized by". An extension kind is spelled out from its own name. New
`presentation.showKindLabels` (default on) turns the words off for unnamed
relationships, since the line style and arrowhead already say the kind; a
named relationship keeps its name either way. The checkbox sits with the
badge toggles.

### An edge from a box to one of its own members is hidden on purpose (#489)

cytoscape files a parent-to-member edge as a compound loop and computes no
geometry for it, so 36 of the Landscape's 242 relationships had been vanishing
without anyone deciding so, while ADR 0139 said they stayed on the canvas.
They are now withheld from the layout and hidden deliberately; the
relationship stays in the model and the fact panel. ADR 0139 is superseded in
that respect.

### A route belongs to the placement ELK made (#489)

An edge keeps its route only while both ends sit exactly where ELK put them. A
saved position or a drag hands that node's edges back to the stylesheet's
straight line; a fold translates the whole graph and routes survive it.
Layout is awaited (it always resolved asynchronously; the fold anchor from
ADR 0143 read its position before ELK had run and never fired - it works
now), overlapping runs resolve last-request-wins, and every layout, the first
included, is scoped to what the filter leaves visible. A saved direction is
written on every save now that the direction has a control, so a re-saved
view that declared none exports to LikeC4 as `TopBottom` where it used to
fall to the exporter's `LeftRight` default.

## 1.23.2

### A kind states its display name beside its id (#473)

`VisualKindOption.name` shipped in 1.23.0 carrying the display name a profile
authored, and **nothing read it**. Not one consumer anywhere in the app: it was
added to the wire, typechecked, tested, and never connected to a renderer. A
pack that authored `Mule API interface` saw it nowhere, and the properties
panel offered a bare `mule-api` to a consultant who has no way to know what
that means.

Both selects and both fact rows in the properties panel now read
`Mule API interface (mule-api)`: the name a reader needs, then the id the
document will actually carry. A kind whose profile authored no name - every
core kind - is unchanged, and a name identical to its own id does not repeat.

The VALUE a select carries is untouched and stays the bare label, because that
is what a staged operation writes and `apply` refuses anything else as an
unknown kind (YM401). Pinned by its own test; the mutation that makes the value
the display text fails it.

Found by the ApertureX session, reading a mounted host rather than believing
this session's claim about where the name reached.

### Rulings as rows is withdrawn for good (#473)

`presentation.showConstraints` shipped inert in 1.22.0, was withdrawn in 1.22.1,
and has now been rebuilt, looked at, and dropped. It is not returning, and ADR
0145 records why rather than only that.

The rebuild worked: rows as element state applied in place, surviving every
rebuild, 23 boxes stating their rulings on the reference with all 82 ruling
boxes and their edges gone from the canvas. Then someone looked at one. A box
that states fourteen rulings is no longer a name, it is a paragraph, and a
diagram of paragraphs is not a diagram. The 82 boxes were noise; fourteen lines
of prose inside the thing you were trying to read is noise you cannot skip.

Nothing changes for anyone. The field never survived 1.22.1, so no view can
declare it and no released version drew a row. A folded box shows its name and
a chip counting what went inside, which is what the fold was for; **which**
rulings govern a subject is answered by the Slots section of the properties
panel, where the list can scroll and each ruling can be clicked through.

## 1.23.1

### A staged slot binding shows on the row where it was made

Picking a subject for an empty slot staged the operation correctly and then the
row snapped straight back to "to decide", with the only evidence of the pick a
count in another section. A consultant filled a slot and watched the editor
forget.

The properties form already overlays staged edits onto the fields it shows,
which is why a staged name is visible and re-editable. The Slots section is the
same question asked about `parts`, and was not doing it. It reads the pending
changeset now: a staged binding shows as the bound subject marked `staged`, the
picker gives way to it, and the heading counts it, so the section cannot
disagree with its own rows. Read in tray order the way `apply` replays a batch,
so a slot picked twice shows the last choice.

Found by the ApertureX session looking at published 1.23.0.

## 1.23.0

### A pattern's resolved shape is a public type (PR #482)

The pattern document has had a JSON schema since ADR 0123 and never a public
TypeScript type, so a host that wanted to offer patterns had to re-read the YAML
or guess. `ResolvedProfileContext.patterns` now carries each pattern RESOLVED:
slot kinds qualified, `required` and `kindMatching` stated rather than
defaulted, wiring and ports flattened out of the maps that hold them.
`PatternShape`, `PatternSlotShape`, `PatternWireShape` and `PatternPortShape`
are exported.

Slots come as an ordered array rather than a map, because the order a pattern
declares them is the order a form should ask for them and a consumer must not
have to trust a map's iteration order for that.

Optional on the context, so a required addition does not break anything that
constructs one: read it as `?? []`. It is an empty array for a workspace with no
patterns and absent when nobody looked, which are different claims.

### A browser can offer the patterns a workspace declares

`VisualRenderedModel.vocabulary.patterns` carries each pattern with everything a
form needs to ask for its parts: the kind, the document that declared it, and
each slot with whether it is required, how it is WIRED to the instance, and the
kind labels it ADMITS.

`admits` is resolved here rather than in the browser because it needs the
lineage map the frame does not carry: a slot declaring `kindMatching:
descendants` accepts a family, and a picker built from the declared kind alone
would refuse subjects the compiler accepts.

`VisualKindOption` gains `pattern`, naming the pattern a kind IS, and `name`,
the display name its profile authored. `label` stays the local id, because that
is what a drag payload and an operation carry and the two must not drift.

Absent rather than empty where a workspace declares no patterns, so a palette
can tell "this workspace has none" from "nobody looked".

### The pattern is the unit on the palette

A band per pattern document sits above the layer bands, one row per pattern:
the stacked mark a folded node wears, the display name its profile authored,
and how many slots it has and how many are required. The row drags the same
kind label every other row does, so a drop handler needs no second grammar.

**A ruling a slot admits moves into a collapsed row under its own layer**,
labelled `<layer> · n kinds bound through a slot`. On the ApertureX reference
that is 46 kinds folded out of the motivation band, which opened with
`availability-constraint`, `coverage-target`, `idempotency-constraint` before
anything a reader was looking for. They are still reachable, one click away:
they are authored by filling a slot rather than by dragging, but a ruling
nothing binds stays an ordinary row, because filling a slot is not a way to
author it.

The rule is constraint LINEAGE and slot admission together, never "appears as
a slot kind". `dataObject` is a slot kind on that reference and is a
first-class thing to draw.

### Dropping a pattern opens a form for its parts

Picking a pattern from the palette opens an instance form instead of the
subject form: they ask different questions, and a pattern drafted as a bare
subject would mint an instance with every slot empty.

The form asks for the slots the pattern declares, in the order it declared
them. Each slot offers the existing subjects its `admits` allows, plus **New…**
to mint a child there and then. A required slot blocks staging; a context slot
is labelled, because it is the one row whose subject will not fold inside the
box. The wires the compiler will mint are previewed read-only.

It stages **one changeset**: the minted children first, then the instance whose
`parts` names them. Every minted id is reserved as it is proposed, so two slots
filled with the same name do not slug to the same id and have the second
silently replace the first.

### An empty slot can be filled from the properties column

The Slots section phase 1 made read-only now offers a picker on every slot
nothing is bound into, narrowed to the kinds that slot admits, with **New…** to
mint a subject there and then. This is where a `missing-part` question gets
answered on the canvas rather than in a file.

Staging merges BY SLOT: the operation names only the slot being filled and
leaves every other alone, so answering one question cannot unbind another.
Retraction is unchanged and remains the coarse `remove: ['parts']`, because
filling a slot and clearing them all are different gestures.

A bound slot keeps its read-only row, a viewer sees no pickers at all, and a
slot whose pattern admits nothing this workspace holds says so rather than
offering an empty list.

### The standalone editor accepts the filter its own browser sends

**A defect shipped in 1.21.0 and live through 1.22.1.** `nesting` was added to
the `filter.query` payload so an instance closure resolves against the nesting
the canvas is drawing with. The TypeScript contract gained it; the WIRE SCHEMA
did not, and `filterQueryPayload` is `additionalProperties: false`. So the
session server refused every filter the browser sent with **YMVS109 Property
"nesting" is not allowed**, and the editor showed "The workspace did not
compile. The diagram still shows the model that did."

The effect was that opening a view drew the whole model. On the reference,
selecting a 65-subject view left all 277 subjects on the canvas.

It survived three releases and two browser passes because the ApertureX harness
mounts the library and never goes through this validation. That host is a
different path, and a pass on one says nothing about the other. It was found in
the first minute of opening the standalone editor, which is the only place this
path runs.

`test/visual-filter-payload.test.ts` now parses what the browser actually
composes through `parseVisualBrowserInput`, the call the session server makes.
Taking the field back out of the schema turns three of its cases red.

## 1.22.1

### Rulings as rows is withdrawn

`presentation.showConstraints` shipped in 1.22.0 and never drew a row, on any
path. It is **removed** rather than fixed under pressure: the schema field, the
projection field, the view-query checkbox and the canvas support are all gone,
and a query that names it is refused by the schema again.

The derivation was never the problem. What was wrong is that rows were built by
REBUILDING the element set, and a rebuild drops everything the canvas had
applied to it: the 82 hidden rulings stayed on screen, the fold and the focus
filter were lost, a fold afterwards wiped the rows, and on an open container the
rows drew at the compound's label position two or three lines deep over the
edges around them. Found by the ApertureX session in a browser, first on the
published 1.22.0 bytes and then again on the first fix.

It returns as element STATE applied in place, the way a fold is, with the box
widening to its longest row. ADR 0145 carries the design and the reason each
part of the first attempt failed. **Nothing that authored `showConstraints`
exists**: no release of it was adopted.

### A change of nesting redraws the containment

Switching to a view that declares a different nesting vocabulary drew the
PREVIOUS view's containment. No effect depended on `nesting`, so the canvas
re-rendered and rebuilt nothing. **True since per-view nesting shipped**, and
unreported until it came out of the row work.

Measured on the ApertureX reference after the fix: `[composition]` nests 70
subjects in 57 containers, `[composition, assignment]` nests 120 in 61, and
switching back returns to 70.

The element effect now depends on every input it passes to the builder.
`folded` stays deliberately absent, because a fold rebuilds through its own
effect with the reader's eye anchored on the box they clicked.
`test/graph-canvas-effect-deps.test.ts` reads the source and refuses an input to
`graphToElements` the effect does not depend on, in both directions. This is the
third time in the fold programme that a feature passed its own tests and did
nothing in the product, so the check is derived from the mechanism rather than
from the instance.

## 1.22.0

### A member held only inside one box now folds into it

**A behaviour change to the fold**, and the first in the programme that alters
how an existing model draws.

1.20.0 kept every shared subject outside a folded box, on the reasoning that two
owners force a single-parent tree to pick one. That holds only where the owners
sit in DIFFERENT boxes. Where both already sit under one there is nothing to
pick, and the rule was costing real structure: on the ApertureX reference, 14 of
the Landscape's 30 data objects sat outside the single application whose own
parts were binding them (#473, ADR 0145).

A member's holders are now every instance whose slots name it. One holder puts
it in that holder, unchanged. Several put it in their lowest common ancestor,
counting each holder as an ancestor of itself, so one holder inside another
gives the outer holder. Holders with no common ancestor still leave the member
outside. At least one binding must be `owned` or `unwired`, rulings still never
fold, and a view's own nesting still wins.

Measured on that reference, everything folded: the Landscape goes from **73
boxes to 58** and 153 edges to 120; the whole model from 173 visible boxes to
158, and 172 top-level to 157. Fifteen members newly fold, several onto a call
or an interface rather than the application, because that is where their holders
diverge. Swept this repository's own model: **22 views, zero changes.**

One case improves as a side effect. A member that already contained its holder
used to be placed anyway, closing a loop the cycle guard then broke by unnesting
BOTH nodes, so the holder lost authored nesting it was entitled to. The
placement is refused now, so no loop forms and the holder keeps its parent.

### A bound ruling can draw as a row instead of a box

New `presentation.showConstraints` on a view, off by default, in the family of
`showLifecycle` / `showEvidence` / `showOwnership`. With it on, a constraint
filling an unwired slot of a visible instance is hidden as a node and drawn as a
line in that instance's label block; its edges are hidden with it. A ruling
several instances bind draws in each, marked shared. A constraint nothing binds
stays a box, because it has no box to sit in.

The row reads `slot: name · ruler`, and the ruler is the measured part: on the
reference all 82 rulings have their authored edge from a role or stakeholder
rather than from the holder, which reaches the ruling only through the slot.
Hide the box without naming the ruler and a role whose every edge ran to a
ruling becomes a box with no edges at all. The ruler is derived from the graph
as whoever points at the ruling from outside its own holders, not from a list of
layers, so it does not go stale on a model that is shaped differently.

Presentation only: the model, the query and the selected set are identical
either way, and turning it off restores the boxes. Rulings hidden this way are
hidden and not removed, so the toggle costs no rebuild.

## 1.21.0

### A view can name an instance and get what it holds

1.20.0 made a pattern instance DRAW as one box. It changed nothing about what a
view holds, so the view built around one instance still hand-listed its members,
and that list was wrong the next time somebody bound a slot. Nothing said so;
the view drew one box short, which reads as a model that lost a subject rather
than a query that stopped keeping up (#473).

A query may now name instances:

```yaml
query:
  instances: [checkin-xapi]
```

The facet selects each named instance together with everything the fold tree
would draw inside it, transitively, read through the view's own
`presentation.nesting`. It is the same closure the canvas collapses, from the
same module over the same inputs, because two implementations of "what is
inside this instance" would be two answers to one question.

**One documented rule moves, and it moves in the open.** Every other query facet
narrows, and `docs/PROJECTIONS.md` has always said fields combine with AND.
`instances` adds. So `subjects` and `instances` are now one identity facet
spelled two ways whose values combine with OR, and every other field ANDs over
that union. A view naming a closure PLUS three boundary neighbours is the case
this exists for, and intersecting the two lists would have given the empty set.

The closure joins the INITIAL selection rather than arriving by expansion, which
is what keeps its internal edges. Under `relationships: connected` the evaluator
keeps a relationship only when an endpoint was initially selected, so edges
between two expansion-added neighbours are dropped: 71 of them on the reference
Landscape. An instance view now keeps every edge among its members, which is
what the canvas already drew.

`check` splits the refusal, because there are two ways to get it wrong and they
send an author to different places. **YM921** is a name the model does not hold,
a typo, suggesting the nearest subject. **YM922** is a name it does hold that is
not a pattern instance, pointing at `subjects` instead. Instance-hood reads the
compile's bound memberships AND its vacancies, so an instance whose slots are
all still empty is an instance rather than a stranger. **YM923** refuses to
answer at all when the caller never said which subjects are instances, because
the facet would otherwise degrade to each instance alone: a smaller view that
reads exactly like a correct one.

The canvas menu gains **Focus on this instance** on a node the model knows as an
instance, beside "Focus on this". Two readings of "near": one hop of
relationships, or what the pattern says this holds. It composes an ephemeral
query and the server resolves it, staging nothing. The item is gated on
instance-hood rather than containment, because a plain component with a
composition contains something and has no parts to focus on.

The closure reads the view's nesting everywhere, including the paths that build
an ad-hoc projection from a bare query. Those have no `presentation`, so they
fell back to the default and the rail counted **2** subjects where the canvas
drew **15**. Each view's own nesting now reaches its subject count, and
`filter.query` carries an optional `nesting` the browser sends from what the
canvas is drawing with.

`instanceClosureOf` is exported for a host that never renders and still has to
say what a view naming an instance holds. See ADR 0144.

## 1.20.0

### A pattern instance can draw as one box

A pattern instance drew as a scatter of member boxes. On a real reference model
— 277 subjects, 431 relationships — nothing collapsed, so eight applications put
102 of their members on the canvas as peers of everything else, and the
structure the pattern already knows was invisible at the grain a reader wants
(#473).

**Folding** makes an instance one node carrying its members inside it, with the
edges into and out of them lifted onto the box, merged per kind and ordered pair
and labelled `kind ×n`. On that reference it takes 277 top-level boxes to
**172**, and its Landscape view from 157 subjects to **73**.

What a box contains is the view's nesting plus the instance's pattern slots — a
member bound in exactly one instance whose slot wiring is `owned` or `unwired`,
never `context`. A context slot names what an instance USES rather than what it
holds, and folding those would swallow half the landscape into whichever box
referenced it. Rulings never fold as nodes: a policy is not machinery, and one
is routinely shared.

New and optional, so nothing that reads today breaks:

- `presentation.fold: 'instances' | 'none'` on a view, defaulting to `none`
- `folded` / `unfolded` on the layout sidecar, written with the positions in one
  document — still `visual-layout/v1`, because the addition is optional and a v2
  would make every reader branch for a field it can simply not find
- `PatternMembership.wiring: 'owned' | 'context' | 'unwired'`, read from the
  pattern so it holds whether or not the slot is bound
- `foldTree` / `foldGraph` on `yarramate/adapter/visual-graph`, for a host that
  never renders but still has to say what is inside a box

The properties column gains a read-only **Slots** section listing what an
instance holds by slot, with context slots marked — they are the one bound kind
that does not fold inside the box — shared parts counted, and vacancies as "to
decide", or "to decide — required" where the model does not stand up without
one. The rail marks a folded row with a chevron and the count it swallowed,
because the rail is where a reader looks when the canvas has hidden something.

**One behaviour change beyond folding.** Assignment nesting now reads CORE
kinds, and a service IS nested when the source is an interface, because exposure
is the opposite relation to implementation. The rule this replaces tested the
profile kind's LABEL, so a profile that named a service `mule-api-operation`
nested while a plain `applicationService` beside it did not — one relation drawn
two ways depending on what somebody called it. Measured over this repository's
own model before adopting: 362 subjects, 47 assignment edges, **zero** verdict
changes across all 22 authored views. See ADR 0143.

## 1.19.1

### A profile's kinds no longer have to be declared parent-first

A profile's concept kinds resolved in **declaration order**, so a kind whose
parent was declared below it was refused with `YM407 ... is not available` — the
same message a genuinely missing kind gets. The author went looking for a typo
or a missing declaration while the file in front of them already declared the
parent three lines down. Nothing in the code, the schema or the docs said order
was meant to matter (#470, raised by the ApertureX adopter session while
building a profile-adopt step that appends a new parent and re-parents two
shipped kinds onto it — the obvious shape for an append-only writer, and it was
refused).

Resolution now runs in rounds until one adds nothing, so order carries no
meaning. **Strictly additive**: every profile that compiles today still
compiles, and resolves on the first round, because parent-first was the only
order that ever worked.

One case becomes newly reachable and now says what it is. A parent cycle could
not be expressed before — whichever kind came first was refused as a forward
reference — and under rounds both halves survive unresolved. `YM407` names it as
a cycle rather than claiming the parent is not available, which would be
actively wrong: the parent is right there, it just cannot ever have a lineage.

## 1.19.0

### An agent can bind a pattern part

`conceptFields` in the operations schema was closed and `parts` was not in it,
so `update-concept` carrying `parts: { interface: patron-api }` was refused with
`YM201 Property "parts" is not allowed`. **An agent could not instantiate a
pattern over `apply` at all**: the whole pattern mechanism (ADR 0123) was
reachable only from raw YAML, which is the one surface agents do not drive
(#448, raised by the ApertureX adopter session).

`parts` is now a concept field on `add-concept` and `update-concept`. It is the
first map-valued field, so it is a third category beside the scalars and the
lists rather than a schema line, and it follows ADR 0062's convention from that
third direction: **it merges by slot.** A slot the operation names is rebound, a
slot it does not name is untouched. Replace-whole-map would silently unbind
slots the operation never mentioned, which is exactly the shrinking that rule
forbids.

Retraction is coarse. `remove: ["parts"]` unbinds the whole mapping, and there
is deliberately no `remove: ["parts.service"]`: that would make `parts` both the
first map-valued field and the first field with its own retraction grammar, and
a second idiom for one field reads fine to whoever wrote it and traps everyone
else.

One interaction worth knowing, because it is surprising in the right direction:
a full retraction leaves a concept with no `parts` key, which is not a pattern
instance, so `YM416` does not fire for a required slot and the compile stays
green. The requirement is not lost. As a greenfield instance it now reports a
vacancy per slot with `required: true` on the retracted one, so the obligation
moves from the compile gate to the interview (ADR 0140).

### A pattern slot can admit a family of variant subkinds

A slot matched its bound subject's kind exactly, so it could not stand for a
family. The motivating shape is a decisional dependency: a `secrets` slot
admitting `bundled` or `vault`, each variant carrying its own pattern, so
choosing the variant is what opens the next set of questions (#449, raised by
the ApertureX adopter session).

`kindMatching: 'exact' | 'descendants'` on a part, defaulting to `exact`:

```yaml
parts:
  secrets:
    kind: "acme/platform@1.0#secret-store"
    kindMatching: descendants
```

`descendants` holds when the bound subject's kind lineage includes the slot
kind. The default is unchanged, so no shipped pattern means anything different,
and the word means the same here as on catalogue selectors and on
`missing-relationship` rather than introducing a second vocabulary. Sharing an
ancestor is not descent: a sibling kind under the same core parent is still
refused with `YM417`, whose message now says what the slot actually accepts.

One clarification on the safety argument, since the issue stated it as a check
and it is really a property: a descendant resolves to the same CORE kind as the
slot kind (`permittedBetween` reads `lineage[0]`), so the relationship table
returns the same verdict for both. Widening what a slot admits therefore cannot
widen what the minted wiring may legally say — by construction, not by a check
that could fail.

### A report says which inputs it was given

`asked: false` says "this question was never asked" for a selector that matched
no subject. The same fault existed one level down, for **inputs**: a condition
that reads an optional `evaluateCatalogue` parameter it was not given stays
quiet — correct, since the caller did not look — but a quiet condition was
byte-identical to a satisfied one, `open: false, asked: true`. A host summing
closed questions therefore read **"nothing was supplied" as "nothing is
missing"**, and for an absence question like `missing-part` the silent direction
is "the interview is satisfied". The reporting adopter attributes three shipped
bugs to this class (#450).

Every report now carries a required `inputs` map:

```json
"inputs": {
  "profileContext": true, "evidence": false,
  "patternMemberships": true, "patternVacancies": false
}
```

Required rather than optional, on ADR 0110's reasoning for `trigger`: the fact
exists for every report, so an optional field would force every consumer to
write an absent-case branch for a case that cannot occur. It is a separate field
rather than a third `asked` value, because `asked` is published and because "no
subject matched" and "no data was supplied" are different facts.

**`conditionInput` is published beside `conditionScope`**, from the barrel and
from `yarramate/interrogation`, so a host can join a question's echoed `trigger`
to the map and answer the question it actually has: which of the questions in
front of me could not be evaluated? The rendered report names a withheld input
only when a question in that catalogue actually reads it.

Neither the key set nor the condition mapping is hand-written: both are `Record`s
over closed unions, so a new condition does not compile until it declares which
input it needs, and a new input does not compile until the report reports it.

**Compatibility:** the report schema is `additionalProperties: false`, so output
from this version fails validation against a pinned pre-change copy — the same
cost ADR 0110 took for `trigger`. A validator that resolves the schema from the
package rather than from a vendored copy passes on the same bump that ships
this. `INTERROGATION_SEMANTICS_VERSION` does not move. See ADR 0142.

### `ask --open --json` emitted a report its own schema rejected

Found while building the above. `yarramate-ask-result.schema.json` restates the
report's shape with `additionalProperties: false`, and that restatement never
gained `catalogues` when composition shipped (#345). So **a workspace with two
catalogues produced an `ask --open --json` payload that failed the published
ask-result schema.** Invisible until now because every fixture used one
catalogue.

Both `catalogues` and the new `inputs` are added, and a test now asserts the
restatement carries every field the report schema declares, so the next field
cannot repeat it.

### `CataloguePatternVacancy` reaches the runtime-pure subpath

`yarramate/interrogation` exists so a host that may not import Node builtins —
a Durable Object, a Worker — can reach the engine. #447 exported
`CataloguePatternVacancy` from the barrel and **not** from that subpath, so the
one consumer the subpath exists for had to derive the row type as
`NonNullable<Parameters<typeof evaluateCatalogue>[6]>[number]` (reported by the
ApertureX adopter session against 1.18.0).

The export-purity tests could not have caught it and no addition to them could:
they assert runtime exports, and types are erased before any of it runs. So the
check now reads the source and asserts a rule rather than a list — every type
the barrel re-exports from `interrogate-command` must reach the subpath too, so
a type added to one and forgotten on the other fails here rather than in an
adopter's editor.

## 1.18.0

### A pattern can become a questionnaire

A pattern declares the shape a kind promises, and an instance that has not
bound its parts is a model with known questions to ask. There was no way to ask
them: `patternMemberships` carries a row per **bound** slot, a vacancy has no
`member`, and so no condition over the engine's inputs could fire. A required
part left unbound was `YM416` at compile, enforced and never elicited; an
optional one produced no question anywhere (#447, raised by the ApertureX
adopter session).

A successful compilation now carries **`patternVacancies`** beside
`patternMemberships` — `{instance, pattern, slot, slotKind, required}`, one row
per part nothing is bound into — and a new trigger condition
**`missing-part`** reads it. It is the mirror of `fills-pattern-slot`
throughout: bare it means "some part of this instance's pattern is unbound",
`patternKinds` and `slots` narrow it, and an absent input stays quiet rather
than reading as "nothing missing". The subject is the INSTANCE, because the
absent member has no id to be a subject with; a catalogue wanting a question
per part writes one per part with `slots: [service]`, which it wants anyway
because each part deserves its own text and materiality.

**An instance that declares no `parts` at all is asked about every part**,
including required ones. Such a concept is not a pattern instance — nothing is
collected, nothing is expanded, and `YM416` never fires — so it compiles clean
with the whole template blank. That is the greenfield case ADR 0123 left open,
it is where adoption actually starts, and it is the instance with the most to
ask. Deriving vacancies only from collected instances would have reported `[]`
for it, and `[]` means *fully bound*. Nothing that compiles today stops
compiling: the greenfield instances are collected separately, precisely so they
do not start firing `YM416`.

The row carries `required` for the same reason. On an instance that declares
`parts`, a required part left unbound is `YM416` and produces no result to
read; on a greenfield instance it is a vacancy you can see, and "you have not
decided this yet" and "this model does not stand up without it" are different
questions to put to a person.

`INTERROGATION_SEMANTICS_VERSION` does not move: a new condition cannot change
what an existing question answers, confirmed against the fingerprint rather
than asserted. Consumers of `evaluateCatalogue` pass vacancies as a seventh
optional parameter, and a caller that passes none gets a condition that never
holds. Consumers doing exact equality on a `CompilationResult` will see the new
field; readers using `?? []` are unaffected. See ADR 0140.

### One relationship, one claim, when two pattern wires name it

Two wires could name the same triple, and both minted, so one relationship
became two relationship claims in the graph. Any consumer counting or diffing
relationships saw one edge twice: `check` totals, `export graph`, the workbook,
a canvas drawing two edges between one pair. Both claims carried
`origin: 'declared'`, so nothing downstream could tell them apart (#460,
observed by the ApertureX adopter session against 1.16.0 and 1.17.0).

The wiring loop asked whether an **authored** relationship already said it, and
whether the derived id was already a declared subject, but never whether a
**previously minted wire** had said it. An authored edge satisfies both wires,
which is why a workspace that writes the relationship down never met this and
one that left it to expansion did.

Now one claim per triple, with **ownership** deciding which id survives: an edge
with an owner carries its owner's wiring id, and an edge with only guests
carries the id of its triple. A wire whose `from` is `self` owns the edge
because the edge leaves that instance; a wire whose `from` is a slot is a guest
naming somebody else's edge, and defers.

**No id changes for a workspace that compiles today.** Every existing edge
either has an owner or is a group of one, and a group of one is not a collision:
a wire between two slots of one pattern keeps its ADR 0123 id untouched. The
triple-derived id appears only where two or more guests name one triple and the
owner's wire is absent, which happens when the owning instance is greenfield and
an unbound slot wires nothing. See ADR 0141.

## 1.17.0

### A host can refresh the canvas without discarding staged work

`mountEditor` gave a host no way to show new model content except `unmount`
plus mounting again, which throws away whatever the reviewer had staged — and
no way to find out whether anything was staged, so a host had to assume the
worst every time. An adopter shipped a banner and a *Reload the canvas* button,
then narrowed it with a `pointerdown` proxy that treats any gesture as proof of
staged work: sound in one direction only, so one stray tap meant banners for
the rest of the session (#444).

`MountedEditor` gains **`refresh()`**. It re-reads the host's store and follows
it, keeping the reviewer's staged rows, zoom, selection and filter — only the
compilation is replaced.

It hands the store no bytes. The host already owns the store and the editor
reads through it (ADR 0100), so this asks for a re-read rather than opening a
second way in. Two-thirds of the machinery was already there: a mid-session
`model` frame has always replaced the compilation while leaving the staged
changeset alone. What was missing was any way to ask for one, and any way to
learn that asking would strand staged work.

It answers with an outcome rather than a boolean, because a host must be able
to explain the result to a person:

| result | meaning |
|---|---|
| `{ applied: true }` | the canvas follows the store |
| `staged-against-changed-documents` | staged work pins content this would replace; nothing delivered, and the named documents are what to show the reviewer |
| `refused` | the store no longer compiles; the last good model stands, with diagnostics |
| `not-mounted` | before the shell's first render, or after `unmount` |
| `not-supported` | a `mountEditorWith` host, which already owns delivery |

**The refusal is the point.** Refreshing over staged work would leave a
reviewer editing against content nobody can see, to be refused at commit by
`YMVS312` after more effort had gone in. Re-pinning their operations silently
would be worse: those pins are the precondition that stops one author
overwriting another. Refusing at the moment of divergence is the earliest
honest answer, and it names the documents so the host can say something
specific instead of showing a blanket banner.

The staleness question is answered host-side, not in the handle: a revision is
opaque and only the store that minted it may compare two (ADR 0100). The
handle reports what is staged; the store decides what that means.

Requested by the ApertureX adopter session, who proposed handing documents in
directly. Asking for a re-read instead keeps the store's ownership intact and
turned out to be the smaller change.

## 1.16.0

### Schema validators are precompiled, so the package never generates code

Ajv compiles a JSON Schema by generating source and calling `new Function`.
Where that happened decided the last two releases, and this one removes the
question instead of answering it again.

- **1.15.2** deferred compilation to first use to save startup CPU. Cloudflare's
  `workerd` permits code generation during module evaluation and **forbids it
  at request time**, so every request that validated anything threw
  `EvalError`. Deprecated.
- **1.15.3** moved compilation back to import, where it is permitted. Correct,
  but the codegen still ran, and Workers budget startup CPU separately (400 ms)
  and refuse a Worker that exceeds it. An adopter's deploy came back at 439 ms.

The validators are now compiled **at build time** into committed modules
(`pnpm generate:validators`). The runtime imports plain functions. There is no
compile step left to put in the wrong place, and no refactoring can move one
back.

Measured on one machine, importing the barrel:

| | import wall | import **CPU** | schemas compiled | per request |
|---|---|---|---|---|
| 1.15.1 | 161.9 ms | 207.1 ms | 10 | 0 |
| 1.15.3 | 107.1 ms | 129.8 ms | 10 | 0 |
| **1.16.0** | **31.8 ms** | **32.9 ms** | **0** | **0** |

CPU is the quantity Cloudflare meters: **84% below 1.15.1 and 75% below
1.15.3.** The `yarramate/interrogation` subpath, which the consumer guide
points Workers users at, drops from 54.7 ms and one compile to **14.6 ms and
none**.

Precompiling alone did not get there. It removed the compiling, but eight
modules still *imported* Ajv for validators they no longer built, so the whole
compiler was still loaded and parsed on every import for nothing. Removing
those dead imports is most of the difference between 70 ms and 32 ms, and it
is what makes the claim below true rather than nearly true.

The strongest form of the check now passes: under
`node --disallow-code-generation-from-strings`, importing the package,
compiling a workspace and applying operations all succeed. Neither 1.15.1 nor
1.15.3 could do that.

**Behaviour is unchanged.** Same diagnostics, same messages, same `allErrors`
collection, same `errors` on each validator. `validateOperations` is emitted
from an instance with `discriminator` enabled, compiled into it.

### What this changes for consumers

Ajv's **compiler** has left the library's runtime graph. Verified by walking
the built import graph rather than asserted:

| entry | files | Ajv compiler |
|---|---|---|
| `yarramate` | 35 | **none** |
| `yarramate/interrogation` | 10 | **none** |
| `yarramate/cli` | 46 | `check-command` only |

The CLI keeps it because `check` can validate a user-supplied schema, which is
a genuine compile of something not known until runtime. Two pure helpers, a
deep-equal and a UCS-2 string length, are still imported from
`ajv/dist/runtime` by the generated modules; that is the accurate claim rather
than "Ajv is gone".

Nothing about the API changes, so this is a minor only because a
bundle-conscious consumer deserves to be told rather than discover it.

The package ships about 500 kB more source, which is the emitted validators.

### Guards

`test/generated-validators.test.ts` regenerates and compares byte for byte, so
a schema edited without regenerating fails there rather than shipping a
validator that checks the old shape. It also asserts the emitted modules
contain no `new Function`, no `eval` and no `require`, and that every import
they carry resolves inside `ajv/dist/runtime`.

`test/schema-validation-no-codegen.test.ts` replaces the eagerness guard, whose
assertion has now been wrong in both directions. It counts **zero** Ajv
compiles at import and zero while the package is used, spying on the prototype
that *owns* `compile` so both Ajv classes are covered, and refusing to load if
a future `ajv` ever splits them. Its second test proves the package still
rejects what it should, because zero compiles is also the count of a package
that validates nothing.

Prompted by the ApertureX adopter session, whose deploy measurements drove all
three releases in this arc.

## 1.15.3

### Schema validators are compiled at import again, on a shared instance

**1.15.2 is unusable in Cloudflare Workers and has been deprecated on npm.**
This release restores correctness and keeps most of what 1.15.2 was trying to
buy. Nothing in your code changes.

1.15.2 deferred JSON Schema compilation to first use, to keep startup CPU
inside Cloudflare's 400 ms budget. Ajv compiles a schema by generating source
and calling `new Function`, and `workerd` **permits code generation during
module evaluation and forbids it at request time**. Measured on the runtime
binary:

```
{"atStartup":"ALLOWED",
 "atRequest":"EvalError: Code generation from strings disallowed for this context"}
```

So deferral moved compilation into the one context that cannot run it. Every
request that compiled a workspace, composed a catalogue or applied operations
threw `EvalError`; an adopter reproduced it across 143 integration tests. That
asymmetry is also why 1.15.0 and 1.15.1 ran in production for weeks *despite*
Ajv: their compilation happened at import, where it is allowed.

The startup cost was real, so it is paid down a different way: **one shared Ajv
instance instead of one per schema.** Each instance recompiles the 2020-12
meta-schema, and that dominated. Module-scope instances go from ten to two (the
shared `allErrors` instance, and `apply-command`'s, which sets `discriminator`
and so cannot share).

Measured on one machine, importing the barrel:

| | import wall | schemas compiled at import | Ajv time | compiled per request |
|---|---|---|---|---|
| 1.15.1 | 113.1 ms | 10 | 71.2 ms | 0 |
| 1.15.2 | 56.1 ms | 0 | 17.9 ms | **1 — throws in Workers** |
| **1.15.3** | **78.9 ms** | 10 | **50.7 ms** | **0** |

Against 1.15.1 that is 30% off import and 29% off Ajv time, with request-time
behaviour identical. Against 1.15.2 it gives back some startup headroom, which
is the price of being able to serve a request at all. The
`yarramate/interrogation` subpath compiles one schema either way and is
unchanged.

Precompiled standalone validators (Ajv's `code: { source: true }`) would remove
Ajv from the runtime entirely and satisfy both constraints at once. That is the
destination and it is not this release.

### The guard that missed it, replaced

`test/schema-validation-laziness.test.ts` asserted "zero compiles at import"
and passed on the broken build, because zero-at-import is also what a correct
precompiled build looks like. The property was necessary and not sufficient,
and no test that runs only in Node can tell the difference: Node permits code
generation everywhere.

`test/schema-validation-eagerness.test.ts` asserts the property that
discriminates and can still be checked anywhere: **after import, exercising the
package compiles nothing further.** A lazily-built validator fails it on the
first call that needs one. It also pins the instance sharing, as a relationship
rather than a count, so the expensive shape cannot drift back.

## 1.15.2

### Importing the package no longer compiles ten JSON Schemas

Ten JSON Schema validators were constructed and compiled at **module scope**,
so importing the package paid for every one whether or not a caller ever
validated anything. Measured on the published 1.15.1 dist:

| entry | Ajv compiles at import | import time | share |
|---|---|---|---|
| `yarramate` (barrel) | **10** | 155.2 ms | **80% of import** |
| `yarramate/interrogation` | **1** | 54.7 ms | 63% of import |

That is not a tidiness concern. Cloudflare Workers budget **startup CPU**
separately from request CPU and refuse a Worker that exceeds it, so an
adopter's production deploy was rejected outright (`error 10021`) by work no
request had asked for. The same Worker had deployed earlier the same day at
569 ms of startup, which is how close to the edge this had been sitting.

Each site also constructed its **own** `Ajv` instance, so each one compiled the
2020-12 meta-schema again.

Every validator is now built on first use and reused thereafter:

| entry | before | after |
|---|---|---|
| `yarramate` (barrel) | 155.2 ms, 10 compiles | **33.2 ms, 0 compiles** |
| `yarramate/interrogation` | 54.7 ms, 1 compile | **12.1 ms, 0 compiles** |

A caller now pays only for the schemas it actually touches: compiling a
workspace builds the document validator and leaves the evidence,
adapter-mapping, core-contract and operations validators unbuilt.

**No API change and no behaviour change.** The only difference is *when* a
malformed schema would be reported: at import before, at first use now. The
schemas ship with the package and are covered by tests, so this fails later
but still fails.

`test/schema-validation-laziness.test.ts` pins it, asserting that importing
either entry compiles nothing and that first use then compiles something. It is
`test/export-purity.test.ts`'s idea applied to time rather than to
dependencies: the static import graph cannot see a module-scope side effect, so
this one runs the import and watches. It fails on the next module-scope
validator anyone adds.

Reported by the ApertureX adopter session, whose measured startup profile
identified the cause.

## 1.15.1

### A document that composes to nothing is refused, not crashed on

Any workspace source whose YAML composes to `null` crashed the whole compile
with `TypeError: Cannot read properties of null (reading 'profile')`. Four
forms reach it: an empty file, a whitespace-only file, a file holding the
`null` literal, and **a document parked behind `#` comments**, which is the
one a user reaches without doing anything unusual.

The schema always had the right answer. A bare scalar and a list have always
been refused with `YM201 ... must be object`, and `null` fails that same check.
It was simply never reached: the probe that decides whether to inject the
shipped `yarramate/policy@0.1` profile reads `.profile` off every document
input, and it runs **before** the gate that rejects a schema-invalid document.
It read through an `as` cast, which is what kept the typechecker quiet.

What a consumer saw is the part worth naming. `yarramate check` wrote a bare
`TypeError` to stderr and **nothing at all to stdout**, so `check --json`
handed a machine reader an empty string and `Unexpected end of JSON input`
from its own parser, with no code, no path and no line to act on. The exit
code was already 2, so CI failed honestly throughout.

Reported by an adopter who reached the empty-string form through a manifest
path with no supplied source, while binding pattern parts. Patterns turned out
to be incidental: the crash needs only a file, and the fix is in neither the
pattern nor the operations path.

### A rename repoints a subject bound into a pattern slot

`parts` binds a subject into a pattern instance's slot by slot name (ADR
0123), which makes it a place a subject address lives. It was never
enumerated as one, so a rename could not move it. `applyOperations` refused
the whole batch:

```
YM315 Part "interface" of "greeting-app" names "patron-api",
      which is not a declared subject
```

That fails closed, which is the right direction, but a bound part was
un-renameable over operations entirely.

The reason it went missing is worth more than the fix.
`test/subject-references.test.ts` exists precisely so this cannot happen: it
derives every address-typed position from the four JSON Schemas and asserts
the enumeration accounts for all of them, so that "a new reference field
cannot be added without landing here too". Its walker descends `properties`,
`items` and `additionalProperties`. `parts` is spelled with
**`patternProperties`**, the one form it does not descend, so `parts` shipped
as an unenumerated reference site **with the completeness test green**.

Measured: the walker derived 14 positions from the document schema, and 15
once `patternProperties` is walked. The one it gains is exactly
`concepts/*/parts/*`. Every other address in all four schemas lives in a
**sequence**; this is the only one that lives in a mapping, which is why three
forms were enough right up until they were not.

That is CONTRIBUTING's ninth rule one level up, where the closed enumeration
is of schema FORMS rather than of fields, and its seventh: the walker is
shaped like the addresses that existed when it was written.

`*` in a reference position now means every element of a collection, which is
every index of a sequence and every value of an open mapping. The pointer
segment for a part is the **slot name**, so a diagnostic says
`/concepts/0/parts/interface` rather than a counted position.

Reported by the ApertureX adopter session.

## 1.15.0

### An edge across a nesting boundary no longer collapses the canvas

Field-reported by an adopter on a live engagement, where a 66-subject project
drew two shapes and a stack of superimposed labels (#439, ADR 0139).

Composition maps onto cytoscape's compound `parent`, so a pair that **also**
carries any other relationship produces an edge from a container to its own
child, which ELK cannot lay out. The pair rendered and **every unrelated node
lost its geometry**. Measured on a five-concept model:

| model | painted | drawn box |
|---|---|---|
| composition + realization on the pair | 543 | 124 x 64 |
| the same, realization removed | **10,612** | **832 x 452** |
| composition + **serving** on the pair | 543 | 124 x 64 |

One edge, a twentyfold difference. The third row is why the fix is keyed to
nesting rather than to relationship kinds: swapping `serving` for `realization`
reproduces byte-identically, so **anything drawn between an ancestor and its
descendant** does it.

Such an edge is now withheld from the **layout**, never from the graph:
cytoscape draws it between its endpoints wherever they land, so the
relationship stays on the canvas and the nesting stays too. Leaving the pair
unnested instead - which is what `resolveNestingParents` does for the two
nesting anomalies it already knows about - would have thrown away a correct
nesting to work around a layout limitation.

**This reaches ordinary models.** Both edges are elicited by catalogue
questions doing their jobs, "which application composes this flow?" and "which
application implements this?", and the model compiles clean, so the first sign
was the canvas. The adopter's field model had the pair three times over from
normal consulting work. This repository's own 358-subject self-model renders
only because it happens never to pair composition with another edge.

### A vocabulary is closed by its scheme, not its count

`no-linkage-exists`, the workspace-scope negative of `exists-linkage`: it fires
while NO concept anywhere satisfies the linkage (#436, ADR 0138). Additive, and
the interrogation semantics version does not move.

An adopter measured `below-subject-count` on a live engagement within days of
it shipping and found the count fails in **both** directions. Two throwaway
values close a vocabulary question dishonestly, because a count cannot tell a
surveyed estate of two from one plus a throwaway. And a truthful single-value
estate can **never** close it, because "one is the whole scheme" was not
recordable, so a correct model carried a permanently open question that only a
human could clear: 2 of that engagement's 19 open questions.

No value of `atLeast` fixes both, because the count is a proxy for the thing
the question means. The rule it breaks is `MODEL-FLOOR.md`'s own: whatever the
interrogation asks about must be recordable as an answer.

The floor also names the answer's home, so this needed no new vocabulary. A
classification axis is a `grouping` that aggregates its members, so a **scheme**
aggregating its classes is the statement that these are the classes. Asking for
that needed only the negative twin of `exists-linkage`, which was the one gap
in workspace-scope linkage — the same shape `has-subject-of-kind` filled for
`no-subject-of-kind` in #398.

**`below-subject-count` is not deprecated.** "The model holds fewer than N of
this kind" is still a legitimate ask, and the adopter's balance stands: two is
the smallest number that cannot be reached by accident, and it caught real
incidental vocabulary within days. What changed is which question it is the
right tool for, and `docs/INTERROGATION.md` now says so beside it.

The shipped catalogue is unaffected: it uses `below-subject-count` zero times,
and its thirteen workspace `no-subject-of-kind` questions are layer-presence
questions (#272), not vocabularies.

### Adopting a condition has a consumer-side half

Two sections in `docs/INTERROGATION.md`, both earned by an adopter adopting
`below-subject-count` (#411) and reporting what it cost.

**Adopting a condition means mapping the remedy it implies.** A trigger carries
the condition; the affordance is the host's. Moving six vocabulary questions to
`atLeast: 2` would have turned six one-click cards into that pack's first
prose-only cards, silently, and their own guard caught it only because they
happen to assert that no card degrades to prose. The engine still does not
decide what a condition implies, for the reason #430 settled: "below a count"
does not mean "add a concept" in general. What was missing was the warning that
adoption has a second half at all.

**A fixed defect leaves persuasive prose behind.** Five of those six questions
carried a resolution coaching the consultant around the very defect the new
condition fixed: *"one layer closes this question, so add them all now."* True
before, noise after, and still reading as authoritative. So: when a defect is
fixed, search for the prose written to work around it, because it was authored
to be persuasive and keeps persuading. A resolution is the worst place for it,
being read exactly when someone has decided to act.

Swept this repository's own catalogue and shipped documents on the same basis,
for prose describing behaviour 1.14.x changed. Nothing found: the three
candidate lines in `core-enrichment` are accurate for their conditions, and the
wave-gating section describes `opened` semantics that ADR 0136 did not alter.

### No link a reader with the package cannot follow

Nine markdown links in shipped documents pointed at `adr/` files that do not
ship, seven in `CONSUMING-YARRAMATE.md` and two in `INTERROGATION.md`. They are
now prose references, and `test/shipped-docs.test.ts` refuses a new one.

Shipping the ADR closure instead would have been 26 more files out of 137, and
each shipped file is a contract. The adopter who reported this class put the
reason for prose better than the size argument does: **prose that says
"recorded in ADR 0136" is honest, and a link that 404s is a promise the package
cannot keep.** So the conversion is the fix rather than a workaround for one.

This is the same defect the 1.14.1 guard was written for, one level down. That
guard compared bare `docs/NAME.md` mentions and said nothing about links, so it
missed nine instances of exactly what it existed to catch.

### The reference-slot question is settled, and the floor says so

`docs/MODEL-FLOOR.md` closed two open questions rather than continuing to list
them as under discussion (#388, #397). The section they lived in was called
*Deliberately open* and is now *Examined and declined*, because nothing in it
is open: all three questions it holds were measured against a real model
rather than argued, and all three went the same way.

**Declared reference slots are not built (#388).** A reference's authored id
stays semantically discarded, so a catalogue can ask "this subject has no
references" and never "this mapping names no source of truth". That cost is
real and is recorded. What it would have cost more: emitting only the profile
predicate breaks every reader of `yarramate/reference/refers-to` for models
that opt in, and that contract now ships in `NATIVE-DOCUMENT.md` and
`SEMANTIC-GRAPH.md`; emitting both gives one authored fact two addressable
claim ids, and evidence targets claims by id, so an observation could attach
to the one nothing reads and mean nothing.

**An attestation still confirms a topic, not a value (#397).** The remedy is
the one the document already gives: ask value questions with a condition that
closes on the value's home, and reserve `missing-attestation` for who-and-when
questions. Two of the shipped catalogue's 75 conditions are
`missing-attestation` and both are exactly that. An adopter whose own
catalogue was 14 of 25 re-authored on this basis and found one genuinely
homeless card in 348.

Reopen either with an adopter measuring a materially larger residue against
the floor — the same test that closed #386.

### A missing-claim question offers the field it is missing

`design` now prints an `update-concept` skeleton for a `missing-claim` trigger
on `yarramate/ownership/owner`, `yarramate/concept/description` or
`yarramate/lifecycle/status` (#430, ADR 0137). Every other predicate prints
nothing, exactly as before.

Filed by an adopter who **declined to use `missing-claim` because of this**.
Their answer-shape mapping covered five conditions and this was the sixth, so a
question using it rendered as prose, and their pack asserts no card degrades to
prose. They left ownership unelicited rather than ship one card that behaved
differently. The shipped catalogue had the same gap from the inside: four of
its questions use `missing-claim` and none printed a skeleton.

`missing-claim` matches a **raw predicate**, and a predicate is not an
authoring gesture: an attestation predicate is written by adding an
attestation, a reference predicate by adding a reference, and a profile may
mint predicates the engine has never heard of. So it cannot map in general.
Three predicates name a concept field that `update-concept` writes directly,
which makes them unambiguous, and those three are every `missing-claim` the
shipped catalogue uses. A test keeps the mapping level with the catalogue.

`docs/INTERROGATION.md` now states this where a catalogue author meets it,
including that **the engine takes no position on which predicates a host should
render as editable** — the trigger carries the predicate and the host decides.
That was the adopter's own hesitation about asking for a `set-field` answer
shape, and it was right; ADR 0110 excluded a normalized remedy vocabulary for
the same reason.

## 1.14.1

`docs/INTERROGATION.md` now ships in the package. It did not, and 1.14.0 said
it did.

The catalogue-authoring reference is the one document an adopter writing
questions needs most, and two things landed in it that were written
specifically to be found: the rule that a condition the engine owns defines
its own peers (#399, the recorded answer to an adopter's question, put in a
document rather than only on the issue precisely so the next adopter would not
re-ask it), and `below-subject-count`'s entry in the condition list (#411).
Neither reached anyone arriving through npm.

`package.json` `files` carried only `docs/CONSUMING-YARRAMATE.md` and
`docs/MODEL-FLOOR.md`, the latter added in #393 for exactly this reason. The
release notes for 1.14.0 claimed both new documents shipped; one did.

Fixing it exposed the general shape, so four more documents ship with it:
`NATIVE-DOCUMENT.md`, `SEMANTIC-GRAPH.md`, `EVIDENCE.md` and
`ARCHITECTURE-STATES.md`. `MODEL-FLOOR.md` already cited the first three by
path, so a reader with the package was following pointers to files they did
not have. The shipped set is now closed under reference: following a pointer
from a document you received never leaves the set. A test asserts that, and
asserts the shipped list matches the tree, because the previous claim lived
only in a release note.

These four were already normative references rather than new commitments;
they were simply unreachable.

Docs-only and shipped as a patch on the same reasoning as 1.11.1 and 1.13.1:
an adopter arrives through npm, so guidance that stays in the repository is
guidance they do not have.

## 1.14.0

### The interview performs the order it draws (`core-enrichment` 2.0)

**A major catalogue version, and adopter-visible.** Two waves are re-gated so
the shipped interview enforces the phase order its own descriptions state
(#405, ADR 0136):

| Wave | Was | Now |
|---|---|---|
| `application` | `has-any-subject` | `has-subject-of-kind`, the three service kinds |
| `technology` | `has-any-subject` | `has-subject-of-kind: applicationComponent` |

**One question is added**, `no-component-declared` in the ungated `business`
wave: *"What software actually implements these services?"*. It exists to keep
the technology conversation reachable, and it is the second half of the
invariant below.

**Migration.** Waves that opened at the first concept now stay shut longer, and
`summary.questions` counts opened waves only, so **reported denominators change
and open-question counts can fall for an unchanged model**. Nothing regresses:
a complete interview stays complete. What changes is that an incomplete one can
look nearer to done, which is why this is a major catalogue version rather than
a minor one. `docs/INTERROGATION.md` gives the rule: minor is additive and
loosening only; major is for the change class that can silently alter what
"complete" means.

**The invariant that makes this a sequence and not a silence:** the kinds a
gate names are exactly the kinds an ungated workspace-scope question asks for,
so each gate opens precisely when its question closes and the interview cannot
reach zero open while a wave is shut. `no-service-declared` forces
`application`; `no-component-declared` forces `technology`. A test asserts the
set equality for every gated wave rather than leaving it to review, because
review missed it twice: `application` was first gated on `applicationService`
alone while its question fires only when all three service kinds are absent,
and `technology` was gated with nothing asking for a component at all.

**Two workspace-anchored layer-presence questions are now deferred rather than
immediate**: `no-event-declared` and `no-artifact-declared`. #272's guarantee
survives in changed form, silence becoming sequence: the wave reports as
unopened and the question that opens it is open and waiting, so an absent layer
is still asked about, in layer order rather than all at once.

`implementation` and `interaction` do **not** change, and both were measured
rather than argued. `implementation` has no honest gate: every candidate names
something the wave exists to elicit, and a declared state compiles to a plateau,
which closes the wave's own lead question, so `has-state-defined` is not built.
`interaction`'s "Hygiene waits" turned out to be true already, because `design`
serves questions in wave order and `hygiene` is last.

### Also

- Two `## Unreleased` headings in this file described features that shipped in
  1.13.0. Cutting a release retitled only the first one, and the entries below
  it read as pending for two releases. Folded into 1.13.0, where they belong,
  and a test now refuses a second `## Unreleased` heading so the release step
  cannot leave one behind again.

### A vocabulary question may ask for a vocabulary

`below-subject-count`, a workspace-scope condition that fires while FEWER than
`atLeast` subjects of the named kinds exist (#411, ADR 0135). Additive: nothing
today can express it, so no existing catalogue changes meaning, and the
interrogation semantics version does not move.

`no-subject-of-kind` is satisfied by ONE instance, so a question asking a
workspace to declare its vocabulary — which sensitivity classes, which
integration styles, which API-led layers — closed on the first term, and a
one-term vocabulary was indistinguishable from a complete one. An adopter
measured two live cases: a class authored incidentally to answer a different
question closed the vocabulary question four versions before it was ever asked,
and an `integration-style` vocabulary closed after one entry with nothing in
the estate that could ever disagree with it.

`atLeast` must be at least 2. `YM918` refuses `atLeast: 1` and names
`no-subject-of-kind`, because an author who wrote it wanted the condition that
already exists rather than making an arithmetic mistake; the schema refuses 0
structurally, since a count could never fall below it.

`kindMatching` defaults to `descendants` as everywhere else, which matters
here: a classification kind is typically a `grouping` specialization, and a
catalogue naming the core kind has to count it.

### Also

- The interrogation semantics backstop claimed to exercise every condition the
  engine understands and missed two, because it checked its own list against
  itself. The probes are now typechecker-enforced, so a new condition cannot
  arrive without one (`CONTRIBUTING.md`'s ninth rule; same technique as
  ADR 0134's `CONDITION_SCOPE`).
- `docs/INTERROGATION.md` no longer states how many workspace-scope conditions
  there are. The count shipped wrong once, was corrected, and went stale again
  the next time one arrived.

## 1.13.1

Documentation only, and shipped as a patch for the reason 1.11.1 was: an
adopter arrives through npm, so guidance that stays in the repository is
guidance they never see. 1.13.0 added optional workbook cell styles and column
widths, and the guide in the tarball did not mention them.

- **Docs.** `docs/CONSUMING-YARRAMATE.md` describes the optional workbook cell
  styles and column widths, which shipped in 1.13.0 without an adopter-facing
  note in the document adopters actually receive. It also states the hazard
  that comes with any optional feature: **passing none of the fields produces
  byte-identical output, and that is exactly what makes the feature's absence
  undetectable.** If a rename or a bad merge stops the fields reaching the
  writer, every behavioural assertion stays green while the workbook ships
  with no roles, because a workbook with no styling is completely valid. The
  general form reaches past this feature — assert the feature ARRIVED, not
  only that the result is well-formed, because what degrades gracefully
  degrades quietly.

## 1.13.0

**Contains a content-loss fix that was reachable in 1.12.0.** A cell carrying a
reference and no value — what Excel writes for a formatted empty cell — was
read against the previous cell's column, and the empty value it wrote is a
*cleared* value rather than an absent one. An adopter reproduced it end to end
against the published package: importing a workbook somebody had merely opened
and saved produced a model write clearing a component's name, presented in
their preview as an ordinary change a reviewer would confirm. Upgrade if you
read workbooks.

- **Added.** `yarramate/workbook` takes optional named cell styles and column
  widths (#416, asked for by a workbook consumer). `CellStyle` is a closed set
  of `header`, `muted` and `emphasis` — **roles, not appearances**, so the test
  for admitting a fourth is whether it can be named without reference to how it
  looks. A request for a colour is the one a closed set exists to refuse, since
  that is what turns a style vocabulary into a styling engine. Named rather
  than given as colours for a second reason: the styles part stays a constant,
  so "identical inputs produce identical bytes" remains trivially true.

  **A caller that asks for no roles gets byte-identical output to before**, and
  that is a test rather than a promise: the styles part, its content type, its
  relationship and every `s` attribute are emitted only when something asks for
  them. Row 1 takes `headerStyle` and the rows below take their column's, so a
  header band is not overwritten by the role beneath it.

  The use that carried it is not decoration. A consumer's columns fall into
  three classes — bound to the model, carried alongside it, or computed and
  ignored on the way back — and a consultant editing the file could not see
  which was which until an import told them a cell could not be written back.

- **Fixed.** A cell with a reference and no value is read against its own
  column. Excel writes `<c r="B2" s="1"/>` for a cell that carries formatting
  and nothing else, and the reader took it through the closing branch before
  reading `r`, so it wrote against the PREVIOUS cell's column. The value
  written was empty, and **empty is a cleared value rather than an absent
  one**, so a workbook somebody had merely opened and saved could silently
  blank a neighbouring cell that had content. Found by the round-trip test
  added for the styling above, which is the first thing to emit that shape.

- **Changed.** A property field puts its label beside its control rather than
  above it. A property sheet is read down the left edge — the reviewer is
  looking for KIND, not reading prose — so a stacked label doubled the height
  of every field to say what one column already says. The label column is
  fixed so the controls line up as one edge, since ragged control starts are
  what make a two-column form worse than a stacked one. The one exception is a
  list field, which is a label over N rows and an add button and has no single
  control to sit beside.

- **Changed.** A list field is one row like every other field. Its rows and
  its add button sit in a control column of their own, so `AKA` reads
  `AKA  [Add Aka]` rather than a label with a button beneath it. Where a list
  holds rows the label aligns to the TOP of them, because centring a label
  against six rows points it at the fourth. This retires the exception the
  previous entry described: every field type now follows one rule.

- **Changed.** The rail's lists are quieter and denser. Rows tightened from
  29px to 25px, because the largest readability win for a list is seeing more
  of it at once and no tint fixes rows that are off screen. The row icon is
  dimmed: every row in a list of views carries the SAME icon, so at full
  strength it is ink that repeats without saying anything and competes with
  the name beside it — the active row keeps its icon, where the mark is doing
  work. Counts set in tabular figures, since a column of numbers is read down
  and proportional figures leave it ragged even right-aligned.

- **Added.** The left rail can be put away, the way the session panel already
  could (#294's shape, other side). A thin strip stands in its place and
  brings it back, naming the view still on the canvas so putting the tree away
  never costs the reviewer their place. A boolean rather than a
  mode-beside-width, because the rail is a fixed column: there is no dragged
  width to restore. The two sides are independent — hiding one has never been
  a reason to move the other.

- **Added.** **Focus on this**, in the subject and relationship context menus
  (#407, requested by an adopter mounting the editor). It narrows the canvas
  to the subject and everything one hop from it, or for a relationship to its
  two endpoints.

  **One hop, undirected, and not configurable.** On a connected integration
  model "everything reachable" is the whole canvas, so a transitive focus
  would be the most inviting menu item and the one that does nothing. One hop
  is bounded by the subject's degree and verifiable by eye.

  **One narrowing, one way out, and it goes back where you were.** Focus sets
  the same filter state every other narrowing sets and is cleared by the same
  item, rather than being a second narrowing mode with its own exit. That item
  now RESTORES rather than resets: focusing from a view and clearing returns
  to that view, because returning to everything would throw away the context
  the focus was a detour from. The escape is named for where it goes — "Back
  to Engine components" against a view, "Show all subjects" when clearing
  really does show all — since one label doing both jobs would be false in one
  of them.

  One level, not a history stack: focusing again from inside a focus keeps the
  first anchor, so "back" means back to what you were working in. Navigating,
  or any other filter, is a deliberate move away and drops it.

  **It survives `readOnly`**, because it reads and stages nothing, which is
  also what makes it worth having for a viewer.

  **A referenced subject is not a neighbour** (#409): focus follows
  relationships, so the constraint that answers a question about a subject is
  not drawn beside it. The model tree still lists it, marked "not in view".

## 1.12.0

**Breaking:** `YM917` refuses a wave gate that asks about a subject. A
catalogue that authored one loaded before and does not now. Every such
catalogue already had a wave that never opened or a gate that did nothing,
so nothing that worked stops working; what changes is that the engine now
says so instead of staying quiet. No catalogue in this repository authored
one, and the diagnostic names both the offending condition and the
workspace-scope conditions that would work.

- **Added.** `has-subject-of-kind`, a workspace-scope condition that holds
  when the model contains at least one subject of the named kinds. It is the
  positive twin of `no-subject-of-kind`, with the same `kinds` and the same
  `kindMatching` default of `descendants`. A wave gate could say "the model
  has started" and "the model still lacks X" but never "the model now has
  X", so a phase-ordered interview had every wave open the moment the first
  concept landed: a consultant with three components modelled was asked who
  is paged for interfaces that do not exist yet. `opensWhen` requires all
  conditions to hold and has no `not`, so inverting the negative was not
  available. ADR 0125 anticipated this shape of arrival; ADR 0134 records
  it. Requested by an adopter authoring lifecycle waves (#398).

- **Fixed.** A wave gate is refused when it asks about a subject (`YM917`).
  `opensWhen` is evaluated with no subject, but the schema offered the whole
  condition vocabulary in that position, and the result split two ways with
  no diagnostic either way: `has-linkage`, `near-duplicate` and
  `fills-pattern-slot` left the wave **permanently shut**, while
  `missing-linkage`, `isolated`, `missing-claim` and `missing-constraint`
  left the gate **inert**. Both read as a working gate to anyone reviewing
  the YAML. This is the same invisible failure `YM914` already refuses from
  a different cause, and only one cause was guarded. The classification is a
  total map over the condition union rather than a list of names, so a new
  condition cannot compile until its scope is declared — an allowlist cannot
  fail for the author who wrote it, and a gate is where a missing entry is
  silent. Found while verifying #398 against the code (#400, ADR 0134).

## 1.11.1

- **Fixed.** A profile-declared kind is drawn on the canvas as what it
  descends from. The node's icon resolved through its own label only, and
  a label with no glyph fell back to nothing, so an adopter's `rest-api`
  rendered with an empty icon slot. The palette had the two-step already
  (`label ?? coreLabel`) and edges already carried `coreKindLabel`; the
  node did not, so the fallback had nothing to reach for.
  `PROFILE_ALIAS_GLYPH`, a hardcoded map naming **this repository's own
  two extension kinds**, went with it: it meant the dogfood path had icons
  and every adopter's did not, which is the shape of defect a rule
  replaces. Found by an adopter asking, before declaring kinds, whether
  the mounted editor handles them.

- **Fixed.** `docs/MODEL-FLOOR.md` ships in the package. It was written for
  adopters, and an adopter arrives through npm, so leaving it in the
  repository put it exactly where the people it is for would not find it.
  The one adopter who has read it read it off a working tree that happened
  to be on the same machine, which is the condition the document exists to
  end. Additive: one file, 10 kB on a 2.0 MB package.

## 1.11.0

- **Docs.** `docs/MODEL-FLOOR.md` gained the home for a classification and
  split a committed threshold from a tuning number, both corrections earned
  by running the document against a live adopter model of 348 open cards
  (#386). A classification is a **`grouping` that aggregates its members**,
  not a constraint subject, which reads as "this thing is restricted this
  way" and is what the first draft wrongly recommended. Nor is it a
  specialization to a same-type classifier: that is canonical ArchiMate and
  the table permits it, but **a same-type classifier is itself an
  interrogation subject**, and the shipped catalogue names
  `applicationService` in eighteen selector positions against `grouping` in
  none, so the change that closes forty-seven cards can open sixty. The
  refusal of configuration also drew its line in the wrong place: a
  committed threshold ("must sustain 200 TPS") is a restriction the design
  must satisfy and survives every capacity change made to meet it, so it is
  a constraint subject; the vCores chosen to meet it are tuning. The test
  was always "does it change without the architecture changing", and the
  examples now defer to the test rather than implying the category.

- **Docs.** `docs/MODEL-FLOOR.md` states, as a contract, which facts a
  model holds and how, which it declines, and where a declined fact belongs
  instead (#386). The floor was never drawn: the foundational extension
  records consider arbitrary properties nowhere, and an adopter therefore
  found the edges one at a time by building something that did not fit,
  filing three issues in a week that a written floor would have turned into
  one question or none. It names the homes, including the one adopters
  miss (**a value that carries architectural weight becomes a subject other
  subjects point at**, with the shipped policy profile as the worked
  example); the refusals, each with where the fact goes instead; and the
  rule a catalogue must obey, that **whatever the interrogation asks about
  must be recordable as an answer**. That last one has a sharp case:
  `missing-attestation` closes on a claim recording who vouched and when,
  and carries no value by construction, so it is right for "has this been
  reviewed?" and wrong for "what is the deployment model?", where closing
  it discards what was confirmed and the card reads worked. The three
  refusals still under discussion are marked as such.

- **Fixed.** The workbook routes a ref-valued claim to `05 References` by
  a rule rather than by a list. Six predicates were named in a closed set
  that decided sheet placement; the set was correct the day it was written
  and could only go stale, because a predicate the compiler grows later
  lands in `07 Other Facts`, round-trips correctly, and reads as though the
  mapping had not recognised it. That failure already happened once in this
  file, to a state's `concept/kind`. By the point the routing runs, the
  column-consumed claims, the relationships, presence and aliases have all
  gone, so anything still pointing at a subject is a reference in the sense
  that sheet means. **No data moves**: measured across all 22 projections of
  the self-model, the rule places exactly what the list placed. A new test
  guards *placement* rather than losslessness, which is the gap the existing
  completeness assertion passes through by design, since it counts the
  overflow sheet as a valid carrier.

- **Docs.** `docs/PROFILES.md` names which ArchiMate customization
  mechanism a YarraMate profile document implements (#386). ArchiMate
  defines two, orthogonally: Specialization derives a type from another and
  inherits its permitted relationships, and Profiles attach typed
  attributes to concepts and relationships. YarraMate implements the first
  and calls it a profile. It does not implement the second, so declaring a
  kind buys an identity, a table row, and a selector, and nowhere to say
  what makes instances of that kind different. A missing capability rather
  than a conformance defect, recorded because the name collides and a
  reader who knows ArchiMate reasonably expects attributes. Whether the
  mechanism should exist is open in #386 and nothing is decided.

- **Added.** `YM916`: a catalogue question that offers a remedy no model
  could author is refused (#382, #384, ADR 0133). A trigger names the ways
  its question can be satisfied, and each is an offer: add this
  relationship, in this direction, from one of these kinds. Both conditions
  that name a relationship are checked against the ArchiMate table the
  compiler admits relationships against — `missing-relationship` against
  the whole table, `missing-linkage` against the counterpart kinds it
  names. **The unit is the offer, not the question**: a question with three
  offers and one dead one still reads as answerable and is, so the dead one
  surfaces only when a reader follows it and the compiler refuses the write.
  This is `YM914`'s sibling — `YM914` refuses a question that can never
  *fire*, `YM916` one that asks for something nobody could *author*. Raised
  in `composeCatalogues` and `loadQuestionCatalogue`, so `check`, `design`,
  `ask --open` and any host composing catalogues at runtime all receive it;
  the defect was reported from a registry consultants edit through a web
  editor, which no test in any repository can reach. **Breaking for a
  catalogue carrying the defect**, which will now be refused where it
  previously loaded; the remedies refused were never authorable. Nothing is
  reported without a compiled workspace, matching `YM914`'s narrowness, and
  every ambiguity resolves toward silence rather than toward blame: an
  unresolvable kind, a partially unresolvable counterpart list, a
  both-directions trigger, and a kind the relationship table has no row for
  are all passed over. That last one is asked explicitly rather than
  assumed, because every table query answers an absent kind with an empty
  set, which is indistinguishable from "forbidden" — the empty-set
  conflation, in the one place where mistaking it turns a gate into a false
  accuser.

- **Fixed.** A catalogue question that no model could ever answer is now
  refused by the test suite. A `missing-relationship` trigger asks its
  reader to add a relationship; where the ArchiMate table permits no
  counterpart for the (subject kind, relationship kind, direction) triple
  the trigger names, no legitimate model can close it, and the question
  stays open forever while reading as the model's fault rather than the
  catalogue's. `YM914` already refuses a question that can never *fire*;
  a question that can never be *closed* was invisible to every gate,
  because an open question is exactly what an unenriched model looks
  like. The check is derived from the same generated table the compiler
  admits relationships against, so the shipped catalogue cannot drift
  from it. The catalogue was already clean (40 triples, all closable);
  this pins it. Reported as a shape rather than a defect by an ApertureX
  session that had retired a finding of exactly this kind, which fired on
  `driver` (one of seven core kinds nothing may realize) and had drifted
  from their own catalogue within a day.

- **Fixed.** Documents YarraMate writes read the same under every YAML
  version (#378). An attestation's `on` key was emitted unquoted, and a
  YAML 1.1 loader (PyYAML's default, and most non-JS loaders') resolves a
  plain `on` to the boolean `true` and a plain `2026-08-27` to a date, so
  an attestation this toolchain wrote came back to an ApertureX audit
  script as `{True: date(2026, 8, 27)}`. Nothing in the toolchain misread
  it: YarraMate reads YAML 1.2, and the surprise landed entirely on
  whoever read the document with something that was not YarraMate. Rather
  than quote `on` and wait for its siblings, every string a write emits is
  now measured against both versions' emitters and double-quoted wherever
  they disagree, which also covers `y`, `no`, `off`, bare dates,
  sexagesimals, and (in the other direction, where 1.1 alone would have
  handed YarraMate's own reader a number) `0o17`. Authored bytes are
  untouched; only text a write produces changes.

## 1.10.0

- **Added.** A question the model never asked says so (#375, ADR 0132).
  A subject-scoped question whose selector matches no subject now reports
  `asked: false` beside `open: false`, and renders as `unasked`, never as
  `closed` — previously never-asked and answered were byte-identical, and
  a host summing closed questions read an empty model as a satisfied
  interview (field evidence: a fresh ApertureX project ticked three waves
  complete with nothing authored). `asked` is absent everywhere else and
  absent means true, the same additive discipline as `catalogues`: no
  constructor breaks, existing readers keep their meaning. The
  interrogation semantics version does not bump — no question's answer
  changes for an unchanged model; a new distinction is reported where it
  exists.

## 1.9.0

- **Added.** The gitlab benchmark suite (#288, #372):
  `docs/research/context-benchmark/tasks/gitlab.yaml`, 8 tasks frozen at
  authoring, every ground-truth fact verified in a fresh clone at the
  gallery showcase's pinned commit. Authored under the recorded small-N
  pooling decision (kafka + gitlab published as N=2).

- **Changed.** The canvas strip's Add-subject button stands down when the
  kind palette is offered. The palette is the authoring entry (pick or drag
  a kind, the same dialog opens with the kind chosen); the button was its
  predecessor, and the two side by side were a duplicate. It remains as the
  fallback on a mount whose `sections` omit the palette, so a section-less
  embed keeps an authoring entry.
- **Changed.** The kind palette's layer bands are collapsible. Each band
  header is a real button with `aria-expanded`, every band starts open, and
  collapsed state is per mount — 62 kinds is a lot of scroll for a reviewer
  working in one band.

- **Added.** The connect banner takes a typed target (#309). While a
  connection's target is unchosen, the panel carries a labelled search
  field: type a name or id, pick a match, and the draft advances exactly as
  a canvas tap would — same reducer action, same kind list. This restores a
  keyboard and assistive-technology authoring path for the one mandatory
  interaction that was canvas-only, and it is also the fast path on a large
  diagram where finding the target box is pixel hunting. Every form field
  in the visual app now carries a `name` (Chrome's audit reports zero
  unnamed fields, from seven).

- **Added.** `MountOptions.catalogue` (and `LocalHostOptions.catalogue`)
  accepts the composed catalogue SET the overlay beneath has taken since
  ADR 0129 (#369, filed from ApertureX adoption): one `{ path, source }` or
  an array, evaluated together under the composition rules with each
  question qualified by its own catalogue. This was the last single-width
  seam between a host's composed interview and the embedded pane — a pane
  evaluating fewer catalogues than the host's own question surfaces is a
  disagreement with no symptom. A single source stays source-compatible;
  `dismissed` needed nothing, since qualified ids already match across the
  set.

## 1.8.0

- **Added.** A catalogue can ask about pattern membership (#346, ADR 0131).
  The new `fills-pattern-slot` trigger condition holds where a subject is
  bound into a slot of a pattern instance, narrowed by optional
  `patternKinds` (the pattern's kind identity, never a document path) and
  `slots` (part names). It is a guard in the #334 sense: it says a question
  applies, and an ordinary condition beside it says what would answer it.
  Instance-level pattern questions need no condition at all — a pattern is
  a kind, and kind-scoped questions already see every instance.

  Membership survives the compile as CONTEXT, not graph content: a
  successful compilation now carries `patternMemberships` (one entry per
  bound slot: member, slot, instance, pattern kind), and the serialized
  graph is unchanged by a byte — expansion stays indistinguishable from a
  hand-authored graph (#268). `evaluateCatalogue` takes the memberships as
  a sixth optional parameter; every CLI verb, the design interview, and
  the embedded pane thread it. A direct consumer of the pure engine that
  passes none gets a condition that never holds — participation unknown,
  not absent, the same rule `unchallenged-evidence` applies to a missing
  overlay. A mistyped `patternKinds` entry is refused with the existing
  `YM914`.

- **Added.** Reconcile reports the artifacts no observation claims (#175,
  ADR 0130). A workspace manifest may declare an optional `coverage` list of
  glob patterns; `reconcile` resolves them against the root of the git
  repository the manifest lives in — tracked files plus untracked files git
  does not ignore — and reports every selected file no observation's
  `repo:<path>` locator claims (fragments stripped, a directory claiming
  everything beneath it). `summary.artifactsInScope` and
  `summary.unclaimedArtifacts` appear exactly when coverage was assessed, a
  positive count lists paths in a top-level `unclaimedArtifacts` array beside
  a `coverageScope` echo, and a report that never looked says why in `notes`
  instead of staying silent. Never a finding, never `check --strict`: the
  same line ADR 0049 drew for unobserved subjects. This closes the
  recurrence the issue measured three times — a day of shipped features and
  a model that acquired nothing, with every gate green, because nothing
  asked.

  The typed API gains `deriveArtifactCoverage` and the `ArtifactCoverage`
  input `reconcileEvidenceReports` now optionally takes, so a host that
  enumerates its own tree can assess coverage without a filesystem.

  Dogfooded in the same release: the self-model's first honest report said
  72 of 149 in-scope files were unclaimed, and the backlog was worked to
  zero (#366) — every file bound in by a repository-file concept, a
  realization to what its code serves, and a confirmed observation.

- **Added.** A workspace can carry its own questions (#345, ADR 0129). A
  `questions:` manifest category resolves like `patterns` and `evidence`, and
  is **additive** to the shipped catalogue, so a consultant can author a
  question mid-engagement with no product release. `--catalogue` and
  `MountOptions.catalogue` are unchanged: they replace the base.

  **A wave is declared exactly once across the resolved set**, and any
  catalogue may contribute questions to a wave it did not declare. That one
  rule settles wave identity and ordering, and removes the `opensWhen`
  precedence question ADR 0125 raised rather than answering it: there is only
  ever one declarer. A second declaration is refused with **YM915**.

  `waves` may now be **empty**. A catalogue that only contributes questions to
  waves another declared is the ordinary shape of a project catalogue, and
  `minItems: 1` forced it to declare a wave it did not want, which a second
  such catalogue would then collide with.

  **Question ids are now qualified as `catalogue#question`.** Authors keep
  writing local ids; the engine qualifies when it composes, and every CLI verb
  composes even when only the shipped catalogue is in play. Two catalogues may
  carry the same local id and remain two distinct questions.

  **No version in the identity.** `core-enrichment` went 1.0 to 1.3 in a single
  day renaming nothing, and a versioned identity would have stranded every
  stored dismissal in every adopter's database three times that day. Versioned
  identity is safe for things that are authored and unsafe for things that are
  stored. Versions live in the report instead: `catalogue` keeps naming the
  base with its existing value shape, and a new **optional** `catalogues` array
  lists every contributor.

- **Added.** `composeCatalogues` and `qualifiedQuestionId` are published, from
  both the barrel and `yarramate/interrogation`. **Compose even when there is
  only one catalogue**, which every CLI verb now does: qualification happens
  when catalogues compose, not when they evaluate, so composing unconditionally
  means question ids are qualified from the start and do not change the day a
  workspace first carries a question of its own.

- **Changed.** A consumer matching on question ids in an interrogation report,
  a design step, or a host-supplied dismissal migrates once: `outcome-missing`
  becomes `core-enrichment#outcome-missing`. A value change rather than a new
  required field, so nothing that constructs these documents breaks.

- **Fixed.** `check` now validates the question catalogues a workspace
  declares, composed, so a broken one is refused and the cross-catalogue rules
  are enforced where CI sees them.

- **Added.** `check` resolves the references in a projection query (ADR 0128,
  YM921). A query naming a state, subject, document, kind, owner or constraint
  the workspace does not have is refused, and the diagnostic suggests the near
  miss: `Projection query \`states\` names "target-stat" ... Did you mean
  "target-state"?`

  **Referential, not emptiness.** A query whose every name resolves and which
  selects nothing is NOT refused. An architecture state nobody has populated
  yet is empty, correctly, and asking about it is a real question. The
  mechanism is a dangling reference, so the check is for a dangling reference;
  the symptom was an empty file, and a detector shaped like the symptom would
  have refused honest queries too.

  Previously a mistyped selector produced a clean empty artifact and exit 0
  from every export kind, because `check` validated a projection against its
  schema and never against the model. `owners` and `constraints` are included:
  they look like free text and are refs to concepts, which the compiler proves
  by refusing an unresolved owner with YM304.

- **Added.** `yarramate/workbook/import`, a published subpath carrying the half
  that READS a workbook back: `readWorkbook`, `baselineSheets`, `mergeWorkbook`,
  `operationsFrom` and `operationsDocument`. 1.6.0 published the writer only, so
  a host without Node could generate a workbook and had no route back from an
  edited one. The feature was scoped as fully reversible and only half of that
  was reachable.

  **A separate subpath, not more exports on `yarramate/workbook`.** The package
  declares no `sideEffects` field, so a bundler must assume every module might
  have one and cannot shake an unused re-export away. Adding the reader to the
  writer entry would have grown every generate-only Worker by the whole import
  half. `test/export-purity.test.ts` now holds the two entries **disjoint** as
  well as pure, and asserts on the files the walk reaches rather than only on
  what it fails to find, so a purity check cannot pass by visiting nothing.

- **Changed.** The workbook's `00 Read Me` says what the file is: a projection
  is a query, so the workbook is the slice it names, and the sheet now reports
  the concept and relationship counts of **that slice**. It also states the two
  things that make a narrow workbook safe to work in: every fact about a
  subject that IS present is present, and a subject outside the slice has no
  row and cannot be changed by importing the file.

## 1.6.0

- **Added.** `yarramate import xlsx <workbook.xlsx> <workspace.yaml>` reads an
  edited workbook back into the model (#355, ADR 0127). **An unedited round
  trip changes nothing**, byte for byte, which is the bar "no information lost"
  has to clear.

  Edits land as `yarramate/operations/v1` through `apply`, so untouched YAML
  keeps its comments, key order and formatting, and the whole import passes the
  atomic compile gate. A workbook that would produce an uncompilable model is
  refused whole rather than half written.

  **A three-way merge, not an overwrite.** The workbook carries `~Baseline`, a
  copy of its own rows as exported, and that ancestor is what distinguishes
  *the author changed this* from *the repository moved underneath since the
  workbook was made*. An edit the workspace did not touch merges even after
  drift; only a field that moved on **both** sides is refused, naming both
  values. A workbook with no `~Baseline` is refused rather than guessed at.

  **A missing row is never a deletion.** It is reported. A row deleted by
  accident in a spreadsheet has no symptom, and a new row needs a `Document`
  saying which file it belongs to.

- **Added.** The workbook carries a `Document` column, so a row says which file
  its subject lives in. An `apply` operation targets a document path, so
  without it a workbook could say what a subject is and not where to write it
  back.

- **Added.** `yarramate export xlsx <projection.yaml> <workspace.yaml> --out
  <file>` writes the model as an Excel workbook an architect can work in
  (#355, ADR 0127), and `yarramate/workbook` publishes the writer for a host
  with no Node. **No new dependency**: an `.xlsx` is a zip of XML, and the
  writer that produces one is smaller than any library that would.

  It is a working document rather than a report. Column A is always the id,
  foreign keys sit inline, and each is followed by a `↳ … (auto)` column
  carrying the referenced subject's name, so a sheet can be understood without
  jumping between tabs. Kinds and statuses come from the compiled profile.

  **Version selection needs no flag.** The workbook takes a projection, so it
  inherits the `states` facet a projection query already has, along with
  kinds, layers, owners, statuses and exclusions.

  **Unrecognised claims land in an overflow sheet rather than being dropped**,
  so a predicate added to the compiler after this was written still survives.
  That is what losslessness rests on: a mapping that enumerates predicates
  loses the one it forgot, and the loss has no symptom.

  The workbook also carries `~Baseline`, a hidden copy of its own rows as
  exported. It is the ancestor a later import needs to tell an author's edit
  from a change the repository made underneath. Reading a workbook back is a
  separate change.

- **Added.** A test refuses a raw NUL byte in any source file, reading every
  byte of every tracked **and uncommitted** file under `src`, `test`, `schema`,
  `catalogues`, `docs` and `scripts`. This fault has bitten the repository
  three times and is invisible in every ordinary reading of a file. The two
  obvious detectors are each blind to a case the other catches: `git diff`
  renders an early NUL as `Bin … bytes` and a late one as ordinary text, and
  `git grep -lI` shares the same head sniff. Listing uncommitted files matters
  because `git ls-files` cannot see the file being written right now, which is
  the one most likely to have a NUL typed into it.

## 1.5.0

- **Fixed.** The cytoscape container declares `position: relative`, so
  cytoscape stops warning that it "can not use UI extensions properly"
  (#325). Harmless while this app draws its own React context menu positioned
  against the window, and a trap for whoever first reaches for a cytoscape UI
  extension and finds it mispositioned with the reason already printed and
  ignored on every session.

  **The blocked inline style in the same console is now identified**, which
  was the open half of that issue. It is cytoscape's own: it inserts a
  `<style>` element whose entire content is
  `.__________cytoscape_container { position: relative; }`, the session CSP
  refuses it, and the refusal is why the position stayed static and the
  warning fired. Confirmed rather than inferred: the hash the CSP names,
  `sha256-pgvDUBa4IjFA2yuSJ2cqcyxmNYJMborsd0ORcRv9vw8=`, is the SHA-256 of
  exactly that rule. It is deliberately **not** allowlisted. The rule it
  carries is the one now set directly, so permitting it would admit an inline
  style the application provably does not need.

- **Fixed.** A catalogue naming a kind its profile does not have is refused,
  rather than loading clean and asking a question that can never fire (#351).
  `loadQuestionCatalogue` validated the schema and the undeclared-wave check
  and nothing else, and it did not receive a profile at all, so a mistyped
  kind produced a question that read perfectly in the source and was dead on
  arrival. This is the first of the empty-set family found in three days
  where nothing visible was wrong anywhere: the others all produced a zero
  someone could look at, and this one produces a well-formed report with
  consistent counts and a question that is simply never asked.

  All three kind-bearing fields are checked, and two of them are easy to
  forget. A **trigger** kind that does not resolve never matches. A **subject
  selector** kind scopes the question to an empty set. A **wave gate** kind
  never holds, and since a closed wave carries no questions at all, one typo
  silently retires an entire wave and reads exactly like a wave legitimately
  waiting on the model.

  **The check is deliberately narrow, and the narrowness is the point.** A
  kind is refused only when its profile is loaded and the kind is absent from
  it, which is unambiguously a typo. A kind whose profile is not loaded at
  all is left alone: `core-enrichment` names four `yarramate/policy@0.1`
  constraint kinds, and that profile loads only when a document selects it,
  so those questions are dormant by design rather than broken. Reporting them
  would put four false positives on the catalogue this repository ships, and
  a check that cries wolf on its own catalogue gets turned off. Resolution is
  tested against the kind maps rather than a declared-kinds list, so a kind
  inherited through `extends` counts.

- **Fixed.** A visual session that cannot recompile the workspace says so,
  and keeps drawing the model that did compile (#349, ADR 0126). It used to
  say nothing at all: every view emptied while the rail kept its views, so
  the page read as a session over an architecture that had gone blank rather
  than one that had failed. That is what made the 1.4.1 patterns bug take ten
  minutes to diagnose instead of ten seconds - the compiler had a `YM419`
  naming the missing pattern, and the browser was the one surface that could
  not see it. Three paths were silent (a startup failure, a refused apply
  whose refresh also failed, and an unreadable source) and the fourth could
  not name the fault: `YMVS310` is built with a hardcoded path of
  `visual-session-server`, and the compiler's own diagnostics were discarded
  one function earlier. The browser now gets those diagnostics, with code and
  path and line, in the faults panel. That panel also moves out of the
  conversation column and over the canvas, into a rule that was written for
  it and had nothing rendering into it: a reviewer studying a diagram has no
  reason to look at the conversation to learn that what they are looking at
  is stale.

  **An unreadable source is no longer served as an empty workspace.**
  Compiling an empty source list *succeeds*, returning an empty graph rather
  than a failure, so swallowing a read error made a workspace the session
  could not read indistinguishable from one with nothing in it - reported as
  a healthy compile, with every view at zero subjects and nothing frozen.

  **Only a failure the runtime caused is fatal.** A post-commit failure still
  freezes the session; the others do not. A source going uncompilable because
  the reviewer edited a file or switched branches is an ordinary mid-edit
  state, not grounds to end a session holding staged work. The mounted editor
  gets the same treatment, where a batch that landed and left the workspace
  uncompilable previously reported `ok: true` and then silence.

- **Fixed.** The consumer docs published the wrong wire version. `docs/VISUAL-ADAPTER.md`
  and `docs/ROADMAP.md` both named `yarramate/visual-protocol/v4`; the
  constant and all three schemas have been at `v5`. A host embedding the
  editor and pinning what the doc said would pin a version the runtime does
  not speak.

## 1.4.1

- **Fixed.** A pattern document declared in a workspace manifest is
  actually loaded (#268). 1.4.0 added the `patterns` manifest category and
  the workspace loader resolved it — and **not one caller passed it to the
  compiler**. Ten source lists across the CLI, the visual session server,
  the browser host, the apply gate and the request builder each said
  `[...profiles, ...documents]`. So a workspace that declared a pattern
  compiled without it: every instance binding `parts` failed `YM419` for a
  pattern sitting in its own manifest, **every commit against such a
  workspace was refused** by the atomic gate, and a visual session
  recompiled to nothing and drew every view empty while the rail still
  showed the model. The feature was unreachable except by handing the
  compiler an explicit source list — which is exactly what every test did,
  which is why 1800 of them passed. `check`'s summary counts patterns
  rather than reporting them as profiles, and the contact-update fixture
  now declares its pattern and is compiled through its own manifest by a
  test.

- **Fixed.** `design`'s wave summary says which waves have not opened.
  It read `implementation 0 open` for a gated wave — the same empty-set
  flattery as the completion sentence directly below it, which 1.4.0
  fixed while leaving this line alone. It now reads `implementation not
  yet`. The sixth instance of the shape found in two days, and the second
  in this command. `progress.waves` in the JSON keeps its shape: a
  consumer wanting wave state reads an interrogation report, where
  `opened` is already required, and a third required field on a published
  format for a convenience summary is not worth the constructor break.

## 1.4.0

- **Fixed.** "No open questions" no longer reads as a finished interview
  when nothing was asked (#334). A catalogue whose waves are all gated shut
  reaches zero open questions without a single question having been put, and
  `design` then said *"Interview complete: no open questions. The model
  answers everything the catalogue asks"* — flatly false about a catalogue
  that asked nothing, in the sentence an agent reads to decide it is done.
  Both `design` and `ask` now check whether any opened wave carries a
  question before claiming completion, and say the interview has not started
  otherwise. This is the fourth instance of completion inferred from an
  empty set found in one day, across two codebases: a consuming product's
  wave rail, this repository's report renderer, that product's project
  dashboard, and this.

- **Fixed.** A wave that has not opened no longer reads as a finished one
  (#334). `ask` printed a bare `== Implementation ==` heading with nothing
  under it, which is visually identical to a wave whose questions are all
  closed — and the empty reading is the flattering one: "nothing
  outstanding here" rather than "nobody has been asked anything here". It
  now prints `not yet — this wave has not opened`. `docs/INTERROGATION.md`
  states the hazard for consumers, because the state is one this release
  created: a rail computing `done` as `answered === questions` ticks at
  zero, and both this renderer and a consuming product's wave rail had that
  fault on the day the gate shipped.

- **Fixed.** A blank project is no longer greeted with six questions about
  what it does not have (#334, ADR 0125). Measured against 1.3.0: a fresh
  `yarramate init` opened **nine** questions, six of them of the form "you
  have nothing of kind X" — including how the planned architecture becomes
  real, asked before anyone had named a subject. It now opens **three**, all
  motivation: why the system exists, who its stakeholders are, what
  constrains it.

  A wave may declare `opensWhen`, conditions that must all hold before it
  opens, written in the same vocabulary a question's trigger uses so a
  reviewer reads a gate the way they already read a trigger. The one new
  condition is `has-any-subject`. The gate belongs to the **wave** rather
  than to each question because "the implementation wave is premature" is
  one fact, not one per question in it — a per-question guard is only as
  good as an author's memory, and this fix exists because six questions
  shipped here unguarded while a consuming product cut two rather than
  guard them.

  A closed wave asks nothing: its questions are not evaluated at all, rather
  than evaluated and reported closed, so they reach neither the report nor
  the summary, and the wave reports `opened: false` — the third state a
  progress rail needs. `summary.questions` counts questions in opened waves
  only, so a blank model reports 3 of 11 rather than 3 of 51, forty-eight of
  which were never put.

  ADR 0120 survives intact: the gate is about the **model** having
  substance, never about a previous wave being answered, so a model that has
  started and declares no work keeps the question open and goes on saying
  nothing is changing. Wave order becomes load-bearing, which is what a wave
  was always claiming to be.

  Catalogue `core-enrichment` goes 1.2 to **1.3**, gating every wave after
  motivation. `INTERROGATION_SEMANTICS_VERSION` stays at **1**: the engine
  gained an optional field and a condition, and a catalogue using neither
  evaluates exactly as before. `yarramate/interrogation-report/v1` gains a
  **required** `opened` on a wave, so a consumer *constructing* one gains it
  at typecheck; reading is unaffected.

- **Added.** A mounted editor takes the host's questions, and what the host
  has already dealt with (#328). `LocalHostOptions` and `MountOptions` gain
  `catalogue` and `dismissed`. Until now a host could have the questions UI
  only by also running yarramate's `core-enrichment`, so a product with its
  own interview had to omit the section entirely and show its questions on a
  separate surface, away from the model they were about. The division this
  draws: **the engine is yarramate's and so is the UI; the questions belong
  to whoever adopted it.** A general modelling interview is right for this
  repository's own CLI and wrong for a product whose interview is about its
  own subject matter. A catalogue that does not load leaves the overlay
  absent rather than failing the mount, as before. `dismissed` covers what a
  supplied catalogue cannot: the editor evaluates the catalogue itself and
  cannot know a reviewer set a question aside with a reason recorded
  somewhere the editor cannot see, so without it the pane would go on asking
  a question the host had answered. Naming a `subject` dismisses the
  question for that subject alone; omitting it dismisses it wherever it
  appears. Dismissal decides what the pane draws and nothing else: the model
  is untouched and `ask --open` still reports the question, because the
  interview is not the editor's to settle. Neither field changes any
  published format, and a host that passes neither behaves exactly as
  before.

- **Added.** The connect palette narrows to a pattern's ports (#268 phase
  3, ADR 0124). Between two pattern instances an editor now offers only
  the relationship kinds *both* patterns port, rather than the ten of
  eleven the ArchiMate table permits between two groupings. That restores
  the guidance the table gives everywhere else, and it matches what phase
  2 actually expands: an offer wider than the intersection proposes edges
  that expand into nothing. Where either end has no ports there is no
  macro grain to speak of and the table's answer stands, and a narrowing
  that comes out empty falls back to the table rather than leaving the
  edge undrawable. A `CanvasNode` carries `portKinds`, the resolved
  profile context carries `patternPortKinds`, and
  `yarramate/visual-graph/v1` gains the field — a wire change. Reading a
  graph is unaffected, but **constructing** one is not: `portKinds` is
  required, so a consumer with `CanvasNode` object literals (test
  fixtures, most likely) breaks at typecheck until each gains the field.
  A named consumer reports three such files. A consumer validating
  against a pinned copy of that schema needs it upgraded alongside the
  package.

  **Folding needed no canvas mode.** Because a macro edge survives its
  expansion and stays an ordinary subject, a projection over the pattern
  kind with `relationships: between` already draws one box per instance
  with the macro edges between them. The fixture's `contact-update-apis`
  view is that fold, unchanged; what moved is that the servings it draws
  are now checked against the member wiring by the port rather than
  asserted in a description. A canvas *toggle* — collapsing clusters on
  whatever view is on screen — remains open as a convenience rather than
  a missing capability.

- **Fixed.** An expansion the relationship table forbids is refused
  (#268, ADR 0124). A port's landing pair was minted without being judged
  against the table, so a pattern could emit a relationship `check` would
  refuse if anyone had written it by hand — the one thing `check` exists
  to make impossible. Wiring never had this hole: its legality is settled
  when the pattern resolves, because the slot kinds fix both endpoint
  kinds. A port's cannot be, because the two ends belong to different
  patterns and neither knows the other's slots, so the pair is judged at
  expansion instead and a forbidden one is `YM404` against the macro
  edge. The macro edge itself is often perfectly legal while its landing
  pair is not — two groupings permit nearly everything — which is why
  nothing earlier caught it.

- **Added.** A port says where a macro edge lands (#268 phase 2, ADR
  0124). A pattern may declare `ports`, and a relationship authored
  between two pattern instances whose kind both patterns port is expanded
  to the canonical pair the ports name: out of the source instance's
  `out` slot, into the target instance's `in` slot. "System API serves
  Process API" is one authored line at the grain an architect thinks in;
  `sys-service serving prc-component` is what ArchiMate wants, and the
  compiler writes it. **The macro edge survives the expansion**, because
  it is an authored fact and it is what a collapsed view has to draw -
  the property every upward-abstraction attempt lost, where a view that
  collapsed to groupings drew no edges at all because the real ones ran
  between members. Expansion is idempotent as wiring is, so where the
  canonical pair is already authored nothing is minted: that is what
  turns the contact-update fixture's three prose assertions ("Met by
  salesforce-write-service serving contact-prc-api") into guarantees
  without changing a line of it, and divergence would now show up as a
  second edge rather than as a description nobody checks. Both ends must
  port the kind, so an unported kind between two instances stays an
  ordinary relationship. New diagnostic `YM421` for a macro edge whose
  landing slot is unbound. A pattern with no ports behaves exactly as it
  did after phase 1.

- **Added.** A pattern binds the parts it wires (#268 phase 1, ADR 0123).
  `yarramate/pattern/v1` is a new published format declaring the shape a
  concept kind promises: the slots an instance binds and the wiring the
  compiler mints between them. An architect authors an API once; canonical
  ArchiMate spells it as four elements and five relationships, and every
  earlier attempt to get the simple picture back derived it **upward**,
  which is lossy and has to guess. A pattern inverts it and expands
  **downward**, which is a compiler: same input, same output, no guessing.
  A concept gains an optional `parts` map and the workspace manifest a
  `patterns` category. Binding, not generation: a bound part keeps its own
  name, owner, evidence and every outside edge it already carries, and
  what the pattern removes is the wiring, which was ceremony. On the
  contact-update journey that is twelve hand-authored aggregations
  replaced by four `parts` blocks. Expansion is compile-time and lands in
  the graph; nothing is written back, so a pattern edited today re-wires
  every instance on the next compile. A minted claim is `declared` and
  sourced to the binding line that produced it, so `yarramate/graph/v2`
  does not move and the expanded graph stays indistinguishable from a
  hand-authored one, which is what lets the Archi and LikeC4 exports see
  pure ArchiMate without learning what a pattern is. Expansion is
  idempotent against authored wiring, so a model adopts a pattern without
  touching a line; the pattern then owns the pairs it wires, and a
  reversed or disagreeing relationship between such a pair is a compile
  error while edges to anything else stay free. A pattern whose wiring the
  relationship table forbids fails once, against the pattern, because the
  slot kinds fix both endpoint kinds. New diagnostics `YM315`, `YM416`,
  `YM417`, `YM418`, `YM419` and `YM420`; new guide `docs/PATTERNS.md`.
  Ports and macro edges (phase 2) and the canvas fold (phase 3) are
  unaffected and still to come.

## 1.3.0

- **Added.** A rule can name its exception (#267, ADR 0122).
  `yarramate/projection/v1` gains `query.exclude`, a list of subjects the
  query would otherwise select and the author has taken out. A facet view
  states a rule, and every interesting rule has an exception someone
  would rather state than abandon the rule for; until now the only ways
  out were to enumerate every subject by hand or to leave the unwanted
  one on the canvas. The exclusion is final: it is a concept facet and an
  endpoint veto, so `relationships: connected` cannot walk an excluded
  subject back in by the far end of a relationship, and relationships
  touching one are dropped with it. A relationship can be excluded by
  name too. It is also the first reason `explainProjection` reaches, so a
  subject taken out reads as taken out rather than as dropped by whatever
  rule would also have dropped it, and the query panel labels it "Taken
  out of this view". Naming a subject no facet selects is allowed and
  inert until the model grows into the rule. The LikeC4 export inherits
  all of this without change, since it evaluates the query rather than
  translating it.
- **Changed.** `Remove from view` and `Add to this view` are offered on a
  view that describes its subjects with facets (#267, ADR 0122), where
  the whole View group used to vanish. It was absent on half the authored
  views of the contact-update journey. On a faceted view, removing names
  the subject in `exclude` and adding lifts an exception the view already
  holds; adding a subject the facets never selected is still not offered,
  because that would need an `include` tier and writing it into
  `subjects` would quietly convert the rule into a list. The changeset
  tray reports what happened to the VIEW rather than to the list, so a
  name arriving in `exclude` reads as the subject leaving.
  `activeViewMembership` changes shape accordingly, from a list or `null`
  to a union naming which kind of view it describes; `null` now means
  only that no view is active.

- **Changed.** A view says which way it runs, and the canvas listens
  (#274, ADR 0121). `presentation.direction` has been in
  `yarramate/projection/v1` all along and the LikeC4 export has always
  honoured it; the canvas pinned `elk.direction: DOWN` and took no
  argument that could say otherwise, so the format declared something one
  of its two renderers silently discarded, and `docs/VISUAL-ADAPTER.md`
  said both things in two different sections. The pin's reasoning was
  right for a layer-band view and wrong for a deployment realization
  chain or a fan-out, so it keeps the default rather than being the only
  answer: `top-down` maps to `DOWN`, `left-right` to `RIGHT`, and a view
  that declares nothing still runs top-down. Direction is derived from
  the active view the same way `nesting` is, restored to the default on a
  view that omits it rather than carried across from the view before, and
  a direction edit re-arms the relayout so the canvas cannot keep the
  geometry of a direction the view no longer declares. There is still no
  direction control on screen: the view declares it, and a save carries a
  declared direction through untouched.
- **Changed.** Node placement is now `NETWORK_SIMPLEX` rather than ELK's
  `BRANDES_KOEPF` default, on every view (#274, ADR 0121). Adopted on a
  sweep of every authored view in the repository, the six contact-update
  journey views and the self-model's twenty-two, rather than on the
  single 8-subject view the proposal opened with. Holding direction
  `DOWN`: total edge length across the 28 views falls from 1.46M px to
  987k, summed layout width narrows 15%, and crossings move from 1888 to
  1821, fewer on ten views, more on three, unchanged on fifteen. The
  three that pay crossings are the three largest and each buys 12 to 40%
  less edge with them. Every view's drawing changes; no saved layout
  does, since a saved layout is applied over the result.

- **Added.** The interview asks about what is not there (#272, ADR 0120).
  Every question that fired before anchored on a declared subject, so a
  kind with zero subjects could not be asked about and a whole absent
  layer read exactly like a covered one: the GitLab FOSS run closed at 3
  open items with the strategy layer empty, 559 feature-flag definitions
  unasked, 62 domain events unmodelled and a live migration unrecorded.
  Catalogue `core-enrichment` goes 1.1 to 1.2 (additive, every question
  `since: "1.2"`) with five workspace-scoped presence questions:
  `no-capability-declared`, `no-event-declared`, `no-artifact-declared`,
  `implementation-path-missing`, and `no-contract-declared`, the last
  gated on `exists-linkage` so a model where nothing interacts is not
  asked what governs the exchange. An unanswered presence question is
  information rather than noise: an architecture genuinely at rest keeps
  `implementation-path-missing` open, and that is the model saying
  nothing is changing. Also `capability-uncited` (a capability is the
  layer with no code to point at, so its citation is the only thing an
  audit can grade it against), and `states-undefined` now carries an
  `askPlain` phrasing and points at the migration plan or target design
  a repository already holds in-tree. `subjects-near-duplicate` names
  succession as its third honest answer; a separate succession question
  was assessed and not built, with the reasoning in the ADR.
- **Added.** `unchallenged-evidence`, the one interrogation condition
  that reads the workspace's evidence overlay rather than the compiled
  graph (#272, ADR 0120). It holds where the overlay records
  observations and every one is a frictionless confirmation, meaning no
  contradicted, unknown or not-observed result and no recorded search,
  because 39 confirmations in a row are not evidence of agreement but
  evidence that nothing was put at risk. A recorded search closes it
  even on a `confirmed` result: a confirmation resting on the empty
  search ADR 0107 made auditable has tested a claim it might fail. An
  absent or empty overlay stays quiet. `ask` and `design` now load the
  workspace's declared evidence and pass it to `evaluateCatalogue`,
  whose new trailing parameter is optional, so a consumer of the pure
  engine that passes nothing gets exactly the report it got before. The
  visual hosts read no evidence today and so omit this one question from
  the canvas nudge overlay, recorded in the ADR as follow-up. The
  trigger union in the three published schemas gains a branch, so a
  consumer validating a 1.2 report against a pinned pre-1.2 schema copy
  will reject a trigger it has never seen.
- **Fixed.** Recorded probes survive the evidence loader (#272).
  `loadEvidence` rebuilds each observation field by field and the
  rebuild dropped `searched` and `measured`, so through the real load
  path `reconcile` counted every `not-observed` as an unsupported
  absence however carefully its author recorded the search that came
  back empty, and the searches ADR 0107 exists to make auditable reached
  nothing that reads them.

- **Added.** The mounted viewer accepts the host's per-subject marks
  (#314, ADR 0119). `mountEditor` gains
  `decorations: Record<subjectId, 'added' | 'removed' | 'changed'>`
  (concepts and relationships alike) and the returned handle gains
  `setDecorations(decorations)` on the #297 pointer bridge, so a live
  comparison replaces the map wholesale — never a merge, `{}` clears.
  Comparison SEMANTICS stay host-side by design: the viewer renders
  marks and never diffs, which is what lets a host with its own
  comparison model (ApertureX's published-snapshot diffs) delete its
  parallel renderer and use the one viewer for authoring, read-only
  viewing (#298) and decorated comparison. Rendering is the faults
  mechanism — `deco-*` classes, stylesheet rules — with added in the
  eucalyptus token, removed in the quiet ink-grey with a dash, changed
  in the ochre, and never the failure red, which faults own. Unknown
  ids are silently inert; decorating is reading, so `setDecorations`
  works under `readOnly` and before the first model frame. Precedence
  is declared once: a fault outranks a decoration outranks selection —
  and ordering the fault rule last makes the failure red real on
  faulted edges, whose line colour the base edge rule had silently won
  back (cytoscape resolves style by declaration order alone). The
  vocabulary is closed at three and the viewer draws no legend — the
  host owns what a mark means — both recorded as excluded options in
  the ADR, alongside a session-server equivalent as follow-up.

- **Fixed.** The rail's filter judges a subject the way the canvas
  quick filter does, and its counts say what survives (#317,
  completing the two asks #307 deferred out of #316). Parity: the
  tree's own matching restated the predicate with `id` missing, so
  id-shaped input — `cep` for `cep-salesforce` — emptied the tree
  while the canvas kept drawing; the predicate #316 extracted
  (`subjectMatchesQuickFilter`) now lives in a small pure module,
  `subject-filter.ts`, imported by the canvas and the tree model
  alike, because `view-tree-model.ts` keeps its no-React/no-cytoscape
  discipline and merely loading `graph-canvas.tsx` registers
  cytoscape-elk. The rail keeps its one extra: a folder or layer
  label that matches still shows everything it holds, which the
  canvas has no counterpart for. Counts: while the tree filter
  narrows, the active view's row counts the drawn subjects that
  survive the text (an honest zero included), the "All subjects" row
  counts the survivors across the model, and a landed view whose
  subjects live only in the server's semantic graph shows no number
  at all rather than a full count the narrowing has made wrong — the
  same honesty as a staged new row's missing count. Group rows
  already list only survivors, so their counts follow. With no filter
  text every count is exactly what it was.

- **Fixed.** A second staged subject survives beside the first when
  their names slug to the same id (#315). `proposeConceptId` built its
  taken set from the landed graph alone, so with the first draft still
  staged the second proposed the identical id and the editor's
  replace-by-target staging swallowed it: no row, no error, no toast.
  The same blind spot #313 closed for `proposeRelationshipId`, noted
  there as out of scope; this completes that fix for the concept path
  with the same shape. `proposeConceptId` and `draftConcept` now take
  the ids a pending changeset already claims (`stagedSubjectIds`
  collects them), the Add-subject form threads them through a required
  `reservedIds` prop the way the connection panel does, and the second
  subject stages as `…-2`, which lands and compiles cleanly.

- **Fixed.** Disconnected subjects pack into a readable grid, and the
  canvas grows zoom and fit controls (#308). Layout: with 54 subjects
  and no relationships — the natural order when transcribing a client
  register — every subject is its own ELK component, and the packing
  was driven by `aspectRatio: cy.width() / cy.height()`, a default
  cytoscape-elk injects into the option bag it forwards to ELK
  verbatim: the viewport's momentary shape, NaN on a headless
  instance, and small enough at mount to break one component per
  packing row — a single 172x6942 column auto-fitted to zoom ~0.10,
  every node an unreadable sliver. `buildLayoutConfig` now pins the
  bare `aspectRatio` key (the same spelling, so the injection is
  replaced at cytoscape-elk's own merge rather than raced as a second
  key) at 2.5, measured to land drawn ratios of 1.6–2.2 across
  9/20/54/120 disconnected subjects — nine make a 3x3 grid — while a
  connected graph's layout is untouched, since component packing never
  reaches a single-component graph. Direction stays DOWN; #274 is
  deliberately held. Controls: the canvas's only zoom affordance was
  wheel zoom at a tenth sensitivity, undiscoverable and near-immobile
  without a wheel, so it now carries a zoom in / zoom out / fit
  cluster bottom-right — the free corner. A press steps the viewport a
  quarter about its own centre, clamped against runaway presses and
  left standing as the reviewer's own framing; Fit is #307's
  `fitVisible` by hand — frame the visible set without moving a node —
  and records as automatic framing, so a later panel resize may
  re-frame it the way a layout's own fit is re-framed.

- **Fixed.** A filter that matches nothing no longer blanks the canvas
  silently, and the survivors of one that matches come into view
  (#307). Three mechanisms, one field report. Refit: a quick-filter
  keystroke changed visibility without re-framing, so a surviving node
  kept its register-scale coordinate and drew a few pixels tall,
  indistinguishable from an empty canvas; the canvas now fits the
  viewport to the visible set on every quick-filter change (a fit,
  never a re-layout: nodes keep their positions, dragged ones
  included). Honesty: an empty result now says so where the subjects
  would be, as a centred status pill naming the narrowing that caused
  it, with the way out beside it: Show all for a standing query whose
  match set draws no subject (a view-sourced one included, which the
  top-left pill deliberately stays silent about), Clear filter for
  quick-filter text that zeroed an otherwise drawn set. Fallback: the
  local host answered `filter.query` with `matchedIds: []` whenever
  the workspace did not compile, a claim that every subject failed the
  query; it now refuses with `YMVS318` and leaves the last good model
  standing, the same posture its own `recompile` takes.

- **Fixed.** A second relationship between the same pair stays visible
  (#306). Two defects, one report. Drafting: `proposeRelationshipId`
  built its `taken` set from the landed graph alone, so with the first
  draft still staged the second proposed the identical id and the
  editor's replace-by-target staging swallowed it — no row, no error,
  no toast. `proposeRelationshipId` and `draftRelationship` now take
  the ids a pending changeset already claims (`stagedSubjectIds`
  collects them), so the second parallel edge stages as `…-2`, which
  the schema — no uniqueness on the (from, kind, to) triple — lands and
  compiles cleanly. Rendering: taxi routing is deterministic from the
  endpoints alone, so parallel edges, once landed, drew exactly on top
  of each other and read as one line. Members of a parallel pair (in
  either direction) now carry a `parallel` class whose `bezier` curve
  style cytoscape separates automatically; single edges keep
  `round-taxi` untouched, and an edge consumed into nesting never
  counts toward a pair.

- **Added.** The host can point at the canvas (#297). The handle
  `mountEditor` and `mountEditorWith` return grows three methods beside
  `unmount` — `select(subjectId)`, `openDraft({ kind? })` and
  `startConnection(fromSubjectId)` — each the programmatic twin of a
  gesture the surface already has: a canvas tap (the same action and
  normalization, which also scopes Open questions to the subject), a
  palette pick (the kind seeds the same Add-subject dialog, #295), and
  the inspector's Connect (the relationship-with-one-endpoint-fixed
  affordance a question card's trigger describes, ADR 0110). Every
  method returns whether it acted: false, never a throw, for an id the
  model does not name, a model that has not arrived — the handle before
  the shell's first render or after disposal included — and, for the
  two that reach for the pen, a read-only mount (#298); selecting stays
  allowed in a viewer, because selecting is reading. Never a second
  write path: anything the opened affordances stage still lands through
  the changeset, and the `EditorHost` seam is untouched — selection is
  client state, so the bridge is an `onReady` prop on `App`, not a
  protocol input. The released `{ unmount }` shape is extended
  additively, so existing embedders stand unchanged.
  [ADR 0118](docs/adr/0118-the-host-can-point-at-the-canvas.md).

- **Added.** A mounted editor can refuse the pen (#298). `mountEditor`
  gains `readOnly?: boolean` (default `false`) and `mountEditorWith` a
  trailing `readOnly` parameter, so a host can render a frozen snapshot
  with the authoring surface's own visual language. Read-only keeps
  everything that reads — the canvas, selection, the quick filter, view
  navigation, live query narrowing, open questions, the properties
  facts (rendered as values where the editable forms stood), Export PNG
  and the session-local layout Discard — and every affordance that
  stages or commits is absent, not disabled: no Add subject, no
  palette or changes sections (stripped from whatever `sections` names;
  the read-only `mountEditor` default is `['properties', 'questions']`),
  no Connect/Delete, no Stage view change, no new/rename/duplicate/
  delete menu items, and a drag still moves a node but writes no
  layout. A UI posture only: the host's store refuses writes on its own
  authority, and the two defenses are independent. The session shell
  and the `EditorHost` seam are unchanged.
  [ADR 0117](docs/adr/0117-a-mounted-editor-can-refuse-the-pen.md).

- **Added.** A kind palette the canvas accepts by drag (#295). A `palette`
  section leads the right column, listing the profile's concept kinds —
  the same `vocabulary.conceptKinds` the Add-subject dialog compiles its
  Kind select from — grouped into layer bands by core lineage, each row
  carrying the glyph the canvas draws for that kind. Dragging a row onto
  the canvas (a custom `application/x-yarramate-kind` payload, so stray
  text drops stay inert) opens the existing Add-subject dialog with the
  kind preselected; clicking a row does the same without the drag. The
  palette holds no armed mode and the plain openers still start with no
  kind chosen; the drop position is converted to model coordinates and
  handed up but deliberately not carried into the staged result —
  placement belongs to the layout system. Hosts opt in or out through
  the `sections` vocabulary, like every other section.
  [ADR 0116](docs/adr/0116-a-kind-is-picked-up-not-remembered.md).

- **Added.** The right column can leave (#294). A hide control on a slim
  rim above the section stack collapses the entire column — sections,
  splitters and separator — and gives the canvas the full width; the
  canvas refits through the `ResizeObserver` it already reframes with. A
  thin reopen strip stands where the column stood, and it carries the
  attention a hidden column would have shown: the chat unread count
  (`attention.received` now counts arrivals while the column is hidden,
  not only while the chat section is shut) and a marker while the agent
  is waiting on a choice, both also spoken in the strip's accessible
  name. Reopening restores the previous width, sections and splitter
  heights intact — `hidden` lives in
  `VisualWorkspaceState.conversation` beside the width, moved by
  `conversation.toggled` beside `conversation.resized`, and a resize
  arriving while hidden is ignored. Host-supplied `sections` behaviour
  is unchanged; a keyboard shortcut is deferred.
  [ADR 0115](docs/adr/0115-the-right-column-can-leave.md).

- **Fixed.** A staged view is visible in the rail, marked (#299). The view
  tree now merges the pending changeset's view operations over the landed
  views: a staged new view — and the folder it declares, which is how "New
  folder…" becomes visible at all — renders at once with a quiet `staged`
  chip; a staged overwrite marks the existing row and shows what will land;
  a staged delete marks its row rather than hiding it. Nothing is stored:
  the tree derives from `pendingChangeset`, so discarding the operation is
  the revert and committing converts staged rows to ordinary ones. In the
  same flow, a save dialog opened with a folder preset ("New folder…", "New
  view in this folder…") disables plain Save — the overwrite carries the
  active view's own folder by design, so it was the one button that could
  silently drop the folder just named; Save As New, which adopts it, is the
  action left standing.
  [ADR 0114](docs/adr/0114-the-rail-shows-staged-intent-beside-landed-truth.md).

- **Changed.** A saved layout is visible, view-scoped, and discardable
  (#273). A per-view layout sidecar silently re-pinned every relayout — an
  experimental relayout moved 0 of 16 nodes with no hint why — and a stale
  sidecar could scatter a 20-subject view across coordinates saved for all
  37. Now a sidecar entry for a subject the active view does not draw is
  inert (`applySavedPositions` pins only drawn nodes), and whenever a saved
  layout is actually in force the canvas shows a standing "Saved layout in
  force" pill with a **Discard** affordance. Discard is session-local: the
  canvas stops honouring that view's sidecar and runs a fresh layout; the
  sidecar stays on disk (deleting it is a staged write), and the reviewer's
  next drag-save re-arms the pin with their own fresh layout. Pruning stale
  sidecar entries on view save is deferred.
  [ADR 0113](docs/adr/0113-a-saved-layout-is-visible-and-view-scoped.md).

- **Added.** `yarramate init` names the workspace after its directory
  (#275). The seed document and workspace manifest ids derive from the
  target directory's basename, slugified to the id grammar both schemas
  share (lowercased, non-alphanumeric runs collapsed to single hyphens,
  trimmed) and validated against it, with `main` kept as the fallback
  when the basename yields nothing usable (`.`, an all-symbol name, a
  digit-led slug). `init .` resolves the cwd first, so the first
  `reconcile` report says the project's own name instead of
  `workspace: main`. The seed file path and the AGENTS.md/CLAUDE.md
  pointer are unchanged.
  [ADR 0112](docs/adr/0112-init-names-the-workspace-after-its-directory.md).

- **Fixed.** `yarramate reconcile` accepts `--json` (#275). Bare
  reconcile already emits JSON, but the flag was rejected with the usage
  screen and exit 2 while `design`, `check`, and `ask` all accept it —
  the worst of both for a harness scripting "add `--json` to every
  verb". It is now accepted as a no-op with byte-identical output, and
  the usage string says so.

- **Added.** The canvas carries the interview's nudges (#292). Every visual
  host now evaluates the shipped question catalogue per successful recompile
  and ships the result beside the graph; the editor draws a quiet count chip
  on each subject with open questions, and an **Open questions** section
  that scopes to the selected subject — with the workspace-scoped questions
  (`outcome-missing` and kin, which name no subject) shown when nothing is
  selected. A fourth presentation toggle, "Open-question badges", sits
  beside lifecycle/evidence/ownership; zero draws nothing, and the chip
  never borrows the failure palette — an open question is the catalogue
  deepening honestly (ADR 0063), not a defect.
  [ADR 0111](docs/adr/0111-the-canvas-carries-the-interviews-nudges.md).

  The overlay rides the internal rendered-model wire contract, never
  `CanvasNode`, so the published canvas-graph schema and every direct
  consumer of `projectGraphForCanvas` are untouched, and a host that ships
  no overlay (an older or embedded `mountEditorWith` host) produces a
  canvas identical to before. Derived per landed commit and never stored;
  the overlay carries the catalogue `id@version` and the engine `semantics`
  stamp (ADR 0106).

- **Fixed.** The Add-subject popover clears the canvas toolbar, and its
  labels reach their controls (#296). The popover opened at the toolbar's own
  corner one stacking layer below it, so the filter bar painted over the Name
  field's label; it now opens below the toolbar's row and stacks above it.
  And the dialog's Name/Kind/Document labels carry explicit `for`/`id`
  associations, so `getByLabel`-style queries and screen readers resolve
  them; the other dialogs (save-view, prompt, confirm) already had theirs.

## 1.2.0

- **Added.** An open question carries its machine-readable answer shape
  (#289). Every interrogation-report question and design step now carries
  `trigger`, the catalogue conditions that opened it, verbatim — so a
  consumer builds its answering affordance (a prefilled form, an
  operations stub) from the report instead of re-deriving the shape from
  its own catalogue copy and drifting from engine semantics. The human
  `yarramate design` output prints a prefilled `yarramate/operations/v1`
  skeleton when the trigger maps unambiguously onto one operation
  (`no-subject-of-kind` → `add-concept`; `missing-relationship` →
  `add-relationship` with the direction-fixed endpoint prefilled).
  [ADR 0110](docs/adr/0110-an-open-question-carries-its-answer-shape.md).

  Compatibility: `trigger` is required and the report and design-step
  schemas use `additionalProperties: false`, so output from this version
  fails validation against pinned pre-change schemas. Consumers that
  upgrade the package and its published schemas together are unaffected.
  No semantics bump: no answer changes (ADR 0106's rule).

## 1.1.0

- **Added.** A succession can be partial. `supersedes` accepts
  `{ subject, inRespectOf }` beside the bare id, and the interview asks for the
  respect when a subject supersedes a predecessor that is still current
  (`unscoped-succession`, catalogue 1.1).
  [ADR 0109](docs/adr/0109-a-succession-can-be-partial.md).

  Every succession the field could express was total. A shipped model claimed
  Zoekt superseded the Elasticsearch indexer while the source it was built from
  says Zoekt "does not replace" it for any scope but code search. The prose
  carried the qualifier and the field could not, and `ask --compare` reads the
  field, so the declared target architecture became the deletion of a component
  nobody is deleting.

  A selector may now omit `kinds`, which selects every concept: succession can
  be declared on any subject, and enumerating the kinds that may carry it would
  be a list nobody can keep right. Additive; the bare succession form and every
  existing selector are unchanged.

- **Added.** A declared constraint can be checked. A subject may carry
  `forbids`, naming relationship shapes it rules out, and a violation is a
  `check` error (YM415).
  [ADR 0108](docs/adr/0108-a-constraint-nothing-tests-is-a-comment.md).

  ADR 0083 found that a kind nothing constrains is a label; the same held one
  level up. A shipped model declared "no component reads repository storage
  directly", recorded three edges doing exactly that, and passed
  `check --strict`. Its only wiring in the graph was two `association` edges.

  Deliberately narrow: forbid a relationship kind between named endpoints, with
  exceptions. That covers "everything goes through X" and needs no traversal,
  so it stays inside the no-derivation boundary. Additive, and a new field, so
  no existing model can violate a rule it never declared.

- **Added.** An absence can now be audited. A `not-observed` observation may
  record `searched`, the globs and greps that found nothing, and any
  observation may record `measured`, a figure with the method that produced it.
  `reconcile` counts the `not-observed` observations naming no search as
  `summary.unsupportedAbsences` and names each in `notes`.
  [ADR 0107](docs/adr/0107-a-recorded-search-makes-an-absence-auditable.md).

  Every evidence result except one is checkable by something. `not-observed`
  asserts a negative about a tree nobody read exhaustively, and its message was
  free prose nothing could test, which is how a shipped model asserted that a
  component had no client in a tree containing a class named after it. Its
  locator resolved; the locator and the assertion were about different things.

  **yarramate does not run the recorded probe.** It has never resolved an
  evidence locator, and gaining the ability to read a foreign tree and execute
  patterns from a committed file is a separate decision. Recording comes first,
  because the data has to exist before running it means anything.

- **Added.** An interrogation report says which engine answered, not only which
  catalogue asked. `semantics` carries the version of condition evaluation
  itself, exported as `INTERROGATION_SEMANTICS_VERSION`, and it changes only
  when an existing question's answer can change for an unchanged model. It is
  not the package version: every patch bumps that and almost none change what a
  condition means, and a signal that fires on noise gets discounted.
  [ADR 0106](docs/adr/0106-a-report-says-which-engine-answered.md) records the
  reasoning and what was deliberately left out.

  A consumer holding stored answers can now tell an engine change from a model
  change. Before this, it could attribute a flipped answer to the model, or to
  the catalogue via `since`, but not to the engine, which is what ADR 0097 did
  when it replaced four aspect rules with the ArchiMate 3.2 table and began
  answering `missing-relationship` differently for unchanged models.

  **Compatibility.** `semantics` is required, and the report schema and its
  copy inside `ask-result` are both `additionalProperties: false`, so **output
  from 1.1.0 fails validation against a pinned pre-1.1.0 schema**. The schemas
  ship with the package and move with it, so only a consumer pinning a schema
  copy independently of the runtime is affected. `design-step`, `reconcile`,
  `check`, `rtm` and `apply` are unchanged.

  The promise is enforced rather than remembered:
  `test/interrogation-semantics.test.ts` exercises every condition against a
  fixture and fingerprints the answers, so changing what a condition means
  fails the suite and names the version to bump.

- **Added.** The interrogation engine is public API. `evaluateCatalogue`,
  `loadQuestionCatalogue`, `renderQuestion` and `renderInterrogationReport`
  are exported from the package entry, with the catalogue and report types
  named alongside them (`QuestionCatalogue`, `CatalogueQuestion`,
  `CatalogueSelector`, `CatalogueCondition`, `CatalogueLoadResult`,
  `InterrogationReport`, `InterrogationSummary`, `ReportWave`,
  `ReportQuestion`, `OpenSubject`). The question-catalogue and
  interrogation-report schemas were already published, so the contract was
  legible to consumers who had no way to run the engine behind it.

- **Added.** `yarramate/interrogation`, a subpath carrying that engine on its
  own. The `.` barrel reaches `node:fs`, `node:path` and `node:child_process`
  through workspace loading, the filesystem source store and git-derived
  attestation staleness, so a consumer evaluating catalogues inside a Worker
  or a Durable Object could not take the engine from it without dragging Node
  in behind. The subpath is pinned free of Node builtins by the same purity
  test that guards `yarramate/adapter/visual-graph`, and reaches the compiler
  for types only. Prefer it wherever the runtime is not Node.

  No CLI porcelain joins either surface: a command runner takes a working
  directory and returns an exit code, which is not a contract this package
  offers. A test pins that too.

## 1.0.0

- **Added.** The mountable visual editor (#252):
  `yarramate/visual-app` exports `mountEditor`, `mountEditorWith`, and
  `createLocalHost`, with styles at `yarramate/visual-app/styles.css`. Its
  self-contained browser engine mounts over a caller-owned synchronous
  `SourceStore` and resolved workspace; the caller declares the right-column
  sections and normally omits `chat` when no agent exists. The supplied
  `yarramate-visual` socket/session path is unchanged.

- **Changed.** The right column is a stack of collapsible sections — element
  properties, changes, chat — split by handles a pointer or the arrow keys can
  drag, with chat pinned at the foot (#249). There is no open/closed mode for
  the column any more: a shut section header still says what is behind it (the
  selected subject, the staged count, whose turn it is) where a shut column
  said nothing, which is also why an unread count now appears only while
  **Chat** is shut.

- **Breaking.** The command strip carries identity and nothing else. Its
  controls went to the things they act on: the **quick filter** to the canvas
  it narrows, **Save view** to the form the rail and the menus already open,
  **End** to the chat section that owns the conversation. The **Details**
  disclosure is gone — it only ever revealed one sentence, and a sentence about
  what the session *is* now sits beside the name. **Conversation** is gone with
  the mode it toggled.

- **Changed.** `End` is **Return to agent**, which is what it always did — its
  own notice has always read "Returning control to the main agent". One button:
  the design draws `End session` beside it for a handback that leaves the
  session live, nothing can do that yet, and a button that claimed to would be
  lying about the lifecycle.

- **Changed.** **New view…** seeds from the query on screen instead of clearing
  it first. Saving a view is keeping what you are looking at, and the strip
  button that used to do that is gone; this reverses the call #245 made when
  the menu item was the only way to reach the form.

- **Changed.** A folder is something the author declares, not where the file
  sits (#261, ADR 0104). `presentation.folder` on a projection and `folder` on
  a concept, both labels nested with `/`, both optional, neither resolved
  against anything. View folders used to be derived from the directories their
  projections happened to occupy, which made the filesystem the author of the
  organisation: a workspace could not name a folder without moving files, could
  not name one at all if its manifest patterns reached no subdirectory, and
  "New folder" meant either refusing the ordinary case or editing the author's
  manifest (ADR 0043). A label answers all three, and it is the word
  `yarramate/likec4-project/v1` already uses for the same thing (ADR 0067).
  **Path derivation is gone**: a workspace that sorts projections into
  directories keeps loading, and its folders flatten until it declares them.

- **Added.** The Model tree groups by a declared folder. Layer stays the
  default — derived from the kind, always correct, so a model nobody has
  organised is grouped exactly as it was — and a declared folder **overrides**
  it rather than sitting beside it, because a subject in two groups is one the
  reviewer finds twice and edits once. A folder compiles to a
  `yarramate/organisation/folder` claim carrying a **value**, not a reference:
  a folder is an organising word, not a subject that can be related, owned or
  reported on.

- **Added.** **New folder…** in the rail and canvas menus. It names the folder
  and opens the save form with it filled in — a folder no document declares is
  not a folder, so naming one and putting the first view in it are one motion.

- **Fixed.** A committed query edit re-asked the query the browser was holding,
  which is that query as it was — the same defect the `view` source had, and
  the query tab's `editor` source needed the same answer.

- **Added.** A collapsible tabbed panel along the foot of the canvas column,
  with the view's query as its first tab (#248). The facets that used to sit in
  a dropdown *over* the diagram they were narrowing now sit under it, beside a
  live match count, the subjects the query drops with the facet that dropped
  each one, and the projection document the query resolves to — serialised by
  the same `yaml` the runtime writes it with, so what the reviewer reads is
  what a commit would put on disk. Collapsed at rest, and the tab strip still
  carries the match count, so a shut panel is not a silent one. **A query edit
  stages a `write-view`** rather than saving, so it lands in the same batch as
  every other change; the edit is filtered under a new `editor` source, which
  leaves the view's name standing in the tree while its query is being changed.
  The count is of SUBJECTS, not of the match set: `matchedIds` names concepts
  and relationships together, and counting it whole reports five for three
  components with two relationships between them.

- **Added.** `explainProjection`, beside `evaluateProjection`: every concept a
  query leaves out, and the facet that left it out. The concept filter is now
  one ordered list of named facet checks hoisted into a `conceptSelector` that
  both functions read, so the reason the editor shows and the set the canvas
  draws can never come from two readings of one query. A subject is reported
  against the FIRST facet that rejects it, in the order the query applies them:
  a list of every reason is a list nobody reads. `filter-result` frames carry
  the exclusions as `excluded`; the published `yarramate/projection-result/v1`
  is unchanged, because this is a question about a query rather than part of
  what a projection is.

- **Fixed.** A commit from the visual editor died on any workspace that
  declares a profile. `planOperations` gathered documents, projections,
  evidence and adapter mappings and left the PROFILES out, and
  `applyOperations` reads nothing it is not handed (ADR 0100) — so the compile
  inside it was shown an empty string where a profile should be, which parses
  to `null`, and the compiler asked that `null` for its `profile`. The browser
  reported `YMVS307 Cannot read properties of null` and nothing landed. Every
  fixture in `apply-operations.test.ts` declared `profiles: []`, which is
  exactly why a green suite never saw it; this repository's own workspace
  declares one, so the visual editor could not commit anything to it at all.

- **Added.** Creating a subject puts it in the view that created it (#255). A
  view that enumerates `subjects:` cannot match a subject that did not exist
  when the list was written, so creating one now stages two rows — the model's
  `add-concept` and the view's membership — and the tray tells them apart:
  `write-view · Payment flow · +fraud-screening`, badged `view`. **Remove from
  view** and **Add to this view** stage the same amendment from the subject and
  Model-tree menus, in the view group, above the model's and well away from
  **Delete from model…**. Neither appears for a view that describes its
  subjects with facets, because there is no list to edit.

- **Fixed.** A commit that landed a change to the active view's own query
  re-asked the query the browser was holding, which is that query as it was.
  The commit reported success, the projection on disk named the new subject,
  and the canvas did not change. The view's query is now re-read off the model
  frame that replaced it.

- **Fixed.** A commit that wrote both model documents and projections reported
  only the model's half: "Committed · 1 file" where two landed. Core names the
  documents it rewrote, and the projections went out in the same `writeAll`.

- **Added.** View CRUD from the rail's context menu (#246): **Rename**,
  **Duplicate**, **New view in this folder**, **Copy projection path**, and
  **Export PNG** on the canvas. Rename and duplicate stage a row like every
  other change, so both are visible before they land and undoable after.
  **A rename changes what a view is called and moves nothing**: a projection's
  id decides its filename *and* keys its layout sidecar
  (`.yarramate/visual-layout/<id>.yaml`), so a rename that carried the id along
  would silently orphan the positions the reviewer dragged. Duplicating keeps
  the source's folder and takes a free id; it does not inherit the layout,
  because that is keyed by id and a copy is a different view.
  A view saved *in this folder* names its folder by pointing at a view already
  in it, which is also what makes the folder one the manifest demonstrably
  reaches.

- **Breaking.** Saving a view is a staged change, not a write. `view.save` is
  gone, and a commit carries `viewOperations` beside its model operations
  (`yarramate/visual-protocol/v5`, ADR 0103). Saving used to compose a
  projection and `writeFileSync` it the moment the reviewer pressed Save:
  outside the changeset, so it could not be undone; outside ADR 0093's
  staleness pin, so it overwrote a projection someone else had edited without
  noticing; and outside the batch, so a view and the subjects it shows could
  not land together. All three are closed by one mechanism, and the
  confirm-before-overwrite dialog goes with them — a staged overwrite is a row
  the reviewer can read and discard before it lands, which is a better answer
  than a dialog. **Delete a view** from the rail's context menu, behind the
  same rule every model-destructive item sits behind.

- **Breaking.** A `PendingWrite` with a `null` source removes the document
  (ADR 0103). `SourceStore` could create and replace but not remove, so nothing
  in the engine could take a document away and a view rename — a write plus a
  removal — could not be expressed at all. A removal lands in the same
  all-or-none batch under the same compare-and-swap, and must name the revision
  it was staged against: `expected: null` on a removal asks to remove a
  document on condition it is not there, and is refused rather than treated as
  a success.

- **Added.** A commit lands the model and the views as **one** `store.writeAll`.
  `landOperations` splits into `planOperations`, which returns the writes a
  batch would make, and the visual runtime merges its projection writes into
  that batch — so a view and the subjects it shows arrive together or not at
  all, without making a presentation artifact into a semantic operation.
  `yarramate/operations/v1` is unchanged, and Core keeps its invariant that a
  projection is never an operation's own target.

- **Added.** A view saved where the manifest's patterns cover no projection is
  refused rather than written. This repository's own manifest uses
  `projections/*.yaml`, which reaches no subdirectory, so the first view saved
  into a folder would otherwise be a file the workspace silently never loads
  (ADR 0043 names the same trap for `new projection`).

- **Fix.** Pressing Commit on a changeset holding only a staged view did
  nothing, and said nothing about why: the button's guard asked whether the
  model's operation list was empty rather than whether the changeset was. Found
  by staging a view in a browser and pressing the button, not by any test.

- **Added.** Right-click menus on a subject, a relationship, the empty canvas
  and a row in the rail. Every one of them obeys one rule: **operations that
  edit the view are separated from operations that edit the model**, under
  named headings, with anything model-destructive last, behind a firm rule, in
  `--failure`. Removing a subject from a view rewrites one projection and
  leaves every other view alone; deleting it from the model takes every
  relationship naming it and changes every view that drew it, and rendered as
  neighbours in a flat list the second is one slip away from someone who meant
  the first. Deleting still goes through the confirmation the side panel
  already used, so the menu adds a way to ask and no way to skip being asked.
  What a menu offers is a pure function of the model (`contextMenuFor`)
  returning intents rather than callbacks, so what a right-click puts on screen
  is something a test can read.

- **Fix.** Re-typing a relationship offers only the kinds the endpoint pairing
  permits. The properties form offered the profile's whole relationship
  vocabulary, so turning `applicationComponent --serving--> businessActor`
  into a `composition` was one click away and the `YM404` only arrived at
  commit - while the connection tool two files over had always narrowed to
  `connectableKinds`. The same narrowing now covers the form and the new menu,
  and the kind an edge already carries is always offered, because a model
  authored outside this editor is not the editor's to silently rewrite.

- **Added.** `VisualKindOption` carries `coreLabel`, the core-profile kind an
  option descends from, resolved through the profile's declared lineage exactly
  as a canvas subject gets its own `coreKindLabel`. Without it a browser could
  read a palette but not judge it: the ArchiMate table is keyed on core kinds,
  so an extension kind had to be offered unchecked, and this repo's own
  `implements` was offered on every edge including the pairings where the
  `realization` it descends from is refused. It is now offered exactly where
  that ancestor is permitted.

- **Added.** The saved views and the whole model are a tree in a left rail,
  replacing the flat `<select>` that sat in the command strip. That control
  held every view at one level and could do nothing to a view but open it; a
  workspace with twenty projections was a twenty-item dropdown. The rail has
  two roots, the way Archi does: **Views**, foldered and collapsible, each row
  stating how many subjects its query matches, and **Model**, every subject the
  workspace declares grouped by layer with its layer swatch. A subject the
  active view leaves out is still listed, quietened and marked `not in view`,
  because the model is what there is to draw rather than what is drawn, and
  selecting one opens its properties whether or not the canvas holds it. A
  filter box narrows both roots at once and is separate from the quick filter,
  which goes on narrowing the canvas. **View folders are derived from
  projection paths, and the projection format gains nothing**: a workspace
  whose projections all sit in one directory shows no folders, and one that
  sorts them into `current/` and `target/` gets those two, which needs only a
  manifest pattern that reaches into subdirectories. `VisualViewSummary` now
  carries the `path` those folders come from and a `subjectCount`, and every
  `model` frame carries the view list again, recounted: a count is not a
  property of a projection document but of what its query matches here, so
  landing a changeset moves it.

- **Fix.** A view's subject count states its concepts, not its concepts and
  relationships together. A `SemanticGraph`'s subjects are both, so the number
  taken from a query's match set read five for a view over three application
  components with two relationships between them, and a reviewer counting
  boxes on the canvas found three. This was caught by looking at the rail in a
  browser, not by any test.

- **Breaking.** A subject id is the authored id, unique across the workspace,
  with no `<document-id>#` prefix and no local-versus-qualified distinction
  (ADR 0099, superseding ADR 0005). The prefix namespaced ids nobody had
  collided on - zero collisions across the nineteen workspaces reachable here,
  including all six gallery showcases - while binding identity to file layout,
  so moving a subject between documents was a rename to be chased through every
  projection, mapping, evidence pointer and brief. New `YM314` refuses a
  workspace where two documents declare one id, and that refusal is what makes
  the shorter form safe rather than a merge of two subjects; a repeat inside one
  document stays `YM301`. Migrate with
  `node scripts/flatten-subject-ids.mjs <workspace.yaml> [extra-file ...]`,
  which strips only a prefix naming a document of that workspace, leaves kind
  identities like `yarramate/core@0.1#goal` alone, and refuses to write anything
  at all if it finds a collision. Name any file that references subjects without
  being listed in the manifest, such as an adapter's project definition.

- **Fix.** A subject you create appears on the canvas that created it. A filter
  is resolved against the model the server held when it was asked, and a landed
  commit replaces that model. Nothing re-asked, so the matched set went on
  describing the graph as it was: the subject the reviewer had just made was
  not in it, and the canvas hides every element the matched set does not name.
  The commit reported `Committed - 1 file`, the bytes landed, and the diagram
  did not change. It needed no unusual view and no stale projection, only a
  filter resolved once, which is every view a session opens on; the one case it
  never reached was an unfiltered canvas. Confirmed against a view whose query
  genuinely matches the new subject, where navigating away and back revealed
  it: same view, same query, same model, only the re-asking differed.
  The browser now re-asks its standing filter off the `model` frame that
  invalidated it. That is a consequence of a frame arriving rather than of a
  render, so it lives beside the rest of the frame handling as a pure function
  (`filterToReresolve`) instead of in an effect: the same frame that
  invalidates a matched set is the thing that asks for a new one. Only a
  `model` frame qualifies, since a `filter-result` is the answer and re-asking
  off it would never stop. Whichever query is standing is the one re-asked,
  under the source that asked for it, so a reviewer holding their own filter
  does not have the view's query put back underneath them and a chat-issued
  narrowing does not start reporting itself as the reviewer's own (#251).
  The test that missed this asserted on `state.model.graph`, which was correct
  the whole time. What was wrong is what the canvas *draws*, which is that
  graph narrowed by the matched set, so the canvas is what the new tests
  assert on.

- **Breaking.** One notation. The canvas draws ArchiMate, and `native` is
  removed rather than demoted: `presentation.notation` admits `archimate`
  alone, and a projection asking for `native` is refused rather than quietly
  drawn as something else. The field stays an enum for the same reason
  `layout` did when `radial` and `force` went, so a second notation has
  somewhere to land (ADR 0087 is unchanged: notation is a rendering field with
  no effect on the semantic model). Every node now carries its kind glyph and
  takes its shape from its aspect, and every edge its line and arrows from its
  core relationship kind, because none of that is a mode any more.
  The notation picker and the direction toggle both leave the command strip.
  The direction toggle goes because it had nothing left to do: ArchiMate's
  layer bands only read top-down, so the canvas already pinned `elk.direction`
  to `DOWN` and the control was inert whenever ArchiMate was on.
  `presentation.direction` itself stays in the format, because the LikeC4
  export reads it for its own `autoLayout` and draws no bands. A save now
  carries a view's declared direction through untouched instead of writing the
  canvas's own, which is what stops removing the control from silently
  discarding a value the reviewer never saw; and a save writes no `notation` at
  all rather than stamping the only one onto every projection it touches
  (#250).

- **Breaking.** One layout backend: `presentation.layout` admits only
  `layered`, and `presentation.seed` is gone (ADR 0086 carries a supersession
  note). `radial` (cytoscape `concentric`) and `force` (elk `stress` then
  `sporeOverlap`) were measured against `layered` on every view of the
  contact-update journey and lost on all three counts that decide whether a
  diagram can be read: edge crossings, total edge length, and how large the
  graph draws once fitted to the canvas. `seed` goes because only `force` ever
  read it, yet the projection schema required a seed of every view declaring a
  layout at all, so declaring a layout no longer obliges a view to invent a
  value it has no use for. `force` was the only asynchronous backend, so its
  apparatus retires with it: the busy notice, the two-pass chain, the
  paint-first frame yield, and the in-flight guard that let a newer request
  supersede a running one, none of which a single synchronous pass can need.
  The Layout picker goes too, having nothing left to pick. `layout` stays an
  enum so a replacement mechanism has somewhere to land. First paint also now
  uses the layout the view settles into: mount laid out every element before
  the structural filter result landed, then hid the ones the view excludes,
  leaving the survivors spread across a layout built for a graph no longer on
  screen. Measured on the solution view, first paint spanned 1910x2958 with
  25,235px of edge at fit zoom 0.34, against 922x2584 and 21,335px at 0.39
  once any control was touched: more than twice as wide for the same twenty
  nodes. Relaying out when the matched set changes closes it (#219).

- **Breaking.** `applyOperations` is a pure function from sources to sources
  (ADR 0100). It takes an `ApplyInput` - the resolved workspace, every source
  that workspace resolves to, the operations document, and where the manifest
  sits - and returns the documents it changed rather than writing them. It
  reads no file and writes none. `landOperations(store, input)` is the
  composition both callers use: read the workspace through a `SourceStore`,
  apply, and write back only what still holds what was read. Both are exported,
  with `ApplyInput` and `ApplyOutcome`, so an engine embedded over D1 or an
  object store can be handed its own sources.
  This closes a gap ADR 0093 left open. The visual runtime pinned a digest per
  document and refused a batch whose pin no longer matched, but the check sat
  in the adapter and the write sat in Core with a whole workspace compile
  between them, so a write landing in that window was overwritten by a batch
  that had already proved it was current. The pin stays, unchanged, along with
  `YMVS312` and `YMVS313`; the store's comparison now runs immediately before
  the bytes land, so nothing can move in between. New `YM704` refuses a batch
  whose document changed or was removed after it was staged, and `YM705` one
  that expected to create a document already there. `apply` from a terminal,
  which had no precondition at all, now has this one (#231).

- **Breaking.** Relationship endpoints are validated against the ArchiMate
  3.2 relationship table (ADR 0097), vendored from Archi's `relationships.xml`
  (MIT) and regenerated into a zero-import module a test keeps honest. The
  four aspect rules from ADR 0004 accepted 64% of the kind-pair combinations
  the table rejects and refused 1,803 it permits, `triggering` between
  active-structure elements among them; a workspace carrying a forbidden
  edge now fails `check` with `YM404`, which names the pair and the kinds
  the table does permit. The repository's own model carried 13 such edges
  and the shipped fixtures 12, every one a folded field or a direction
  error. Migrate with `access` where behaviour produces passive structure,
  `artifact -realization-> dataObject` where a file gives a data object its
  form, `node -realization-> applicationComponent` for "deployed on", a
  swapped direction where a capability was realized by what it realizes,
  and `association` where nothing stronger carries the meaning. New `YM414`:
  every relationship on one junction must be the same kind. Product,
  plateau, and gap are composite, and only grouping draws dashed.
  `ask --kinds` reports the aspect shadow for all eleven kinds and the packed
  table as `relationshipMatrix`. `inspiredBy` values read `archimate:`.
  Catalogue `core-enrichment` goes to 1.0 (ADR 0098): seven questions that
  prescribed forbidden shapes are retargeted, the application service joins
  the interaction wave and is asked what data it accesses, and
  `kind-untested` asks whether a subject's relationships would survive
  reclassification to another aspect. The skill retires the degraded-edge
  pattern. Positioning: the core profile implements the ArchiMate vocabulary
  and relationship table; the custody layer is additive; not affiliated with
  or certified by The Open Group.
- **Breaking.** Visual session paths are published as canonical local `file:`
  URIs rather than bare path strings (ADR 0096). `sessionRoot`,
  `descriptorPath`, `journalPath`, and `transcriptPath` are encoded with
  `pathToFileURL` and decoded with `fileURLToPath`, refusing anything
  malformed, nonlocal, or noncanonical as `YMVS414` before a descriptor's
  bearer capabilities are read. This closes two defects the old
  backslash-to-slash transform could not: two distinct native paths could
  produce one indistinguishable wire string, and a UNC path passed as an
  ordinary local one. `yarramate/visual-protocol/v3` becomes `v4`;
  `visual-session-started`, `visual-session-descriptor`, and `visual-handoff`
  become `v2`; the eight documents that carry no path stay at `v1`. A v3
  document is refused, never translated. `yarramate-visual
  wait|respond|status|recover|stop` now take the exact `descriptorPath` URI
  `start` published, copied back verbatim: a native path is refused, and the
  argument is no longer resolved against the working directory (#208).

- A `SourceStore` names where a workspace's sources come from and where they go
  back to, exported as `createFileSystemStore` with `SourceStore`,
  `StoredSource`, `PendingWrite`, `WriteConflict` and `WriteOutcome`
  (ADR 0100). It is `list`, `read` and `writeAll`, and a revision is opaque
  outside the store that minted it: a content hash here, an ETag or a
  rowversion elsewhere, compared only for equality and only by its issuer.
  There is no unconditional write, because a caller with nothing to state is
  the caller that cannot detect a conflict; `expected: null` requires that the
  document not exist yet. `writeAll` checks every expectation before moving a
  byte, so a batch whose last document is stale does not leave its first one
  rewritten, and each file lands whole through a staged write and a rename.
  The batch as a whole is not atomic on a filesystem, which is stated rather
  than implied. Nothing in the engine uses it yet: this is the seam, ahead of
  the callers moving onto it (#230).

- A LikeC4 project generated before 1.0 is regenerated rather than refused.
  Its marker records a comparison's endpoints in the qualified
  `<document>#<local>` form, which `subjectIdentity` no longer admits in either
  marker version, so `export-project` and `export-project --check` rejected it
  as "not a YarraMate-generated project" - a message about the wrong thing,
  since the directory is one we wrote and the ids in it are recorded metadata
  rather than addresses anything resolves. Continuous integration never saw
  this, checking out clean with no prior output directory, so it fired only for
  people who already used the tool, on their first command after upgrading.
  Such a marker is now accepted where an existing project is read, exactly as a
  marker written before output digests existed is, and the next write upgrades
  it with nothing for the reader to do. `--check` reports the project stale and
  safe to regenerate, which is the truth it always had (#225).

- A view says what nesting means in it. `presentation.nesting` names the
  relationship kinds that draw as containment, in precedence order (ADR 0101),
  defaulting to `[composition]` - the behaviour that shipped, now stated rather
  than assumed - with `[]` drawing everything as a line. `assignment` may now
  nest, so a component's functions and processes draw inside it the way
  ArchiMate renders them, instead of scattering as lines the reader
  reconstructs edge by edge.
  Nesting was widened this way rather than outright because a nested box
  carries no label saying how it got there: with two kinds nesting, an inner
  box means either "is a part of" or "is behaviour performed by" and nothing on
  screen separates them. Declaring the vocabulary makes that a choice rather
  than an accident, and a view naming one kind has no ambiguity to resolve. A
  child claimed by two kinds nests under the earlier-listed one; two claims at
  the same precedence naming different parents stay undecidable and draw
  unnested with every claim still a line, as does a nesting cycle, which a
  mixed vocabulary can form where composition alone could not. Assignment never
  nests a service whatever the view says, because a service is the promise the
  layer above consumes and burying it inside its provider inverts what it is
  for; that declines to draw a containment rather than to accept the model,
  since the ArchiMate 3.2 table permits the relationship. Unlike the
  presentation toggles, a view that declares no nesting is restored to the
  default rather than inheriting the previous view's (#233).

- A canvas node carries `coreKindLabel`, the core-vocabulary kind it resolves
  to, the way an edge already carried its own. The ArchiMate relationship
  table is keyed on core kinds, so anything deciding what may connect two
  nodes needs the core ancestor rather than the profile kind the concept was
  authored as. `yarramate/visual-graph/v1` gains the field on `canvasNode`;
  nothing is removed or renamed.
  This is what a connection tool rests on, and the property it rests on is
  held here rather than in the tool, because it is about the table and the
  compiler agreeing and neither knows a tool exists: across a spread of kind
  pairs, every relationship kind `permittedRelationshipKinds` offers compiles
  without `YM404`, and every kind it withholds is one the compiler actually
  refuses. An editor offering exactly that set cannot draw an edge the
  compiler would reject, and cannot hide a legal one either. `association` is
  always among the offered kinds, so no pair is a dead end (#234).

- `YM302` says what became of a reference written the way ids read before 1.0.
  Flattening subject ids is the change most likely to produce an unresolved
  reference, and `<document>#<local>` is too far from `<local>` for an
  edit-distance suggestion to reach, so the one migration everybody performs
  got the one message that said nothing beyond the address it could not
  resolve. It now names the cause and the id that exists. A reference whose
  local part is also unknown gets no such hint, because a false one is worse
  than none. The diagnostic also suggests a near miss now, which it never did
  before: a plain typo was as silent as a migration (#235).

- Drafting a relationship between two subjects on a canvas, as pure functions:
  `connectableKinds`, `proposeRelationshipId` and `draftRelationship`. The
  first returns what the ArchiMate table permits between two rendered nodes,
  read through each one's core kind so a model using a profile gets a palette
  rather than nothing. The second proposes `<from>-<kind>-<to>`, which reads as
  the sentence the relationship makes and is already a valid id, stepping to a
  numeric suffix on collision because the id is authored text a human reads in
  a diff. The third returns the `add-relationship` operation, into the source
  subject's document, and returns `null` for a kind the table does not permit
  rather than trusting the caller to have filtered first - the guarantee has to
  hold for any caller, not only a careful one.
  These hold no React, so what an editor would produce is compiled rather than
  asserted about: every kind the palette offers is drafted, applied through
  `applyOperations` and compiled clean, with no filesystem involved anywhere
  now that Core is pure (#236).

- A connection tool. Selecting a subject offers **Connect**; the next subject
  named on the diagram becomes the target; the panel offers the relationship
  kinds the ArchiMate 3.2 table permits between the two, and choosing one
  stages an `add-relationship` into the source subject's document. Until now
  the browser could only update a subject that already existed.
  The reviewer cannot draw an edge `check` would refuse with `YM404`: the
  palette is `permittedRelationshipKinds`, the same lookup the compiler
  performs, and `draftRelationship` refuses a kind outside it even if a caller
  offered one. Naming the source again backs out, because a subject related to
  itself is a mis-click far more often than an intention. An empty palette can
  only mean an endpoint outside the ArchiMate vocabulary, since a pair the
  table knows always permits `association`, so the panel says that rather than
  showing an empty list. Selection rather than dragging, so every step is a
  state transition a test can make and a keyboard can reach (#237).

- Adding a subject. **Add subject** opens a form over the canvas taking a name,
  a kind and a document, and stages an `add-concept`. The kinds are the
  workspace's own vocabulary, already sent with every model frame, so nothing
  in the browser decides what a workspace may contain; the document defaults to
  the selected subject's and any declared document may be chosen. Until now the
  canvas could connect two subjects but not bring one into existence.
  The id is derived from the name rather than asked for, and shown before the
  subject lands: an id is a stable address a human reads in a diff, a reviewer
  thinking about a name writes worse ids than a transliteration does, and a
  derived address the author never saw is one nobody agreed to. `Order Intake
  (v2)` becomes `order-intake-v2`. Two kinds of name are refused rather than
  mangled: one no id can be made of, and one that would start with a digit,
  since `2FA Gateway` would otherwise become `fa-gateway` and stop naming the
  thing. Adding and connecting are alternatives rather than layers, so a click
  on the diagram always belongs to exactly one of them (#238).

- Deleting from the canvas, which completes the four motions the write surface
  has had since ADR 0069 and the canvas had none of. **Delete** on a selected
  subject or relationship asks first, because this is the one motion that
  removes authored text.
  Deleting a subject stages every relationship naming it in the same batch.
  `apply` will not remove a subject something still references and evaluates
  that against the post-batch state, so the two go together or neither does;
  composing that batch is the point, since a reviewer would otherwise have to
  find every relationship touching the subject by hand and the canvas already
  knows them. The confirmation names what else still holds the subject, an
  `owner` or a `supersedes` or a constraint, and warns rather than refuses: the
  list is derived from what a canvas holds, a canvas does not hold everything
  that can reference a subject, and treating it as authoritative would block
  deletions that would land (#239).

- **Fix.** The visual app did not load at all. `DEFAULT_NESTING` was defined in
  `projection.ts`, which loads Ajv through `createRequire`, and importing that
  one constant for its value put `(0, cre.createRequire)(import.meta.url)` in
  the browser bundle, where it is not a function: the app failed to mount and
  the page was blank. It had been broken since the constant was introduced,
  through four subsequent merges, because every test runs in Node and a bundler
  has no opinion about it. `NestingKind` and `DEFAULT_NESTING` now live in
  `nesting.ts`, which imports nothing, and `projection.ts` re-exports them.
  A test now walks every value import out of `src/visual-app` and fails on one
  that reaches `node:`, naming the chain that got there.

- **Fix.** Adding a subject could never have worked. The form offered each
  kind's wire identity, `yarramate/core@0.1#applicationComponent`, where a
  document names a kind the short way, so `apply` refused every commit with
  `YM401 Unknown concept kind`. The editable inspector had always used the
  short label; this form did not. The form also defaulted to the first kind
  alphabetically, `andJunction`, so a reviewer who typed a name and pressed Add
  made a junction by accident; it now asks for a kind and stays disabled until
  it has one (#240).

- A refusal is visible on the canvas, or it is counted (ADR 0102). Core
  populates a diagnostic's `subjects` wherever its pointer identifies one,
  precisely so a drawing consumer can mark the element a rule refused, and it
  is derived where a result is published so compiler diagnostics stay a pure
  function of the model. `check` had always called it. **The visual session
  server never did**, so every diagnostic it sent a browser arrived anchored to
  a byte offset a browser cannot use, and the one consumer the derivation was
  written for was the one that never received it. It does now, and
  `VisualDiagnostic` carries the field.
  A refused commit now marks every subject it named on the diagram, and the
  changeset tray states how many of its problems could be marked and how many
  could not: `2 problems: 1 marked on the diagram, 1 not on it.` Marking the
  ones that can be marked and staying silent about the rest is how a reviewer
  learns the report is unreliable, so the count on screen is always the whole
  count. A subject the active view does not draw counts as not on the diagram,
  because calling it marked would promise a mark that never appears. The mark
  is applied by its own effect rather than with the selection highlight, so
  inspecting a refused element cannot erase the evidence (#241).

- **Fix.** A refused commit marks the subject it is actually about. `subjects`
  was derived by the visual session server from the documents on disk, but a
  refused batch never wrote to those, so the bytes the derivation read were not
  the bytes the diagnostics were located against. A subject the batch added sat
  past the end of the authored array and resolved to nothing, so the canvas
  marked nothing and the tray counted the refusal as not on the diagram: the
  whole of what #241 fixed, undone one layer down, for the commonest refusal a
  reviewer meets. Worse, a batch that also deleted a subject shifted every index
  below it, so the refusal named a subject the reviewer never touched while the
  one at fault showed clean. The derivation moves into `applyOperations`,
  against the candidate sources its compile gate was actually shown, which is
  the only place those indices agree. It stays where a result is published
  rather than inside `compileWorkspace`, so compiler diagnostics remain a pure
  function of the model, and `check` is unaffected because
  `withDiagnosticSubjects` leaves a diagnostic that already names its subjects
  alone (#242).
  Both faults were found by the test that closes #242, and neither could have
  been found without it. The commit path is now walked end to end by the
  browser's own code: the palette is the one the session sent, the operations
  are the ones the drafting modules build from it, the staged set and its pins
  are the ones the real reducer holds, the frame is the one
  `visualBrowserInputFor` mints, and the refusal is read back through the same
  reducer the canvas marks from. Nothing in it is shaped by hand, which is the
  point: the three defects of #240 and #241 all had the shape of a test
  supplying the right-shaped input rather than the one the application produces.
  A commit of one subject per concept kind the palette publishes, all 62 in one
  batch, also proves the vocabulary a canvas offers is one a document can
  actually name.

- `apply` accepts an operation's `document:` as the manifest names it. The
  address was resolved only against the working directory, so the
  manifest-relative form an author naturally writes was refused whenever the
  manifest did not sit in the working directory, which is the standard
  `.yarramate/` layout that `init` produces and every gallery showcase uses. It
  also made an operations document non-portable, applying from one directory
  and failing from another. Both readings are now tried, manifest-relative
  first, and only a path that actually names a document of this workspace is
  accepted, so admitting the second form cannot make an address ambiguous. The
  working-directory form keeps working deliberately, because the visual session
  server addresses documents that way while running with the workspace root as
  cwd. A refusal now also names the documents the workspace declares, up to
  five, instead of only saying the address was wrong (#216, #221).

- A published diagnostic names the subject it is about. Results carry
  `subjects`, most relevant first, wherever a diagnostic's pointer identifies
  one, so a consumer that draws the model can badge the element a rule refused
  instead of resolving a byte offset. It is derived in one place from the
  pointer the diagnostic already carried, so no rule has to remember to name
  what it refused and none of the forty-odd construction sites change. The
  derivation runs where the result document is published rather than inside
  `compileWorkspace`, which keeps the compiler's diagnostics a pure function of
  the model, and is not only a layering preference: enriching the compile path
  broke 23 existing tests that legitimately assert exact compiler output and
  had nothing to say about subjects. Absence is meaningful rather than "not yet
  populated" - a diagnostic that carries no subject is one that belongs to no
  subject, such as a YAML parse failure, a whole-document schema violation, a
  projection's own definition, or a manifest - which gives a UI a complete
  rule: subjects present, badge those elements; subjects absent, route to the
  document lane, the view's properties, or a workspace banner. Only documents
  something was actually said about are parsed, so a clean workspace pays
  nothing (#220).

- `apply` no longer refuses a document whose target field is a block scalar.
  Every `>-` or `|-` field failed with `YM101 Nested mappings are not allowed
  in compact mappings` and wrote nothing, on documents `check` accepts, and
  that style is the idiomatic one in every shipped model, so in practice
  `apply` could not update the description of most real subjects. A block
  scalar's YAML range ends after its terminating newline where a plain
  scalar's ends at its last character, so splicing the range wholesale
  swallowed the line break and glued the following field onto the value's
  line, which then failed to reparse. The splice now puts back whatever
  trailing newlines the replaced range occupied, so both scalar styles behave
  identically, and the value-replacing splice behind `appendListField` uses it
  too so the same class of bug cannot recur there (#215, #217).

- A compound container keeps its own presentation. `archimateNodeShapes` built
  one `node[aspect = "..."]` rule per aspect and appended them after
  `node:parent` in the same array, so for any container whose own kind shares
  that aspect the later rule's plain `rectangle` won the cascade and silently
  undid `node:parent`'s `roundrectangle` and dashed border: a compound box
  rendered as whatever aspect its own kind happened to be rather than as a
  container. Scoping each aspect selector to `:childless` confines it to leaf
  nodes. A container does draw its own kind glyph, which an earlier suspicion
  of a cytoscape limitation on `background-image` for compound nodes had put in
  doubt; the `background-image-opacity: 1` pin added for that goes as a no-op
  resting on a mechanism that does not exist, since image alpha comes from that
  property alone, it already defaults to `1`, and neither `drawImages` nor
  `drawInscribedImage` carries an `isParent` guard. The glyph is 14px in the
  corner of a large dashed box, which is the likeliest reason it read as
  absent. Ships with the `contact-update` journey fixture the bug was found on
  (#212).

- Every core concept kind draws a glyph. Only 17 of 62 had one in
  `BASE_KIND_SVG`, and the rest fell back to `glyph: null`; since shape and
  colour are driven by aspect and layer rather than by kind, that left
  same-aspect siblings visually identical, an `applicationInterface` next to
  its owning `applicationComponent` reading as the same blank rectangle in the
  same colour. The remaining 45 are added, and silhouettes are reused
  deliberately across layers - two overlapping circles for every
  `*Collaboration`, a lollipop for every `*Interface`, a forward arrow for
  every `*Process`, opposing arrows for every `*Interaction`, a pointed
  pentagon for every `*Event`, the existing pill for every `*Service` - so a
  kind reads the same regardless of which layer colours it, matching
  ArchiMate's own convention. The notation coverage test now asserts a glyph
  for every core concept kind rather than for the original 17 (#210, #211).

## 0.23.0

- Interrogation: `has-linkage`, `exists-linkage` (`direction` includes
  `either`), `missing-constraint`, and `missing-flow-content` conditions.
  Questions that name kinds from a profile no document has selected are
  omitted from the report rather than reported closed or stuck open.
  `no-subject-of-kind` honours `kindMatching` (default `descendants`), a
  loosening of `outcome-missing`, `stakeholders-missing`,
  `constraints-missing`, and `no-service-declared` for profile-derived
  kinds.
- Ship `yarramate/policy@0.1` as a built-in optional profile (ADR 0095):
  `authentication-constraint`, `rate-limit-constraint`,
  `reliability-constraint`, `mechanism-constraint`. Select it on a
  document; do not copy a file. Catalogue `core-enrichment` 0.9 adds an
  `interaction` wave before business so hop questions rank ahead of
  `owner-missing`.

## 0.22.0

- Export a Workers-safe visual-graph projector as
  `yarramate/adapter/visual-graph` (`projectGraphForCanvas`) and a
  renderer-neutral ArchiMate notation vocabulary as
  `yarramate/notation/archimate` (layer colours, aspect shapes, kind glyphs,
  relationship line styles). The local visual app consumes the same
  vocabulary. `canvasNode.layer` / `aspect` in
  `yarramate/visual-graph/v1` are closed on the profile enums (plus null).
  No session-protocol or apply changes (#201).

- Correct the conservative-extension property in `docs/PROFILES.md` and ADR
  0079. It was published as one statement — loading a profile extension adds
  subjects and never changes verdicts — quantified over the profile together
  with any documents that select it, and quantified that way it is false: an
  extension document declaring `orders` with a realization to a pre-existing
  goal resolves that goal's `goal-unrealized` question, and so does the same
  document written in plain core. It is now two properties: a vocabulary
  nobody selects changes nothing, and an extension document is never a worse
  neighbour than its core twin — the same subjects declared under the nearest
  core ancestor of each kind it uses. The first keeps its degenerate-case
  identity test; the second is measured by control, running one arrival
  through an extension kind and through its core twin and comparing the
  verdict changes about pre-existing subjects, with a witness that the
  inclusion is strict: exact-kind bucketing leaves a near-duplicate question
  closed where the core twin opens it. No engine change — the properties hold,
  the single sentence overclaimed (#172).

## 0.21.0

- Move a subject's local id through `apply`. Two operations,
  `rename-concept` and `rename-relationship`, re-point the declaration and
  every declarative reference to it — across documents, projections, evidence
  overlays and adapter mappings — in one atomic batch. A rename is an identity
  edit, not a succession: it writes no `supersedes` entry and retires nothing,
  because one subject kept its identity and changed its address (ADR 0094).
  Only matched scalars' own bytes change, so a bare reference stays bare, a
  qualified one stays qualified, an `~aspect` suffix is preserved, and the
  original quoting is kept; comparison is on the qualified address, so a
  same-local id in another document is untouched. Refused when the id is not
  declared, when `to` equals the current id, when the document declares an
  architecture state with the old or new local id, when a reference position
  holds a YAML alias, and — by the compile gate, before a byte is written —
  when the new local id is already taken. New diagnostic `YM913`: `apply`
  re-reads every file it touched and refuses if any of them still names an
  address a rename moved off. The apply result gains `renamedConcepts` and
  `renamedRelationships` counters.
- Walk the staged visual changeset back and forward. The tray gains Undo and
  Redo beside Discard all, over an ordered history of whole staged-operation
  snapshots: staging replaces on a repeated `(target, field)`, so an inverse
  operation would have nothing left to restore a value a re-edit had already
  overwritten, and re-editing one field twice then undoing once now returns
  the earlier edit rather than skipping to the model's own value (ADR 0092).
  Staging, discarding one row, and discarding all are undoable by the same
  mechanism; a refused commit keeps the rows and both stacks; a landed batch
  empties them, because what has landed is reverted with `git revert`, never
  from the browser. Index-attributed commit diagnostics are dropped whenever
  the staged rows move, so row 1's error is never redrawn against whatever now
  occupies row 1. Local state only: the stacks never reach the wire.
- Refuse a visual commit staged against bytes another writer has replaced. Each
  staged row pins the sha256 the browser rendered for the document it targets,
  taken from the model frame the row was staged against and never refreshed
  from a later one, and the commit carries those pins as
  `sourceDigests`. The server checks every document the batch targets — not
  just every pin sent, so a batch that vouches for nothing is refused rather
  than trusted — and answers a mismatch with preserve-and-refresh: the rows
  stay staged, the freshly compiled model is broadcast, and the affected rows
  are marked with the value that is there now. Two reviewers editing the same
  field previously produced one silent overwrite reported as landed (ADR 0093).
  New diagnostics `YMVS312` (a pinned document changed or is gone) and
  `YMVS313` (an existing targeted document was left unpinned).
- **Breaking:** the wire is `yarramate/visual-protocol/v3`.
  `VisualChangesetCommitPayload.sourceDigests` is required, so a v2 browser's
  commit is refused rather than written unconditionally, and
  `VisualRenderedModel` now forwards the per-document `sourceDigests` the
  session request already minted.

## 0.20.0

- Add `compileWorkspaceIncremental`, a delta entry point for consumers that
  compile a whole workspace on every commit. It takes the opaque
  `CompilationCache` the previous call returned and re-parses only the
  documents whose source text changed. Reuse is decided by exact source-text
  equality, never by a caller-declared change set, so a stale cache can only
  fail to save work — it can never alter compiled output (ADR 0091). A
  40-document commit against a 40,000-document workspace costs 698ms instead
  of 5.4s, and `compileWorkspace` and `compileWorkspaceWithProfileContext`
  keep producing byte-identical graphs, profile contexts, and diagnostics.
- Parse each workspace source once. `compileWorkspaceResolved` parsed every
  source twice — once to read its `format` key for profile-versus-document
  classification, then again in its own loop — and re-parsed a document to
  resolve each claim's line and column. Classification now reads the composed
  value the first parse produced, and positions are memoised per document:
  a full compile of 1,000 documents falls 233ms → 193ms and 40,000 falls
  7.9s → 5.3s, with output unchanged byte for byte.
- Refuse a LikeC4 export whose selected concepts never reach the emitted
  model. `likec4 validate` reads an empty model as valid, so the emitter was
  the only place that could notice a projected concept silently missing from
  the generated text; it now compares the assembled definition lines against
  the projection and reports `YMLC112`, located at the concept that went
  missing. `YMLC111` joins the published diagnostic envelope, which never
  admitted the code its own relationship-gap report emits, and `pnpm validate`
  runs `export-project --check` before handing the directory to
  `likec4 validate`, which passes vacuously on absent output. `likec4` is
  pinned to the exact `1.59.2` the docs already name, so the grammar oracle
  cannot drift away from the emitter under a caret range.
- Delete a visual session's entries in a decided order. Recursive removal
  rejects on the first entry that refuses deletion while the sibling
  deletions it already started are still in flight, so a failed cleanup could
  still take `journal.jsonl` with it and leave the retry the failure invites
  nothing to recover from — 40 of 40 runs lost the journal on Linux Node 22,
  8 of 40 on macOS, which is why the suite was green here and red there.
  Removal now walks one awaited entry at a time and keeps back the journal a
  retry reads and the marker that authorises deleting the directory at all.

## 0.19.0

- Render and edit the native model in the browser. `yarramate-visual` now
  draws the compiled graph v2 model directly with cytoscape.js — no LikeC4
  DSL, no compiler round-trip, no external renderer to resolve or consent to.
  Inspector fields are constrained to what the model allows, edits stage as a
  changeset, and **Commit changes** lands them as one `yarramate/operations/v1`
  batch through the same validated `yarramate apply` write the CLI performs;
  a refused batch writes nothing and shows the diagnostics on the row that
  caused them. The runtime never runs `git commit`, so Git review still
  decides what becomes declared architecture. Dragged positions persist per
  projection in `.yarramate/visual-layout/` sidecars. The wire is
  `yarramate/visual-protocol/v2`: the agent's `model.replace` mutation path is
  gone, so a v1 child is refused rather than misread (ADRs 0084 to 0088).
- Resolve a chat-issued filter server-side against the compiled graph. A
  delegated agent sets `appliedQuery: { query }` and the runtime evaluates the
  `ProjectionQuery`, so the panel and the chat agent can no longer produce two
  different match sets for one query; an agent-supplied `matchedIds` is
  refused with `YMVS311`. A chat-issued narrowing is badged with the query
  that produced it and dismissible in one click (ADR 0090).
- Land evidence observations through `yarramate apply`. An observation is a
  write addressed by its `(target, key)` pair, batched and validated with
  every other operation rather than written by a separate path (ADR 0089).
- Rename the question catalogue's `authority: evidence` to `agent`, matching
  the runtime, `yarramate-interrogation-report/v1`, and `docs/INTERROGATION.md`.
  A catalogue that declared `evidence` passed catalogue validation and then
  produced a report that failed its own schema; the shipped catalogue never
  used the value, so no interview changes.
- Add the `unconstrained-kind` trigger condition and a `kind-untested` hygiene
  question (core-enrichment 0.7 → 0.8): a subject whose kind is pinned by no
  relationship claim could be reclassified freely and still compile, so the
  interview asks rather than the engine inferring (ADR 0083). 153 of the
  repository's own 238 concepts carry such a kind; the shipped question is
  scoped to active-structure, where it opens 4.
- Publish `relationshipKindEndpointAspects` on `ResolvedProfileContext`, the
  lineage-resolved table of which endpoints each relationship kind constrains.

## 0.18.0

- Resolve `attestations[].by` as a subject reference, reusing `YM304` when it
  does not resolve, instead of accepting free text: an authority has to be
  someone the model already knows (ADR 0082). Documents whose `by` is a name
  rather than a reference no longer compile.
- Add optional `attestations[].recordedBy` naming whoever held the pen.
  `apply` requires it on every attestation an operations batch writes, since a
  batch is by construction a machine's transcription of someone's judgment.
- Report `unconfirmed-attestation` from `reconcile`, with a matching
  `summary.unconfirmedAttestations` counter, when a record names a recorder
  other than its attesting authority. Advisory like `stale-attestation`:
  `check --strict` is unaffected.
- Render the recorder beside the authority in `export rtm` attestation cells.

## 0.17.0

- Add the `yarramate-visual` adapter (beta): a sibling runtime that renders
  LikeC4 diagrams of a bounded slice in a local, authenticated browser
  session and delegates a chat conversation about what is on screen to a
  visual agent, over a published, closed `yarramate/visual-*/v1` contract.
  Git review remains responsible for accepting any resulting architecture
  proposal; the runtime never becomes canonical architecture by itself.

## 0.16.0

- Add optional profile concept-kind layers and layer-aware projections.
- Add bounded, directional connected expansion and deterministic presentation metadata.
