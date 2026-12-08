import type React from 'react'
import { useState } from 'react'
import type { CanvasGraph } from '../graph-projection.js'
import type { YarramateOperation } from '../operations.js'
import {
  documentChoice,
  draftConcept,
  proposeConceptId,
} from '../concept-drafting.js'
import type { VisualKindOption } from '../adapters/visual/protocol-contract.js'
import { kindOptionText } from '../kind-label.js'

/**
 * Making a subject, the counterpart to the connection tool.
 *
 * The kinds come from the workspace's own profile, sent with every model
 * frame, so nothing here decides what a workspace may contain. The id is
 * derived from the name rather than asked for: an id is a stable address a
 * human reads in a diff, and a reviewer thinking about a name writes worse ids
 * than a transliteration of the name does. It is shown before landing, because
 * a derived address the author never saw is one nobody agreed to.
 */
export const SubjectDraftPanel = ({
  graph,
  kinds,
  documents,
  selectedDocument,
  defaultDocument,
  initialKind,
  reservedIds,
  onStage,
  onCancel,
}: {
  readonly graph: CanvasGraph
  readonly kinds: readonly VisualKindOption[]
  readonly documents: readonly string[]
  /** The selected subject's document: near what the reviewer is looking at. */
  readonly selectedDocument?: string
  /** The one the host named, where it named one. */
  readonly defaultDocument?: string
  /** A kind the reviewer picked up on the way in - dragged from the palette
   * or clicked there (#295). Their own choice arriving with the gesture, not
   * a default this form chose for them, so the no-default rule below stands. */
  readonly initialKind?: string
  /**
   * Ids the pending changeset already claims. The graph only knows what has
   * landed, so without these a second subject slugging to the same id
   * proposed it again and replace-by-target staging swallowed the first
   * silently (#315). Required rather than defaulted: a caller has to say
   * what is staged, even when the answer is nothing.
   */
  readonly reservedIds: readonly string[]
  readonly onStage: (operation: YarramateOperation) => void
  readonly onCancel: () => void
}): React.ReactElement => {
  const [name, setName] = useState('')
  // No default. The first kind alphabetically is `andJunction`, a plumbing
  // construct nobody means to create, and a form that quietly picks one is a
  // form that makes that subject by accident.
  const [kind, setKind] = useState(initialKind ?? '')
  const choose = (forKind: string, current: string) =>
    documentChoice({
      documents,
      kinds,
      kind: forKind,
      current,
      selected: selectedDocument,
      hostDefault: defaultDocument,
    })
  // The document the form opened on, then whatever the reviewer picked or a
  // change of kind moved it to. It decides while it can hold the kind, so
  // selecting another subject mid-form does not move the draft. When it cannot,
  // `choose` falls to the selected subject's document as it stands now.
  const [picked, setDocument] = useState(
    () => choose(initialKind ?? '', '').document,
  )
  const { offered, document } = choose(kind, picked)
  const unauthorable = kind !== '' && offered.length === 0

  const proposed =
    name.trim() === '' ? null : proposeConceptId(graph, name, reservedIds)
  const operation =
    proposed === null
      ? null
      : draftConcept(
          graph,
          { name, kind, document },
          kinds.map((option) => option.label),
          reservedIds,
        )

  return (
    <section className="subject-draft-panel" aria-label="Add a subject">
      {/* Explicit for/id on top of the wrapping label: the wrap alone is an
          implicit association some queries and assistive tech do not resolve
          (#296). The ids are safe as constants because the app mounts at most
          one of this panel, like `save-view-title` and `prompt-dialog-value`. */}
      <label className="subject-draft-field" htmlFor="subject-draft-name">
        <span>Name</span>
        <input
          id="subject-draft-name"
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>

      <label className="subject-draft-field" htmlFor="subject-draft-kind">
        <span>Kind</span>
        <select
          id="subject-draft-kind"
          value={kind}
          onChange={(event) => {
            // What the form is showing is what a kind it still fits keeps.
            setDocument(document)
            setKind(event.target.value)
          }}
        >
          <option value="">Choose a kind</option>
          {kinds.map((option) => (
            // The label, not the id: a document names a kind the short way and
            // `apply` refuses the full identity as an unknown kind (`YM401`).
            // `subject-form.tsx` has always done this; this form did not.
            <option key={option.id} value={option.label}>
              {kindOptionText(option)}
            </option>
          ))}
        </select>
      </label>

      <label className="subject-draft-field" htmlFor="subject-draft-document">
        <span>Document</span>
        <select
          id="subject-draft-document"
          value={document}
          onChange={(event) => setDocument(event.target.value)}
        >
          {offered.map((path) => (
            <option key={path} value={path}>
              {path}
            </option>
          ))}
        </select>
      </label>

      <p className="subject-draft-id">
        {kind === '' ? (
          'Choose a kind.'
        ) : unauthorable ? (
          'No document in this workspace can hold this kind.'
        ) : name.trim() === '' ? (
          'Give it a name.'
        ) : proposed === null ? (
          // The two names this cannot serve: nothing an id may be made of, and
          // one that would start with a digit.
          'That name makes no id. An id starts with a letter and is made of letters, digits and hyphens.'
        ) : (
          <>
            Id: <code>{proposed}</code>
          </>
        )}
      </p>

      <button
        type="button"
        disabled={operation === null}
        onClick={() => {
          if (operation === null) return
          onStage(operation)
          onCancel()
        }}
      >
        Add
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
    </section>
  )
}
