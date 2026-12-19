# An attestation is its subject, its topic and its authority

Status: accepted. Amends 0056 (attestations compile to a claim per topic) and
0171 (a claim id can repeat in a graph the compiler wrote).

An attestation compiled to the claim `<subject>~attestation-<topic>`. Two
authorities who each stood behind one topic of one concept (a project manager and
a sponsor both signing off a risk review) therefore produced two claims with one
id. The compiler accepted it. Everything that matches claims by id, which is
what `compareWorkspaces` (ADR 0171) and an evidence observation targeting a
claim do, saw one sign-off where there were two, and answered differently
depending on the order the claims were written in. A repeated id also broke the
graph's own contract that a claim id names one claim.

Decision: **a sign-off has its own identity: concept, topic and authority.**

- **The id.** `attestationClaimId(subject, topic, authority)`, built in
  `src/graph-claims.ts` and used by the compiler and by `compareWorkspaces`, is
  `<subject>~attestation-<topic>-<hex of the authority>`. The authority is the
  qualified id, the same string the packed value carries; its hex has no hyphen,
  so the last segment is always the authority and the segments before it are the
  topic, which may itself hold hyphens. The owner of the claim is still
  everything before the first `~`. The predicate `yarramate/attestation/<topic>`
  and the packed value are unchanged.
- **One authority stands behind a topic once.** A second entry by the same
  authority on the same topic of one concept is refused with `YM317`, whatever
  its day or recorder, anchored at the repeat's `by` and naming the first. The
  alternative, letting a later day win, would make the answer depend on order and
  make a mistaken second entry silent. Changing the day means changing the entry
  that is there. Only a resolved authority is checked; an unresolved one is
  `YM304`.
- **`missing-attestation` is satisfied by one authority.** The question is
  whether anybody stood behind the topic, not whether everybody did. A second
  authority adds a claim and changes no answer. Stated as the rule.
- **Readers keep one answer per entry.** `stale-attestation` and
  `unconfirmed-attestation` report one finding per entry, and their order is
  topic, then authority, then day, so it does not depend on claim order. The
  governance log's latest review is the latest day, and on one day the authority
  that sorts first (code-unit order), never the last claim written.
- **`compareWorkspaces` identifies an attestation by what it says, always.**
  For every attestation claim on both sides, with or without moves, the key is
  `attestationClaimId(owner, topic, authority)` from the predicate and the
  packed value, with moves applied on the `from` side, before the repeated-id
  check. A graph compiled before this ADR against one compiled after it shows no
  spurious fact, whether or not an unrelated move is passed (deriving only under
  a move would have read the same pair two ways). An old graph in which two
  authorities shared one id is comparable; the same authority twice is still
  `YMW108`; a value that does not parse keeps its own id. The fact's `claim` is
  the derived id, and `from.claim` appears where the graph held another. When
  the older graph is the second one, `claim` is still the derived id and is not
  an id that graph holds. An
  authority renamed with its move costs no fact; a changed day by one authority
  is one changed fact; another authority in place of the first is a removed fact
  and an added one, because it is another identity. This is the stated exception
  to ADR 0171's matching by claim id.
- **`YMW108` stays** for a graph built by hand, and for the same authority twice
  in an old graph; the compiler no longer writes one.

This is a compiler defect fix under the Compatibility clause of
`docs/SEMANTIC-GRAPH.md`: the old output violated the v2 contract that a claim id
names one claim. It changes every attestation claim id, so the changelog says so
under its own heading, with how to tell the new form and what to read again
(an evidence observation that targets an old id now fails with `YM802`; a stored
snapshot or ledger keyed by the old id is stale). Whether this is a minor or a
major release is the owner's call at release.

Not decided here: an operation that changes or removes one attestation entry
(#681). Over operations, `attestations` appends and `remove` clears the list, so
changing one authority's day is a clear and a rewrite of every entry. The
operations schema requires `recordedBy` on every entry, so an entry that was
written by hand without a recorder cannot be written back as it was: it has to
gain one, which changes its packed value.
