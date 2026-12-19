import { useEffect, useState } from 'react'
import { successionSubject } from '../graph-claims.js'
import { kindLabelOf, kindOptionText } from '../kind-label.js'
import { relationshipKindOffer } from './relationship-kind-options.js'
import type { CanvasEdge, CanvasNode } from '../graph-projection.js'
import type { VisualRenderedModel } from '../adapters/visual/wire.js'
import type { VisualKindOption } from '../adapters/visual/protocol-contract.js'
import type {
  ConstraintReference,
  IdentifiedReference,
  RelationshipFields,
  YarramateOperation,
} from '../operations.js'
import { operationsKeptForListEdit, type ListEditScope } from './state.js'
import type { ConceptFields, NativeSuccession } from '../operations.js'

/**
 * The editable twin of the read-only inspector: every field `apply-command.ts`
 * knows how to splice, as a dropdown-constrained control, staged through
 * `onStageChange` rather than written straight to the model. Nothing here
 * writes a document — that is the server's job once the reviewer commits.
 */

// Mirrors `SCALAR_CONCEPT_FIELDS`/`LIST_CONCEPT_FIELDS`/etc in
// `src/apply-command.ts` (not exported there, so duplicated here) — the
// splice layer's field partition is what makes a scalar replace and a list
// append, and this form has to stage operations that partition agrees with.
const CONCEPT_SCALAR_FIELDS = ['kind', 'name', 'description', 'status', 'owner'] as const
const CONCEPT_LIST_FIELDS = [
  'aka',
  'constraints',
  'references',
  'presentIn',
  'attestations',
  'distinctFrom',
  'supersedes',
] as const
const RELATIONSHIP_SCALAR_FIELDS = [
  'kind',
  'from',
  'to',
  'name',
  'description',
  'status',
  'mode',
  'content',
] as const
const RELATIONSHIP_LIST_FIELDS = ['references', 'presentIn'] as const

type ConceptScalarField = (typeof CONCEPT_SCALAR_FIELDS)[number]
type ConceptListField = (typeof CONCEPT_LIST_FIELDS)[number]
type RelationshipScalarField = (typeof RELATIONSHIP_SCALAR_FIELDS)[number]
type RelationshipListField = (typeof RELATIONSHIP_LIST_FIELDS)[number]

type ConstraintRow = CanvasNode['constraints'][number]
type AttestationRow = CanvasNode['attestations'][number]

/** The operation-payload shape of one attestation entry (`recordedBy` required, never `null`). */
interface AttestationEntry {
  readonly topic: string
  readonly by: string
  readonly recordedBy: string
  readonly on: string
}

// ---------------------------------------------------------------------------
// Pure operation construction. Every function here answers "what would
// staging this edit mean", never touches a DOM node, and is what
// test/subject-form.test.ts exercises directly.

const deepEqual = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, index) => deepEqual(item, b[index]))
  }
  const aRecord = a as Record<string, unknown>
  const bRecord = b as Record<string, unknown>
  const aKeys = Object.keys(aRecord)
  const bKeys = Object.keys(bRecord)
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every((key) => deepEqual(aRecord[key], bRecord[key]))
}

type ScalarDiff = { readonly kind: 'none' } | { readonly kind: 'remove' } | { readonly kind: 'set'; readonly value: string }

// Never emits a retraction for a field that is already empty/absent (ADR
// 0057's remove is rejected server-side when the field is not set), and
// scalars replace — no two-op dance needed the way lists require.
const diffScalar = (previous: string | null, next: string): ScalarDiff => {
  const before = previous ?? ''
  if (next === before) return { kind: 'none' }
  if (next === '') return { kind: 'remove' }
  return { kind: 'set', value: next }
}

type ListDiff<T> =
  | { readonly kind: 'none' }
  | { readonly kind: 'append'; readonly added: readonly T[] }
  | { readonly kind: 'replace'; readonly next: readonly T[] }

// A pure append — `next` is `previous` with only trailing entries added —
// stays a single op; anything that drops, reorders, or rewrites an existing
// entry needs the retract-then-set pair `apply-command.ts` requires, because
// list fields only ever append within one operation.
const diffList = <T,>(previous: readonly T[], next: readonly T[]): ListDiff<T> => {
  if (deepEqual(previous, next)) return { kind: 'none' }
  const isExtension =
    next.length >= previous.length && previous.every((item, index) => deepEqual(item, next[index]))
  if (isExtension) return { kind: 'append', added: next.slice(previous.length) }
  return { kind: 'replace', next }
}

const conceptScalarOperation = (
  document: string,
  id: string,
  field: ConceptScalarField,
  set: boolean,
  value: string,
): YarramateOperation =>
  set
    ? { op: 'update-concept', document, concept: { id, [field]: value } as ConceptFields }
    : { op: 'update-concept', document, concept: { id }, remove: [field] }

const conceptListOperation = <T,>(
  document: string,
  id: string,
  field: ConceptListField,
  items: readonly T[] | null,
): YarramateOperation =>
  items === null
    ? { op: 'update-concept', document, concept: { id }, remove: [field] }
    : { op: 'update-concept', document, concept: { id, [field]: items } as ConceptFields }

const relationshipScalarOperation = (
  document: string,
  id: string,
  field: RelationshipScalarField,
  set: boolean,
  value: string,
): YarramateOperation =>
  set
    ? { op: 'update-relationship', document, relationship: { id, [field]: value } as RelationshipFields }
    : { op: 'update-relationship', document, relationship: { id }, remove: [field] }

const relationshipListOperation = <T,>(
  document: string,
  id: string,
  field: RelationshipListField,
  items: readonly T[] | null,
): YarramateOperation =>
  items === null
    ? { op: 'update-relationship', document, relationship: { id }, remove: [field] }
    : { op: 'update-relationship', document, relationship: { id, [field]: items } as RelationshipFields }

export const stageConceptScalarChange = (
  document: string,
  id: string,
  field: ConceptScalarField,
  previous: string | null,
  next: string,
): readonly YarramateOperation[] => {
  const diff = diffScalar(previous, next)
  if (diff.kind === 'none') return []
  return diff.kind === 'remove'
    ? [conceptScalarOperation(document, id, field, false, '')]
    : [conceptScalarOperation(document, id, field, true, diff.value)]
}

export const stageRelationshipScalarChange = (
  document: string,
  id: string,
  field: RelationshipScalarField,
  previous: string | null,
  next: string,
): readonly YarramateOperation[] => {
  const diff = diffScalar(previous, next)
  if (diff.kind === 'none') return []
  return diff.kind === 'remove'
    ? [relationshipScalarOperation(document, id, field, false, '')]
    : [relationshipScalarOperation(document, id, field, true, diff.value)]
}

export const stageConceptListChange = <T,>(
  document: string,
  id: string,
  field: ConceptListField,
  previous: readonly T[],
  next: readonly T[],
): readonly YarramateOperation[] => {
  const diff = diffList(previous, next)
  if (diff.kind === 'none') return []
  if (diff.kind === 'append') {
    return diff.added.length === 0 ? [] : [conceptListOperation(document, id, field, diff.added)]
  }
  const ops: YarramateOperation[] = [conceptListOperation<T>(document, id, field, null)]
  if (diff.next.length > 0) ops.push(conceptListOperation(document, id, field, diff.next))
  return ops
}

/**
 * The Supersedes row edits predecessor ids, but a list change is a retraction
 * of the whole field followed by the list written again, so the entries the
 * edit did not touch have to be written with the respect they carry (ADR
 * 0109). A row whose id was retyped names another predecessor and is written
 * bare: the respect was about the old one.
 */
export const stageSuccessionChange = (
  document: string,
  id: string,
  previous: readonly string[],
  respect: Readonly<Record<string, string>> | undefined,
  next: readonly string[],
): readonly YarramateOperation[] => {
  const entry = (predecessor: string): NativeSuccession => {
    const inRespectOf = respect?.[predecessor]
    return inRespectOf === undefined ? predecessor : { subject: predecessor, inRespectOf }
  }
  return stageConceptListChange<NativeSuccession>(document, id, 'supersedes', previous.map(entry), next.map(entry))
}

/**
 * The respect the Supersedes row writes back: what the pending edits say, and
 * for a predecessor they say nothing about, what the committed node says. A
 * predecessor retyped away and back, or removed and named again before one
 * commit, is the same predecessor and keeps what the model recorded for it; one
 * that was never scoped stays bare.
 */
export const carriedRespect = (
  committed: Readonly<Record<string, string>> | undefined,
  pending: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> | undefined =>
  committed === undefined && pending === undefined ? undefined : { ...committed, ...pending }

export const stageRelationshipListChange = <T,>(
  document: string,
  id: string,
  field: RelationshipListField,
  previous: readonly T[],
  next: readonly T[],
): readonly YarramateOperation[] => {
  const diff = diffList(previous, next)
  if (diff.kind === 'none') return []
  if (diff.kind === 'append') {
    return diff.added.length === 0 ? [] : [relationshipListOperation(document, id, field, diff.added)]
  }
  const ops: YarramateOperation[] = [relationshipListOperation<T>(document, id, field, null)]
  if (diff.next.length > 0) ops.push(relationshipListOperation(document, id, field, diff.next))
  return ops
}

// `ConstraintReference.expects` is optional (absent when there is none);
// `CanvasNode.constraints[].expects` is nullable (always present, `null`
// when there is none) — the row editor works in the display shape so it can
// round-trip through `overlayConceptFields`, and only converts to the
// operation shape at the point of staging.
const toConstraintReference = (row: ConstraintRow): ConstraintReference =>
  row.expects === null ? { id: row.id, ref: row.ref } : { id: row.id, ref: row.ref, expects: row.expects }

export const stageConstraintsChange = (
  document: string,
  id: string,
  previous: readonly ConstraintRow[],
  next: readonly ConstraintRow[],
): readonly YarramateOperation[] => {
  const diff = diffList(previous, next)
  if (diff.kind === 'none') return []
  if (diff.kind === 'append') {
    return diff.added.length === 0
      ? []
      : [conceptListOperation(document, id, 'constraints', diff.added.map(toConstraintReference))]
  }
  const ops: YarramateOperation[] = [conceptListOperation<ConstraintReference>(document, id, 'constraints', null)]
  if (diff.next.length > 0) {
    ops.push(conceptListOperation(document, id, 'constraints', diff.next.map(toConstraintReference)))
  }
  return ops
}

// The operations contract requires `recordedBy` (a batch is a machine's
// transcription of someone's judgment, never anonymous); the canvas shows it
// nullable because a hand-written document may omit it. A blank recorder
// here stages a batch the server schema will reject with a diagnostic, the
// same way any other incomplete row would.
const toAttestationEntry = (row: AttestationRow): AttestationEntry => ({
  topic: row.topic,
  by: row.by,
  recordedBy: row.recordedBy ?? '',
  on: row.on,
})

export const stageAttestationsChange = (
  document: string,
  id: string,
  previous: readonly AttestationRow[],
  next: readonly AttestationRow[],
): readonly YarramateOperation[] => {
  const diff = diffList(previous, next)
  if (diff.kind === 'none') return []
  if (diff.kind === 'append') {
    return diff.added.length === 0
      ? []
      : [conceptListOperation(document, id, 'attestations', diff.added.map(toAttestationEntry))]
  }
  const ops: YarramateOperation[] = [
    conceptListOperation<AttestationEntry>(document, id, 'attestations', null),
  ]
  if (diff.next.length > 0) {
    ops.push(conceptListOperation(document, id, 'attestations', diff.next.map(toAttestationEntry)))
  }
  return ops
}

// ---------------------------------------------------------------------------
// A list edit as the form states it (#697, #703). The form and the tests call
// these, so what the form stages is what the tests stage.
//
// The edit is the whole difference between the list as it will stand once the
// operations that STAY staged are applied (the base) and the list on screen:
// the base is the committed field overlaid with every pending operation that
// is not an edit of exactly this field (`operationsKeptForListEdit`, the rule
// the reducer drops by). A pure addition is one append of the new entries, and
// anything else is the retraction plus the whole list, which lands after
// everything kept. So an agent's proposal that also sets the list stays whole
// and is discarded as its own row, and the reviewer's row holds only what the
// reviewer changed.

/** What a form hands the reducer for one list edit. */
export interface ListEdit {
  readonly scope: ListEditScope
  readonly operations: readonly YarramateOperation[]
}

export type ConceptListEditField =
  | 'aka'
  | 'distinctFrom'
  | 'supersedes'
  | 'presentIn'
  | 'references'
  | 'constraints'
  | 'attestations'

type ConceptListValues = { readonly [F in ConceptListEditField]: CanvasNode[F] }

export const conceptListEdit = <F extends ConceptListEditField>(
  node: CanvasNode,
  operations: readonly YarramateOperation[],
  field: F,
  next: ConceptListValues[F],
): ListEdit => {
  const document = node.document
  const id = node.localId
  const scope: ListEditScope = { document, kind: 'concept', id, field }
  const base = overlayConceptFields(node, operationsKeptForListEdit(operations, scope))
  const ops = ((): readonly YarramateOperation[] => {
    switch (field) {
      case 'supersedes': {
        // What was pending says what each predecessor was superseded in respect
        // of, and an entry that stays keeps it.
        const pending = overlayConceptFields(node, operations)
        return stageSuccessionChange(
          document,
          id,
          base.supersedes,
          carriedRespect(base.supersedesRespect, pending.supersedesRespect),
          next as ConceptListValues['supersedes'],
        )
      }
      case 'constraints':
        return stageConstraintsChange(document, id, base.constraints, next as ConceptListValues['constraints'])
      case 'attestations':
        return stageAttestationsChange(document, id, base.attestations, next as ConceptListValues['attestations'])
      default:
        return stageConceptListChange(document, id, field, base[field], next as readonly unknown[])
    }
  })()
  return { scope, operations: ops }
}

export type RelationshipListEditField = 'references' | 'presentIn'

export const relationshipListEdit = <F extends RelationshipListEditField>(
  edge: CanvasEdge,
  operations: readonly YarramateOperation[],
  field: F,
  next: CanvasEdge[F],
): ListEdit => {
  const document = edge.document
  const id = edge.localId
  const scope: ListEditScope = { document, kind: 'relationship', id, field }
  const base = overlayRelationshipFields(edge, operationsKeptForListEdit(operations, scope))
  return {
    scope,
    operations: stageRelationshipListChange(document, id, field, base[field], next as readonly unknown[]),
  }
}

// ---------------------------------------------------------------------------
// The overlay: pending operations folded onto the model's field values, so
// reselecting a subject shows unsaved edits instead of the committed model.
// Replays each matching operation in tray order exactly the way
// `apply-command.ts` replays a batch — scalars set, then lists appended,
// then removals cleared, per operation.

const applyConceptOperation = (
  node: Record<string, unknown>,
  op: Extract<YarramateOperation, { op: 'update-concept' }>,
): Record<string, unknown> => {
  const draft = { ...node }
  const payload = op.concept as unknown as Record<string, unknown>
  for (const field of CONCEPT_SCALAR_FIELDS) {
    if (payload[field] !== undefined) draft[field] = payload[field]
  }
  for (const field of CONCEPT_LIST_FIELDS) {
    const additions = payload[field] as readonly unknown[] | undefined
    if (additions !== undefined && additions.length > 0) {
      // A node lists predecessors by id, and a proposed operation may write
      // one scoped (ADR 0109).
      // A staged constraint has no `expects` when it carries none, and a row
      // on screen has `null` (#704): the form reads `row.expects.provider`
      // for any row that is not `null`.
      const written =
        field === 'supersedes'
          ? (additions as readonly NativeSuccession[]).map(successionSubject)
          : field === 'constraints'
            ? (additions as readonly ConstraintReference[]).map((entry) => ({
                ...entry,
                expects: entry.expects ?? null,
              }))
            : additions
      draft[field] = [...(draft[field] as readonly unknown[]), ...written]
      if (field === 'supersedes') {
        const scoped = (additions as readonly NativeSuccession[]).filter(
          (entry): entry is Extract<NativeSuccession, object> => typeof entry !== 'string',
        )
        if (scoped.length > 0) {
          draft.supersedesRespect = {
            ...(draft.supersedesRespect as Record<string, string> | undefined),
            ...Object.fromEntries(scoped.map((entry) => [entry.subject, entry.inRespectOf])),
          }
        }
      }
    }
  }
  for (const field of op.remove ?? []) {
    draft[field] = (CONCEPT_LIST_FIELDS as readonly string[]).includes(field) ? [] : null
    if (field === 'supersedes') delete draft.supersedesRespect
  }
  return draft
}

export const overlayConceptFields = (node: CanvasNode, operations: readonly YarramateOperation[]): CanvasNode => {
  let draft: Record<string, unknown> = node as unknown as Record<string, unknown>
  for (const op of operations) {
    if (
      op.op !== 'update-concept' ||
      op.document !== node.document ||
      op.concept.id !== node.localId
    ) {
      continue
    }
    draft = applyConceptOperation(draft, op)
  }
  return draft as unknown as CanvasNode
}

const applyRelationshipOperation = (
  edge: Record<string, unknown>,
  op: Extract<YarramateOperation, { op: 'update-relationship' }>,
): Record<string, unknown> => {
  const draft = { ...edge }
  const payload = op.relationship as unknown as Record<string, unknown>
  for (const field of RELATIONSHIP_SCALAR_FIELDS) {
    if (payload[field] !== undefined) draft[field] = payload[field]
  }
  for (const field of RELATIONSHIP_LIST_FIELDS) {
    const additions = payload[field] as readonly unknown[] | undefined
    if (additions !== undefined && additions.length > 0) {
      draft[field] = [...(draft[field] as readonly unknown[]), ...additions]
    }
  }
  for (const field of op.remove ?? []) {
    draft[field] = (RELATIONSHIP_LIST_FIELDS as readonly string[]).includes(field) ? [] : null
  }
  return draft
}

export const overlayRelationshipFields = (
  edge: CanvasEdge,
  operations: readonly YarramateOperation[],
): CanvasEdge => {
  let draft: Record<string, unknown> = edge as unknown as Record<string, unknown>
  for (const op of operations) {
    if (
      op.op !== 'update-relationship' ||
      op.document !== edge.document ||
      op.relationship.id !== edge.localId
    ) {
      continue
    }
    draft = applyRelationshipOperation(draft, op)
  }
  return draft as unknown as CanvasEdge
}

// ---------------------------------------------------------------------------
// Shared controls.


// Chrome's audit wants every form field to carry an id or name (#309); the
// name is derived from the visible label so autofill and the a11y tooling
// see a stable identity without inventing a second vocabulary.
const fieldNameOf = (label: string): string =>
  `subject-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

const SelectRow = ({
  label,
  value,
  options,
  onCommit,
}: {
  readonly label: string
  readonly value: string
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>
  readonly onCommit: (next: string) => void
}) => (
  <label className="subject-form-field">
    <span className="subject-form-label">{label}</span>
    <select
      name={fieldNameOf(label)}
      value={value}
      onChange={(event) => onCommit(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  </label>
)

/**
 * The shape a reference has (#531): the document schema's `reference` -
 * an id, optionally qualified by its document (`finance-it`,
 * `main#finance-it`). Said at input time, so the form does not accept a
 * name the commit will refuse with YM201.
 */
export const REFERENCE_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:#[a-z][a-z0-9]*(?:-[a-z0-9]+)*)?$/
export const REFERENCE_HINT = 'An id, like finance-it or main#finance-it: lowercase letters, digits and single hyphens.'

const TextRow = ({
  label,
  value,
  onCommit,
  shape,
}: {
  readonly label: string
  readonly value: string
  readonly onCommit: (next: string) => void
  /**
   * What the field accepts, when the commit gate is stricter than free text:
   * the hint is shown under the field and the input is marked invalid while
   * the draft does not match. Staging is not withheld - the changeset's own
   * refusal stays the authority - but the reader learns the shape before it.
   */
  readonly shape?: { readonly pattern: RegExp; readonly hint: string }
}) => {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const invalid = shape !== undefined && draft !== '' && !shape.pattern.test(draft)
  const hintId = `${fieldNameOf(label)}-hint`
  return (
    <label className="subject-form-field">
      <span className="subject-form-label">{label}</span>
      <input
        type="text"
        name={fieldNameOf(label)}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => onCommit(draft)}
        {...(shape === undefined ? {} : { 'aria-describedby': hintId, 'aria-invalid': invalid })}
      />
      {shape === undefined ? null : (
        <span id={hintId} className={invalid ? 'subject-form-hint subject-form-hint-invalid' : 'subject-form-hint'}>
          {shape.hint}
        </span>
      )}
    </label>
  )
}

interface RowHelpers<T> {
  readonly set: (next: T) => void
  readonly commit: () => void
  readonly replace: (next: T) => void
}

// A repeatable-row list editor generic over the row shape: text edits stage
// on blur (`set` then `commit`), row-level changes — add, remove, a toggle —
// stage immediately (`replace`). `onCommit` always receives the filtered,
// well-formed rows; blank in-progress rows never reach the caller.
const RepeatableRows = <T,>({
  label,
  values,
  emptyRow,
  isRowFilled,
  renderRow,
  onCommit,
}: {
  readonly label: string
  readonly values: readonly T[]
  readonly emptyRow: T
  readonly isRowFilled: (row: T) => boolean
  readonly renderRow: (row: T, helpers: RowHelpers<T>) => React.ReactNode
  readonly onCommit: (next: readonly T[]) => void
}) => {
  const [rows, setRows] = useState<readonly T[]>(values)
  useEffect(() => setRows(values), [values])

  const commitRows = (next: readonly T[]) => {
    setRows(next)
    onCommit(next.filter(isRowFilled))
  }

  return (
    <div className="subject-form-field subject-form-list">
      <span className="subject-form-label">{label}</span>
      {/* The rows and their add button are one control area, so a list field
          is label-beside-control like every other field rather than the one
          that stacks. Without this wrapper each row would be a grid child and
          land in the label column. */}
      <div className="subject-form-list-body">
      {rows.map((row, index) => (
        <div className="subject-form-row" key={index}>
          {renderRow(row, {
            set: (next) => setRows(rows.map((existing, i) => (i === index ? next : existing))),
            commit: () => commitRows(rows),
            replace: (next) => commitRows(rows.map((existing, i) => (i === index ? next : existing))),
          })}
          <button
            type="button"
            className="subject-form-row-remove"
            onClick={() => commitRows(rows.filter((_, i) => i !== index))}
          >
            Remove
          </button>
        </div>
      ))}
      <button type="button" className="subject-form-row-add" onClick={() => setRows([...rows, emptyRow])}>
        Add {label}
      </button>
      </div>
    </div>
  )
}

const StringRows = ({
  label,
  values,
  onCommit,
}: {
  readonly label: string
  readonly values: readonly string[]
  readonly onCommit: (next: readonly string[]) => void
}) => (
  <RepeatableRows<string>
    label={label}
    values={values}
    emptyRow=""
    isRowFilled={(row) => row.trim() !== ''}
    onCommit={onCommit}
    renderRow={(row, { set, commit }) => (
      <input type="text" value={row} onChange={(event) => set(event.target.value)} onBlur={commit} />
    )}
  />
)

const EMPTY_REFERENCE: IdentifiedReference = { id: '', ref: '' }

const ReferenceRows = ({
  label,
  values,
  onCommit,
}: {
  readonly label: string
  readonly values: readonly IdentifiedReference[]
  readonly onCommit: (next: readonly IdentifiedReference[]) => void
}) => (
  <RepeatableRows<IdentifiedReference>
    label={label}
    values={values}
    emptyRow={EMPTY_REFERENCE}
    isRowFilled={(row) => row.id.trim() !== '' && row.ref.trim() !== ''}
    onCommit={onCommit}
    renderRow={(row, { set, commit }) => (
      <>
        <input
          type="text"
          placeholder="id"
          value={row.id}
          onChange={(event) => set({ ...row, id: event.target.value })}
          onBlur={commit}
        />
        <input
          type="text"
          placeholder="ref"
          value={row.ref}
          onChange={(event) => set({ ...row, ref: event.target.value })}
          onBlur={commit}
        />
      </>
    )}
  />
)

const EMPTY_CONSTRAINT: ConstraintRow = { id: '', ref: '', expects: null }

const ConstraintRows = ({
  label,
  values,
  onCommit,
}: {
  readonly label: string
  readonly values: readonly ConstraintRow[]
  readonly onCommit: (next: readonly ConstraintRow[]) => void
}) => (
  <RepeatableRows<ConstraintRow>
    label={label}
    values={values}
    emptyRow={EMPTY_CONSTRAINT}
    isRowFilled={(row) => row.id.trim() !== '' && row.ref.trim() !== ''}
    onCommit={onCommit}
    renderRow={(row, { set, commit, replace }) => (
      <div className="subject-form-row-body">
        <input
          type="text"
          placeholder="id"
          value={row.id}
          onChange={(event) => set({ ...row, id: event.target.value })}
          onBlur={commit}
        />
        <input
          type="text"
          placeholder="ref"
          value={row.ref}
          onChange={(event) => set({ ...row, ref: event.target.value })}
          onBlur={commit}
        />
        <label className="subject-form-toggle">
          <input
            type="checkbox"
            checked={row.expects !== null}
            onChange={(event) =>
              replace({
                ...row,
                expects: event.target.checked ? { provider: '', key: '', value: '' } : null,
              })
            }
          />
          Expects
        </label>
        {row.expects === null ? null : (
          <div className="subject-form-row-body">
            <input
              type="text"
              placeholder="provider"
              value={row.expects.provider}
              onChange={(event) =>
                row.expects !== null && set({ ...row, expects: { ...row.expects, provider: event.target.value } })
              }
              onBlur={commit}
            />
            <input
              type="text"
              placeholder="key"
              value={row.expects.key}
              onChange={(event) =>
                row.expects !== null && set({ ...row, expects: { ...row.expects, key: event.target.value } })
              }
              onBlur={commit}
            />
            <input
              type="text"
              placeholder="value"
              value={row.expects.value}
              onChange={(event) =>
                row.expects !== null && set({ ...row, expects: { ...row.expects, value: event.target.value } })
              }
              onBlur={commit}
            />
          </div>
        )}
      </div>
    )}
  />
)

const EMPTY_ATTESTATION: AttestationRow = { topic: '', by: '', on: '', recordedBy: null }

const AttestationRows = ({
  label,
  values,
  onCommit,
}: {
  readonly label: string
  readonly values: readonly AttestationRow[]
  readonly onCommit: (next: readonly AttestationRow[]) => void
}) => (
  <RepeatableRows<AttestationRow>
    label={label}
    values={values}
    emptyRow={EMPTY_ATTESTATION}
    isRowFilled={(row) => row.topic.trim() !== '' && row.by.trim() !== '' && row.on.trim() !== ''}
    onCommit={onCommit}
    renderRow={(row, { set, commit }) => (
      <div className="subject-form-row-body">
        <input
          type="text"
          placeholder="topic"
          value={row.topic}
          onChange={(event) => set({ ...row, topic: event.target.value })}
          onBlur={commit}
        />
        <input
          type="text"
          placeholder="by"
          value={row.by}
          onChange={(event) => set({ ...row, by: event.target.value })}
          onBlur={commit}
        />
        <input
          type="text"
          placeholder="on"
          value={row.on}
          onChange={(event) => set({ ...row, on: event.target.value })}
          onBlur={commit}
        />
        <input
          type="text"
          placeholder="recorded by"
          value={row.recordedBy ?? ''}
          onChange={(event) => set({ ...row, recordedBy: event.target.value })}
          onBlur={commit}
        />
      </div>
    )}
  />
)

// ---------------------------------------------------------------------------
// Forms.

const UNSET_OPTION = { value: '', label: '— unset —' } as const

const STATUS_OPTIONS = [
  UNSET_OPTION,
  { value: 'planned', label: 'planned' },
  { value: 'current', label: 'current' },
  { value: 'retired', label: 'retired' },
]

const MODE_OPTIONS = [
  UNSET_OPTION,
  { value: 'read', label: 'read' },
  { value: 'write', label: 'write' },
  { value: 'read-write', label: 'read-write' },
  { value: 'unspecified', label: 'unspecified' },
]

const kindLabelFor = (kind: string, options: readonly VisualKindOption[]): string =>
  options.find((option) => option.id === kind)?.label ?? kindLabelOf(kind)

// What a READER sees, which is not what the select CARRIES. `kindLabelFor`
// above resolves the value a staged operation writes and must stay the bare
// label; this one resolves the text beside it.
const kindTextFor = (kind: string, options: readonly VisualKindOption[]): string => {
  const option = options.find((candidate) => candidate.id === kind)
  return option === undefined ? kindLabelOf(kind) : kindOptionText(option)
}

export interface ConceptFormProps {
  readonly node: CanvasNode
  readonly model: VisualRenderedModel
  readonly operations: readonly YarramateOperation[]
  readonly onStageChange: (operation: YarramateOperation) => void
  /** A list edit, stated whole against the committed list (#697, #698). */
  readonly onStageList: (scope: ListEditScope, operations: readonly YarramateOperation[]) => void
}

/**
 * The letters a subject carries and holds (#557, ADR 0159), read from the
 * model's edges whether or not the canvas draws them: who is responsible for,
 * consulted on and informed of THIS subject, and, for a person, what they are
 * responsible for, consulted on and informed of. Accountable is the Owner row
 * above. The three labels are the same on both sides, short enough for the
 * label column; the person's side carries the preposition in the value,
 * "for Portal, API". Empty rows render nothing.
 */
const LETTER_LABELS = {
  R: ['Responsible', 'for'],
  C: ['Consulted', 'on'],
  I: ['Informed', 'of'],
} as const

export const responsibilityFacts = (
  node: CanvasNode,
  model: VisualRenderedModel,
): readonly { readonly key: string; readonly label: string; readonly value: string }[] => {
  const names = new Map(model.graph.nodes.map((other) => [other.id, other.name]))
  const carried: Record<'R' | 'C' | 'I', string[]> = { R: [], C: [], I: [] }
  const held: Record<'R' | 'C' | 'I', string[]> = { R: [], C: [], I: [] }
  for (const edge of model.graph.edges) {
    const letter = edge.responsibility ?? null
    if (letter === null) continue
    if (edge.to === node.id) carried[letter].push(names.get(edge.from) ?? edge.from)
    if (edge.from === node.id) held[letter].push(names.get(edge.to) ?? edge.to)
  }
  return (['R', 'C', 'I'] as const).flatMap((letter) => [
    { key: `${letter}-carried`, label: LETTER_LABELS[letter][0], value: carried[letter].join(', ') },
    {
      key: `${letter}-held`,
      label: LETTER_LABELS[letter][0],
      value: held[letter].length === 0 ? '' : `${LETTER_LABELS[letter][1]} ${held[letter].join(', ')}`,
    },
  ])
}

export const ConceptForm = ({ node, model, operations, onStageChange, onStageList }: ConceptFormProps) => {
  const effective = overlayConceptFields(node, operations)
  const document = node.document
  // An operation addresses the subject the way its file authored it: `apply`
  // locates `id` inside `document` and never sees the qualified identity the
  // compile derived - which is the one the canvas and the inspector show.
  const id = node.localId
  const stage = (ops: readonly YarramateOperation[]) => ops.forEach(onStageChange)
  // A list is edited by `conceptListEdit` (#697, #703): the whole difference
  // from the list as it stands with the operations that stay staged applied,
  // one action, replacing whatever was staged for the field.
  const stageList = <F extends ConceptListEditField>(field: F, next: ConceptListValues[F]) => {
    const edit = conceptListEdit(node, operations, field, next)
    onStageList(edit.scope, edit.operations)
  }
  const kindOptions = model.vocabulary.conceptKinds.map((option) => ({ value: option.label, label: kindOptionText(option) }))
  const currentKind = kindLabelFor(effective.kind, model.vocabulary.conceptKinds)

  return (
    <div className="subject-form">
      <div className="subject-form-field">
        <span className="subject-form-label">Identity</span>
        <code>{node.id}</code>
      </div>
      <SelectRow
        label="Kind"
        value={currentKind}
        options={kindOptions}
        onCommit={(next) => stage(stageConceptScalarChange(document, id, 'kind', currentKind, next))}
      />
      <TextRow
        label="Name"
        value={effective.name}
        onCommit={(next) => stage(stageConceptScalarChange(document, id, 'name', effective.name, next))}
      />
      <TextRow
        label="Description"
        value={effective.description ?? ''}
        onCommit={(next) => stage(stageConceptScalarChange(document, id, 'description', effective.description, next))}
      />
      <SelectRow
        label="Status"
        value={effective.status ?? ''}
        options={STATUS_OPTIONS}
        onCommit={(next) => stage(stageConceptScalarChange(document, id, 'status', effective.status, next))}
      />
      <TextRow
        label="Owner"
        value={effective.owner ?? ''}
        shape={{ pattern: REFERENCE_PATTERN, hint: REFERENCE_HINT }}
        onCommit={(next) => stage(stageConceptScalarChange(document, id, 'owner', effective.owner, next))}
      />
      {responsibilityFacts(node, model).map((row) => (
        <FactRow key={row.key} label={row.label} value={row.value} />
      ))}
      <StringRows
        label="Aka"
        values={effective.aka}
        onCommit={(next) => stageList('aka', next)}
      />
      <StringRows
        label="Distinct from"
        values={effective.distinctFrom}
        onCommit={(next) => stageList('distinctFrom', next)}
      />
      <StringRows
        label="Supersedes"
        values={effective.supersedes}
        onCommit={(next) => stageList('supersedes', next)}
      />
      <StringRows
        label="Present in"
        values={effective.presentIn}
        onCommit={(next) => stageList('presentIn', next)}
      />
      <ReferenceRows
        label="References"
        values={effective.references}
        onCommit={(next) => stageList('references', next)}
      />
      <ConstraintRows
        label="Constraints"
        values={effective.constraints}
        onCommit={(next) => stageList('constraints', next)}
      />
      <AttestationRows
        label="Attestations"
        values={effective.attestations}
        onCommit={(next) => stageList('attestations', next)}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// The read-only twins (#298, ADR 0117). The same fields the forms edit, said
// as values: a read-only mount renders these instead of the forms, so the
// facts still read where nothing may be staged. Fields the model does not
// declare are skipped rather than shown empty - a viewer reads what is there,
// and a wall of blank labels says less than their absence.

const FactRow = ({
  label,
  value,
}: {
  readonly label: string
  readonly value: string
}) =>
  value === '' ? null : (
    <div className="subject-form-field">
      <span className="subject-form-label">{label}</span>
      <span className="subject-fact-value">{value}</span>
    </div>
  )

export const ConceptFacts = ({
  node,
  model,
}: {
  readonly node: CanvasNode
  readonly model: VisualRenderedModel
}) => (
  <div className="subject-form subject-facts">
    <div className="subject-form-field">
      <span className="subject-form-label">Identity</span>
      <code>{node.id}</code>
    </div>
    <FactRow label="Kind" value={kindTextFor(node.kind, model.vocabulary.conceptKinds)} />
    <FactRow label="Name" value={node.name} />
    <FactRow label="Status" value={node.status ?? ''} />
    <FactRow label="Owner" value={node.owner ?? ''} />
    {responsibilityFacts(node, model).map((row) => (
      <FactRow key={row.key} label={row.label} value={row.value} />
    ))}
    <FactRow label="Aka" value={node.aka.join(', ')} />
    <FactRow label="Distinct from" value={node.distinctFrom.join(', ')} />
    <FactRow label="Supersedes" value={node.supersedes.join(', ')} />
    <FactRow label="Present in" value={node.presentIn.join(', ')} />
    <FactRow
      label="References"
      value={node.references.map((row) => `${row.id}: ${row.ref}`).join('; ')}
    />
    <FactRow
      label="Constraints"
      value={node.constraints.map((row) => `${row.id}: ${row.ref}`).join('; ')}
    />
    <FactRow
      label="Attestations"
      value={node.attestations
        .map((row) => `${row.topic} by ${row.by} on ${row.on}`)
        .join('; ')}
    />
  </div>
)

export const RelationshipFacts = ({
  edge,
  model,
}: {
  readonly edge: CanvasEdge
  readonly model: VisualRenderedModel
}) => {
  // Endpoints are node ids; the reviewer reads titles, the same answer the
  // editable form's endpoint selects give.
  const titleOf = (ref: string): string =>
    model.graph.nodes.find((candidate) => candidate.id === ref)?.name ?? ref
  return (
    <div className="subject-form subject-facts">
      <div className="subject-form-field">
        <span className="subject-form-label">Identity</span>
        <code>{edge.id}</code>
      </div>
      <FactRow label="Kind" value={kindTextFor(edge.kind, model.vocabulary.relationshipKinds)} />
      <FactRow label="From" value={titleOf(edge.from)} />
      <FactRow label="To" value={titleOf(edge.to)} />
      <FactRow label="Name" value={edge.name ?? ''} />
      <FactRow label="Mode" value={edge.mode ?? ''} />
      <FactRow label="Content" value={edge.content ?? ''} />
      <FactRow label="Status" value={edge.status ?? ''} />
      <FactRow
        label="References"
        value={edge.references.map((row) => `${row.id}: ${row.ref}`).join('; ')}
      />
      <FactRow label="Present in" value={edge.presentIn.join(', ')} />
    </div>
  )
}

export interface RelationshipFormProps {
  readonly edge: CanvasEdge
  readonly model: VisualRenderedModel
  readonly operations: readonly YarramateOperation[]
  readonly onStageChange: (operation: YarramateOperation) => void
  /** A list edit, stated whole against the committed list (#697, #698). */
  readonly onStageList: (scope: ListEditScope, operations: readonly YarramateOperation[]) => void
}

export const RelationshipForm = ({ edge, model, operations, onStageChange, onStageList }: RelationshipFormProps) => {
  const effective = overlayRelationshipFields(edge, operations)
  const document = edge.document
  const id = edge.localId
  const stage = (ops: readonly YarramateOperation[]) => ops.forEach(onStageChange)
  // The same list edit as the concept form's (#703).
  const stageList = <F extends RelationshipListEditField>(field: F, next: CanvasEdge[F]) => {
    const edit = relationshipListEdit(edge, operations, field, next)
    onStageList(edit.scope, edit.operations)
  }
  const currentKind = kindLabelFor(effective.kind, model.vocabulary.relationshipKinds)
  // The same guarantee `connectableKinds` gives the connection tool, given to
  // the edge that already exists: this select offered the whole vocabulary, so
  // re-typing `applicationComponent --composition--> businessActor` was one
  // click away and `YM404` only arrived at commit. Endpoints come from
  // `effective`, not from the edge, so a staged `from` change moves the row of
  // the table this is asked against.
  const kindOptions = relationshipKindOffer(
    model.graph,
    { from: effective.from, to: effective.to },
    model.vocabulary.relationshipKinds,
    currentKind,
  ).options.map((option) => ({
    value: option.label,
    label: kindOptionText(option),
  }))
  // Endpoints are refs, not addresses: `qualifyReference` leaves an already
  // qualified ref alone, so writing the canvas id keeps a cross-document
  // endpoint unambiguous instead of guessing which document to read it in.
  const nodeOptions = model.graph.nodes.map((candidate) => ({ value: candidate.id, label: candidate.name }))

  return (
    <div className="subject-form">
      <div className="subject-form-field">
        <span className="subject-form-label">Identity</span>
        <code>{edge.id}</code>
      </div>
      <SelectRow
        label="Kind"
        value={currentKind}
        options={kindOptions}
        onCommit={(next) => stage(stageRelationshipScalarChange(document, id, 'kind', currentKind, next))}
      />
      <SelectRow
        label="From"
        value={effective.from}
        options={nodeOptions}
        onCommit={(next) => stage(stageRelationshipScalarChange(document, id, 'from', effective.from, next))}
      />
      <SelectRow
        label="To"
        value={effective.to}
        options={nodeOptions}
        onCommit={(next) => stage(stageRelationshipScalarChange(document, id, 'to', effective.to, next))}
      />
      <TextRow
        label="Name"
        value={effective.name ?? ''}
        onCommit={(next) => stage(stageRelationshipScalarChange(document, id, 'name', effective.name, next))}
      />
      <TextRow
        label="Description"
        value={effective.description ?? ''}
        onCommit={(next) =>
          stage(stageRelationshipScalarChange(document, id, 'description', effective.description, next))
        }
      />
      <SelectRow
        label="Mode"
        value={effective.mode ?? ''}
        options={MODE_OPTIONS}
        onCommit={(next) => stage(stageRelationshipScalarChange(document, id, 'mode', effective.mode, next))}
      />
      <TextRow
        label="Content"
        value={effective.content ?? ''}
        onCommit={(next) => stage(stageRelationshipScalarChange(document, id, 'content', effective.content, next))}
      />
      <SelectRow
        label="Status"
        value={effective.status ?? ''}
        options={STATUS_OPTIONS}
        onCommit={(next) => stage(stageRelationshipScalarChange(document, id, 'status', effective.status, next))}
      />
      <ReferenceRows
        label="References"
        values={effective.references}
        onCommit={(next) => stageList('references', next)}
      />
      <StringRows
        label="Present in"
        values={effective.presentIn}
        onCommit={(next) => stageList('presentIn', next)}
      />
    </div>
  )
}
