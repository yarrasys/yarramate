# Semantic projections

A projection is a versioned semantic query over graph v2 with optional
presentation hints. Its normative YAML structure is
`schema/yarramate-projection.schema.json`.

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

## Projection document

```yaml
format: yarramate/projection/v1
id: current-engine
version: "1.0"
query:
  subjects: [compiler]
  documents: [yarramate-engine]
  kinds: [yarramate/development@1.0#compiler-module]
  kindMatching: descendants
  owners: [yarramate-maintainers]
  constraints: [tool-neutral-core]
  relationshipKinds: [yarramate/core@0.1#realization]
  statuses: [current]
  states: [state-foundation]
  relationships: connected
  isolatedConcepts: exclude
presentation:
  title: Current engine
```

Query fields combine with logical AND, with one named exception stated below:

- `subjects` filters globally qualified concept subject identities;
- `instances` names pattern instances and selects each one together with
  everything the fold tree would draw inside it, read through this view's own
  `presentation.nesting` (#473, [ADR 0144](adr/0144-a-view-can-name-an-instance-and-get-what-it-holds.md)).
  It is the one facet that ADDS rather than narrows, and it is the exception to
  the AND above: **`subjects` and `instances` are a single identity facet
  spelled two ways, and their values combine with OR.** Naming a subject and
  naming the instance that holds it are the same act of selection, so a query
  carrying both selects the union; every other field then ANDs over that union
  exactly as it always did. A query carrying neither still selects everything.
  The alternative is hand-listing the members, and that list is wrong the next
  time the pattern binds a slot;
- `exclude` names subjects this query would otherwise select and the author
  has taken out: the exception a rule cannot state (#267,
  [ADR 0122](adr/0122-a-rule-can-name-its-exception.md)). It applies after
  every other facet AND after `connected` expansion, so an excluded subject is
  out whichever way it would have come back in, and relationships touching one
  are dropped with it. A relationship can be named too. Naming a subject no
  facet selects is allowed and inert until the model grows into the rule;
- `documents` filters canonical document IDs;
- `kinds` filters globally qualified concept kind identities;
- `kindMatching` is `exact` or `descendants` and defaults to `exact`;
- `owners` filters globally qualified owner subject identities;
- `constraints` filters globally qualified required-constraint identities;
- `relationshipKinds` filters relationships by globally qualified semantic
  kind identity without changing concept selection;
- `statuses` filters controlled lifecycle status;
- `excludeStatuses` drops concepts carrying one of the listed statuses while
  keeping concepts that declare no status at all — the viewpoint form of
  status filtering (`excludeStatuses: [retired]` shows the living
  architecture without dropping unstatused actors and motivation elements);
  it also vetoes `connected` expansion, so an excluded concept is never
  pulled in as a neighbour and edges touching one are dropped;
- `states` filters subject presence in architecture states, named by id;
- `relationships` is `between`, `connected`, or `none` and defaults to
  `between`.
- `isolatedConcepts` is `include` or `exclude` and defaults to `include`.

Values within each filter list combine with logical OR; different fields
combine with logical AND. Concepts without the corresponding owner,
constraint, or status claim do not match that filter.

Kind selectors match exact globally qualified identities by default. With
`kindMatching: descendants`, both `kinds` and `relationshipKinds` also match
resolved semantic descendants declared through profile parent chains. This is
an explicit query choice: merely compiling with profiles never broadens an
existing projection. Missing selectors still match nothing.

With `relationships: between`, a relationship is selected only when both
semantic endpoint concepts are initially selected. With `connected`, a
matching relationship is selected when either endpoint is initially selected,
and its opposite endpoint is added to the result. Expansion is exactly one
hop: newly added endpoints do not trigger further selection. `none` excludes
all relationships.

**What a view selects is what it draws** (#579, ADR 0164). The relationship
selectors bound the picture as well as the result: a canvas draws an edge only
where the view selected it and both its ends are on screen. A view declaring
`relationships: none` draws no edges at all, and one naming
`relationshipKinds` draws no kind it did not name, however many relationships
happen to exist between the subjects it shows.

This used to be two answers. Every read surface honoured the selectors, and
the canvas drew any edge whose endpoints were both visible, so a view showing
the right subjects also showed wiring it had excluded — measured at 103 edges
across eight of this repository's twenty-two projections, including six on a
view declaring `relationships: none`. Both `between` and `connected` views
were affected: `between` is narrowed by `relationshipKinds` while the canvas
was not, and either kind of view draws the edges of a box pulled on screen
only to hold a selected member.

**Expansion follows relationships, and only relationships.** A subject that
another subject *references* — through `constraints[].ref` or
`references[].ref` — is not pulled in by `connected`, because a reference is a
pointer to a shared subject rather than an edge the ArchiMate table governs
and `check` validates. Widening the expansion to cover both would make the
neighbourhood of a heavily shared constraint include every concept that
references it, which is the unbounded result one hop exists to prevent
(#409).

**A responsibility edge carries the walk only when the view shows it.** A
relationship whose kind carries a responsibility letter (`responsible`,
`consulted`, `informed` from `yarramate/policy@0.2`, or an adopter's subkind of
one, read through the lineage) extends a `connected` selection only when the
projection's `presentation.showResponsibility` is `true` (#563, ADR 0161).
The canvas hides these edges while the flag is off (ADR 0159), so walking one
would stand a person in an application landscape with no line to anything.
Between two subjects the query selected on their own merits the edge is
selected like any other, under both modes: a whole-workspace evaluation, the
workbook and the derived matrices keep seeing every relationship. A view that
wants people through their responsibilities says `showResponsibility: true`
and gets both the edges and the people; `ask` slices and briefs are prose and
walk them regardless.

This is worth knowing when choosing `connected`, because
`docs/MODEL-FLOOR.md` recommends turning a value that restricts into a
constraint subject referenced by many, and the shape it recommends is the
shape this expansion does not walk. A brief still *names* such a subject —
"Constrained by …" — so a reader learns it exists and can address it
directly; what they do not get is its kind, description, or its own
neighbours. A canvas has no prose in which to say the same thing, which is
why the visual editor's focus (#407) draws structure and not the answers
hanging off it.

`relationshipKinds` applies after concept selection and before relationship
mode evaluation. An unavailable qualified relationship kind selects no
relationships but does not remove otherwise matching concepts or produce a
diagnostic. Claims about excluded concepts and relationships are excluded.

With `isolatedConcepts: exclude`, concept subjects that are not an endpoint of
any selected relationship are removed after relationship selection. Every
selected relationship retains both endpoints. The option does not compute
reachability, infer importance, or diagnose an incomplete model. It is useful
for broad visual queries where an unconnected catalogue would obscure the
selected semantic neighbourhood. The default preserves isolated concepts,
including when no relationship matches.

For a state filter, unscoped concepts match every existing selected state.
Unscoped relationships follow their selected endpoints; explicitly scoped
relationships must also match the state. Architecture-state subjects are not
included in the result. An unavailable state selector produces no matches,
preserving portable projection behavior.

Owner and constraint claim objects retain their globally qualified references
even when a referenced concept is outside the selected documents or kinds.
Projection filters select result subjects; they do not silently expand the
query into a transitive reference closure.

`instances` is the one closure a query can ask for, and the word to hold onto
is ASK. It expands nothing on its own: a view gets an instance's contents
because its author wrote the instance down, which is the same explicitness
`subjects` has. What it is not is the reference walk the paragraph above
refuses, and it is not `connected` either. It follows the containment the
pattern already declares, so the set it adds is bounded by the instance rather
than by how many things happen to point at something.

Selectors are portable by default. A well-formed subject, document, kind,
owner, or constraint identity that is absent from the current graph
contributes no matches and is not an evaluation error. This supports partial
models and reuse across repositories without weakening schema validation.
Explicit subjects are useful for deliberately bounded contexts that should
not expand merely because their source document gains another concept.

**Portability is about evaluation, and it is not a licence for a typo in your
own repository.** `check` resolves the selectors of every projection the
workspace manifest DECLARES, and refuses one naming something the model does
not have (YM921, ADR 0128). A mistyped state selects no state, which selects
no subject, which writes a clean empty artifact and exits 0; the failure is
silent and the artifact reaches whoever asked for it.

`instances` is checked twice over, because there are two ways to get it wrong
and they send an author to different places. A name the model does not hold at
all is YM921, the same as any other selector. A name the model DOES hold but
which is not a pattern instance is **YM922**: the subject is real and the
author has confused it with the instance that contains it, so the message says
to name it under `subjects` instead. Instance-hood is read from the compile's
bound memberships AND its vacancies, so an instance whose slots are all still
empty is an instance rather than a stranger. **YM923** is the third case and
the least visible: a caller resolving a query without telling `check` which
subjects are instances would get each named instance alone, which is a smaller
view that reads exactly like a correct one, so it is refused instead of
answered (#450).

The two hold together because they are about different documents. A projection
in this workspace's manifest is this repository's own document and is checked
against this repository's model. A projection handed to `ask` or `export` as a
path, including one written for another repository, is evaluated and never
reference-checked, so it still degrades to no matches rather than to an error.

The check is referential, not emptiness. A query whose every name resolves and
which selects nothing is not refused: an architecture state nobody has
populated yet is empty, correctly.

`title` and `description` are presentation hints. They do not affect selection
or carry semantic authority.

`presentation.layout` says how an editor arranges the view
([ADR 0147](adr/0147-a-layout-is-a-way-of-reading-and-the-reviewer-picks-it.md)):
`layered` (nodes placed, straight lines drawn between them), `routed` (edges
routed around the nodes with room reserved for labels), `served-by` (routed,
and the served, realized or general element drawn above what serves, realizes
or specializes it), or `bands` (served-by, and every element pinned to its
ArchiMate layer's band). A view that says nothing lays out `served-by`.
`presentation.direction` says which way it runs, `top-down` or `left-right`.
Both are declared by the view and can be changed on the canvas; a saved view
records what was in force. `presentation.showKindLabels` says whether an
unnamed relationship is labelled with its reading ("serves", "served by");
off, the line style and arrowhead carry the kind, and a named relationship
keeps its name either way. Like `nesting` and `fold` these are hints about a
first look, not restrictions.

`presentation.fold` says whether an editor draws this view's pattern instances
COLLAPSED by default — `instances`, or `none` which is the default and draws
everything ([ADR 0143](adr/0143-a-folded-instance-is-a-node-and-the-view-says-the-default.md)).
Like `nesting` and `direction` it is a hint about a first look, not a
restriction: a reader opens what they want, and nothing about selection
changes. Folding reads the same containment tree nesting does, so a view
declaring `fold: instances` without `assignment` in `nesting` collapses less
than its author probably expects; an editor says so rather than the loader
refusing it. See [docs/VISUAL-ADAPTER.md](VISUAL-ADAPTER.md) for what a folded
box draws.

**`presentation.fold: instances` and `query.instances` are different things
that share a word.** The first is about DRAWING: every instance in the view
starts collapsed, and nothing about selection changes. The second is about
SELECTION: these named instances and their contents are what the view holds at
all. A view can use either alone. Using both says "hold these instances, and
open shut", which is the common case for a view built around one pattern.

## Result

Evaluation returns deterministic `yarramate/projection-result/v1` JSON with
the projection identity, optional presentation hints, contributing documents,
selected subjects, and selected claims. Its normative structure is
`schema/yarramate-projection-result.schema.json`.

The library exposes `loadProjection` and `evaluateProjection`.
`compileWorkspaceWithProfileContext` returns graph v2 plus an in-memory
resolved profile context for descendant-aware evaluation. The stable
`compileWorkspace` result and serialized graph v2 remain unchanged. If
`evaluateProjection` receives no profile context, matching remains exact even
when descendant matching is requested. The CLI supplies the resolved context
automatically. `yarramate ask` renders the human brief by default, a compact
digest under `--budget`, and the projection result inside the deterministic
`yarramate/ask-result/v1` envelope under `--json`:

```sh
yarramate ask .yarramate/workspace.yaml \
  .yarramate/projections/current-engine.yaml --json
```

The same result renders as deterministic Markdown for reviewers:

```sh
yarramate export markdown .yarramate/projections/current-engine.yaml \
  .yarramate/workspace.yaml
```

JSON-context correctness failures emit the versioned
`yarramate/diagnostic-result/v1` contract.

Markdown lists selected concepts with their qualified kinds and lifecycle
status, followed by selected semantic relationships. It is generated output,
not a second source of architectural truth.

Projection documents are canonical queries, not canonical diagrams. Layout,
colors, coordinates, and renderer configuration belong to optional adapters.

## Next slice

During implementation, the whole workspace answers "which planned seam comes
first":

```sh
yarramate ask .yarramate/workspace.yaml --next
```

The report lists the workspace's `planned` subjects in dependency order —
prerequisites first, derived from the declared relationships between planned
subjects and each core kind's intent (ADR 0048) — with who requires each
subject and its evidence coverage, including `no evidence`. Dependency
cycles are appended sorted and marked instead of silently arranged. `--json`
emits the ordered subjects inside the deterministic
`yarramate/ask-result/v1` envelope. The exit status stays `0`
regardless of content: the next slice is a reading of declared intent, not a
gate.

## Native starter views

The dogfooding workspace supplies eight optional projection templates:

- architecture landscape;
- motivation and outcomes;
- strategy and capabilities;
- business operation;
- application cooperation;
- information structure;
- technology and deployment;
- implementation roadmap.

They use original YarraMate query definitions, tolerate partial adoption, and
may produce an empty view when a workspace has no matching concepts. Broad
starter views may exclude isolated concepts to keep diagrams readable; sparse
business and roadmap views retain them. The views are not mandatory
documentation and do not reproduce the ArchiMate viewpoint catalogue.

Architecture-state authoring and comparison are described in
`docs/ARCHITECTURE-STATES.md`. The schemas are exported as `yarramate/schema/projection` and
`yarramate/schema/projection-result`.
