# Visual conversation adapter

> **Beta.** The browser workspace and the delegated-chat journey are new and
> still settling — expect rougher edges than the rest of YarraMate. The wire
> stays governed by the versioning rule in
> [ADR 0081](adr/0081-a-visual-conversation-is-an-adapter-with-a-published-protocol.md):
> `yarramate/visual-*/v1` is closed and stable now: beta status describes the
> browser experience, not the published contract.

The optional visual adapter opens one local, loopback-only browser session
that renders a bounded slice of the native YarraMate model directly with
[cytoscape.js](https://github.com/cytoscape/cytoscape.js) — no DSL round-trip,
no compiler shell-out — lets a reviewer edit the concepts and relationships on
the canvas, and, when the host harness can delegate a long-lived child agent,
carries a chat conversation about what is on screen. `yarramate-visual` is a
sibling binary beside `yarramate-likec4`, `yarramate-graphify`, and
`yarramate-mcp` — presentation and runtime, never a subcommand of the semantic
`yarramate` CLI, and never a second claim origin. YarraMate Core does not
depend on it and stays unaware of any session.

## Host seam

The editor's seam is the existing visual protocol: a host delivers server
frames and accepts browser inputs. The socket/session host behind
`yarramate-visual` is one implementation, preserving the conversation journey,
session lifecycle and journal. The mounted local host is another: it runs the
same browser engine over a caller-owned synchronous `SourceStore` and
pre-resolved `ResolvedWorkspace`, with no server.

Both hosts compile and project the workspace, evaluate filters, commit changes,
and save layouts. The local host sends model and view writes from one changeset
to its store in one compare-and-swap batch. It cannot provide chat, choices, a
journal, handoff, or session end; consumers omit the `chat` section when they
mount it. An asynchronous product fetches into a synchronous in-memory store
and flushes writes itself, as [ADR 0100](adr/0100-sources-come-from-a-store-and-a-batch-lands-by-compare-and-swap.md)
decides.

Both hosts are published (ADR 0156). `yarramate/visual-app` exports
`createSocketHost(options?)`: with no argument it is the host `yarramate-visual`
mounts; with `session` and `socket` it is the same host over a server's own
routes (a string or URL resolved against the page, or a function of the
sequence to resume from), with `retryMs` and `reconnectWindowMs` for the
reconnect loop. The protocol does not move: `VisualBrowserInput` out,
`VisualServerFrame` in, the snapshot as the `ready` frame, `after` on
reconnect. `yarramate/host` exports `createLocalHost` and the `EditorHost`
seam without the editor bundle, so a server can run the host the browser
runs over its own store and fan the frames to sockets; after an out-of-band
write it calls `refresh` and every attached browser gets a `model` frame.

[...]

## Editing is mechanical, and it lands through `apply`

A rendered model is always `canonical` — the projection of a real workspace
that already passed `check`. Edits are made in dropdown- and text-constrained
inspector forms, accumulate client-side as a list of typed
`yarramate/operations/v1` entries, and land only when the reviewer presses
**Commit changes**: the runtime assembles them into one operations document
and calls the same `apply` core the CLI calls, which validates and compiles
the whole candidate workspace before a byte is written
([ADR 0057](adr/0057-writes-land-as-one-validated-batch.md)). A rejected batch
writes nothing and the browser is shown exactly the diagnostics that refused
it, pointed at the changeset row that produced them
([ADR 0062](adr/0062-an-apply-diff-is-exactly-the-answer-it-landed.md)).

Removing or changing a row restages the whole list, stated once against the
list the model holds, and the tray shows it as one row (`list replaced`) that
Undo and Discard take whole. The **Supersedes** row
keeps the respect (`inRespectOf`, [ADR 0109](adr/0109-a-succession-can-be-partial.md))
of every entry the edit did not touch: the node carries it as
`supersedesRespect`, keyed by predecessor, and the form writes it back. A row
whose id is retyped names another predecessor and is written bare, because the
respect was about the old one; naming the old predecessor again before the
commit (or after removing it) gives it back the respect the model recorded.

**A saved view is a staged change too**
([ADR 0103](adr/0103-a-write-can-remove-and-a-view-lands-in-the-same-batch-as-the-model.md)).
Saving, overwriting and deleting a view all put a row in the same changeset,
marked `view` where a subject's row is marked `model`, and land in the same
batch: the runtime plans the model's writes, composes the projections', and
hands the store **one** `writeAll`, so a view and the subjects it shows arrive
together or not at all. The rows have different blast radius and the tray says
which is which — a view row rewrites one projection, a model row changes every
view that drew the subject.

Core is untouched by this: `yarramate/operations/v1` has no projection
operation, and a projection is still never an operation's own target. What made
it possible is `SourceStore` learning to remove a document — a `PendingWrite`
with a `null` source — which is also what makes a view rename expressible at
all, since renaming writes one document and removes another.

A view saved where the manifest's patterns cover no projection is refused
rather than written: a projection nothing loads is worse than a refusal, and
nothing later would say so.

Before a commit, the tray walks its own staged set: **Undo** and **Redo** step
through whole snapshots of the staged operations, so staging, discarding one
row, and discarding all are reversible by the same control, and undoing a
field edited twice returns the earlier edit rather than the model's own value.
The history is browser-local, reaches no wire event, and stops at the commit —
what has landed is reverted with `git revert`, never from the browser
([ADR 0092](adr/0092-undo-restores-a-snapshot-not-an-inverse-operation.md)).

A commit also states what it was staged against. Each row pins the sha256 the
browser rendered for the document it targets, taken from the model frame that
row was staged against and never refreshed from a later one, and the server
refuses the whole batch if any document it touches no longer matches
(`YMVS312`) or was left unpinned (`YMVS313`). A view staged as new has no
digest to pin: the editor marks the row once a model frame lists its path,
disables Commit and writes nothing else until it is discarded (#701), and the
local host refuses such a write too (`YMVS312`, "created elsewhere", #692). The
editor guard covers the editor only; a batch another client builds is covered by
the host's rule. The refusal is
preserve-and-refresh: the rows stay staged, the freshly compiled model is
pushed, and the affected rows are marked with the value that is there now, so
two reviewers editing one field can no longer produce a silent lost update
([ADR 0093](adr/0093-a-commit-states-what-it-was-staged-against.md)).

The chat agent can no longer author a mutation — it explains, filters, and
focuses. A commit lands in the working tree and nothing else: the runtime
never runs `git commit`, so Git review still decides what becomes declared
architecture, and revert is `git revert`/`git checkout`. This supersedes
ADR 0081's clause that a diagram drawn in the browser can never become
canonical; see
[ADR 0084](adr/0084-a-mechanical-edit-lands-through-apply-not-through-the-agent.md)
for what changed and why a mechanical operation batch is not an inferred
model.

## The shell

Three columns, and the middle one is the diagram.

**The command strip carries identity and nothing else** (#249): the session's
name, its beta badge, the authority line, the connection state, and one line of
description. Every control it used to hold has gone to the thing it acts on —
the quick filter to the canvas it narrows, saving a view to the rail that lists
views, ending the session to the chat section that owns the conversation. The
`Details` disclosure went with them: it only ever revealed a sentence, and a
sentence about what the session *is* belongs beside the name.

**The strip is where a host's branding lands** (#546,
[ADR 0158](adr/0158-one-branding-value-names-the-product-on-every-surface-a-host-embeds.md)):
`mountEditor({ branding })` draws the host's mark (logo and short name, a
link when it gave the mark somewhere to go) before the title, names the
product in the authority line, and ends the strip with the vendor line.
`branding.accent` is one CSS custom property, `--accent`, set on
`.visual-shell` and read by the chrome that emphasises (the authority mark,
the notices, the changeset controls); the notation and the comparison marks
read the named tokens, so the colour never reaches a node. Without
`branding` the strip is byte for byte what it was.

**The right column is a stack of collapsible sections**, split by handles a
pointer or the arrow keys can drag:

1. **Kind palette** — what a reviewer may add. A band per PATTERN document
   comes first, then the profile's concept kinds grouped by layer. Dragging or
   clicking either opens a dialog with the choice preselected (#295), and which
   dialog opens is the difference: a plain kind opens the Add-subject form, a
   pattern opens the instance form below (#473 phase 4,
   [ADR 0146](adr/0146-the-pattern-is-the-unit-on-the-palette.md)).

   A pattern row wears the stacked mark a folded node wears, its profile's
   display name, and how many slots it has and how many are required. It drags
   the same kind label every other row drags, so a drop handler needs no second
   grammar.

   A ruling a pattern slot admits moves into a collapsed row under its own
   layer, `<layer> · n kinds bound through a slot`. Those kinds are authored by
   FILLING A SLOT rather than by dragging, and on a real reference there are 46
   of them ahead of anything a reader is looking for. The rule is constraint
   LINEAGE and slot admission together, never "appears as a slot kind":
   `dataObject` is a slot kind and is a first-class thing to draw. A ruling
   nothing binds stays an ordinary row, because filling a slot is not a way to
   author it.

   **The instance form.** Dropping a pattern asks for its slots in the order the
   pattern declared them: a picker over the existing subjects each slot admits,
   plus `New…` to mint one there and then. A required slot blocks staging; a
   context slot is labelled, because it is the one row whose subject will not
   fold inside the box. The wires the compiler will mint are shown read-only.
   It stages ONE changeset — the minted children, then the instance whose
   `parts` names them — and every minted id is reserved as it is proposed so two
   slots given the same name do not collide.
2. **Element properties** — the subject form. Its header names the selected
   subject; selecting one opens the section, because that is what selecting was
   for.
3. **Open questions** — what the interrogation overlay asks, beside what is
   declared; drawn only when the host ships the overlay (#292).
4. **Changes** — the staged rows, and how many are staged.
5. **Chat** — pinned at the foot, owning the session's own control.

There is no open/closed mode for the column. The sections collapse one at a
time, and a shut header still says what is behind it — the selected subject,
the staged count, whose turn it is — where a shut column said nothing at all.
That is also why an unread count only appears while **Chat** is shut: a reply
that lands in front of the reviewer needs no number standing in for it.

**`Return to agent` is one button, and it does what it always did**: hand
control back to the main agent, which is what the notice it writes has always
said. The design draws a second, `End session`, for a handback that leaves the
session live. Nothing can do that yet — `session.end` freezes the session — and
a button that claimed otherwise would be lying about the lifecycle.

## Layout is presentation the repository keeps

Dragging a node saves absolute positions to an adapter-owned sidecar,
`.yarramate/visual-layout/<projectionId>.yaml` — one
`yarramate/visual-layout/v1` document per saved projection. In a routed mode
the same save carries the routes the canvas was drawing, as optional `routes`
keyed by relationship id, each a list of points and where along it the label
sat, and it carries the fold state (below). It is validated by
the adapter, never by Core, never routed through `apply`, and never
`git commit`ed by the runtime. It lives under `.yarramate/` because a
hand-arranged layout cannot be regenerated from the model, so it is a
reviewable input rather than a reproducible artifact
([ADR 0085](adr/0085-a-dragged-position-is-presentation-the-repository-keeps.md)).
Both hosts write a sidecar only if it still holds what the browsers were last
shown, and refuse a save otherwise (#665, #693): the server names the revision
it last read or wrote for the file, answers `layout-save-result` with
`ok: false`, reads the file again and tells every attached browser. It reads
the sidecars again before every recompile and every `ready`, so a reconnecting
browser is handed what is on disk.
An unreadable or invalid sidecar is skipped: presentation must never fail a
session. Both hosts read the sidecars back through one reader
(`src/adapters/visual/layout-sidecar.ts`, #503): the session server hands it
the directory's files, the mounted host hands it what its store lists under
the directory plus every view's own sidecar path asked for by name, so a store
that cannot enumerate still restores what it holds. What a sidecar said, or a
save set, is carried across every recompile, positions, fold state and routes
alike. The pin places leaves only (#507): a box's centre is derived from its
members, so pinning the members pins the box, and positioning the box itself
would move them off their saved places by whatever its sidecar entry differs
from the centre they derive. A folded box is a plain node by then and is
pinned like one.

### Layout

One algorithm, ELK's `layered`, spoken to directly (elkjs, no extension), and
four ways of running it, chosen by `presentation.layout`
([ADR 0147](adr/0147-a-layout-is-a-way-of-reading-and-the-reviewer-picks-it.md)).
A ladder, each mode keeping everything below it:

- **`layered`** - ELK places the nodes; cytoscape draws its own orthogonal
  lines between them, through whatever sits in the way. What shipped before
  1.24; measured on the ApertureX reference Landscape, 127 of 206 drawn edges
  cut through a box that was not one of theirs.
- **`routed`** - ELK also routes every edge around the nodes
  (`INCLUDE_CHILDREN`, `ORTHOGONAL`) and reserves room for each label. The
  routes are drawn with cytoscape's `segments`, projected onto the line between
  manual endpoints, and the label sits as a source label at the arc position
  ELK reserved. Zero edges through boxes, zero labels on boxes, on every view
  measured.
- **`served-by`** - routed, and serving, realization and specialization are
  layered UPWARD: the served, realized or general element sits above what
  serves, realizes or specializes it. Only the layering turns; the arrowhead
  keeps its ArchiMate form. **A view that declares no `layout` runs this.**
- **`bands`** - served-by, and every element is pinned to its ArchiMate
  layer's band (motivation at the top, physical at the bottom) through ELK's
  partitioning; a box takes the highest band of its members.

It honours `presentation.direction` (`top-down` → `elk.direction: DOWN`,
`left-right` → `RIGHT`), which a view that declares none runs as `top-down`.
Both have selects on the canvas, beside the quick filter: the view declares,
a view switch restates the declaration (a view that omits `layout` is restored
to `served-by`, the rule nesting and direction follow), and **Save view**
writes what is in force. Measured on the 157-subject reference Landscape in a
browser: `layered` 278 ms, `routed` 815 ms, `served-by` 805 ms, `bands`
1181 ms; the 65-subject API tiers view runs `served-by` in about 200 ms. On
the served page that work runs in a Web Worker (#490): vite emits
`elk-worker.min-<hash>.js` beside the other assets, the asset route serves it,
and the page's `default-src 'self'` admits it as a same-origin worker, so the
page stays responsive through a layout. The library bundle cannot promise
what its host's policy admits, so it keeps the engine on the calling thread
unless the host passes `workerFactory` to `mountEditor`
([CONSUMING-YARRAMATE](CONSUMING-YARRAMATE.md)). A routed Landscape draws
roughly three times the area of today's, which was compact only by drawing
through things.

**A route belongs to the placement it was computed for.** An edge keeps its
route only while both ends sit exactly where that placement put them: ELK's
own, or the saved layout's, whose routes ride in the sidecar beside its
positions. So a reader who moved one subject keeps every other edge's route on
the next visit, and only the edges of the moved subject, and of its box, go
back to the stylesheet's straight line, as they do the moment it is dragged. A
fold translates the whole graph, and a route survives that intact. Layout is
awaited - it always resolved asynchronously,
and the canvas now says so - and overlapping runs resolve last-request-wins,
so a view switch during a slow layout never lays the previous view's geometry
over the current one. Every layout, the first included, is scoped to what the
filter leaves visible.

**An edge between a box and one of its own members is not drawn.** cytoscape
files a parent-to-member edge as a compound loop and computes no geometry for
it, so these had been vanishing without anyone deciding so (36 of the
Landscape's 242, 24 of API tiers' 96). They are now withheld from the layout
AND hidden, deliberately; the relationship stays in the model and the fact
panel. [ADR 0139](adr/0139-an-edge-across-a-nesting-boundary-is-not-laid-out.md)
is superseded in that respect.

**An unnamed relationship is labelled with its reading**, the table the brief
speaks from (`src/relationship-reading.ts`): "serves", "realizes", "accesses",
"is assigned to". Where the layering turns a kind, the label reads from the
element drawn above - "served by", "realized by", "specialized by". An
extension kind is spelled out from its own name. `presentation.showKindLabels`
(below) turns the words off for unnamed relationships; a named one keeps its
name either way.

Known residue: two labelled edges running side by side can still overlap their
labels (`elk.spacing.edgeEdge` is 30 for it; widening the between-layer lanes
measured as canvas height for no gain), and an edge ELK ends on a container's
top border stops 22 px above the drawn box, in the label band. ELK's
`postCompaction` is never asked for: it throws on a nested graph.

Node placement is `NETWORK_SIMPLEX` rather than ELK's `BRANDES_KOEPF` default
([ADR 0121](adr/0121-a-view-says-which-way-it-runs.md)), adopted on a sweep of
every authored view here: the six contact-update journey views and the
self-model's twenty-two. Holding direction `DOWN`, it cut total edge length
across the 28 views from 1.46M px to 987k, narrowed the summed layout by 15%,
and moved crossings from 1888 to 1821 (fewer on ten views, more on three,
unchanged on fifteen). The three that pay crossings are the three largest, and
each buys 12 to 40% less edge with them.

`radial` (cytoscape `concentric`) and `force` (elk `stress` then
`sporeOverlap`) were removed in 1.0. Measured against `layered` on every view
of the contact-update journey, both lost on all three counts that decide
whether a diagram can be read: edge crossings, total edge length, and how
large the graph draws once fitted to the canvas. On the solution view, for
instance, `layered` produced 79 crossings and 16,349px of edge at a fit zoom of
0.94, against `radial`'s 86 / 18,634 / 0.75 and `force`'s 73 / 25,783 / 0.71.
`force` also cost seconds of blocked main thread and the whole apparatus that
went with it: a busy notice, a two-pass chain, and an in-flight guard so a
newer request could supersede a running one. The routed modes brought back one
line of that guard - a generation stamp, last request wins - because a routed
layout of a large view takes long enough for a view switch to land inside it.

`presentation.seed` went with them. Only `force` ever read it, yet the
projection schema had required a seed of every view that declared a layout at
all. Removing it also removes that conditional, so declaring a layout no longer
obliges a view to invent a seed it has no use for.

[ADR 0086](adr/0086-radial-is-concentric-and-force-is-stress-then-spore.md)
recorded what those two backends mapped onto and why the obvious ELK choices
were rejected; it is superseded here. The layout mechanism it expected is the
four modes above (ADR 0147).

### Style

Five dresses for the same notation, picked from a **Style** select beside
Layout and Direction ([ADR 0148](adr/0148-a-style-is-the-reviewers-not-the-views.md)):
`current` (ArchiMate pastels, what shipped), `drafting` (the shell's own
paper, hairline rules and faces), `ink` (white subjects, the layer in a
coloured border, ink edges), `tinted` (a contemporary muted palette, 8px
corners, pill labels) and `dark` (a dark ground, light ink and light glyphs).
A dress changes colour, weight, face and radius and nothing that means
anything: shapes, arrowheads, glyph strokes, badges and label wording are the
notation's under every one. The pick is the reviewer's, remembered in the
browser's storage and never written into a view; a view switch leaves it
alone, and a fresh browser opens on `current`.

### Deleting

**Delete** on a selected subject or relationship asks first, because this is the
one motion that removes authored text.

Deleting a subject takes every relationship naming it in the same batch.
`apply` will not remove a subject something still references, and it evaluates
that against the post-batch state (ADR 0069), so the two go together or neither
does. Composing that batch is the point: a reviewer would otherwise have to find
every relationship touching the subject by hand, and the canvas already knows
them.

The confirmation states what else still names the subject: an `owner`, a
`distinctFrom`, a `supersedes`, a constraint or a reference. It **warns rather
than refuses**. That list is derived from what a canvas holds, and a canvas does
not hold everything that can reference a subject, so treating it as
authoritative would block deletions that would actually land. `apply` is the
gate.

### Adding a subject

**Add subject** opens a form over the canvas: a name, a kind, and the document
to write it into. The kinds are the workspace's own vocabulary, sent with every
model frame, so nothing in the browser decides what a workspace may contain.
The document defaults to the selected subject's, or the first the workspace
declares, and any declared document may be chosen.

The id is *derived* from the name rather than asked for, and shown before the
subject lands. An id is a stable address a human reads in a diff, and a
reviewer thinking about a name writes worse ids than a transliteration of the
name does; showing it first keeps a derived address from being one nobody
agreed to. `Order Intake (v2)` becomes `order-intake-v2`, and a name already
taken steps to a numeric suffix.

Two kinds of name are refused rather than mangled: one an id cannot be made of
at all, and one that would start with a digit. `2FA Gateway` would otherwise
become `fa-gateway`, an id that no longer names the thing.

Adding and connecting are alternatives rather than layers: starting one puts
the other away, so a click on the diagram always belongs to exactly one of them.

### Connecting two subjects

Selecting a subject offers **Connect**. The next subject named on the diagram
becomes the target, and the panel then offers the relationship kinds the
ArchiMate 3.2 table permits between the two, read through each endpoint's
`coreKindLabel` so a model using a profile gets a palette rather than nothing.

Choosing one stages an `add-relationship` into the *source* subject's document,
with an id of the form `<from>-<kind>-<to>`, taking a numeric suffix if that is
already taken. Nothing is written until the changeset is committed.

The reviewer cannot draw an edge `check` would refuse with `YM404`: the palette
is `permittedRelationshipKinds`, the same lookup the compiler performs, and
`draftRelationship` refuses a kind outside it even if a caller offered one.
Naming the source again backs out, since a subject related to itself is a
mis-click far more often than an intention. A pair the table knows always
permits `association`, so an empty palette means an endpoint outside the
ArchiMate vocabulary, and the panel says so rather than showing an empty list.

Selection is chosen over dragging deliberately: every step is a state
transition a test can make and a keyboard can reach.

### Right-click menus

Four things carry a menu — a subject, a relationship, the empty canvas, and a
row in the rail — and one rule runs through all four: **operations that edit
the view are separated from operations that edit the model.** The groups are
named, view before model, and anything model-destructive sits last, behind a
firm rule, drawn in `--failure`.

The rule is not decoration. Removing a subject from a view rewrites one
projection and leaves every other view alone; deleting it from the model takes
every relationship naming it and changes every view that drew it. Rendered as
neighbours in a flat list, the second is one slip away from someone who meant
the first. Delete still asks through the same confirmation the side panel uses,
so a menu adds a way to ask and no way to skip being asked.

`Change kind` on a relationship offers only what the endpoint pairing permits,
which is the guarantee the connection tool already gave a new edge, given to
one that exists. An extension kind is judged by the core kind it descends from,
read off `VisualKindOption.coreLabel`; a kind whose lineage never reaches the
ArchiMate table has no row to judge it against and is offered rather than
refused on a guess. The kind an edge already carries is always offered, because
a model authored outside this editor is not the editor's to silently rewrite.

A view row carries its own CRUD: **Open**, **Rename…**, **Duplicate**, **New
view in this folder…**, **Copy projection path**, and **Delete view…** behind
the rule. Rename and duplicate stage rows like anything else.

**A rename changes what a view is called and moves nothing.** A projection's id
decides its filename and also keys its layout sidecar
(`.yarramate/visual-layout/<id>.yaml`), so a rename that carried the id along
would silently orphan the positions the reviewer dragged. Duplicating keeps the
source's folder and takes a free id, and does not inherit the layout — that is
keyed by id, and a copy is a different view that lays itself out.

Folders are read off projection paths (#245), so the only way to name one is to
point at a view already in it — which is also what makes it a folder the
manifest demonstrably reaches. **Export PNG** on the canvas menu photographs
what is drawn, at 2× on white.

What a menu contains is a pure function of the model (`contextMenuFor`), and
its items name intents rather than carrying callbacks, so what a right-click
puts on screen is something a test can read. It is rebuilt on every render
rather than captured when it opened: a commit landing underneath an open menu
redraws it instead of leaving items pointing at a subject that has gone.

Since #516 a subject's menu carries a **Questions · n open** group between
the View and Model groups: one row per open question the overlay holds
about that subject, phrased by its first sentence, whose intent
(`question.answer`) carries the verb resolved from the trigger (ADR 0150);
and, when the host has a delegate door, one row that hands the top
question over (`question.delegate`, ADR 0151) labelled as the pane labels
it. The canvas menu carries the whole-model questions the same way. The
group is absent at zero and under `readOnly`. The count chip on a node is
a background image on the canvas node, not a DOM element, so it does not
open the list itself: a click on the node selects it, which scopes the Open
questions section, and a right-click opens this group.


### View membership

A view that ENUMERATES `subjects:` is the only kind that can be told which
subjects it holds. A view that describes them with facets — a layer, a kind, a
state — already includes anything matching them, so there is nothing a
membership edit could say to it: the subject is in or out by what it *is*, and
changing that means editing the query.

Three motions stage the same thing, a `write-view` amending that list:

- **creating a subject** stages two rows, the model's `add-concept` and the
  view's membership, so a subject the reviewer made on a view appears on that
  view rather than nowhere;
- **Add to this view**, on a subject in the rail's Model tree or on one drawn
  but not listed (`relationships: connected` takes the other end of a
  relationship with it, of a responsibility edge only when the view shows
  responsibility, #563);
- **Remove from view**, which rewrites one projection and leaves every other
  view — and the subject itself — alone. It is a different item, in a different
  group, from **Delete from model…**, which takes every relationship naming the
  subject with it.

Neither item appears where the active view has no list to edit.

The reducer composes the amendment, not the caller. Staged view rows replace by
path, so a second membership edit composed from the SAVED document would
silently drop the first; composing where both the saved views and the pending
rows are held is the only place it cannot be forgotten. An edit that returns the
document to what is on disk drops the row rather than staging a write that
changes nothing, and a rename staged underneath it survives that.

The tray names what a row moved rather than which file it writes:
`write-view · Payment flow · +fraud-screening`, badged `view`.

### Folders

The rail's folders are DECLARED, not derived from where a projection sits
(ADR 0104). A view files itself with `presentation.folder`, a concept with
`folder`, and both are labels nested with `/`.

- **Views.** `buildViewTree` reads `presentation.folder`; a view that declares
  none is loose under the root. Every projection is written into one directory,
  so a new view can never land where the manifest's patterns do not reach —
  which is what makes **New folder…** something the editor can offer at all. It
  names the folder and opens the save form with it filled in, because a folder
  no document declares is not a folder.
- **The model.** `buildModelTree` groups by a subject's declared folder where
  it has one and by its ArchiMate layer where it does not. Layer is the
  default: it is derived from the kind and always correct, so a model nobody
  has organised is grouped exactly as it was. A declared folder OVERRIDES the
  layer rather than sitting beside it — a subject in two groups is one the
  reviewer finds twice and edits once. Each group says which of the two put it
  together, and a folder named `business` and the `business` layer keep
  separate collapse keys.

One level: the rail draws a folder, not a folder tree, so `Current/Engine` is
one folder with that name.

### Nesting

`presentation.nesting` names the relationship kinds that draw as containment in
this view, in precedence order
([ADR 0101](adr/0101-a-view-says-what-nesting-means-in-it.md)):

```yaml
presentation:
  nesting: [composition, assignment]
```

It defaults to `[composition]`, which is the behaviour that shipped before a
view could say. `[]` draws every relationship as a line.

A nested box carries no label saying how it got there, so a view that nests two
kinds has accepted that an inner box means either "is a part of" or "is
behaviour performed by". Declaring the vocabulary is what makes that a choice
rather than an accident: a view listing one kind has no ambiguity to resolve.

A child claimed by two kinds nests under the earlier-listed one. Two claims at
the same precedence naming different parents stay undecidable: the child draws
at top level and every claim stays drawn as a line, so the conflict stays
visible rather than being silently resolved. The same is true of a nesting
cycle, which a mixed vocabulary can form where composition alone could not.

Assignment never nests a service, whatever the view says. A service is the
promise the layer above consumes, so burying it inside the thing that exposes
it inverts what it is for. This declines to *draw* a containment, not to accept
the model: `applicationComponent -assignment-> applicationService` is permitted
by the ArchiMate 3.2 table and stays drawn as a line. Composition is
unaffected, because a composed service is a part.

Like `direction` and `layout`, `nesting` is restored to the default by a view
that does not declare it, rather than carried across: inheriting one view's
containment meaning into a view that never asked for it is the ambiguity this
is meant to prevent. The badge toggles below are the other way round - a flag
a view does not declare keeps the reviewer's choice - because a badge says
nothing about what the view means.

### Folding

`presentation.fold` says whether this view draws pattern instances collapsed by
default ([ADR 0143](adr/0143-a-folded-instance-is-a-node-and-the-view-says-the-default.md)):

```yaml
presentation:
  nesting: [composition, assignment]
  fold: instances          # or `none`, the default
```

A **folded** instance is one node carrying its members inside it. Edges into and
out of those members lift onto the box, merged per kind and ordered pair and
labelled `kind ×n`; an edge whose two ends fold into the same box vanishes,
because it is internal to what the box now stands for.

What a box contains is the view's nesting **plus** the instance's pattern
slots. A member's HOLDERS are every instance whose slots name it. One holder
puts the member in that holder; several put it in their **lowest common
ancestor**, counting each holder as an ancestor of itself, so one holder sitting
inside another gives the outer holder rather than something above them both.
Holders with no common ancestor leave the member outside, because there is no
single box it sits within and the tree will not pick one.

At least one of a member's bindings must be `owned` or `unwired`, never
`context` alone. A context slot names what the instance uses rather than what it
holds, and folding those would swallow half the landscape into whichever box
referenced it. Rulings never fold as nodes: a policy is not machinery.

This AMENDS the rule 1.20.0 shipped, which required a member to be bound in
**exactly one** instance and kept every shared subject outside (ADR 0143's
"Exclusive", superseded by [ADR 0145](adr/0145-a-member-held-only-inside-one-box-folds-into-it.md)).
Two owners only force a choice when they sit in different boxes; where both
already sit under one, there is nothing to choose. On the reference this takes
the whole model from 173 boxes to 158 and the Landscape from 73 to 58.

**A bound ruling drawing as a ROW rather than a box was shipped in 1.22.0,
withdrawn in 1.22.1, and is not returning.** `presentation.showConstraints` does
not exist. It was rebuilt correctly the second time and thrown away on sight: a
box that states fourteen rulings stops being a name and becomes a paragraph, and
a diagram of paragraphs is not a diagram. A folded box shows its name and the
count of what went inside; **which** rulings govern a subject is a question for
the Slots section of the properties panel, where the list can scroll and each
ruling can be clicked through. See
[ADR 0145](adr/0145-a-member-held-only-inside-one-box-folds-into-it.md).

`fold` and `nesting` read the same containment tree, so a view declaring
`fold: instances` without `assignment` in `nesting` collapses less than its
author probably expects — the calls stay outside. That is a hint in the view
query tab rather than a refusal: a diagnostic has no warning severity, and this
is not an error.

Fold state saves beside the positions in the same layout sidecar, as optional
`folded` and `unfolded` lists, in full every time (the browser sends both with
every layout save, and the event schema names the sidecar's own definitions
for them, so what the browser may send and what the file may hold are one
shape). Two lists rather than one,
because a view's `fold` is a DEFAULT: a reader who opened a box must not have it
shut again the moment that default is read back on the next view switch.

A fold the reader made is theirs until the save that carried it **lands**, not
until it is sent (#691): a host that answers saves says whether it landed, and a
refused one leaves the folds as the reader's latest word, over the other
writer's, as it leaves the boxes they moved. The view's record keeps the folds
the reader changed in a refused save (or one the connection lost) until a later
save carries them, so a view switch that flushed the save does not hand them to
the other writer. A fold the reader changes after that replaces them, and a
refused save that carried no fold change keeps none: the other writer's folds
stand, as they did before #691.

Members of a folded box are **hidden, never removed**. They keep their
positions, so opening a box has nothing to rebuild and a layout save still names
every member.

### Presentation toggles

Four presentation state fields ride alongside layout in `presentation`, staged with the view and persisted in the projection document:

- `showLifecycle` — renders a status badge (lifecycle: `planned` / `current` / `retired`) on each node's top-left, using the existing CSS tokens from `src/visual-app/styles.css`.
- `showEvidence` — renders a checkmark badge on each node's bottom-left, only when the node has attestations (`hasAttestations: boolean`). Binary presence, never a graded state.
- `showOwnership` — renders the owner's initials in a coloured circle on each node's bottom-right, hashing the owner ref onto a four-colour palette from `styles.css` (eucalyptus, ochre, cobalt, ink) deterministically and stably across reloads and machines. Colour is only informative here; initials identify the owner at a glance.
- `showResponsibility` — draws the `responsible`, `consulted` and `informed` edges (`yarramate/policy@0.2`, ADR 0159), labelled "is responsible for", "is consulted on", "is informed of". Off when absent: a role responsible for eight applications is eight lines out of one box, and the subject's properties read the letters either way, as "Responsible", "Consulted" and "Informed" rows under Owner, and on a person under the same three labels with the preposition in the value, "for Portal, API". A toggle sits beside the badge toggles and writes into the view like them.
- Readings the endpoints decide (ADR 0160) — an `influence` from a `yarramate/policy@0.3` risk reads "threatens", one into a risk reads "mitigates", an `association` from an assumption reads "bears on"; resolved through the endpoint lineages in the projection and carried on the edge as `reading`, which the label speaks before any kind reading. Every other edge reads as its kind does.
- `showKindLabels` — whether an unnamed relationship is labelled with its reading ("serves", "served by", "realizes"). Off, the line style and arrowhead alone say the kind; a named relationship keeps its name either way. On when absent (ADR 0147).

The four checkboxes live in the query panel's **View query** tab, beside the facets and above the document they are written into. None of them toggles a projection query or composes a `filter.query` event; toggling a checkbox dispatches `onTogglePresentation` and updates local state only. They are presentation, not semantic queries, so they save without consulting the model, reload without validating against the model, and appear in no changeset. Switching views triggers a relayout; toggling a badge or the kind labels does not - labels repaint in place, and the room ELK reserved for them stays as it was until the next layout.

The **Layout** and **Direction** selects on the canvas are presentation too, and are saved the same way, but a view switch restates them from the view's declaration rather than keeping the reviewer's pick, because which way a diagram reads is part of what the view means (ADR 0147).

A fourth toggle, `showNudges`, sits beside them but is workspace presentation only — never written into a view's `presentation`, because a saved view does not decide whether a reviewer sees the interview.

### Open questions (ADR 0111)

When the workspace carries its own catalogues (ADR 0129) the overlay also lists every catalogue in the composed set as `catalogues`, and the section's footer names them all (#530); a single catalogue reads as it always did.

Every fit the canvas performs, the first placement included, keeps the graph below the band the canvas toolbar overlays (#533): the app measures the controls' lower edge and the canvas fits into the height that is left, so the top row of a view is never under the filter and the layout selects on first paint.

Since ADR 0154 (#534) the overlay also names the **next question**: `interrogation.next` is the row `design` would serve first (the first open question in wave order, then catalogue order; a subject-scoped question with its first open subject's id and name), computed beside the lists by the same walk. The app draws it three ways with no mount option: the bottom panel's **Next question** tab, first in the strip and the default, whose status line says the question while the panel stays shut and which, opened, offers the way there (select the subject, or clear the selection for a whole-record question, and open the Open questions section), the row's verb and the assistant door; a ringed count chip on the subject it is open for, behind the badges toggle, a folded box wearing it for a hidden member; and a "next" tag on the row in the Open questions section. Absent `next` means no next question: the tab is not offered and a remembered tab falls back to the query.

Each host evaluates the shipped question catalogue against the compile the graph came from and ships the result beside it as `VisualRenderedModel.interrogation`: workspace-scoped question entries, per-subject entries (phrasings already interpolated), the catalogue `id@version`, and the engine `semantics` stamp (ADR 0106). The app draws a quiet count chip on each node with open questions — bottom-right, inset from the corner, stepping left when the ownership chip is drawn on that corner (zero draws nothing; the chip never borrows the failure palette — an open question is the catalogue deepening honestly, not a defect) and an **Open questions** section that scopes to the selected subject, showing the workspace-scoped list when nothing is selected. Since ADR 0150 (#515) each row also carries the question's answer shape — `scope`, `materiality`, `resolution` and the catalogue `trigger` — and offers one verb derived from it: a `missing-relationship` or `missing-linkage` arms the connection tool with the trigger's kinds and direction (an `incoming` question drafts the edge from the target to the subject, and the kinds the question named are offered first), `no-subject-of-kind` opens the Add-subject form with that kind, and the field-shaped conditions put the properties panel in front. A viewer (`readOnly`) sees no verbs, and a host that mounts the pane without `onVerb` gets the same. Answers still land only through the changeset; the verbs are the pane's own gestures, not a second write path. Each row also carries one more button (ADR 0151, #515): "Answer via agent" when an agent is on the socket, which sends `question.delegate` and gets back an `operations.propose` the browser stages; "Answer via assistant" when the host passed `onDelegateQuestion`; and otherwise "Copy for my assistant", which puts the question, its materiality, its resolution and the operations skeleton the trigger implies on the clipboard.

The overlay is recomputed per landed commit and never stored, so a drafted-but-uncommitted edit moves no badge — the stateless-interview rule as the canvas sees it. The field is optional: a host that computes no overlay ships none, and the app hides the chips, the section, and nothing else changes. Embedded hosts get the same overlay from the catalogue bundled into the browser build; `mountEditorWith` hosts that speak the protocol themselves may simply omit it.

### ArchiMate notation

The canvas draws ArchiMate. The stylesheet shapes nodes by aspect (resolved
from each concept kind's inheritance), applies line-notation conventions by
core relationship kind (derived kinds resolve through lineage), and draws each
kind's glyph.

This is not a mode: there is no picker and no second renderer to pick.
`presentation.notation` stays in the projection format, admitting `archimate`
alone, so a second notation has somewhere to land — the same reason
`presentation.layout` stayed an enum when `radial` and `force` were removed. A
projection asking for `native` is refused rather than quietly drawn as
ArchiMate.

`presentation.direction` is honoured rather than ignored (#274,
[ADR 0121](adr/0121-a-view-says-which-way-it-runs.md)). The canvas was pinned
`DOWN` on the reasoning that ArchiMate's layer bands only read top-down, which
is right for a layer-band view and wrong for a deployment realization chain or
a fan-out; the bands keep the default and stop being the only answer. Since
1.24 the direction has a select on the canvas beside the layout mode (ADR
0147): the view declares it, a view switch restates it, and a save writes the
direction in force. The `bands` layout mode is what actually draws ArchiMate's
layer bands, top-down or left-right.

The kind colours, aspect shapes, glyphs, and relationship line styles are
defined once in the published `yarramate/notation/archimate` module; this app
imports that module rather than keeping a parallel table.

Node shapes by aspect: `active-structure` → `rectangle`, `behavior` → `round-rectangle`, `passive-structure` → `rectangle` + top accent, `motivation` → `octagon`, `composite` → `rectangle` + dashed border.

Line notation (element-line convention pairs) covers all 11 core relationship kinds: `composition` (solid, filled diamond → none), `aggregation` (solid, hollow diamond → none), `assignment` (solid, filled circle → filled triangle), `realization` (dotted, none → hollow triangle), `specialization` (solid, none → hollow triangle), `serving` (solid, none → vee), `access` (dotted, none → vee), `influence` (dashed, none → vee), `triggering` (solid, none → filled triangle), `flow` (dashed, none → filled triangle), `association` (solid, none → none). Derived kinds like `implements` (inherits `realization`) resolve to their core ancestor and render with the core kind's notation.

19 kind icons — one per distinct kind in this repository's graph — render in each node's top-right slot under `archimate` notation, with unknown kinds rendering nothing. Icons are 14×14 px single-stroke SVGs using `--ink` (`#182228`); notation is presentation, never vocabulary (see [ADR 0087](adr/0087-archimate-notation-is-a-rendering-mode-not-a-vocabulary.md)).

ArchiMate mode is pure rendering: the schema, vocabulary, kinds, relationships, and semantic model are completely unchanged. Switching notation changes only what is drawn on the canvas, not what is compiled or what lands when a reviewer commits changes.

## A filter is a query the server evaluates

Narrowing the canvas is one mechanic with one evaluator. The browser sends
`filter.query` carrying a `ProjectionQuery`; the runtime evaluates it against
the compiled graph the session is already rendering and answers a
`filter-result` frame with `{ query, matchedIds, excluded }`. The panel and the chat
agent both go through it: an agent asked to "show me only the application
layer" sets `appliedQuery: { query }` on its `chat.response` and the runtime
resolves `matchedIds` server-side, so the same query never lights up two
different sets. An agent that sends its own `matchedIds` is refused with
`YMVS311` ([ADR 0090](adr/0090-a-chat-filter-is-a-query-not-a-match-set.md)).

A filter is ephemeral: it narrows what is drawn, never what is saved, and
appears in no changeset. A chat-issued filter is badged on the canvas with the
query that produced it and a one-click way back to the full model, because a
narrowing the reviewer did not perform is one they must be able to see and
undo. Clearing a filter also returns the picker to the unfiltered view rather
than leaving a stale named view selected.

`excluded` is every concept the query DROPPED, each with the facet that dropped
it, resolved by `explainProjection`. It shares its selector with
`evaluateProjection`, so the reason the editor gives and the set the canvas
draws cannot come from two readings of one query. A subject is reported against
the FIRST facet that rejects it, in the order the query applies them
(`states`, `subjects`, `documents`, `kinds`, `layers`, `statuses`,
`excludeStatuses`, `owners`, `constraints`): a list of every reason is a list
nobody reads. Relationships are absent by construction — they enter a view
through their endpoints, so "why" for a relationship is a statement about the
concepts it joins.

It is a frame field, never a document field:
`yarramate/projection-result/v1` is `additionalProperties: false`, and this is
a question about a query rather than part of what a projection is. A chat
turn's `appliedQuery` carries no exclusions either — it is a schema-bound
document holding exactly `query` and `matchedIds` — so the browser records
"unknown" for a chat filter rather than reporting that it dropped nothing.

### The query panel

A collapsible tabbed panel runs along the foot of the CANVAS COLUMN, collapsed
at rest so the diagram keeps the room. It spans the canvas column rather than
the window: the right column runs full height and its own foot is chat. **View
query** is its first tab, and the tab strip carries the live match count so a
collapsed panel still answers what it was opened for.

The tab holds the same 13 facets the old filter dropdown did, and three things
that dropdown could not offer:

- a **live match count** against the checked model, counting SUBJECTS rather
  than the match set — `matchedIds` names concepts and relationships together,
  so counting it whole reports five for three components with two
  relationships between them;
- the **excluded, and why** list, grouped by facet. Its SET comes from
  `matchedIds` and its REASONS from `excluded`, so the list can never disagree
  with the diagram beside it. A concept a facet dropped can still be drawn —
  `relationships: connected` takes the other end of a relationship with it,
  of a responsibility edge only when the view shows responsibility (#563) —
  and that is reported as a line rather than hidden; a concept no facet reports
  was dropped by `isolatedConcepts: exclude`, which runs after the facets;
- the **projection document** the query resolves to, serialised with the same
  `yaml` the runtime writes it with, so what the reviewer reads is what a
  commit would put on disk.

Editing a query **stages** a `write-view` rather than saving it, so a query
edit lands in the same batch as every other change (ADR 0103). An edit is
filtered under the `editor` source, which leaves the view's name standing in
the tree — a keystroke that made the app forget which view was being edited
would take away the document the edit is written to.


## Commands

```sh
yarramate-visual request [--view <id>] [--title <text>]
                         [--description <text>] [--chat]
yarramate-visual start <request.json>
yarramate-visual wait <descriptor-uri> [--after <sequence>]
yarramate-visual respond <descriptor-uri> <response.json>
yarramate-visual status <descriptor-uri>
yarramate-visual recover <descriptor-uri> [--transcript]
yarramate-visual stop <descriptor-uri> [--transcript]
```

`request` is the only verb that reads the repository instead of a session: it
compiles the workspace at `.yarramate/workspace.yaml`, projects the native
graph, digests every source it consumed, and prints the whole
`yarramate/visual-session-request/v1` document on stdout, ready to hand to
`start`. A session's model is a machine's transcription of a checked
workspace — for this repository, hundreds of nodes and edges — so no agent
hand-authors one. A workspace that cannot be read or cannot compile refuses
here, before any session exists, with the compiler's own diagnostics.

`start` is a managed foreground process, not a one-shot call: it publishes one
`yarramate/visual-session-started/v2` line on stdout carrying `browserUrl` and
`descriptorPath`, then blocks, serving the session until `stop` ends it. Every
other command is an ordinary one-shot call against the printed
`descriptorPath`, which is a canonical local `file:` URI and is passed back
verbatim: it is never hand-typed as a native path and never resolved against
the working directory (ADR 0096). A harness with no facility for hosting a foreground process
across tool calls cannot run this journey; fall back to `yarramate ask`,
`export markdown`, or `yarramate-likec4 export-project`.

## Wire

Eleven closed `yarramate/visual-*/v1` JSON documents, each with
`additionalProperties: false`, published from `./schema`:
session request, session started, session descriptor, event, response,
status, handoff, model, graph, layout, and diagnostic result.
`yarramate/visual-protocol/v5` is the version the started result, the
descriptor, and status agree on. Every filesystem path any of these documents
carries - `sessionRoot`, `descriptorPath`, `journalPath`, `transcriptPath` - is
a canonical local `file:` URI rather than a bare path string, which is why the
three documents that carry one are at `v2` while the eight that do not stay at
`v1` (ADR 0096). The wire is a published contract, not a
process-local convention, because the journal that recovers a crashed session
has to be readable by a process that did not write it — see
[ADR 0081](adr/0081-a-visual-conversation-is-an-adapter-with-a-published-protocol.md).
v1 said `model.replace`: the delegated agent could re-author the whole model
and the runtime would adopt it. That response no longer exists, so a v1 child
is refused rather than misread — see
[ADR 0088](adr/0088-removing-the-agents-mutation-path-bumps-the-wire.md).
v2's commit payload said only which operations to apply. v3 requires
`sourceDigests` alongside them, because a browser that omits the digests is
exactly the one that cannot detect a concurrent change, so the precondition
cannot be optional — see
[ADR 0093](adr/0093-a-commit-states-what-it-was-staged-against.md).

The journal carries eleven event kinds. Nine are the browser's to send —
`chat.message`, `choice.selected`, `question.delegate`, `view.navigate`,
`view.save`, `filter.query`, `changeset.commit`, `layout.save`,
`session.end` — and `browser.connected` / `browser.disconnected` are the
runtime's own. Frames back to the browser carry ten response types, the
tenth being `operations.propose`, the agent's answer to a delegated
question: operations the browser stages for the reviewer to commit, never a
write of the agent's own (ADR 0151).
`changeset.commit` and `layout.save` are answered synchronously, by an
`apply-result` or `layout-save-result` frame, and never wake the agent: a
mechanical edit is not a question. A successful commit is followed by a fresh
`model` frame, so the browser renders what actually landed rather than an
optimistic local guess.

A `closing` frame ends the session for good. Its `reason` is the session
server's vocabulary (`user-ended`, `browser-timeout`, and the failure kinds)
or `host-ended`, and it may carry a `message`: the host's own sentence, shown
in the shell in place of the fixed one (#545, ADR 0157). `lost` on the host
seam means "may come back" and retries; `closing` means it will not. The
socket host maps a WebSocket close code in 4000 to 4999 to a `closing` frame
with the close frame's reason text, so a server that refuses a ninth window
or ends a removed member's session says so in words and is not retried.

## A failed recompile keeps the picture and names what broke

A session recompiles the workspace at start and after every landed
changeset. When that compile fails, the session **keeps the last good model
and says why**, rather than clearing it (ADR 0126).

It used to clear it. Every view emptied, the rail kept its views, and the
page read as a session over an architecture that had gone blank rather than
one that had failed - which is the flattering reading of the two, and the
wrong one. An empty canvas looks like an answer ("your model is empty")
rather than like a failure. The browser's own fault panel has always
promised the opposite: *the diagram still shows the model that did compile*.

What a consumer sees:

- a `diagnostic` response carrying **the compiler's own diagnostics**, code
  and path and line, not a summary line. `YMVS310` when a landed changeset
  caused it, `YMVS319` otherwise;
- the faults panel over the canvas, cleared by the next `model` frame, so a
  recompile that succeeds clears it without anything clearing it explicitly;
- a failure that happened before the browser connected - a startup one, most
  often - delivered to the first browser that connects, and dropped if a
  later recompile succeeds first.

**Only a failure the runtime caused is fatal.** A post-commit failure still
freezes the session with `recompile-failed`: a batch the runtime landed that
leaves the workspace uncompilable is a bug, not a reviewer's error. Nothing
else freezes. A source going uncompilable because the reviewer edited a file
or switched branches is an ordinary mid-edit state, and ending their session
for it would discard whatever is staged in the changeset tray.

An unreadable source is never treated as an absent one. Compiling an empty
source list SUCCEEDS - it yields an empty graph, not a failure - so a
swallowed read error used to be indistinguishable from a workspace with
nothing in it.

## Boundary

The adapter does not:

- add a Core semantic verb, or widen native YarraMate meaning — a commit
  calls the existing `apply` batch, and every operation is one the CLI
  already accepts;
- run `git commit`, `git add`, or any Git command — a landed edit is an
  ordinary working-tree diff for Git review to accept or discard;
- let the chat agent author a model mutation; chat explains, filters, and
  focuses, and the only mutation path is a reviewer-pressed commit;
- accept a free-text or agent-inferred model — a commit carries typed
  operations only, validated against `yarramate/operations/v1` and then
  compiled as one atomic candidate;
- call a model provider or hold credentials — the delegated chat agent
  belongs to whatever harness hosts the session;
- persist server state beyond the session: the server is loopback-only,
  ephemeral, and its directory is deleted on `stop`. The files a commit or a
  layout save writes are the workspace's, not the session's.

The full operating sequence — workspace compile preflight, harness capability
detection, delegating the visual agent, the synchronous commit path, and
end/failure recovery — is the canonical
[`yarramate-architecture` skill's visual-conversations reference](../skills/yarramate-architecture/references/visual-conversations.md).
Git review remains responsible for accepting any resulting architecture
proposal.
