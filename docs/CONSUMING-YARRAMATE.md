# Consuming YarraMate

Native documents in the consuming repository remain canonical. Consumer
commands are documented as `yarramate ...` because the executable is the
stable product interface regardless of how it was installed.

## Published quick start

Once the package and public repository are published:

```sh
npm install --global yarramate
npx skills add yarrasys/yarramate --skill yarramate-architecture
yarramate init .
yarramate check .yarramate/workspace.yaml --json
```

The first command installs the engine executable. The second installs the
canonical guided methodology for supported agent harnesses. They are separate:
the skill orchestrates the CLI and does not contain its runtime.

Projects that prefer a version-pinned development dependency may instead use:

```sh
npm install --save-dev yarramate
npx yarramate init .
```

Inside package scripts and agent harness commands, the project-local
executable is resolved as `yarramate`:

```json
{
  "scripts": {
    "architecture:check": "yarramate check .yarramate/workspace.yaml --json",
    "architecture:reconcile": "yarramate reconcile .yarramate/workspace.yaml"
  }
}
```

The remainder of this guide uses the direct executable form.

## Editing view membership (#734)

Remove from view appends the id to `query.exclude`, once, in listed and faceted
views alike. It leaves `subjects`, `instances` and every other facet unchanged.
For example, removing B then C from `subjects: [a, b, c, d]` with
`relationships: connected` writes `exclude: [b, c]` in one view row. Those
exclusions prevent either subject from starting or joining the walk. Removing
the last listed subject retains that seed with an exclusion, so the document
remains valid and its selection can be empty.

On a listed view, Add to this view ensures the id is in `subjects` and lifts
its exclusion. The last exclusion leaving removes the key. On a faceted view,
Add only lifts the exclusion; it does not invent a seed or override the facets.
The menu offers Add for an excluded id and Remove for a seed. A walked-in
subject offers Remove once the active view's own resolved answer arrives.
Before that answer, or under an edited query on screen, only seeds and explicit
intent are known, so a walked-in non-seed offers Add. Pending edits take
precedence; the quick filter does not decide membership.

Add is explicit seeding, not an exact undo of the picture. In A–B–C with
`relationships: connected`, `[A]` selects two concepts and one edge; excluding
B leaves one concept and no edges. Add makes the seeds `[A, B]`, so one hop
from each seed selects three concepts and two edges. No new include tier is
involved. Existing documents are not backfilled. A document saved by 1.50.0 as
`subjects: [a, d]` after a removal can still resolve B; Remove on B repairs it
by appending `exclude: [b]` without changing those seeds.

An explicit exclusion also cuts the canvas containment tree before context,
fold visibility and edge lifting. An excluded container or instance root is
absent even when its parts are selected; those parts keep their surviving
subtree, detached at the excluded boundary. Ordinary unmatched ancestors still
provide context, but none is pulled across an excluded parent. Stored fold
preferences are kept. Reading a view writes no sidecar: a vanished box's pin
is inert. The next whole layout landing over the view's own query prunes it
from the live record; a subsequent ordinary save writes that result. Native
model documents remain untouched; committing a membership edit writes the view document.


When exporting the canvas picture through `yarramate/adapter/visual-graph`,
pass the query's explicit veto to the shared scene input:

```ts
import { canvasSceneInput, resolveCanvasScene } from 'yarramate/adapter/visual-graph'

const input = canvasSceneInput(graph, nesting, {
  memberships,
  folded,
  excluded: new Set(query.exclude ?? []),
})
const scene = resolveCanvasScene(input, matchedIds, quickFilterText)
```

`CanvasSceneFold.excluded?: ReadonlySet<string>` is optional. Existing calls
without it keep their existing behavior. A matched set alone cannot distinguish
an ordinary unmatched ancestor from an explicitly excluded one, so an exporter
that omits this input cannot infer the veto. Use the same folds and nesting as
the editor to export the same picture, including parent links and lifted-edge
counts. The semantic projection result still selects subjects by its existing
rules; this input controls how the shared scene draws their context.

A saved place has one narrow exception: an unfolded box made childless by an
explicit cut is placed clear if its saved shape bounds overlap any drawn
cut-away descendant's final bounds, including a descendant container. The
ancestor moves; surviving pins stay. After the landing, every released box clears
its cut-away drawn descendants, all drawn childless or folded boxes, and the
other released boxes. A drawn container that grows to hold a moved part can
reach across a neighbour, as it does when a part is dragged. Retained pins keep
any overlaps they already had. The current layout's automatic place is used if
clear; otherwise the box moves past the rightmost other drawn shape with a
20 px gap.
A whole landing over the view's own query records that new place; a subsequent
ordinary save writes it. A deliberately overlapping drop is moved clear too,
because the file cannot distinguish it from a derived parent centre. Ordinary
leaves, folded boxes and non-overlapping pins keep their existing behavior.

During a view switch the editor withholds the incoming picture until its
latest layout has placed, pinned and framed it. The old coherent picture
remains until the first scene change for that switch; the canvas is then blank,
including a newly standalone box whose carried centre overlaps its detached
part. Incoming nodes and edges take no pointer input and Export PNG gives no
image. A rail fold is applied without a stale screen anchor. The existing 3 s
bound and ordinary layout error reveal what is there if placement does not
finish. The timeout reveals the current picture without reframing it. Normal
viewport controls and quick-filter changes can reframe it before the layout lands. An empty intermediate run does not reveal the incoming picture while its
structural answer is pending or its quick filter temporarily hides all its
members. A genuinely empty answered destination ends the wait. If no scene
change has started, a missing structural answer keeps the old picture; there
is no additional host-answer timeout.
This sends no layout save and adds no condition to saveLayout(), which
continues to save the arrangement record. First open and ordinary refresh,
fold, query, quick-filter and drag behavior outside a switch are unchanged.

Add restores membership, not layout history. A vanished box's place may already
have left the live arrangement record after a whole-view landing. A fresh
editor can still read the unchanged sidecar until a whole layout landing over
the view's own query prunes the live record and a subsequent ordinary save
writes that result. No archive of removed pins is maintained.

## Install a local artifact

Before the first npm release, validate consumption through a local package
artifact. From the YarraMate repository:

```sh
pnpm pack --pack-destination /tmp/yarramate-package
```

In a consuming project:

```sh
npm install --save-dev /tmp/yarramate-package/yarramate-<version>.tgz
npx yarramate init .
npx yarramate check .yarramate/workspace.yaml --json
```

The package contains the CLI runtime, normative schemas, and the canonical
`yarramate-architecture` skill. It excludes the YarraMate repository
self-model, source, tests, and fixtures.

## Install the agent skill

For Claude Code, the repository is its own plugin marketplace:

```sh
/plugin marketplace add yarrasys/yarramate
/plugin install yarramate-architecture@yarramate
```

The marketplace entry points at `skills/yarramate-architecture` in this
repository, so the installed plugin is the canonical skill rather than a
copy. It declares no version, taking its version from the commit it was
installed from.

For other harnesses, use the agent-skills installer:

```sh
npx skills add yarrasys/yarramate --skill yarramate-architecture
```

The installed directory is a deployment of the canonical repository skill,
not a harness-specific fork. Before publication, packed-artifact testing may
instead expose the packaged copy through thin local links:

```sh
mkdir -p .agents/skills .claude/skills
ln -s ../../node_modules/yarramate/skills/yarramate-architecture \
  .agents/skills/yarramate-architecture
ln -s ../../node_modules/yarramate/skills/yarramate-architecture \
  .claude/skills/yarramate-architecture
```

Do not independently edit installed or linked copies. Changes to the
methodology belong in the canonical repository skill.

## Existing-project discovery

Ask the harness to use `$yarramate-architecture` to discover the project.
The skill will inspect repository evidence, propose native documents, and run:

```sh
yarramate check .yarramate/workspace.yaml --json
yarramate reconcile .yarramate/workspace.yaml
yarramate ask .yarramate/workspace.yaml \
  .yarramate/projections/<projection>.yaml
```

Evidence overlays declared in the manifest are evaluated by `reconcile`
(and gated by `check --strict`) rather than through a separate command.
Evidence remains distinct from declared intent. A generated proposal becomes
canonical only through the consuming repository's normal Git review.

## Architecture-first design

Ask the harness to use `$yarramate-architecture` to design the solution before
implementation. The skill records alternatives, target intent, and bounded
implementation context, then runs:

```sh
yarramate check .yarramate/workspace.yaml --json
yarramate ask .yarramate/workspace.yaml \
  .yarramate/projections/<alternatives>.yaml
yarramate ask .yarramate/workspace.yaml \
  .yarramate/projections/<target>.yaml
yarramate ask .yarramate/workspace.yaml \
  --compare <baseline-state> <target-state>
```

The CLI verifies deterministic correctness. It does not approve the design or
require a complete model.

## Comparing two workspaces fact by fact

`ask --compare` sets two *states* of one workspace side by side, and `ask
--changed <range>` names what a git range touched. To see what differs between
two whole workspaces (this version of the model and the one before it), compile
both and hand the two graphs to the library:

```ts
import { compareWorkspaces } from 'yarramate'

const result = compareWorkspaces(earlierGraph, laterGraph, {
  moves: [{ from: 'booking-api', to: 'reservation-api' }], // optional
})
if (result.ok) console.log(result.comparison.facts)
```

It returns `yarramate/workspace-comparison/v1` (schema `yarramate/schema/
workspace-comparison`). It reads no file, runs no git and has no notion of which
graph is newer; `export graph` writes a graph you can read back.

- **A fact is a claim, matched by claim id.** In a graph whose claim ids are
  unique, `changed` is the same id with another subject, predicate or object.
  An attestation is matched by its subject, topic and authority instead, with or
  without moves, so a graph compiled before attestation ids carried the
  authority (ADR 0172) compares correctly against one compiled since; the fact's
  `claim` is that derived id.
  A graph that holds one claim id more than once is refused with `YMW108`, naming
  the id and the graph: the compiler does not write one (an attestation's id
  carries its authority, ADR 0172), but a hand-built graph can, and matching
  them by id would invent a change. Where a claim was written (`source`) is
  never compared, so a subject moved to another document reports nothing.
- **Every claim is compared, pattern-minted ones included.** The graph cannot
  tell a claim a pattern minted from an authored one, so neither can the
  comparison. What the graph does not carry is not compared: `forbids` rules,
  profiles and pattern definitions are not claims, so a change to one is not
  seen.
- **Both graphs must be compiled by the same engine version.** The graph carries
  no engine version, so this is a rule, not a check.
- `subjects` lists `added` and `removed` (with `type` and `kind`) and `moved`;
  `facts` is one flat list sorted by subject, predicate and claim id, so two runs
  are byte-identical. An attestation is given as `topic`, `by`, `on` and
  `recordedBy`; a relationship's own claim says its `kind`, `source` and
  `target`; a description carries both texts. Order is by UTF-16 code unit, not
  by locale.
- **Renames are yours to say.** Without `moves`, a renamed subject is removed
  plus added. With them, it is reported once in `subjects.moved` and costs no
  fact, and so does everything that named it. The list is read as one mapping,
  applied once (`a` to `b` with `b` to `c` is two renames), and what cannot be a
  rename comes back as `{ ok: false, issues }` with a code `YMW101` to `YMW109` (`YMW108` is a repeated claim id, `YMW109` a
  `moves` that is not a list of objects). A move listed twice is one move.
  A relationship a pattern mints has an id made from its instance's: list it as
  a move too, or it is reported removed plus added. "Delete `x`, rename `y` into
  `x`" cannot be passed as a move (`YMW105`): pass none. Under a move the `from`
  side shows the first graph as written, so a renamed authority shows its old id
  there; the comparison counts that as nothing.
- **Pass graphs the compiler wrote.** For anything else (a claim whose subject is
  not listed, a hand-edited object) the result is undefined, apart from the
  refusals above.

## Optional Graphify evidence

When Graphify has generated `graphify-out/graph.json`, an explicit subject
mapping can produce a standard evidence overlay:

```sh
yarramate-graphify observe \
  graphify-out/graph.json \
  .yarramate/integrations/graphify/subject-mapping.yaml \
  .yarramate/workspace.yaml \
  --id repository-graphify \
  --version 1.0 \
  > .yarramate/evidence/graphify.yaml
```

Graphify extraction remains a separate installation and operation. The
adapter observes only explicitly mapped nodes and never promotes them into
canonical architecture.

## Visual architecture conversations

Ask the harness to use `$yarramate-architecture` to visually explain the
architecture, show how a question relates to the model, or compare design
choices. There is no command to learn: the skill orchestrates the
`yarramate-visual` runtime that ships in this package, exactly as it
orchestrates `yarramate` and `yarramate-likec4`.

Installation and runtime stay separate here too. `npm install` provides the
`yarramate-visual` binary and the prebuilt browser application; the skill
provides the journey. Neither contains the other.

What the journey guarantees:

- **Authority is canonical, and labelled.** A session renders one workspace
  that passed `yarramate check`, through
  `yarramate ask <workspace> "<topic>" --json`. There is no non-canonical
  rendering mode: the browser names the model it is showing, and every edit is
  judged against that workspace.
- **The server is local only.** It binds `127.0.0.1` on a random port, issues
  separate browser and agent credentials, ships no external assets, and stores
  no provider credentials. Session state lives under the ignored
  `.yarramate-out/visual/` directory and is never canonical.
- **The renderer is native and dependency-free.** cytoscape.js draws the
  compiled graph v2 model directly in the prebuilt browser application. There
  is no DSL round-trip, no external renderer to resolve, and no consent
  prompt; the visual binary keeps the package's existing Node contract.
- **Editing is mechanical, and it lands through `apply`.** Inspector fields are
  constrained to what the model allows, edits accumulate in a changeset, and
  **Commit changes** submits them as one `yarramate/operations/v1` batch
  through the same validated `yarramate apply` write the CLI performs. A
  refused batch writes nothing and returns the diagnostics that refused it. A
  landed batch is an ordinary working-tree change — the runtime never runs
  `git commit`, so Git review still decides what becomes declared
  architecture, and revert is `git revert`.
- **Chat explains, filters, and focuses; it cannot mutate.** Where the harness
  can delegate a child agent, deliver its completion back, and stay
  interruptible, the browser carries a chat widget answered by a bounded visual
  agent. That agent cannot author a model, edit repository files,
  `.yarramate/`, credentials, or harness configuration; a filter it applies is
  evaluated server-side, badged on the canvas, and dismissible in one click.
- **Otherwise you get diagram-only mode.** The same renderer, view navigation,
  filtering, and editing, with the conversation continuing in the main harness.
- **Recovery is the main agent's.** On End, cancellation, or any failure the
  main agent recovers a structured handoff — confirmed decisions, requested
  changes, unresolved questions, final views, termination reason — before
  anything is torn down. The raw transcript is returned only on request.
- **Cleanup is automatic.** Stopping shuts the server process tree down and
  deletes the temporary session; a later start prunes any orphan older than
  24 hours.

Consumers validating the protocol can import the versioned documents directly,
for example `yarramate/schema/visual-handoff` or
`yarramate/schema/visual-session-request`.

## Hosted or browser rendering of the visual graph

Consumers that compile a workspace themselves (or receive a compiled
`SemanticGraph` and profile context) and render with their own cytoscape (or
other) host can import the pure projection and notation surfaces — without
starting `yarramate-visual`:

```ts
import {
  projectGraphForCanvas,
  foldTree,
  foldGraph,
} from 'yarramate/adapter/visual-graph'
import {
  conceptNotationOf,
  relationshipNotationOf,
  kindGlyphDataUriOf,
  LAYER_COLORS,
} from 'yarramate/notation/archimate'
```

`foldTree` and `foldGraph` answer what contains what, and what a collapsed
container draws instead of its contents (ADR 0143). They are published here rather than only on the canvas because a host that
never renders still has to answer both: an interview counts open questions per
box, a report says what an application is made of.

`foldTree` takes plain nodes, edges, `patternMemberships` and the view's
nesting kinds, and returns a parent-of map, the edge ids consumed into
containment, and any same-rank conflicts or cycles — RETURNED rather than
resolved, so a caller decides what to say about them. `foldGraph` takes that
tree and a set of folded ids and returns the nodes to draw and the edges,
merging every relationship lifted between one ordered pair of the same kind
into one edge carrying its `count` and the `relationshipIds` it stands for.

Both are pure functions over plain data and import nothing. Nodes carry their
CORE kind, not the authored one: a profile's `mule-api-operation` is an
`applicationService` and the containment rules read what a subject IS rather
than what it was called.

A library host that wants the adopter's own map (`adopter:` in the workspace
manifest, ADR 0173) reads it from `loadWorkspaceManifest(...).manifest.adopter`
or `resolveWorkspaceFrom(...).manifest.adopter`: a plain map, never part of the
resolved workspace. Plain maps, lists, strings, numbers, booleans and null inside
it arrive as written; a value under a YAML tag, a merge key (`<<`) and a key
that is not a string are passed through as the YAML loader produces them today
and may change with the loader, so do not rely on them.

### Drawing what replaces what

A subject records a succession on the SUCCESSOR and names what it replaces
(`supersedes`), so on the graph it is a field of a node and never an edge. The
editor draws no line for it today: a view shows the serving or flow
relationships between two subjects and nothing says that one replaces the
other. A host that draws its own picture can draw that line itself, and
`successionPairs` gives it the pairs:

```ts
import { projectGraphForCanvas, successionPairs } from 'yarramate/adapter/visual-graph'

const graph = projectGraphForCanvas(semanticGraph, profileContext)
for (const { from, to, inRespectOf } of successionPairs(graph)) {
  // `from` replaces `to`: draw a dashed line, open arrow, labelled "replaces",
  // and add `inRespectOf` to the label when it is present.
}
```

- **One pair per succession**, from the successor to what it replaces, with
  `inRespectOf` for a partial succession and no such key for a total one.
- **Both ends or nothing.** A pair is returned only when both subjects are in
  the graph you pass, so pass the nodes the view draws (`{ nodes }` is enough)
  and a view that shows the successor without what it replaces gets no pair.
- **Stable order.** By the successor's position in `graph.nodes`, then by
  predecessor id.
- **It is not a relationship.** A pair has no id, is in no `graph.edges`, no
  relationship count and no export, and is nothing a user can select as one. If
  your picture folds a box, lift a pair onto the box yourself: the pairs are
  plain ids, and `foldGraph` does not see them.
- **Decide the cost yourself.** Feeding these pairs to a layout engine pulls a
  replacement next to what it replaces and also makes the picture larger and
  slower to lay out (measured on a synthetic migration: about 1.2x to 2.5x the
  area, and up to 5x the layout time at 400 nodes where every node carries a
  succession). Drawing them over a layout computed without them costs the
  layout nothing.

The editor does not draw this line yet, and nothing here makes it. Whether it
should, behind which switch, is a separate decision.

These subpaths are Workers/browser-safe: no Node built-ins, no `ws`, and no
visual session server. The local `yarramate-visual` runtime remains the
optional loopback conversation product and is not required for projection.
`presentation.notation: 'archimate'` is still a rendering mode only
(ADR 0087);
the notation module is the rendering vocabulary for that mode; the element
vocabulary and relationship table themselves are implemented in the core
profile (ADR 0097).

## Evaluating question catalogues off Node

The interrogation engine is public API. A consumer that compiles a workspace
itself can load a catalogue and evaluate it without the CLI:

```ts
import {
  evaluateCatalogue,
  loadQuestionCatalogue,
  INTERROGATION_SEMANTICS_VERSION,
} from 'yarramate/interrogation'
```

**Import the subpath, not the package entry, wherever the runtime is not
Node.** The `.` barrel reaches `node:fs`, `node:path` and `node:child_process`
through workspace loading, the filesystem source store and git-derived
attestation staleness, so taking the engine from there drags Node in behind it.
`yarramate/interrogation` carries the engine alone and is pinned free of Node
built-ins by the same test that guards `yarramate/adapter/visual-graph`. The
same names are also exported from `.` for Node consumers.

`evaluateCatalogue` returns the report without its `workspace`, which the
caller supplies:

```ts
const report = { workspace: id, ...evaluateCatalogue(catalogue, graph, profileContext) }
```

The report carries `semantics`, the version of condition evaluation, which
changes only when an existing question's answer can change for an unchanged
model (ADR 0106). A consumer
that **persists** answers should store it beside them: equal means a flipped
answer is about the model and belongs in front of a user, different means the
engine moved and the right response is to re-baseline silently rather than
reopen someone's queue.

Every question also carries `trigger`, the catalogue conditions that opened
it, verbatim (ADR 0110).
That is the question's machine-readable answer shape: a host building an
answering affordance — a concept form with the kind preselected from
`no-subject-of-kind`, a relationship editor with one endpoint fixed by
`missing-relationship`'s `direction`, an attestation form on
`missing-attestation`'s `topic` — maps the conditions directly instead of
re-deriving the shape from its own catalogue copy. The field is required and
the published report schema uses `additionalProperties: false`, so upgrade a
separately pinned schema together with the package.

## The verbs off Node: `yarramate/tools`

Every verb the CLI runs is a function over a store and a resolved workspace
(ADR 0156), importing no Node built-in, so a Worker or a Durable Object
serves `design`, `ask`, `check`, `apply` and `export` without a filesystem
and without the CLI:

```ts
import {
  applyBatch,
  askOrientation,
  askSlice,
  checkWorkspace,
  designStep,
  exportRtm,
  resolveWorkspaceFrom,
  runTool,
  TOOL_CATALOGUE,
  type ToolWorkspace,
} from 'yarramate/tools'

// The manifest over the store's file list: what the filesystem loader does
// over a directory, with the same YM701/YM702/YM703 diagnostics.
const resolved = resolveWorkspaceFrom(
  { path: '.yarramate/workspace.yaml', source: store.read('.yarramate/workspace.yaml')!.source },
  store.list(),
)
if (!resolved.ok) throw new Error(JSON.stringify(resolved.diagnostics))

const workspace: ToolWorkspace = {
  store,                          // list / read / writeAll (ADR 0100)
  workspace: resolved.workspace,
  manifestDirectory: '.yarramate', // where the manifest sits under the store root
}

const step = designStep(workspace)            // yarramate/design-step/v1
const verdict = checkWorkspace(workspace)     // yarramate/check-result/v1, ok:false is an answer
const landed = applyBatch(workspace, operationsYaml)  // one compare-and-swap batch
const slice = askSlice(workspace, { text: 'billing' }, { budget: 800 })
```

Every function but `checkWorkspace` answers a `ToolResult<T>`: `ok` with the
published document, or a refusal as `diagnostics` (the engine's, with
locations) or `refused` (an argument, in one sentence). The exports answer
text (`exportMarkdown`, `exportGraph`, `exportRtm`, `exportResponsibility`, `exportGovernance`, `exportBriefs`), files
(`exportLikeC4`, the four files a generated project holds) or bytes
(`exportWorkbook`); nothing writes, and the caller decides where they go.

Store paths are the strings `store.read` answers to. A store rooted at the
repository holds `.yarramate/architecture/...` with `manifestDirectory:
'.yarramate'`, which is how the CLI runs and how a record exported as a
folder lays out; a store rooted at the `.yarramate` directory holds
`architecture/...` with `manifestDirectory: ''`. `catalogue` replaces the
shipped base catalogue, as `--catalogue` does; the catalogues the workspace
lists under `questions:` are read from the store and composed on top, always.

**The tool table is the package's.** `TOOL_CATALOGUE` holds the six MCP
rows (name, description ending in the loop, input schema, `access`,
`served`), and `runTool(name, input, workspace)` answers a call with exactly
the text `yarramate-mcp` returns for it. A server that exposes the record
over MCP publishes the rows and dispatches to `runTool`; `yarramate_reconcile`
is `served: 'stdio-only'` (it reads a repository) and its row carries the one
line to show instead. `STDIO_PROPERTIES` holds the two argument properties
that exist only where a filesystem does (`workspace`, `out`); the stdio
adapter spreads them in, a hosted server never sees them. The `kind: 'files'`
outcome (xlsx, likec4) is for the caller to store behind an address; a stdio
reply carries text and nothing else.

`yarramate/tools` is pinned free of Node built-ins by the purity test, with
the compiler allowed at runtime, since compiling is the point. The CLI
commands are thin over the same functions, and `test/tools-entry.test.ts`
compares every one with the CLI on this repository's own record, byte for
byte.

### Mount the visual editor

Mount the packaged editor when the consuming product owns the sources and
already has a resolved workspace:

```ts
import { mountEditor } from 'yarramate/visual-app'
import 'yarramate/visual-app/styles.css'

const editor = mountEditor(document.querySelector('#editor')!, {
  store,
  workspace,
  sections: ['properties', 'changes'],
})

// Later, when the owning screen is removed:
editor.unmount()
```

The editor fills its host: give the element a definite height and the editor is
as tall as the host's content box (its height less padding and border), up to
the viewport's height. A host with no definite height gets the viewport's, which
is what a full-page mount wants (#618).

What counts as a definite height:

- A fixed or viewport height (`height: 480px`, `height: 70dvh`), an absolutely
  placed frame with `top` and `bottom` set, or a dialog body with a height.
- A flex item that takes the remaining space, `flex: 1` **with `min-height: 0`**.
- A grid row that takes the remaining space, **`minmax(0, 1fr)`** rather than
  `1fr`.

What does not:

- A flex item with `flex: 1` alone, or a grid row of plain `1fr`. Their minimum
  defaults to their content's, and the editor's content asks for the viewport's
  height. The cell grows to the viewport before the cap can apply.
- `min-height` alone, and `height: 100%` under a parent whose own height is
  `auto`.

Everything inside the editor is sized against the editor, not the window
(#627): the open bottom panel, the stacked rows and the bounds a separator may
be dragged to are shares of the editor's own measured box (it writes its height
on itself as `--shell-height`). A short or narrow host gets an editor laid out
for its size. The cap holds at every width: below 900px the editor is held to
its host, with a scrolling stack where it does not fit, where it used to spill
past the host's bottom (this reverses #625's narrow rule). A host can drop any
`.visual-shell` height override it kept for narrow windows.

Below 900px the editor stacks its panes: the tree across the top, the canvas,
the stack across the foot. The 900px is the editor's own width, as it measures
itself, not the window's (#637): a 700px host in a 1440px window is stacked. That
holds for a host with a width of its own and a share of 600px or more: a block, a
grid track (`1fr`, `600px 1fr`, `minmax(0, 1fr)`), a `flex: 1` item, a
`min-width: auto` item, an element with an explicit width. A host that sizes to
its content (an inline-block, a table cell, an absolutely placed or
shrink-to-fit flex child, capped with `max-width` or with a `min-width` of its
own) has no width of its own to measure, so it follows the window, as it always
did: stacked under 900px, wide from 900px. Give such a host a `width` for the
editor to follow it. One of them is read differently (#639): a content-sized
host with a width floor of its own (a `min-width` of 41px or more, or other
content 41px or wider beside the editor, such as a card with a header) that is
mounted or first shown in a room of 620px or less is taken for a host with a
share, as below, and is stacked there instead of drawn wide with a canvas 6 to
26px across. When its room grows past 620px the editor reads it again on the
next frame and it follows the window, wide, as it did; shrinking the room
afterwards leaves it wide until the window's width next changes, when the editor
reads the host again and stacks it if its room is 620px or less. A `flex: 1`, `1fr` or `min-width: auto` host whose share
is under 600px is a host with a width of its own (#639): the 600px floor pushes
it to 600px, and the editor, which sits at the floor, is stacked there whatever
the window, as it is at 620px. "Under 600px" is the host's content box, the room
the editor has: a host's own padding, border and scrollbar do not count, so a
share with 12px of padding a side is at the floor at a border box of 628px. A
share under 41px at mount (a collapsed pane that opens later) is still taken for
a host that sizes to its content until the window's width changes. The page scrolls sideways where the siblings
cannot give the room, as it does for any host the floor pushes wider than its
share. Add `min-width: 0` (or `minmax(0, 1fr)`) to keep the host at its share
and have the editor scroll inside it instead. Before this, such a host was taken
for one that sizes to its content, and in a window of 900px or more it drew the
wide layout at 600px with a canvas column 6 to 10px across. The editor tells the kinds apart on mount and, once per frame, when the window's
width changes, so a host that changes its kind in between is read again when the
width next changes (a height-only resize, a phone's toolbar, does not read). The
read takes the shell's `data-layout` off and puts it back inside one synchronous
step, and puts back every scroll position it moved; a host with a
`MutationObserver` on the shell sees, per read with the editor stacked,
`data-layout` go stacked, null, stacked, and two `style` records (three for a
host that is at the floor and shrank, which is read once more). With
both panes open the tree takes up to 17% of the editor's height and the stack up
to 55%, but the canvas row never goes under 240px, the open bottom panel
excepted, which comes on top of it. Both panes scroll inside their rows. Shutting
a section in the stack gives the open questions its room, and shutting every
section leaves a stack of headings and gives the canvas the rest. Collapse a pane
for more room in a short host.

**The editor has a floor (#637).** It is not laid out for less than 600px wide,
or for less height than its stacked layout needs (the tree at 72px, the canvas at
240px, the stack's headings, 155px). A host smaller than that does not get a
smaller editor: the editor keeps the host's size and scrolls, sideways and down,
inside it, and the host needs no CSS of its own. Every control can be reached by
scrolling. Under 600px the drawing is framed for the 600px canvas, so part of it
sits past the host's edge until the reader scrolls. An open palette or
properties section in the stacked layout can still have a body of 0px until
other sections are shut, as before. That is a pain on a phone, and accepted.
Above the floor nothing scrolls. A host that sizes to its content (an
inline-block, a table cell) gets an editor 600px wide at least, and its page
scrolls instead of the editor. A scrollbar that takes room (a classic one, 15px)
is part of the editor's box: at a host 600 to 614px wide with the editor
scrolling down, it scrolls sideways too.

In the stack, every section keeps its heading in view, so a squeezed section
can always be opened again. The open chat keeps its input at its foot, with the
conversation scrolling above it, and gives up the height it was dragged to
before the other sections lose their headings. It never goes below 248px (its
heading, a line of conversation and the input), and holds that room only while
open. In a short stack the questions give way first, from 128px down to their
heading (to one row in the narrow layout), so the input stays in view. Where
the stack is too short for all of that, the stack scrolls; nothing is cut off.
The Properties heading, which a full page used to clip, is whole now; the
palette above it is 20 to 25px shorter, depending on the page's height.

A page whose engine runs on a server mounts over the socket host instead
(ADR 0156): `createSocketHost({ session: 'session', socket: 'socket' })`
fetches the snapshot from the first route, connects the second with
`?after=<lastSequence>`, and hands both to `mountEditorWith`; with no
options it is what `yarramate-visual` mounts. `retryMs` and
`reconnectWindowMs` tune the reconnect loop (`Infinity` for a workspace that
never hands off). The server side runs the same host the browser runs:
`yarramate/host` exports `createLocalHost` and the `EditorHost` seam with no
React behind them, so an object holding the store opens the host once, fans
its frames to every attached socket, forwards each `VisualBrowserInput` to
`send`, and calls `refresh` after a write that did not come through the
editor.

A host you build for `mountEditorWith` must call `events.connected(true)` once
it can take frames, and `connected(false)` when it cannot. Until it does, no view
applies and `saveLayout()` answers `false`; the local host and the socket host
do it for you. While it is `false` a drag's save is not sent either (#660): the
editor keeps the drop as not yet written and sends it once your host is
connected again and has delivered a `ready` or `model` frame, so what goes out
is drawn over the host's copy you came back with and never replaces one the
editor has not read. "The host's copy" is whatever your host delivers: the
session server delivers its memory, not the disk, so a disk edit made while the
editor was away is not in it and is replaced by the save that follows, and no
notice is raised on that path.

Answer every `layout.save` with one `layout-save-result`, in the order you were
asked, and name the view in it (`result.projectionId`, optional and new in this
release): that answer is what makes a drop written. Until it arrives, and after
an `ok: false`, a copy of the view's layout you deliver is drawn under the boxes
that save carried, and they go out again with the next save. Answers are taken
in the order the saves were sent, across views: one that names no view is for
the oldest save still unanswered. At most 64 saves wait at once; past that the
oldest is taken as landed and its answer, when it comes, is let by.

**Say that you answer.** Put `layoutSaveResults: true` in the `capabilities` of
the snapshot your `ready` frame carries (optional and new in this release; the
local host and the session server both do). It is a promise: **every
`layout.save` gets exactly one `layout-save-result`, in the order the saves were
sent**, and the answer names the view (`result.projectionId`, recommended). The
editor then keeps the drops of every save, the first of the connection
included, until its answer comes, so a first save that is refused (someone else
changed the layout file after the editor read it) loses nothing. The field is
read from each connection's `ready`: a connection that drops starts over, and
the next `ready` has to declare it again, and **answers to saves sent before the
drop must not be delivered on the new connection**: the editor takes the first
answer it hears for the oldest save it still has, so a stale one would settle
the wrong save. If the promise is untrue (a host that declares it and then never
answers), the editor behaves as if every save were unanswered: the boxes of the
last 64 saves are held over the host's copies and another writer's change to
them is not shown, until 64 later saves push them out, and the next save writes
the reviewer's position over theirs. The bound is 64 saves, not 64 boxes and not
a time: a box moved in every save is held for as long as the host stays silent.
That is the cost of declaring it falsely.

**Answering once is the same promise as declaring.** The editor trusts a host
from the first `layout-save-result` it hears on a connection, declared or not. A
host that answers some saves and not others (say, only the refusals) is trusted
after its first answer, and the saves it leaves unanswered then hold their boxes
off other writers' copies, and each later answer settles the oldest save and not
necessarily the one it is about.

**A host that says nothing gets what it had before this release, until it
answers.** A save counts as landed when it is sent, and a copy of the layout you
deliver next is drawn as it is, over the boxes the reviewer moved. The editor
keeps saves for an answer only from a host that has answered one on this
connection. That has a cost, stated plainly: **for a host that does not declare
it, the first save of a connection has the old behaviour even if the host
answers**, so if that save is refused its drops are not kept. A connection that
drops starts over: such a host is trusted to answer again only after it has
answered since it came back. A copy that hands back exactly what a save sent
also says that save landed (and every earlier save of that view); it stays in
line for its own answer, so a refusal that follows never takes a later save's
drops with it.

`mountEditorWith` takes the same options `mountEditor` does, minus the
store's (ADR 0157): `mountEditorWith(element, host, { sections, readOnly,
decorations, workerFactory, view, onFirstModel, onDelegateQuestion })`. Pass
`workerFactory` here as you would to `mountEditor`, or every layout on the
hosted page runs on the main thread. The positional form,
`mountEditorWith(element, host, sections, readOnly, ...)`, stands for the
callers that have it. When the server ends a session for good, it closes the
socket with a code in 4000 to 4999 and its sentence as the close reason; the
shell shows that sentence, and the host does not retry.

### Reading a workspace's patterns

A host that never renders can still offer patterns, because the pattern
document now has a public type (#473 phase 4, ADR 0146). Before it, the shape
existed only as a JSON schema, so a consumer had to re-read the YAML.

```ts
import { compileWorkspaceWithProfileContext, type PatternShape } from 'yarramate'

const compiled = compileWorkspaceWithProfileContext(sources)
if (compiled.ok) {
  // `?? []` throughout: absent means nobody looked, an empty array means the
  // workspace declares none, and the two are different claims.
  for (const pattern of compiled.profileContext.patterns ?? []) {
    // Slots in the order the DOCUMENT declared them, which is the order a form
    // should ask for them. Not a map: iteration order is not a contract.
    for (const slot of pattern.slots) {
      console.log(pattern.kindIdentity, slot.name, slot.required, slot.kindMatching)
    }
  }
}
```

`PatternShape`, `PatternSlotShape`, `PatternWireShape` and `PatternPortShape`
are exported from `.`. `declaredBy` is the document's PATH rather than its id,
because that is what a diagnostic names and what a reader can open.

The mounted editor gets the same shape one step further resolved, as
`VisualRenderedModel.vocabulary.patterns`, where each slot's `admits` lists the
kind labels it accepts with `kindMatching: descendants` already expanded.
Resolving that family needs the lineage map, which the frame does not carry, so
a host building a picker should use `admits` rather than the slot's declared
kind: the declared kind alone refuses subjects the compiler accepts.

### Which document a new subject can go in (#611)

A workspace's documents can sit on different profiles, and a kind one profile
declares is `YM401 Unknown concept kind` in a document on another. The "Add a
subject" and pattern forms therefore offer only the documents that can hold the
chosen kind, and they read that from two optional fields on the frame a host
supplies:

- `VisualKindOption.authorIn` on each entry of `vocabulary.conceptKinds`: the
  documents that can author that kind, spelled exactly as
  `VisualRenderedModel.documents` spells them. A document counts when its profile
  declares the kind or extends the profile that does.
- `VisualRenderedModel.defaultDocument`: the document a form opens on when the
  selected subject's document cannot hold the kind. A host mounting with
  `mountEditor` (or `createLocalHost`) sets it as an option beside `store` and
  `workspace`: `mountEditor(element, { store, workspace, defaultDocument:
  'architecture/main.yaml' })`, spelled as `workspace.documents` spells it. A
  value that is not a listed document, or cannot hold the kind, is never
  offered. The session server (`yarramate-visual`) has no such option, and
  there document order decides: the first listed document that can hold the
  kind.

Both are optional, and the two ends of `authorIn` mean different things.
**Absent** is a host that did not say, and the forms offer every document, as
they did before. **Present and empty** is an answer: no document can author the
kind, the form says so, and it cannot stage. A host that constructs these types
by hand is unaffected until it adds the fields.

`createLocalHost` and the session server fill `authorIn` for you. A host that
builds its own frame can read the same answer from the compile:
`ResolvedProfileContext.documentConceptKinds` maps each model document path to
the concept kind identities its profile holds, the set `YM401` tests against.
A document whose profile does not resolve has no entry, and fails the compile.
A document the host lists but gave the compile no source for is unknown rather
than unable: `authorIn` offers it for every kind, and filters the others.

### The questions are yours

The questions section evaluates the shipped `core-enrichment` catalogue by
default. A host with its own interrogation supplies its own instead (#328):

```ts
const editor = mountEditor(element, {
  store,
  workspace,
  sections: ['palette', 'properties', 'questions', 'changes'],
  catalogue: { path: 'catalogues/consulting.yaml', source: catalogueText },
  dismissed: [
    { questionId: 'register-fidelity', subject: 'crm-integration' },
    { questionId: 'engagement-framing' },
  ],
})
```

The division this draws is deliberate. **The engine is yarramate's and so is
the UI; the questions belong to whoever adopted it.** `core-enrichment` is a
general modelling interview — right for yarramate's own CLI, and right for a
host with no domain of its own — and wrong for a product whose interview is
about its own subject matter. Inheriting it would mean asking a consultant
about modelling hygiene in the pane where they are asking a client about
sign-off.

`catalogue` takes bytes, and a catalogue that does not load leaves the overlay
absent rather than failing the mount: the overlay is a garnish on the model,
and a model frame must not be blocked by it.

`catalogue` also takes the composed SET a workspace carries (#369) — an array
of `{ path, source }` — evaluated together under the ADR 0129 composition
rules, each question qualified by its own catalogue. A host attaching
per-project catalogue packs beside its base interview hands the mount the
same set its other question surfaces derive from, so the pane and the host's
own Open-items view ask the same interview over the same files:

```ts
catalogue: [
  { path: 'catalogues/consulting.yaml', source: baseText },
  { path: 'questions/mulesoft-pack.yaml', source: packText },
],
```

`dismissed` is what the host has already dealt with. A supplied catalogue
alone does not cover this — the editor evaluates the catalogue itself and
cannot know that a reviewer set a question aside, with a reason, recorded
somewhere the editor cannot see, so the pane would go on asking a question the
host's own product had answered. Naming a `subject` dismisses the question for
that subject alone; omitting it dismisses the question wherever it appears.

Dismissal decides what the **pane draws** and nothing else. The model is
untouched and `ask --open` still reports the question, because the interview is
not the editor's to settle.

Pass `readOnly: true` to mount a viewer over the same surface — for a frozen
published snapshot, say (ADR 0117).
The reviewer still selects, filters, navigates views and reads questions and
properties (as values, not forms), but every affordance that stages or commits
is absent rather than disabled: no Add subject, no palette or changes
sections, no Connect/Delete, no view create/rename/delete, and drags move
nodes without writing layouts. With no `sections` named, a read-only mount
defaults to `['properties', 'questions']`. This is a UI posture only — pair it
with a store that refuses writes; the two defenses are independent.
`mountEditorWith` takes the same flag as its trailing parameter.

A drag writes a layout sidecar to `.yarramate/visual-layout/<viewId>.yaml`
through your store's `writeAll`, and the host reads it back on the next mount
(#503): it asks `read` for that path for every view, and reads whatever
`list()` shows under `.yarramate/visual-layout/` as well. A store that serves
the path by name without listing it is enough; a store that refuses the path
loses the drag, silently, since presentation never fails a session.

On a store other writers share, the local host does not overwrite a layout file
it has not read (#665). The save names the revision the host **last read or
wrote** for that file (at mount, at a `refresh()` that applied, after its own
save), and a file that did not exist is create-only; two saves from this editor
in a row never conflict. If the file moved since, the store refuses and nothing
is written: the host answers `layout-save-result` with `ok: false` and a
message (the editor shows it as its layout notice), reads that one file again
and sends a `model` frame carrying it. **A refused save writes nothing and
loses no box (#660):** the boxes moved since the last landed save stay where
the reviewer put them, drawn over the other writer's arrangement, and go out
with the next save, **and so do the folds they changed (#691)**: the editor
settles a fold when the save that carried it lands, so a refusal leaves the
reviewer's folds over the other writer's, as it leaves their boxes. (A host that
has not declared `layoutSaveResults` and has not answered a save is not known to
answer, and has the folds settled when the save is sent, as before.) A fold made with a
save that a view switch flushed is kept the same way: the view's record holds
the folds the reviewer changed in a refused save until a later save carries
them, so they are the reviewer's when the view is opened again, unless they
changed folds again since, in which case the folds they have now are kept. A
refused save that carried no fold change keeps none: the other writer's folds
stand. If the
other writer changed or created the file, the message is `The layout of "<id>"
was changed elsewhere. The other arrangement is shown. The boxes and folds you
changed stay as you left them and are not saved yet; the next change saves
them.` and the reviewer sees that arrangement under their own boxes. ("Stay" is true of the record: if the
other writer folded a container that holds one of the boxes the reviewer moved,
the fold hides it on screen, and it is still kept and written with the next
save.) If they removed the file, it is `The saved layout of
"<id>" was removed elsewhere. Your last changes are not saved yet; the next
change saves them.` and the reviewer's boxes stay on screen, since there is no
other copy to show; the next save recreates the file. Either way the next drag
lands knowing what it replaces. The refused save is not tried again. The host
answers in the same tick as the save, so no drop can come between the refusal
and the re-read. A host that never calls `refresh()` is
not left refusing: the re-read after a refusal is what brings it up to date.
A `createLocalHost` you pass to `mountEditorWith` behaves the same. A host you
write yourself decides this for itself.

**The session server follows the same rule (#693).** It used to write the
sidecar unconditionally and hand a reconnecting browser the copy it read at
start. It now names the revision the browsers were last shown, refuses a save
whose file moved since (the same `layout-save-result` with `ok: false`, the
same message, then a `model` frame carrying the file as it is now, to every
attached browser), reads the sidecars again before every recompile and before a
`ready`, and tells the browsers already attached when that read finds a file
another writer changed. What a host sees differently: a browser on the session
server gets refusals it never got, and the layout notice with them; a browser
that reconnects sees what is on disk; and a file another writer changed is no
longer replaced by a save from a browser that has been shown the change. The
bytes of a save are the ones it always wrote. Two things are not covered
(#699). The server holds one revision per file and the save does not say which
one the browser drew, so a save sent **before** the browser was shown a re-read
(a commit that lands while the save is on the wire, or a second browser
connecting then) can still land over the other writer's change, answered
`ok: true` with no notice; the browser's next save puts the change back. And
two browsers attached to one session are each told about a **different
writer's** change (or what a reconnect finds), but a save one browser lands is
not sent to the other, so a second browser that was not shown it can still
replace it with its own next save.

The write follows the drop by half a second, so one drag move after another
saves once. A drag still inside that half second when you call `unmount()`, or
when the person opens another view, is written then and not dropped (#641): on
`unmount()` the save reaches your host's `send` before your `open` stop is
called, and on a view switch it is saved against the view that was dragged.
Closing or reloading the page inside the half second still loses the drag,
because nothing unmounts. If the save itself throws, the error is reported
through `reportError` (the console where there is none) and the editor stands.
Discarding a saved layout in the editor drops the pending save on purpose.

What a save contains is the editor's record of that view's arrangement, not a
reading of the canvas (ADR 0170). The record changes in two ways only: a layout
that finished over the view's whole own picture places the boxes nobody has
pinned, and a drop moves the boxes dropped. So a save no longer depends on what
the canvas was doing when it was sent: a layout still running, a rebuild, a
quick filter or another view's picture on screen make no difference to what is
written. A drag that a host refused, or that never reached a host (the
connection was down, the send threw), stays on screen and goes out again with
the next save (#660). That holds for a layout conflict on the local host too
(see above): the other writer's arrangement is drawn under the boxes the
reviewer moved, and the notice says so. The frames and the sidecar are unchanged, and a save of a view that
drew no routes carries none, as before. A host may notice:

- A save can name a view the person has just left. It is the view that was
  dragged, sent when they moved on, and it is complete, so a host must key it by
  `projectionId` and not by the view that is open now.
- A first save can hold one box. If no layout of that view has finished when the
  first drop is saved, the save names only the box that was dropped (the view
  was never laid out, so it is not pinned whole); the layout that lands next
  places the others around that box and pins the view, and the save after it
  names every box.
- After the first drag the whole view is pinned. Changing Layout or Direction
  no longer moves it until the person presses Discard on "Saved layout in force".

The editor takes a model frame's copy of a view's layout only when it says
something new, compared by content (positions, routes and folds). It remembers
the last copy the host showed and every copy it has sent, so a host that echoes
what it was sent, once or on every save and however late, changes nothing. A
copy the editor never sent (another writer, a hand edit, a file put back to what
the host showed earlier) replaces what the editor held, except the boxes the
person has dropped since the last save: those are not in any file yet, so they
stay and go out with the next save. The cost is that a file put back to an
intermediate copy the editor itself sent is ignored.

Discard sends nothing to the host. It empties the record of the view on screen,
forgets that view's queued save and lays the view out again. A host that then
repeats the old content brings nothing back, and new content is taken.

Two boxes that contain nothing on exactly one point in an old file are damage an
earlier save wrote: the editor treats them as unsaved and lays them out again. A
container counts as a box whichever nesting the open view draws, so a container
that only an assignment nests, with one part, is not mistaken for that damage.

The editor now reads the folds back (ADR 0170, slice 3). When it applies a view
it takes `folded` and `unfolded` from the record it holds for that view, as
overrides over the view's own `fold` default, and it applies them again when a
model frame carries a copy of the view's sidecar that is news (a copy the editor
sent is never news). A host that pushes a copy with changed folds therefore sees
them drawn, unless the person has folded or unfolded something in that view
since the folds were last applied or saved: their change stands and goes out
with their next save, and the positions in the copy are taken either way. A
fold change alone is still not saved, only a drag saves (#658). A sidecar whose
`positions` is empty, or whose every entry is taken for damage, leaves no record,
so the folds in it are not read. Ids in the lists that the model no longer has
are kept and written back.

A read-only mount records no drops and writes nothing; it reads the folds.

Pass `workerFactory` to run the layout engine in a Web Worker (#490). The
bundle runs ELK on the calling thread by default, and a routed layout of a
large view freezes the page for most of a second; it cannot ship a worker of
its own, because an inline worker needs a `blob:` allowance in YOUR policy.
Serve `elkjs/lib/elk-worker.min.js` from your own origin and pass
`workerFactory: () => new Worker(thatUrl)`; every layout then runs there. One
engine per page: the mount that passed a factory owns the worker, and its
`unmount()` terminates the worker and restores the bundled engine.

The returned handle can also point at the canvas
(ADR 0118):
`select(subjectId)` selects a concept or relationship exactly as a canvas tap
would, which also scopes the Open questions section to it (the editor also shows the interview's next question on its own since ADR 0154: a Next question tab in the bottom panel, a ringed count chip on the subject it is open for, and a "next" tag on the row, with nothing for a host to pass);
`openDraft({ kind })` opens the Add-subject dialog with the kind preselected
the way a palette pick seeds it (omit `kind` for the plain no-default form);
and `startConnection(fromSubjectId)` arms the Connect flow from that subject —
the relationship-with-one-endpoint-fixed affordance an interrogation trigger
describes. Each returns `false`, rather than throwing, when it moved nothing:
an id the current model does not name, a model that has not arrived yet, or —
for `openDraft` and `startConnection` — a read-only mount. These are the
programmatic twins of tap, palette and Connect, never a second write path:
anything they lead to still stages through the changeset and commits through
the same validated batch.

A host that wants to act as soon as the handle answers for a graph passes
`onFirstModel` (#532, ADR 0155): it is called once, when the first model has
landed, which is the moment `select`, `startConnection` and `showView` stop
answering `false` for want of a model. Wait on it rather than polling the
handle.

A host can also choose the view (#523, ADR 0152). `showView(viewId)` opens
the named projection exactly as picking it in the rail does, the local move
and the word to the host together; it returns `false` for an id the model
lists no view under, and before the model has arrived. For the opening view
pass `view: 'current-state'` at mount instead: it is applied once, when the
first model lands, and ignored when the model lists no such view, so the
editor opens where it always has. A page that deep-links into the editor
(`/editor?view=current-state`) passes what its URL says here rather than
reaching for the rail.

"All subjects" is `null` (#654). `showView(null)` opens it, as the rail's row of
that name does, and returns `true` when it did; `view: null` at mount opens on
it. `null` is the value `view()` and `onViewChange` report for it, so a host
can hand back what it was told: `editor.showView(editor.view()?.viewId ?? null)`.
Leaving a view for it behaves as clicking the row does (a layout save waiting
out its half second is written for the view you leave, staged work and a draft
stay). It differs in one thing: with a focus standing, the row's click is the
focus's one escape and goes back to the view the focus narrowed, while
`showView(null)` clears the focus to the whole model, since the host asked for
the whole model. Already on "All subjects" it answers `true` and tells nothing
twice, as for the view already open. `showView('')` is still no view and answers
`false`, as does an id the model does not list. A viewer accepts it; before the
first model, and after `unmount`, it answers `false`. Omitting `view` keeps the
host's own opening view; `view: null` makes the first `onViewChange` call
`{ viewId: null, title: 'All subjects' }`, once, and the view the session
opened on is neither told nor asked for (a filter your host pushed right after
`ready` is cleared too). The `view` option is applied after `onFirstModel`, so a
`showView` call made inside `onFirstModel` is replaced by it; that holds for a
view id as well.

To know which view is open, pass `onViewChange(view)` at mount, or read
`view()` from the handle (#655). Both give `{ viewId, title }`:

```ts
const editor = mountEditor(element, {
  store,
  workspace,
  onViewChange: ({ viewId, title }) => markInMyMenu(viewId, title),
})
editor.view() // { viewId: 'current-state', title: 'Current state' }, or null before the first view is shown
```

- `viewId: null` means no saved view is open. That covers "All subjects", a
  query an agent applied from the chat, and a view the model no longer lists
  (the editor falls back to "All subjects" and you are told `null`). A focus does
  not change it: while "Focus on this" narrows the canvas, `viewId` still names
  the view it came from, and the callback is silent for the focus and for
  clearing it. Editing the query in the Query tab does not change it either:
  the view is still the open one, though the canvas then draws the edited
  query, not the saved one, and nothing is told. Once the editor has asked for
  its first view, a filter answer your host pushes that the editor did not ask
  for is not reported: `view()` keeps its value. `title` is the one the tree shows, the id for a view with no title,
  and `"All subjects"` for `null`.
- You are told when the view is shown, not when it is asked for: its boxes are
  on the canvas, though their positions may still be settling. The first call
  comes once, with the first view shown, and it waits for the `view` option
  when you passed one. After that, one call per change and none when nothing
  changed. A view you open with `showView`, one the reviewer picks, a new view
  saved from the editor and shown, and a rename of the open view are all told.
  A view asked for and then another before the first is drawn is told once.
  One exception: while a person is holding a box, the call can come before the
  boxes. The canvas keeps what it showed when the hold began and draws the new
  view when the box is let go.
- Your host may answer a view's query late, or out of the order it was asked
  in. An answer for a view that is no longer the open one is not drawn (#670):
  not over the view opened since, and not over "All subjects" when the view it
  was asked for has been removed. The canvas and the tree keep naming the same
  view, and the answer for the open view is drawn when it comes. Within one
  view nothing changed: two answers for the same view that arrive out of order
  are both drawn, the later one last. The editor
  remembers the last 8 asks it passed over when a newer one was answered first
  (8 asks, not 8 view switches: a repeated ask of the same query is matched by
  its query), so a late answer is recognised as theirs; a result your host pushes that
  matches no ask is drawn whatever views ask its query. One push identical to an
  ask just passed over reads as that ask's late answer, once.
- `view()` answers what the callback last said, so the two never disagree, and
  `null` before the first view is shown and after `unmount`. The callback is
  never called after `unmount`. Each call gives you a new object to keep.
- A callback that throws is reported with `reportError` (the console where the
  page has none) and the editor carries on. Calling `showView` from inside the
  callback is fine: it is told for the view it opened, once.

Each of the 13 query fields is owned only after the reviewer edits it.
Incoming persisted queries supply untouched query fields and uneditable
dimensions to the form, document preview, queued Apply and Stage. An intentional empty list or
cleared choice remains an edit. Apply and Stage do not mark it persisted: a
matching persisted value acknowledges that control, after which later incoming
values are taken again. Navigation resets the local edits. The Save form does
the same for Title and Description; closing it discards its local edits.
A Save field with focus keeps the text on screen; typing edits that text.
Focus alone does not own the field. An untouched field adopts incoming text
after focus stays elsewhere through the next render. A script moving focus
out and straight back in one call keeps the displayed text. Submitting an
untouched focused field writes the latest persisted value, not its held display.

The panel also owns only badge toggles the reviewer actually edited: untouched toggles, preview and changed detection
follow the staged or persisted declaration, without changing the canvas. A
matching explicit persisted badge declaration acknowledges the edit; an
undeclared default does not. Save's presentation settings still follow the
canvas, as described below.

Edits to the same view build on its staged document (#736). Query-panel Stage
lays over only its owned controls; Rename owns Title; Save over owns its edited
Title and Description; Add/Remove keeps its per-id membership rule. Unowned
query-panel controls show the pending write, including Subjects chips from a
staged Add. An owned Subjects control is a whole-list assignment, including an
intentional clear; the panel leaves `exclude` untouched. Listing an excluded
subject does not lift the exclusion: menu Add does. Once Subjects is edited,
it owns the whole list, including a staged Add present in it. Undo or Discard
of that Add does not remove it from the owned list; edit Subjects to remove it.

Save's Title and Description remain based on persisted data, as before. After
staging a Rename, the Save form still shows the saved title. An untouched Save
over keeps the staged title because it does not own a Title edit. Save As New
keeps its original metadata source, so that staged Rename does not leak into
the copy. A Title or Description the reviewer edits is used by either action.

Save over starts from the view's pending query, otherwise its latest saved
query, and overlays only the query controls this panel actually applied.
Intentional empty values clear their keys. Values borrowed from the base of an
earlier Apply do not become intent, and keystrokes still waiting for Apply do
not enter Save. An applied key whose current owned value has since changed is
also omitted: until the next Apply, the pending or saved base supplies that
key, preserving a newer Stage. Unrelated applied keys and explicit clears
remain. Applied ownership lives with the panel and ends on navigation
or persisted acknowledgement, including acknowledgement of a prior applied
value. Undo, Discard and a membership reversal leave Save using the current
base. The panel's chips and document preview show pending membership, while Apply
composes on the latest saved query plus owned controls. While Subjects is
untouched, it never previews a staged Add or Remove on the canvas. Owned Subjects is the reviewer's applied
whole-list intent and does draw on the canvas. Until commit, unowned chips can
therefore differ from the drawing. Collapsing the panel hides its body without
unmounting its ownership or applied reader. Save As New still takes the live
canvas query; it does not use Save over's applied-control rule. Layout, direction and badge settings are saved as
before. Save As New still takes the live query; Duplicate still takes the saved
view. Neither copies another view's pending edits by changing its source.

A confirmed Delete replaces a pending write. A later write to that path is
refused with "This view is staged for deletion. Discard that change to edit the
view. Nothing was staged." Pending operations, revision pins and Undo/Redo are
unchanged. Stage does not report success, and Save/Rename keep their dialogs
and entered values. The sentence wraps inside Save or Rename, in the panel's
receipt position for Stage, or over the canvas's lower edge for Add/Remove,
without taking drawing height or covering zoom controls. It belongs to the
target and initiating surface, and clears on dismissal or opening another form. The overlay
has a Dismiss button that clears only the notice.
Panel refusal scrolls its full status into view. Escape closes Rename from its
input; Save has no Escape dismissal. Discard the Delete to edit the view. No notice or request is sent to the host by this refusal.

There is still one Changes row per view path. It now holds the combined edits;
Discard removes the entire row, while Undo restores the preceding staged
version, including its original revision pin. Undo of Discard restores the
whole row. The panel's Staged receipt belongs to the write it reported and
ends if that write is replaced, discarded or undone. Local form ownership is separate and is not acknowledged by Undo,
Discard or staging. No new host input, response or document key is needed.

Refresh query ownership is unchanged (#722): a model update re-asks the saved
query while an unsaved editor query can remain in the form. Refresh does not
acknowledge an applied control that was not persisted. Save over therefore
retains that applied intent even if the refreshed canvas shows the saved query.

The viewer also accepts per-subject marks
(ADR 0119): pass
`decorations: { [subjectId]: 'added' | 'removed' | 'changed' }` — concepts and
relationships alike — and the canvas renders them as visual treatments (added
an eucalyptus border, removed a quiet dashed one, changed ochre; a fault still
outranks any mark). Comparison semantics stay on your side of the seam: the
viewer never diffs, it draws the map it is handed, so what a mark means — and
any legend saying so — is yours. The option is the initial map; the handle's
`setDecorations(decorations)` replaces it wholesale (never a merge, `{}`
clears) for a live comparison, works under `readOnly` and before the first
model frame, and ids the model does not name are silently inert. It shares the
pointer methods' one false window: before the shell's first render, or after
unmount.

A host can state the editor's panes and read what is staged (#619, ADR 0166).
The "tree" is the view tree on the left, the "stack" the section stack on the
right:

```ts
// A canvas-only viewer, in a dialog: neither pane is ever drawn.
const viewer = mountEditor(dialogBody, {
  store,
  workspace,
  readOnly: true,
  panes: { tree: 'collapsed', stack: 'collapsed' },
})

viewer.panes() // for example { tree: 'collapsed', stack: 'collapsed', stackWidth: 380 }
viewer.setPanes({ stack: 'open' }) // the tree stays collapsed
viewer.fit() // what the "Fit diagram" button does

// A host with its own Save button, or one about to leave the Canvas tab:
const sent = editor.saveLayout() // true: a save went to the host. false: nothing written.
```

- `panes` at mount is applied before the first paint. Keys you leave out take
  the editor's defaults, and a value that is not an object at all (`null`,
  `undefined`) names no panes, so the editor opens on its defaults rather than
  throwing.
- `setPanes(partial)` merges, and `stackWidth` goes through the clamp the
  separator drag uses (`panes()` reports the clamped width). A width set while
  the stack is collapsed is kept for when it reopens. A width given on a narrow
  window is clamped to that window and stays clamped when the window widens,
  as the reviewer's own width does. Like `setDecorations`, it
  works in a viewer and before the first model, and answers `false` only before
  the shell's first render or after `unmount`.
- `onPanesChange(panes)` hears every change that settles: the reviewer's own
  hide and show, the end of a separator drag (when the pointer lets go, not on
  every move; rarely twice, and the last is the settled width), an arrow-key resize, a resize of the editor (the
  window's, or the host's) that clamps the width, and your own `setPanes`. It is not called for a change that changes
  nothing, nor at mount. After the reviewer's own click, `panes()` is current
  once the editor has rendered; read the value the callback is given, which is
  always the new one.
- When the canvas changes size (a pane collapsed or opened, your host grown or
  shrunk), a diagram still in the framing its layout gave it is refitted to
  the new size, and comes back to the same framing when the size does. Once
  the reviewer has panned or zoomed, their viewport stays. The reviewer's
  viewport is a pan or a zoom: dragging a subject or selecting one does not
  hold the framing, and the next resize reframes the whole drawing, the
  dragged subject included. Folding or unfolding one box does not refit (the
  box stays where it was on screen and the scale stays as it was). The viewport
  a fold leaves is no framing of the whole drawing, so it is not the canvas's
  own: for a reviewer who never touched the viewport, a resize after a fold does
  not refit, and a `refresh()` after it keeps the fold's pan, until a layout
  that frames (a first open, a switch of view, Direction, Layout mode, Discard),
  `fit()` or the Fit button. A layout that lands after the reviewer has
  panned or zoomed leaves their viewport alone when it comes from a
  `refresh()`, a commit that redraws the same view, or a fold or unfold of every
  instance: the boxes move, the viewport does not. The drawing is re-framed
  (fitted with a margin of 40) only when no box of it would be left in view. It
  is asked box by box, not of the drawing's outline: a reviewer zoomed into the
  gap between boxes, or onto a box another writer removed, sees nothing and is
  re-framed, though the outline still contains the viewport. A box touching the
  viewport by a pixel is in view. A leaf, a folded box and a compound with no
  part showing count; an expanded compound does not (its box spans the gaps
  between its parts) and an edge alone does not (a stub shows nothing to read).
  A box counts by its body: a label that runs into the viewport, or an expanded
  container's title, with no box of the drawing behind it, does not, so a
  reviewer looking only at that is re-framed.
  While a layout is being asked for, a `refresh()`, a commit that redraws the
  canvas and a fold or unfold keep every box where it was on screen, with its
  edges routed as they were, and the layout moves them when it answers: no
  frame in between shows the boxes stacked at the origin. A box that is new to
  the canvas, with no place in the arrangement record and none on screen, is
  not drawn until the layout places it, its edges with it, and a click where it
  waits reaches what is underneath (a drag begun there can pan the canvas). It waits among its placed siblings, else at
  the place its container had (a leaf that gains its first parts keeps its
  place), else at the mean of the drawing, and the places are those read before
  the rebuild. A box the standing filter hides, then an answer shows, while the
  layout is out, is drawn where it was before the rebuild, or where the record
  pins it. A leaf that becomes a container takes the padding of a container
  around its parts: its centre stays and its box grows, once, before the layout
  lands. A first open draws nothing until the
  layout of the view it was opened for has placed the boxes: a layout that lands
  over the whole model while the view is still being asked for (the host opens
  its view a commit after it has the model, and the query answers a commit
  later) positions and frames as ever and is not drawn. A refresh or a fold that
  lands in that state waits the same way for its new boxes. `fit()`, the Fit button and a resize refit
  frame what is placed (the boxes waiting for a place are not counted); with
  nothing placed they do nothing. Export PNG photographs what is drawn when it
  is asked, the boxes still waiting left out and a box the filter hides left
  hidden, and writes no file when nothing is drawn. Boxes that wait for a
  layout are drawn where they are 3 seconds after the rebuild that made them
  wait, if no layout has answered: a first open shows its boxes stacked at the
  origin, a refresh the previous drawing with the new boxes among their
  siblings. When the layout has answered but the view the host opened never
  does, the canvas is blank for those 3 seconds and then shows the whole model
  laid out, subjects outside that view included. A layout that answers later lands as usual. A box the arrangement record pins is drawn at its
  pinned place straight away, a box dropped but not yet saved included, and the
  layout leaves it there.
  A first open, a switch of view, a change of Direction or
  Layout mode, Discard and a quick filter cleared on a view with no layout of
  its own replace what is drawn, so they re-frame as they always did. `fit()` frames what
  is visible the way the "Fit diagram" button does, and a later resize refits
  that framing too. Every fit keeps the drawing clear of the "Saved layout in
  force" notice while it shows (#666), as it does of the toolbar: no box is
  left under the notice, where a press would land on the notice instead. When
  the notice appears (a first drag, `saveLayout()`) the drawing is refitted only
  if a box is under it, and only a framing the reviewer has not changed; a
  drawing with nothing under the notice does not move. When it goes (Discard)
  nothing is refitted. Saved positions never change. It works in a viewer,
  does nothing before the canvas exists or after `unmount`, and returns
  nothing: call it after a change of your own that the editor cannot see, such
  as an animation that ends with the host's box unchanged.
- `saveLayout()` saves the open view's arrangement (#642, ADR 0170), through the
  same `layout.save` a drag goes through, so a host does not have to wait for a
  drag or reach into the editor. It writes the view's whole arrangement, every
  box, with the folds in force, never a reading of the canvas. A view nobody
  has dragged on is saved as its last layout drew it.
  - **A visible consequence:** after it the whole view is pinned, "Saved layout
    in force" shows, and Layout and Direction leave the boxes where they are
    until the reviewer presses Discard. A Save button is a choice to keep the
    arrangement; say so in your own label if that surprises your users.
  - `true` means a frame went to a connected host. It does not mean the host
    accepted it: a host that refuses (a write that fails) is told again with the
    next save, which always carries the whole record. `false` writes nothing:
    before the shell's first render and after `unmount`; in a viewer
    (`readOnly`); with no saved view open (the unfiltered view, a panel or chat
    filter); until a layout over the view's whole own picture has landed in this
    editor, whatever a saved file holds (so a file that names only some of the
    boxes is not saved as the whole view before then; also a view dropped on
    before any layout landed, and the layout Discard just asked for: call again
    once it lands); and while the host connection is down (the editor knows from
    its host: a socket host reports its socket, the local host is always up). The
    rule for a host is one line: `false` until the first layout has landed. A
    layout over a query edited in the panel, or under a quick filter, does not
    count. If the view has had no other yet because the query was edited while
    the first layout ran or just after Discard, putting the query back to the
    view's own is enough (#662): the layout that follows is the view's, and
    the next call answers `true` with the view still open. If it was first
    opened with a quick filter on, clearing the filter lays the view out once
    (a view that already has a layout is never moved by a filter), and the call
    answers `true` once that layout has landed. A
    `false` changes nothing the editor holds, including when the send itself
    throws or goes nowhere: the view is not pinned, a drag still waiting is
    still queued, and the boxes you moved are still marked as not yet written.
    The editor holds no queue for a dropped socket, so a host that gets `false`
    there saves again when it is back.
  - It never asks the canvas whether a layout is running: that cannot spoil a
    save, because a save reads the editor's record of the view. A quick filter
    or an edited query does not narrow it either: the whole view is saved.
  - A drag still waiting out its half second is sent by the call and does not
    send again. Calling it twice sends twice. A host that reads the file back
    (`refresh()` right after, or after every save) changes nothing it holds:
    the local host's own `refresh()` does exactly that, and what it reads is
    what was saved.
  - It answers `true` when the save was handed to a connected host, not when the
    file was written. On a store other writers share, the local host can refuse
    a save whose file moved since it last read it (see above): the answer was
    still `true`, and the refusal arrives after it as the editor's layout notice
    and a `model` frame with the other writer's arrangement; the boxes the
    refused save carried stay on screen, not yet saved (#660). A host that needs
    to know the save landed has no frame to wait on beyond that; read the store.
  - The folds in force go out with it. So it is also a way to save a fold made
    without a drag, which a drag alone does not (#658).
- `panes()` reports the state, not what is drawn. Below 900px (the window's
  width) the editor stacks its panes in rows: the tree across the top, the
  canvas, the stack across the foot. A collapsed pane is drawn there as its
  thin reopen strip, and the canvas takes the height it gave up.

The editor keeps its panes between visits where you name a key (ADR 0167):

```ts
// The Canvas tab keeps the reviewer's panes; the dialog's viewer keeps its own.
const tab = mountEditor(tabBody, { store, workspace, panesKey: 'canvas-tab' })
const viewer = mountEditor(dialogBody, {
  store,
  workspace,
  readOnly: true,
  panesKey: 'publish-dialog',
  panes: { tree: 'collapsed', stack: 'collapsed' },
})
```

- With `panesKey: 'canvas-tab'` the editor reads
  `yarramate-visual.panes.canvas-tab` from `localStorage` when it opens, and
  writes it when the panes settle: the moments `onPanesChange` is told, so
  never at mount and never during a drag. The reviewer's changes and your
  `setPanes` are kept alike.
- What is kept is what the reviewer or you set, pane by pane. A window resize
  that clamps the stack's width is drawn and told to `onPanesChange`, but not
  kept: a reviewer who dragged to 600 on a wide screen still has 600 there after
  a visit on a narrow one. A width they drag to on the narrow window is kept.
  Widths are kept rounded to whole pixels.
- Only what has been set is kept. A pane nobody set, including the default
  width and a pane your `panes` forced at mount, is not written, so it opens on
  the editor's default (or your `panes`) each time.
- Two tabs, or two mounts on one key, each read the key when they open and write
  only the panes they change, so one tab hiding the tree and another setting a
  width keep both. Neither follows the other live.
- `panes()` before the first render and the first render read the key at two
  moments, so a write between them can make the first briefly answer what is
  not drawn.
- **No key, nothing kept**, and `''` or a key that is not a string counts as no
  key. There is no default key, because a page can hold
  two editors: one key for a tab and a dialog would open each the way the other
  was left. Give two mounts the same key only when they are one place for the
  reviewer.
- Opening, key by key: the editor's defaults, then what is kept, then your
  `panes`. The viewer above opens canvas-only every time, and keeps the width the
  reviewer dragged its stack to when they opened it.
- A kept value is read the way `setPanes` input is: junk is dropped key by key,
  and a kept width is clamped to the window it opens in, for drawing only.
- A browser with no storage, or one that refuses it, gives an editor that works
  and keeps nothing. A viewer keeps its panes too. Only the panes are kept, not
  section heights, folded branches or the bottom panel.
- The session server's own page keeps its panes under
  `yarramate-visual.panes.session`. Storage is per origin and that page is on
  the session server's own, so no embedder shares it.

`stagedCount()` is the number the Changes heading shows, read from state, so it
answers with the session panel hidden. `onStagedChange(count)` is called when
it changes (stage, unstage, discard, undo, redo, commit), never with the same
number twice in a row and not at mount. A list edit that rewrote a list field
(a retraction and the list written again) is one row and counts once, however
many operations it commits as. `refresh()` never moves it: a clean
refresh keeps the staged rows and one over moved content refuses. A viewer
never stages, so its count is 0. A host that warns before discarding staged
work:

```ts
let staged = 0
const editor = mountEditor(element, {
  store,
  workspace,
  onStagedChange: (count) => {
    staged = count
  },
})
addEventListener('beforeunload', (event) => {
  if (staged > 0) {
    event.preventDefault()
    event.returnValue = true // older Chromium, as some embedded hosts run
  }
})

// Nothing is called at unmount, and the staged rows go with the editor.
const close = () => {
  editor.unmount()
  staged = 0
}
```

`refresh()` follows a model that moved under an open canvas. An agent writing
to the same store a reviewer is watching is the case it exists for: before it,
the only way to show new content was `unmount` plus mounting again, which
discards whatever the reviewer had staged. A clean refresh keeps their staged
rows, their zoom, their selection and their filter — only the compilation is
replaced. (A viewport they panned or zoomed stays where it is; the drawing is
re-framed only if nothing of it would be left in view.) It hands the store no bytes: your host already owns the store and the
editor reads through it, so this asks for a re-read rather than opening a
second way in.

It can be called at any moment, a person holding a box on the canvas included.
The drawing waits for the box to be let go, records the drop where it was left
(as long as the held subject still has the same id after the change), and then
draws the newest state once. A host that held its `refresh()` back while a
pointer was down on the canvas no longer needs to.

The same wait applies to everything else that changes what is drawn during a
hold: `showView`, `setDecorations`, `select`. `onViewChange` is not held back,
so during a hold it can name a view whose boxes are drawn only on release. A
hold also ends when the release is never heard: the window loses focus, the
page is hidden, a touch is cancelled, or any pointer is released anywhere on
the page. The waiting changes are drawn then. If the box is in fact still held
(a second finger lifted, focus lost with the button down), the drawing is
rebuilt under the pointer as it was before 1.48.0, and a cancelled drag is not
recorded.

It answers with what happened, not a boolean, because a host has to be able to
explain the outcome to a person:

| result | meaning |
|---|---|
| `{ applied: true }` | the canvas now follows the store |
| `staged-against-changed-documents` | staged work pins content this refresh would replace; **nothing was delivered** and the named documents are what to put in front of the reviewer |
| `refused` | the store's contents no longer compile; the last good model stays on screen and the diagnostics say why |
| `not-mounted` | before the shell's first render, or after `unmount` |
| `not-supported` | a `mountEditorWith` host, which already owns delivery and can push a `model` frame itself |

The refusal is deliberate rather than a limitation. Refreshing over staged work
would leave a reviewer editing against content nobody can see, to be refused at
commit by `YMVS312` after more effort had gone in; re-pinning their operations
silently would be worse still, since those pins are the precondition that stops
one author overwriting another. Refusing at the moment of divergence is the
earliest honest answer.

A commit asks the same question of a staged view, with or without a refresh
before it (#673). A staged view change, a delete or a rewrite, carries the
revision the view's file had when it was staged. If the file moved since (another
writer changed it, or removed a view the change rewrites), the local host
refuses the whole batch with `YMVS312`, writes nothing, and says so in the
editor's commit diagnostics: `View "<path>" was changed elsewhere after this
change to it was staged. Nothing was written, and the other version is shown.
Discard the staged change, then make it again if you still want it.` It then
reads the changed view files again (a view whose file is gone is no longer
listed) and sends a `model` frame, so the reviewer
sees the other version and a change staged after that pins the file as it is
now; a host that never calls `refresh()` is not left refusing. The staged rows
stay where they are. Model documents are unchanged: their operations are
applied over what the store holds at commit.

A view staged as **new** has nothing to pin (#692, #701). Two guards cover it.
The **editor** holds the commit back: once a model frame lists that path, the row
is marked as created elsewhere, Commit is disabled and nothing else in the
changeset is written until the row is discarded. This is an editor guard, so a
batch built by another client is covered only by the host's rule. The **local
host** refuses it as a backstop: if a file already sits at that path and the
model never listed it, the whole batch is refused with `YMVS312`, nothing is
written, and it says: `View "<path>" was created elsewhere after this view was
staged. Nothing was written, and the other version is shown. Discard the staged
change, then make it again if you still want it.` The file is then listed in the
`model` frame that follows, so a view staged after that pins it. A file at that
path that does not load as a view cannot be shown: the answer is `A file that is
not a view is in the way of "<path>". Nothing was written. Discard the staged
change and stage the view under another name.`, it stays unlisted, and the path
stays refused. A write with no pin to a view the model does list is left as it
was, and so is a delete. What a host sees differently: the editor no longer sends
such a commit; a client that builds its own gets the refusal where the commit
used to replace the file.

After `{ applied: true }` the canvas follows the store: documents, profiles, the
list of views and each view's saved layout (#665). A layout file another writer
changed is shown, under the boxes the reviewer has dropped and not yet saved,
which stay; one they deleted is gone from the host's copy; and a refresh right
after your own save changes nothing on screen. A view another writer changed
(its title, its query) or deleted is taken in by every refresh, with nothing to configure; the open view's
changed query is asked again. A view or document another writer ADDED is found
only if the host says where to look, with `resolveWorkspace`, called at the start
of each refresh and replacing the workspace for the rest of the session:

```ts
const editor = mountEditor(element, {
  store,
  workspace,
  resolveWorkspace: () => {
    const resolved = resolveWorkspaceFrom(manifest, store.list())
    if (!resolved.ok) throw new Error('workspace did not resolve')
    return resolved.workspace
  },
})
```

Without it a refresh takes in changed and removed views and nothing else new. The
resolver must return a fresh object each call, never the one it was given
mutated: a refused refresh leaves the host holding what it held, and an object
changed in place would stand anyway. A resolver that throws, or returns
something that is not a workspace, refuses the refresh (`refused`, diagnostic
`YMVS320`). One whose answer no longer names a document or view that staged work
pins is refused as `staged-against-changed-documents`, naming it. A view that
leaves takes its held layout with it for that refresh; its layout file, if
another writer left one, stays in the store. A view that comes back under that
id in the same session opens on that file, as an editor mounted later does
(#674), and its next save replaces it knowingly. A view you delete through the editor takes its layout file
with it. A view the
editor created itself stays even where the manifest's patterns do not reach it, and a view file that exists but does not load (a writer caught
mid-save) keeps its last good summary. If the view that is open is gone, the
editor falls back to "All subjects" and `onViewChange` says `viewId: null`.
A refresh is all or nothing: one that is refused, or that finds staged work
pinned to content that moved, leaves the views, the workspace and the model
exactly as they were, and views still open from the last good compile.

`store` is the caller's synchronous `SourceStore`; `workspace` is the caller's
pre-resolved `ResolvedWorkspace`. The local host compiles, projects, filters,
commits and saves layouts over that store. A changeset's model and view writes
land together in one compare-and-swap batch; the caller therefore owns
persistence. An asynchronous product fetches into a synchronous in-memory
store before mounting and flushes writes itself, per
ADR 0100.

The stylesheet ships beside the bundle and is not imported by it, so a host
attaches it one of two ways. A bundler takes the `import` above; because that
import is a `.css` file rather than a module, TypeScript needs the ambient
declaration a bundler project already carries (`vite/client` for Vite,
`next-env.d.ts` for Next, or `declare module '*.css'`), and reports TS2882
without one. A plain page has no bundler to answer an `import`, and links it
instead:

```html
<link rel="stylesheet" href="/path/to/yarramate/dist/visual-app-lib/styles.css">
```

The browser bundle is self-contained: the host supplies no React. The declared
sections omit `chat` because a local host has no agent, choices, handoff,
journal or session end. A product with its own protocol-compatible server or
transport instead imports `mountEditorWith` from `yarramate/visual-app` and
mounts it with its `EditorHost`; `yarramate-visual` remains the supplied
socket/session host.

### Drawing the canvas's picture somewhere else

A product that publishes figures from a saved canvas needs each edge to read
the way the canvas reads it. `edgeLabelText` is the one place that decides
that (ADR 0147), and it travels with the editor so nobody has to restate it:

```ts
import { edgeLabelText, LAYOUT_MODES } from 'yarramate/visual-app'
import type { EdgeLabelData, LayoutMode } from 'yarramate/visual-app'

edgeLabelText({ coreKindLabel: 'serving', kindLabel: 'serving' }, 'served-by', true)
// 'served by' - the mode layers the served element above, so the label reads
// down the page; 'layered' gives 'serves'
```

It answers in order: the name the author gave the edge, then nothing at all if
kind labels are off, then a reading the endpoints decided, then a subkind spelled
out from its own name, then the reversed form where the mode layers the target
above, and otherwise the kind's reading. Pass a `liftedCount` above 1 and it says
how many relationships the edge stands for.

`LAYOUT_MODES` ships beside it so a consumer can assert against the list rather
than hard-code the modes that reverse. Testing mode names instead of asking
`edgeLabelText` is the trap: the two agree today and would part the moment a
mode is added, silently, on every serving edge drawn.

The reading tables themselves stay internal on purpose. A table cannot carry the
conditions that pick between them, so exporting one would hand over the
ingredients and keep the recipe.

[...]

## White-labelling: one branding value

A product that embeds yarramate shows it to people who have never heard the
name. `Branding` is one value, set once by the host, that names the product
on every surface they see, and it changes nothing else: record formats,
diagnostic codes and the wire protocol are contracts, not branding, and stay
`yarramate/...` and `YM...` (ADR 0158). Absent, every surface reads exactly
as it always has.

```ts
import type { Branding } from 'yarramate/tools' // also yarramate/visual-app, yarramate/workbook

const branding: Branding = {
  productName: 'Halcyon Architecture',
  shortName: 'Halcyon',                       // beside the logo and in the authority line; null for a wordmark alone
  logo: { url: '/halcyon.svg' },              // or { svg: '<svg …>' }, rendered as written
  accent: '#1f5c4d',                          // one colour for the chrome, never the notation
  docsUrl: 'https://halcyon.example/help',    // where the brand mark links
  vendorLine: 'Powered by yarramate',         // the default; null removes it
  toolPrefix: 'halcyon',                      // publishes halcyon_design, halcyon_apply, …
}
```

Where it is read:

- **The editor.** `mountEditor({ …, branding })` and
  `mountEditorWith(element, host, { branding })`. The command strip draws the
  brand mark before the title, says "Checked Halcyon model", and ends with
  the vendor line; `accent` sets `--accent` on the shell, which the authority
  mark, the notices and the changeset controls read. A wordmark that already
  says the name passes `shortName: null` and gets the logo alone; the mark's
  accessible name is the product's either way. A blank `productName` throws
  at mount.
- **The tool list.** `toolCatalogueFor(branding)` is `TOOL_CATALOGUE` with
  the prefix in every name, in the loop sentence and wherever a description
  names a sibling tool; `instructionsFor(branding)` is the `initialize`
  text. `runTool` accepts the branded names (the verb after the last
  underscore dispatches) and names the tool in a refusal by the name it was
  called by. A host that re-prefixes owns its own agent instructions: the
  shipped skill file says `yarramate_design`, and an agent that read it will
  not find `halcyon_design`.
- **The exports.** Put `branding` on the `ToolWorkspace` beside
  `yarramateVersion`. The workbook's cover sheet then reads "Halcyon
  Architecture workbook", the vendor line, and "Built by Halcyon Architecture
  (yarramate 1.31.0)"; the LikeC4 model opens with "Generated by Halcyon
  Architecture." and the vendor line, and the generated project is named
  `halcyon-<project>`. `workbookFrom(result, provenance, branding)` takes it
  directly for a host that writes workbooks without the tools. With
  `vendorLine: null` neither deliverable mentions the engine; the workbook's
  hidden `~Meta` sheet keeps the engine version regardless, because a later
  import reads it.

Out of scope, by decision: the CLI binaries and the `init` pointer keep the
engine's name.

## The model as an Excel workbook

`yarramate export xlsx <projection.yaml> <workspace.yaml> --out <file>` writes
a workbook an architect or FDE can work in, and `yarramate/workbook` publishes
the writer for a host that has no Node:

```ts
import { workbookFrom } from 'yarramate/workbook'

const bytes = workbookFrom(projectionResult, {
  workspace: 'acme',
  yarramateVersion: '1.5.0',
  sourceDigests,
  conceptKinds,
  relationshipKinds,
  statuses: ['planned', 'current', 'retired'],
})
```

Synchronous, dependency-free and deterministic: the same input always produces
the same bytes. The import graph is held free of Node builtins and of the
compiler at runtime, so it fits a Cloudflare Worker or a Durable Object. A
caller hands over an already-evaluated `ProjectionResult`, which is what keeps
schema validation out of that graph.

**It takes a projection**, so it inherits every facet a projection query has.
That is how a caller chooses which *version* to export: a query naming
`states` produces a workbook of that architecture state, with no separate
flag.

```yaml
query:
  states:
    - target-state
```

**Which makes a workbook a SLICE, and it is worth being plain about that.** An
omitted facet imposes no constraint, so `query: {}` exports the whole model,
and every facet you name narrows it. For a subject the query selected, nothing
is dropped: the projection filters claims by subject membership rather than by
predicate, so every fact about an included subject arrives, and `07 Other
Facts` catches whatever the named columns do not model. For a subject it did
not select, there is simply no row, and a missing row is never a deletion, so
**a narrow workbook cannot damage a wide model on the way back in**. The
`00 Read Me` sheet says all of this and reports the counts the slice actually
has, because an FDE handed a filtered workbook with no note will read it as
the model.

**Reading the sheets.** Column A is always the id and is what the model is
keyed on. A column headed `↳ … (auto)` is derived for readability and is
ignored on the way back. Kind and status columns are drawn from the compiled
profile, so they carry the vocabulary that workspace actually has.

Sheets beginning `~` are machinery. `~Meta` records the format, the versions
and the source digests. `~Baseline` is a hidden copy of the working rows
exactly as exported, and exists so a later import can tell an author's edit
from a change the repository made underneath. Neither is edited.

Anything the mapping does not recognise is carried verbatim on `07 Other
Facts` rather than dropped, so a workbook stays lossless across a compiler
that grows new predicates.

**Marking up the sheets.** `WorkbookSheet` takes optional `headerStyle`,
`columnStyles` and `columnWidths`. The styles are a closed set of **roles**
rather than appearances — `header`, `muted`, `emphasis` — so the test for
admitting a fourth is whether it can be named without reference to how it
looks. A request for a colour is the one a closed set exists to refuse,
because that is what turns a style vocabulary into a styling engine.

The use worth having is not decoration. Where a workbook's columns differ in
what they reach — some binding to the model, some carried alongside it, some
computed and ignored on the way back — an editor cannot see which is which,
and finds out only when an import reports that a cell could not be written
back. A role in the file says it while they are typing.

**Formatting is not content in either direction, from 1.13.0.** A styled
workbook reads back exactly as an unstyled one, and an editor's own formatting
is ignored on import — then lost on the next export, because the workbook is
regenerated from the model. That last part is why producer-applied styling is
the only kind that survives.

The version matters here and nowhere else in this section, because this
sentence is a **guarantee**, and a guarantee's job is to let you decide not to
write a test. It did not hold in **v1.6.0 through v1.12.0**: a cell carrying
formatting and no value — which is what Excel writes for a formatted empty
cell — was read against the previous cell's column, so importing a workbook
somebody had merely opened and saved could clear a neighbouring value. If you
are pinned below 1.13.0, that path is the one place this section's promise is
worth testing rather than taking.

**An optional feature's absence is silent, and that is your test to write.**
Passing none of these fields produces byte-identical output to a release
before they existed. That is asserted here by a test that writes the same
sheet with and without the fields, and it has been checked the way you can
check it yourself: call `writeXlsx` with the same plain sheets under the
published 1.12.0 and 1.13.0 packages and hash the results. They are identical,
byte for byte, and two people have run it with different fixtures. That property is what makes the feature safe to adopt,
and it is exactly what makes its absence undetectable: if a rename, a bad
merge or a refactor stops the fields reaching the writer, every test that
asserts on *behaviour* stays green while the workbook ships with no roles at
all, because a workbook with no styling is completely valid.

The general form, which reaches past this feature to any optional thing you
take from a library: **assert the feature arrived, not only that the result
is well-formed.** One positive test at the consumer that fails when the
feature stops arriving — the styles part is in the bytes, the header is
present, the width was applied.

**Assert on the artefact, not on the call.** The obvious test is that you
passed `columnStyles` — inspect the object you handed the writer, or spy on
the argument — and it is both the easier test to write and the one that
passes forever while the feature stops arriving, because it asserts your
intent rather than the result. Read the produced bytes. An absence-shaped
regression is invisible to any assertion that never opens the output. Behavioural assertions cannot catch an
absence-shaped regression, because the behaviour is well-defined in both
cases. This is the same reason a `?? ''` default hides a missing column: what
degrades gracefully degrades quietly.

**Reading one back.** `yarramate import xlsx <workbook.xlsx> <workspace.yaml>`
merges an edited workbook into the model. An unedited round trip changes
nothing, byte for byte.

Edits land as `yarramate/operations/v1` through `apply`, so untouched YAML
keeps its comments, key order and formatting, and the import passes the same
atomic gate every other write does.

It is a three-way merge. `~Baseline` is the ancestor, so an edit the workspace
did not touch merges even if the repository moved on; only a field changed on
**both** sides is refused, and a refusal writes nothing anywhere. A missing row
is reported and never treated as a deletion, and a new row needs its `Document`
column filled in.

**On a host with no Node**, `yarramate/workbook/import` publishes the same
three steps the CLI runs, so ingesting a workbook is not CLI-only:

```ts
import {
  readWorkbook,
  baselineSheets,
  mergeWorkbook,
  operationsFrom,
  operationsDocument,
} from 'yarramate/workbook/import'

const read = await readWorkbook(bytes)
if (!read.ok) return refuse(read.reason)

const ancestor = read.sheets.get('~Baseline')
if (ancestor === undefined) return refuse('not produced by yarramate export xlsx')

const report = mergeWorkbook(
  read.sheets,
  baselineSheets(ancestor),
  buildWorkbookSheets(currentResult, provenance),
)
if (report.conflicts.length > 0) return refuse(report.conflicts)

const { operations, refusals } = operationsFrom(report, read.sheets)
await apply(operationsDocument(operations))
```

`readWorkbook` is **async** while the writer is synchronous, and deliberately
so: a workbook this package wrote has stored entries and inline strings, but
one a person saved from Excel comes back deflated and shared-stringed, and
inflation is only offered as a stream (`DecompressionStream('deflate-raw')`,
present on Workers, in browsers and in Node 18+). Keeping the writer
synchronous is what stops it infecting a synchronous store on the host side.

A row's index in a read sheet is its spreadsheet row number minus one, and a
blank row reads as empty, so a host can name the row an author sees in Excel.
A read sheet pads at most 100,000 blank rows in total; past that, rows are no
longer at their row number minus one. The blank rows are one frozen array.

It is a **separate subpath** from `yarramate/workbook` on purpose. The package
declares no `sideEffects` field, so a bundler must assume every module might
have one and cannot shake an unused re-export away; a host that only generates
workbooks would otherwise carry the reader, the merge and the operations
emitter it never calls. `test/export-purity.test.ts` holds the two entries
disjoint as well as pure.

The host keeps three jobs: reading the bytes, evaluating the projection that
says what the model holds **now** (the third argument to `mergeWorkbook`, which
is what measures repo drift in the same terms the author edited in), and
applying the operations. Refusal wording is the host's too. The `Conflict`
values name the sheet, row, column, what the author wrote, what the workspace
now holds and their common ancestor, which reads like a merge tool rather than
like something you hand a consultant.

## MCP server for agent harnesses

Harnesses that load MCP servers can connect the bundled read-only adapter:

```json
{
  "mcpServers": {
    "yarramate": {
      "command": "yarramate-mcp"
    }
  }
}
```

It exposes the whole loop: `yarramate_ask` (orientation, free text, subject
ids, or a projection path, with an optional token budget), `yarramate_design`
(the top open question with its answer skeleton), `yarramate_apply` (one
`yarramate/operations/v1` document, landed as the same atomic batch the CLI
lands, refused whole on any invalid operation), `yarramate_check`,
`yarramate_reconcile`, and `yarramate_export` (markdown, rtm, graph and briefs
come back as text; xlsx and likec4 write where `out` says). Every tool call
runs the same path-free tool functions the CLI runs (`yarramate/tools`,
ADR 0156) over a store rooted at the repository; `reconcile` alone still runs
the CLI, because it reads the repository. `apply` is the only write, and it
changes exactly what the CLI would (ADR 0149). The rows this server publishes
are the package's `TOOL_CATALOGUE` with the two filesystem-only properties
(`workspace`, `out`) spread in, so an agent connected to a hosted workspace
reads the same names, schemas and sentences.

`workspace` is optional on every tool. It defaults to the `--workspace` the
server was started with, then to `.yarramate/workspace.yaml` under the working
directory. A desktop app starts the server outside the repository, so give it
`--workspace /full/path/to/.yarramate/workspace.yaml`; the tools then run at
that repository's root, as a person's CLI would. Every tool description
carries the loop in two sentences, because a desktop-app agent has never read
the skill file.

## Continuous drift signal in CI

The repository root ships a composite GitHub Action that checks the
workspace and reports intent-vs-evidence drift on every pull request:

```yaml
name: architecture
on: pull_request
jobs:
  drift:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - uses: yarrasys/yarramate@main
        with:
          workspace: .yarramate/workspace.yaml
```

The job fails on deterministic correctness errors and, by default, when
reconciliation reports contradicted claims; unknown and not-observed
findings are reported in the job summary without failing. Set
`fail-on-contradiction: 'false'` to make the whole signal advisory. The
action never mutates sources — it runs only the read-only `check` and
`reconcile` commands, so it is safe as a required check.
