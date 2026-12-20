# A linkage condition may name the near end

Status: accepted

[ADR 0138](0138-a-vocabulary-is-closed-by-its-scheme-not-its-count.md) added
`no-linkage-exists`, the workspace-scope negative of `exists-linkage`. Both name
the relationship kinds, a direction and the kinds of the FAR end of the link
(`counterpartKinds`). Neither names the near end: the evaluator tries every
concept as the near end and never looks at its kind.

## What it cost

A wave gate takes workspace-scope conditions only (`YM917`), so `has-linkage`
and `missing-linkage`, where the question's own `subjects.kinds` narrows the
near end, are not available to it. No condition a stage could use could name
both ends of one link.

Two conditions are met by two different links. Measured on 1.49.0, a stage
gated on "something is served by a technology service" and "something serves an
application component" opened on a model in which a technology service served
only a business actor and an unrelated application service served the
component. No technology service served any application, and the questions the
stage exists to ask arrived before the model held the fact that justified them.
It reads as a stage that is merely early, which is why nothing reported it.

## Decided

- `exists-linkage` and `no-linkage-exists` take an optional `subjectKinds`: the
  kinds the near end of the link may be.
- It is matched exactly as `counterpartKinds` is, `kindMatching` and profile
  lineage included.
- **Absent means any kind**, which is what both conditions have always meant.
  No catalogue changes meaning, and `INTERROGATION_SEMANTICS_VERSION` does not
  move: it moves when an existing question's answer can change for an unchanged
  model, and nothing that does not use the field can.
- With `direction: either` the pair is tried both ways round, and `subjectKinds`
  names the near end of whichever way is tried. `subjectKinds: [A]` with
  `counterpartKinds: [B]` finds a link between an A and a B, whichever way it
  points.
- `has-linkage` and `missing-linkage` do not take it. Their near end is the
  question's own subject, which `subjects.kinds` already narrows, and a second
  way to say it would let the two sets fail to meet so that the question never
  fires, the failure `YM914` and the gate-scope check exist to refuse. The
  closed question-catalogue schema refuses the field there.
- The field gets the load-time checks `counterpartKinds` has: a kind of a loaded
  profile that does not exist is `YM914`, and a kind of a profile that is not
  selected makes the question dormant.
- The interrogation report and the design step echo a condition verbatim, so
  both schemas accept the field on the same two conditions. A catalogue that
  uses it is refused by versions before this one, and so is a copy of either
  schema older than this one.

## Not decided

- Whether the ArchiMate relationship table should judge `exists-linkage` the way
  `YM916` judges `missing-linkage`, now that the near end can be named: a stage
  whose pair no model could author can never open. It is a separate change with
  its own false-positive risk (extension kinds, dormant profiles).
- A condition that names a pair directly (`from`, `to`) and drops `direction`.
  `subjectKinds` is the smaller addition, and does not foreclose it.
