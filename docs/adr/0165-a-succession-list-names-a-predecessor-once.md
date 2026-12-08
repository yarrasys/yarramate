# A succession list names a predecessor once

Status: accepted

[ADR 0109](0109-a-succession-can-be-partial.md) let a `supersedes` entry carry
the respect in which it supersedes. It did not say what two entries for the same
predecessor mean, and the compiler accepted them.

## What it cost

A concept could name one predecessor twice: bare and scoped, or scoped twice
with different respects. The document schema's `uniqueItems` only refuses
entries that are identical, so these passed. The compile then succeeded and
emitted two succession claims with the same id, `check` reported no errors, and
a brief read `Succeeds "es-indexer" and "es-indexer"`. ADR 0080 reads the
shape of a succession from how many claims exist, so the duplicate also made a
rename count as two successions.

It was reachable by hand from the day the scoped form shipped. Once operations
could write the scoped form (#606) it became the natural first move of a client
answering `succession-unscoped`: an `update-concept` appends, so sending the
scoped entry for a predecessor already recorded bare left both.

A claim id that occurs twice is not a model anyone meant. A total succession
and a partial one for the same predecessor contradict each other, and nothing
downstream can tell which the author intended.

## Decided

- One concept's `supersedes` list names each predecessor once. A second entry
  that resolves to a predecessor an earlier entry already named is `YM316`,
  anchored at the second entry and naming the line of the first.
- The comparison is by resolved predecessor, so bare beside scoped and scoped
  beside scoped are both refused.
- A partial succession is one entry with its `inRespectOf`. A succession that is
  partial in two respects says so in that one entry's text.
- An entry that does not resolve stays `YM312`, and a concept naming itself
  stays `YM313`. Neither also raises `YM316`: one mistake, one diagnostic.
- The compiler does not deduplicate. A silent merge would have to pick between
  total and partial on the author's behalf.

Merge (several different predecessors in one list) and split (one predecessor
named by several successors) are unchanged.

## Consequences

**This is a new refusal.** A model that named a predecessor twice compiled
before and does not now. No model in this repository, its fixtures, or the two
known consumers did, checked before the change.

**`apply` refuses the same thing at its compile gate**, leaving the file
unchanged. Recording the respect on a bare entry already written therefore
takes two updates in one batch: one that removes the list, one that writes it
again. An update that only adds the scoped entry is refused rather than
accepted with a duplicate.

## Considered and not taken

**Upgrading in place**, so that appending a scoped entry replaces the bare one
for the same predecessor. It reads well for that one case and gives `append` a
second meaning for one field. It would also retract the total succession the
bare entry recorded without a `remove`, and ADR 0062's rule is that a write
never silently shrinks what is there. A refusal keeps that rule whole.
