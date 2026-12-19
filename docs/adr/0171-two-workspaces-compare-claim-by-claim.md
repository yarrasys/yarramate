# Two workspaces compare claim by claim

Status: accepted

The engine could say what differs between two architecture states inside one
workspace (`ask --compare`, ADR 0059) and which subjects a git range touched
(`ask --changed`, ADR 0065). It could not say what differs between two whole
workspaces: this version of the model and the one before it, or two models that
were meant to describe one thing. Anyone who wanted that diffed two graph files
as text, and got every moved line, every changed source path and every reordered
claim as a difference.

Decision: **a pure function over two compiled graphs, matched by claim id.**

```ts
compareWorkspaces(from: SemanticGraph, to: SemanticGraph, options?: {
  moves?: ReadonlyArray<{ from: string; to: string }>
}): WorkspaceComparisonResult   // { ok: true, comparison } | { ok: false, issues }
```

The document is `yarramate/workspace-comparison/v1`, with a JSON Schema exported
as `yarramate/schema/workspace-comparison`. It reads no file, runs no git,
reads no clock, and has no idea which of the two graphs is newer: `from` and
`to` are labels. A caller that wants a revision range loads the two graphs itself.

## What is compared

- **A fact is a claim.** Two claims are the same fact when their ids are equal.
  `changed` is the same id with a different subject, predicate or object.
  `added` and `removed` are an id on one side only.
- **Provenance is never compared.** `source` (document, path, pointer, line,
  column) says where a claim was written, not what it says. A subject moved to
  another document, or a workspace compiled from another folder, reports
  nothing.
- **Every claim in the graph is compared, pattern-minted ones included.** Graph
  v2 gives every claim the origin `declared`, including a relationship a pattern
  minted, so the graph cannot tell authored claims from derived ones and neither
  can the comparison. A change in a pattern's instance binding appears as a
  change in the relationship it mints.
- **Both graphs must be compiled by the same engine version.** The graph carries
  no engine version, so this is a rule stated here and not a check. Across
  versions a claim may be written in another shape and read as a change.
- **Subjects** are listed as `added`, `removed` and `moved`; added and removed
  carry the subject's `type` and its `kind` (a concept's kind, or the predicate
  of a relationship's own claim). Their claims are in `facts` as well, one
  entry each.

## Facts

Each fact has the owning `subject` (the subject whose id the claim id starts
with), the `predicate`, the `change`, the `claim` id, and `from` and `to` sides
(`null` where the claim does not exist). Facts are one flat list, sorted by
subject, then predicate, then claim id, by code point and not by locale, so two
runs over one pair are byte-identical wherever they run.

- **Attestations** come apart. The graph packs the authority, the day and the
  recorder in one string; the comparison gives `topic`, `by`, `on` and
  `recordedBy` (`null` when none) as separate values. It does not parse them
  itself: the reader is the one that sits beside the compiler's packer
  (`parseAttestationClaimValue`), and a test round-trips every
  attestation in the fixtures through both.
- **A relationship's own claim** says what the relationship is: its `kind`, its
  `source` concept and its `target`, on added, removed and changed. The graph's
  claim has the source as its subject; the comparison files the fact under the
  relationship.
- **Words** are both texts, on the two sides.
- **Multi-valued fields.** Constraints, references and attestations have authored
  ids, so a changed value is `changed`. Aliases, presence in a state, a distinct
  subject and a predecessor have ids made from the value (hex of it), so an edit
  is one removed and one added claim, never a change.

## Moves

Renames are an input and are never guessed from similarity. With `moves`, the
first graph's claims are read under the second graph's ids, the move is reported
once in `subjects.moved`, and a rename costs no fact: the subject's own claims
(their ids start with the subject's id), every reference to it (an endpoint, an
owner, a constraint, the authority of an attestation) and the claims whose id is
made from it (presence in a state, distinct-from, supersedes, and a
supersession's scope) are all read as the new id. The ids that are made from a
value are re-derived with the compiler's own builders, which moved to
`graph-claims.ts` for it; nothing decodes a hex id. The `from` side of a fact
still shows the first graph as it was written, with the old claim id in `claim`
when a move changed it.

The list is one simultaneous mapping from first-graph ids to second-graph ids,
applied once. `a` to `b` with `b` to `c` is two renames, not `a` to `c`, and a
swap is valid. Anything that cannot be a rename is refused with a typed result
and no partial document, never thrown:

| Code | Refused |
| --- | --- |
| `YMW101` | `from` is not a subject of the first graph |
| `YMW102` | `to` is not a subject of the second graph |
| `YMW103` | one `from` moved twice (a split) |
| `YMW104` | two `from` moved to one `to` (a merge) |
| `YMW105` | `to` is a first-graph subject that is not moved away: the two would become one |
| `YMW106` | a concept moved to a relationship, or the reverse |
| `YMW107` | `from` and `to` are the same id |

Without `moves`, a renamed subject is removed plus added, with each of its claims.

**A rename can rename more than the subject.** A relationship a pattern mints
gets an id made from its instance's id. Renaming the instance renames the
relationship, and the comparison does not know that: unless the caller lists the
relationship as a move too, it is reported removed plus added. That is the
behaviour, pinned by a test, rather than a guess at what the pattern would do.

## Architecture states

A state is a concept with claims (its kind, name, type and what it follows), so
it compares like any subject. Presence in a state is a claim on the subject whose
id is made from the state's id; a state renamed through `moves` carries those
claims with it. Dropping every `presentIn` from a subject changes what it means
(present in all states) and reads as removed presence claims.

## How the three differ

| | Compares | Needs | Answers |
| --- | --- | --- | --- |
| `ask --compare` | two states in one workspace | one graph | which subjects a state has |
| `ask --changed` | the source of one workspace across a git range | git | which declarations those lines touched |
| `compareWorkspaces` | two compiled graphs | two graphs | which claims differ, and how |

## Consequences

- A library function only, in this decision. A command needs a second store for
  the second workspace (a store is rooted at one directory), an input for the
  moves, and a place in the core contract; none of it is needed to use the
  function, since `export graph` writes the file it reads.
- Comparing across engine versions, listing minted claims apart from authored
  ones, and guessing renames are left out, each for want of something the graph
  does not carry.
