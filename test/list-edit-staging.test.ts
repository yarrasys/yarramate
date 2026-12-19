import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, describe, expect, it } from 'vitest'
import { applyOperations } from '../src/apply-command.js'
import { compileWorkspaceWithProfileContext } from '../src/compiler.js'
import { projectGraphForCanvas } from '../src/graph-projection.js'
import type { CanvasEdge, CanvasNode } from '../src/graph-projection.js'
import type { YarramateOperation } from '../src/operations.js'
import { loadWorkspaceManifest } from '../src/workspace.js'
import {
  ConceptForm,
  carriedRespect,
  conceptListEdit,
  type ConceptListEditField,
  overlayConceptFields,
  overlayRelationshipFields,
  relationshipListEdit,
  stageAttestationsChange,
  stageConceptListChange,
  stageConceptScalarChange,
  stageConstraintsChange,
  stageRelationshipListChange,
  stageSuccessionChange,
} from '../src/visual-app/subject-form.js'
import {
  initialVisualAppState,
  operationGroups,
  visualAppReducer,
  type ListEditScope,
  type VisualAppAction,
  type VisualAppState,
} from '../src/visual-app/state.js'
import { changesetRows, changesetRowLabel } from '../src/visual-app/changeset-tray.js'
import { stagedCountOf } from '../src/visual-app/workspace-state.js'

/**
 * A list edit is one unit (#697, #698): stated whole against what the model
 * holds, replacing what was staged for the field, one undo step, one tray row.
 * Every test drives the real stagers and the real reducer, and the batches that
 * result are applied to a real document and read back.
 */

const PATH = 'architecture/main.yaml'
const SOURCE = `format: yarramate/v1
id: main
profile: yarramate/core@0.1
concepts:
  - id: legacy-a
    kind: applicationComponent
    name: Legacy A
  - id: legacy-b
    kind: applicationComponent
    name: Legacy B
  - id: legacy-c
    kind: applicationComponent
    name: Legacy C
  - id: legacy-d
    kind: applicationComponent
    name: Legacy D
  - id: next
    kind: applicationComponent
    name: Next
    description: Old description
    aka:
      - Neo
      - Nova
      - Newt
    references:
      - id: r1
        ref: legacy-a
      - id: r2
        ref: legacy-b
      - id: r3
        ref: legacy-c
    supersedes:
      - legacy-a
      - subject: legacy-b
        inRespectOf: billing
      - subject: legacy-c
        inRespectOf: reporting
relationships:
  - id: next-serves-legacy-a
    kind: serving
    from: next
    to: legacy-a
    references:
      - id: x1
        ref: legacy-a
      - id: x2
        ref: legacy-b
      - id: x3
        ref: legacy-c
`

const project = (source: string) => {
  const result = compileWorkspaceWithProfileContext([{ path: PATH, source }])
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  return projectGraphForCanvas(result.graph, result.profileContext)
}
const nodeOf = (source: string): CanvasNode => {
  const found = project(source).nodes.find((candidate) => candidate.localId === 'next')
  if (found === undefined) throw new Error('no node')
  return found
}
const edgeOf = (source: string): CanvasEdge => {
  const found = project(source).edges.find((candidate) => candidate.localId === 'next-serves-legacy-a')
  if (found === undefined) throw new Error('no edge')
  return found
}

const directory = mkdtempSync(join(tmpdir(), 'yarramate-list-edit-'))
mkdirSync(join(directory, 'architecture'))
writeFileSync(join(directory, PATH), SOURCE, 'utf8')
afterAll(() => rmSync(directory, { recursive: true, force: true }))
const workspace = loadWorkspaceManifest(
  {
    path: 'workspace.yaml',
    source:
      'format: yarramate/workspace/v1\nid: lists\ndocuments:\n  - architecture/main.yaml\nprofiles: []\nprojections: []\nadapterMappings: []\nevidence: []\n',
  },
  directory,
)
if (!workspace.ok) throw new Error(JSON.stringify(workspace.diagnostics))

/** The file a batch leaves, or the diagnostics that refused it. */
const applied = (operations: readonly YarramateOperation[]) =>
  applyOperations({
    workspace: workspace.workspace,
    sources: [{ path: PATH, source: SOURCE }],
    operations: {
      path: 'operations.yaml',
      source: `format: yarramate/operations/v1\noperations: ${JSON.stringify(operations)}\n`,
    },
    manifestDirectory: '',
  })
const written = (operations: readonly YarramateOperation[]): string => {
  // A batch with nothing in it is not a batch: the file is what it was.
  if (operations.length === 0) return SOURCE
  const outcome = applied(operations)
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.diagnostics))
  return outcome.sources[0]!.source
}

/** What the inspector does, against the real reducer. */
class Inspector {
  state: VisualAppState = initialVisualAppState
  readonly node = nodeOf(SOURCE)
  readonly edge = edgeOf(SOURCE)
  dispatch(action: VisualAppAction): void {
    this.state = visualAppReducer(this.state, action)
  }
  get operations(): readonly YarramateOperation[] {
    return this.state.pendingChangeset.operations
  }
  get overlaid(): CanvasNode {
    return overlayConceptFields(this.node, this.operations)
  }
  private scope(kind: 'concept' | 'relationship', id: string, field: string): ListEditScope {
    return { document: PATH, kind, id, field }
  }
  /** The list edit the concept form would stage, through the form's own function. */
  list(field: 'aka' | 'supersedes' | 'references', next: readonly string[]): void {
    const edit =
      field === 'references'
        ? conceptListEdit(this.node, this.operations, 'references', next.map((ref, index) => ({ id: `r${index + 1}`, ref })))
        : conceptListEdit(this.node, this.operations, field, next as never)
    this.dispatch({ type: 'changeset.listStaged', scope: edit.scope, operations: edit.operations })
  }
  edgeReferences(next: readonly string[]): void {
    const edit = relationshipListEdit(
      this.edge,
      this.operations,
      'references',
      next.map((ref, index) => ({ id: `x${index + 1}`, ref })) as never,
    )
    this.dispatch({ type: 'changeset.listStaged', scope: edit.scope, operations: edit.operations })
  }
  clearDescription(): void {
    for (const operation of stageConceptScalarChange(PATH, 'next', 'description', this.overlaid.description, '')) {
      this.dispatch({ type: 'changeset.staged', operation })
    }
  }
  undo(): void {
    this.dispatch({ type: 'changeset.undone' })
  }
  redo(): void {
    this.dispatch({ type: 'changeset.redone' })
  }
  discard(row: number): void {
    this.dispatch({ type: 'changeset.discarded', index: row })
  }
  get file(): CanvasNode {
    return nodeOf(written(this.operations))
  }
  get edgeFile(): CanvasEdge {
    return edgeOf(written(this.operations))
  }
}

const ids = (node: CanvasNode) => node.supersedes
const BILLING = { 'legacy-b': 'billing', 'legacy-c': 'reporting' }

describe('#697: two edits before one commit keep everything they should', () => {
  it('Supersedes: remove legacy-a, then add legacy-d keeps b and c with their respect', () => {
    const s = new Inspector()
    s.list('supersedes', ['legacy-b', 'legacy-c'])
    s.list('supersedes', ['legacy-b', 'legacy-c', 'legacy-d'])
    expect(ids(s.file)).toEqual(['legacy-b', 'legacy-c', 'legacy-d'])
    expect(s.file.supersedesRespect).toEqual(BILLING)
  })

  it('Aka: remove Nova, then add Nix', () => {
    const s = new Inspector()
    s.list('aka', ['Neo', 'Newt'])
    s.list('aka', ['Neo', 'Newt', 'Nix'])
    expect(s.file.aka).toEqual(['Neo', 'Newt', 'Nix'])
  })

  it('Supersedes: add legacy-d, then remove legacy-a (the control that always worked)', () => {
    const s = new Inspector()
    s.list('supersedes', ['legacy-a', 'legacy-b', 'legacy-c', 'legacy-d'])
    s.list('supersedes', ['legacy-b', 'legacy-c', 'legacy-d'])
    expect(ids(s.file)).toEqual(['legacy-b', 'legacy-c', 'legacy-d'])
    expect(s.file.supersedesRespect).toEqual(BILLING)
  })

  it('a removal in Supersedes and then one in Aka both land, with no entry named twice', () => {
    const s = new Inspector()
    s.list('supersedes', ['legacy-b', 'legacy-c'])
    s.list('aka', ['Neo', 'Newt'])
    expect(applied(s.operations).ok).toBe(true)
    expect(ids(s.file)).toEqual(['legacy-b', 'legacy-c'])
    expect(s.file.supersedesRespect).toEqual(BILLING)
    expect(s.file.aka).toEqual(['Neo', 'Newt'])
  })

  it('clearing the Description and then removing an Aka row keeps the Description gone', () => {
    const s = new Inspector()
    s.clearDescription()
    s.list('aka', ['Neo', 'Newt'])
    expect(s.file.description).toBeNull()
    expect(s.file.aka).toEqual(['Neo', 'Newt'])
  })

  it('clearing the Description alone (the control)', () => {
    const s = new Inspector()
    s.clearDescription()
    expect(s.file.description).toBeNull()
    expect(s.file.aka).toEqual(['Neo', 'Newt', 'Nova'])
  })

  it('a relationship list: remove a reference, then add one', () => {
    const s = new Inspector()
    s.edgeReferences(['legacy-a', 'legacy-c'])
    s.edgeReferences(['legacy-a', 'legacy-c', 'legacy-d'])
    expect(s.edgeFile.references.map((reference) => reference.ref)).toEqual(['legacy-a', 'legacy-c', 'legacy-d'])
  })

  it('a concept list: remove a reference, then add one', () => {
    const s = new Inspector()
    s.list('references', ['legacy-a', 'legacy-c'])
    s.list('references', ['legacy-a', 'legacy-c', 'legacy-d'])
    expect(s.file.references.map((reference) => reference.ref)).toEqual(['legacy-a', 'legacy-c', 'legacy-d'])
  })

  it('a removal in a concept list and one in a relationship list replace neither', () => {
    const s = new Inspector()
    s.list('aka', ['Neo', 'Newt'])
    s.edgeReferences(['legacy-a', 'legacy-c'])
    expect(s.file.aka).toEqual(['Neo', 'Newt'])
    expect(s.edgeFile.references.map((reference) => reference.ref)).toEqual(['legacy-a', 'legacy-c'])
  })
})

describe('#698: Undo and Discard take the whole list edit', () => {
  it('one Undo after removing a row stages nothing, and the field is intact', () => {
    const s = new Inspector()
    s.list('supersedes', ['legacy-b', 'legacy-c'])
    expect(s.operations).toHaveLength(2)
    s.undo()
    expect(s.operations).toEqual([])
    expect(ids(s.file)).toEqual(['legacy-a', 'legacy-b', 'legacy-c'])
  })

  it('the pair is one tray row, and Discard on it takes both halves', () => {
    const s = new Inspector()
    s.list('supersedes', ['legacy-b', 'legacy-c'])
    expect(operationGroups(s.operations)).toEqual([[0, 1]])
    expect(changesetRows(s.state.pendingChangeset, null, [])).toHaveLength(1)
    s.discard(0)
    expect(s.operations).toEqual([])
    expect(ids(s.file)).toEqual(['legacy-a', 'legacy-b', 'legacy-c'])
  })

  it('removing two rows and undoing once goes back to the first removal, and Redo restores the second', () => {
    const s = new Inspector()
    s.list('supersedes', ['legacy-b', 'legacy-c'])
    s.list('supersedes', ['legacy-b'])
    s.undo()
    expect(ids(s.file)).toEqual(['legacy-b', 'legacy-c'])
    expect(s.file.supersedesRespect).toEqual(BILLING)
    s.redo()
    expect(ids(s.file)).toEqual(['legacy-b'])
  })

  it('discarding a list edit leaves another field\'s edit alone', () => {
    const s = new Inspector()
    s.list('supersedes', ['legacy-b', 'legacy-c'])
    s.list('aka', ['Neo', 'Newt'])
    expect(changesetRows(s.state.pendingChangeset, null, [])).toHaveLength(2)
    s.discard(0)
    expect(s.file.aka).toEqual(['Neo', 'Newt'])
    expect(ids(s.file)).toEqual(['legacy-a', 'legacy-b', 'legacy-c'])
  })

  it('saying the same list edit again changes nothing: same state, no undo step', () => {
    // A row that is only half filled commits on blur with the same list each
    // time; a new state would redraw the form and drop the half-filled row.
    const s = new Inspector()
    s.list('aka', ['Neo', 'Newt'])
    const before = s.state
    s.list('aka', ['Neo', 'Newt'])
    expect(s.state).toBe(before)
    s.list('aka', ['Neo', 'Newt', 'Nix'])
    expect(s.state).not.toBe(before)
  })

  it('an edit put back to what the model holds stages nothing, and a no-op stacks no undo step', () => {
    const s = new Inspector()
    s.list('aka', ['Neo', 'Newt'])
    s.list('aka', ['Neo', 'Newt', 'Nova'])
    expect(s.operations).toEqual([])
    const depth = s.state.undoStack.length
    s.list('aka', ['Neo', 'Newt', 'Nova'])
    expect(s.state.undoStack).toHaveLength(depth)
  })
})

describe('the shapes a list edit stages', () => {
  it('a pure append is one operation; an empty list is one retraction; anything else is the pair', () => {
    const append = new Inspector()
    append.list('aka', ['Neo', 'Newt', 'Nova', 'Nix'])
    expect(append.operations).toEqual([
      { op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Nix'] } },
    ])
    const empty = new Inspector()
    empty.list('aka', [])
    expect(empty.operations).toEqual([{ op: 'update-concept', document: PATH, concept: { id: 'next' }, remove: ['aka'] }])
    const rewrite = new Inspector()
    rewrite.list('aka', ['Neo', 'Newt', 'Nix'])
    expect(rewrite.operations).toEqual([
      { op: 'update-concept', document: PATH, concept: { id: 'next' }, remove: ['aka'] },
      { op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Neo', 'Newt', 'Nix'] } },
    ])
  })

  it('the commit carries ordinary operations in the shapes it always had', () => {
    const s = new Inspector()
    s.list('aka', ['Neo', 'Newt'])
    s.list('aka', ['Neo', 'Newt', 'Nix'])
    expect(s.state.pendingChangeset.operations).toEqual(
      stageConceptListChange(PATH, 'next', 'aka', s.node.aka, ['Neo', 'Newt', 'Nix']),
    )
  })
})

describe('every list field the inspector edits', () => {
  const sample = {
    aka: { committed: ['a1', 'a2', 'a3'], rewritten: ['a1', 'a3', 'a4'] },
    distinctFrom: { committed: ['d1', 'd2', 'd3'], rewritten: ['d1', 'd3', 'd4'] },
    presentIn: { committed: ['p1', 'p2', 'p3'], rewritten: ['p1', 'p3', 'p4'] },
    references: {
      committed: [{ id: 'r1', ref: 'x' }, { id: 'r2', ref: 'y' }, { id: 'r3', ref: 'z' }],
      rewritten: [{ id: 'r1', ref: 'x' }, { id: 'r3', ref: 'z' }, { id: 'r4', ref: 'w' }],
    },
    supersedes: { committed: ['s1', 's2', 's3'], rewritten: ['s1', 's3', 's4'] },
    constraints: {
      committed: [1, 2, 3].map((n) => ({ id: `c${n}`, ref: `k${n}`, expects: null })),
      rewritten: [1, 3, 4].map((n) => ({ id: `c${n}`, ref: `k${n}`, expects: null })),
    },
    attestations: {
      committed: [1, 2, 3].map((n) => ({ topic: `t${n}`, by: 'me', on: '2026-01-01', recordedBy: 'me' })),
      rewritten: [1, 3, 4].map((n) => ({ topic: `t${n}`, by: 'me', on: '2026-01-01', recordedBy: 'me' })),
    },
  } as const

  const stagersFor = (field: keyof typeof sample) => {
    const { committed, rewritten } = sample[field]
    const first = rewritten.slice(0, 2)
    const stage = (next: readonly unknown[]): readonly YarramateOperation[] => {
      switch (field) {
        case 'constraints':
          return stageConstraintsChange(PATH, 'n', committed as never, next as never)
        case 'attestations':
          return stageAttestationsChange(PATH, 'n', committed as never, next as never)
        case 'supersedes':
          return stageSuccessionChange(PATH, 'n', committed as never, undefined, next as never)
        default:
          return stageConceptListChange(PATH, 'n', field, committed as never, next as never)
      }
    }
    return { stage, first, rewritten }
  }

  for (const field of Object.keys(sample) as (keyof typeof sample)[]) {
    it(`${field}: remove then add states the whole list, and Undo and Discard take all of it`, () => {
      const { stage, first, rewritten } = stagersFor(field)
      const scope: ListEditScope = { document: PATH, kind: 'concept', id: 'n', field }
      let state = initialVisualAppState
      const step = (operations: readonly YarramateOperation[]) => {
        state = visualAppReducer(state, { type: 'changeset.listStaged', scope, operations })
      }
      step(stage(first))
      step(stage(rewritten))
      // What is staged is what one edit against the model would say.
      expect(state.pendingChangeset.operations).toEqual(stage(rewritten))
      expect(operationGroups(state.pendingChangeset.operations)).toEqual([[0, 1]])
      const undone = visualAppReducer(state, { type: 'changeset.undone' })
      expect(undone.pendingChangeset.operations).toEqual(stage(first))
      const discarded = visualAppReducer(state, { type: 'changeset.discarded', index: 0 })
      expect(discarded.pendingChangeset.operations).toEqual([])
    })
  }

  for (const field of ['references', 'presentIn'] as const) {
    it(`a relationship's ${field}: the same`, () => {
      const items =
        field === 'references'
          ? { committed: [{ id: 'x1', ref: 'a' }, { id: 'x2', ref: 'b' }], rewritten: [{ id: 'x2', ref: 'b' }, { id: 'x3', ref: 'c' }] }
          : { committed: ['a', 'b'], rewritten: ['b', 'c'] }
      const scope: ListEditScope = { document: PATH, kind: 'relationship', id: 'e', field }
      const stage = (next: readonly unknown[]) =>
        stageRelationshipListChange(PATH, 'e', field, items.committed as never, next as never)
      let state = initialVisualAppState
      state = visualAppReducer(state, { type: 'changeset.listStaged', scope, operations: stage(items.committed.slice(1)) })
      state = visualAppReducer(state, { type: 'changeset.listStaged', scope, operations: stage(items.rewritten) })
      expect(state.pendingChangeset.operations).toEqual(stage(items.rewritten))
      expect(operationGroups(state.pendingChangeset.operations)).toEqual([[0, 1]])
      expect(visualAppReducer(state, { type: 'changeset.discarded', index: 0 }).pendingChangeset.operations).toEqual([])
    })
  }
})

describe('what an operation retracts is part of its key (#697)', () => {
  const retract = (field: string): YarramateOperation => ({
    op: 'update-concept',
    document: PATH,
    concept: { id: 'next' },
    remove: [field] as never,
  })
  const staged = (...operations: YarramateOperation[]) =>
    operations.reduce<VisualAppState>(
      (state, operation) => visualAppReducer(state, { type: 'changeset.staged', operation }),
      initialVisualAppState,
    ).pendingChangeset.operations

  it('removals of two fields on one subject are both kept', () => {
    expect(staged(retract('aka'), retract('supersedes'))).toEqual([retract('aka'), retract('supersedes')])
  })

  it('the same removal staged twice is one operation', () => {
    expect(staged(retract('aka'), retract('aka'))).toEqual([retract('aka')])
  })

  it('an operation without a retraction keeps the key it always had: the same field replaces', () => {
    const rename = (name: string): YarramateOperation => ({ op: 'update-concept', document: PATH, concept: { id: 'next', name } })
    expect(staged(rename('A'), rename('B'))).toEqual([rename('B')])
  })
})

describe('the tray counts and discards by row', () => {
  const pair = (field: string): YarramateOperation[] => [
    { op: 'update-concept', document: PATH, concept: { id: 'next' }, remove: [field] as never },
    { op: 'update-concept', document: PATH, concept: { id: 'next', [field]: ['x'] } as never },
  ]

  it('groups only an adjacent retraction and write of one list field on one subject', () => {
    expect(operationGroups(pair('aka'))).toEqual([[0, 1]])
    expect(operationGroups([...pair('aka'), ...pair('supersedes')])).toEqual([[0, 1], [2, 3]])
    const [retraction, write] = pair('aka')
    const other = pair('supersedes')[1]!
    expect(operationGroups([retraction!, other])).toEqual([[0], [1]])
    expect(operationGroups([write!, retraction!])).toEqual([[0], [1]])
    const elsewhere = { ...write!, document: 'architecture/other.yaml' } as YarramateOperation
    expect(operationGroups([retraction!, elsewhere])).toEqual([[0], [1]])
    const scalar: YarramateOperation[] = [
      { op: 'update-concept', document: PATH, concept: { id: 'next' }, remove: ['description'] as never },
      { op: 'update-concept', document: PATH, concept: { id: 'next', description: 'x' } },
    ]
    expect(operationGroups(scalar)).toEqual([[0], [1]])
  })

  it('counts a rewritten list once, with the view rows after it', () => {
    expect(stagedCountOf({ operations: pair('aka'), viewOperations: [] })).toBe(1)
    expect(stagedCountOf({ operations: pair('aka'), viewOperations: [{}] })).toBe(2)
    expect(stagedCountOf({ operations: [], viewOperations: [] })).toBe(0)
  })

  it('a view row after a list pair is discarded by its own row index', () => {
    const view = { op: 'delete-view', path: 'projections/v.yaml' } as const
    let state = initialVisualAppState
    state = { ...state, pendingChangeset: { operations: pair('aka'), viewOperations: [view], sourceDigests: {} } }
    state = visualAppReducer(state, { type: 'changeset.discarded', index: 1 })
    expect(state.pendingChangeset.viewOperations).toEqual([])
    expect(state.pendingChangeset.operations).toHaveLength(2)
  })

  it('the row says the list was replaced', () => {
    const rows = changesetRows({ operations: pair('aka'), viewOperations: [], sourceDigests: {} }, null, [])
    expect(rows).toHaveLength(1)
    expect(changesetRowLabel(rows[0]!)).toBe('update-concept · next · aka (list replaced)')
  })
})

describe('the inspector stages a list as one edit against the model (#697)', () => {
  const FORM = readFileSync(new URL('../src/visual-app/subject-form.tsx', import.meta.url), 'utf8')

  it('every list row hands its edit to the shared list-edit functions, never a base of its own', () => {
    for (const field of ['aka', 'distinctFrom', 'supersedes', 'presentIn', 'references', 'constraints', 'attestations']) {
      expect(FORM).toContain(`onCommit={(next) => stageList('${field}', next)}`)
    }
    for (const field of ['references', 'presentIn']) {
      expect(FORM).toContain(`onCommit={(next) => stageList('${field}', next)}`)
    }
    expect(FORM).toContain('conceptListEdit(node, operations, field, next)')
    expect(FORM).toContain('relationshipListEdit(edge, operations, field, next)')
    // The base is one computation: the committed field with the operations the
    // reducer keeps applied, and the reducer drops by the same function.
    const state = readFileSync(new URL('../src/visual-app/state.ts', import.meta.url), 'utf8')
    expect(FORM).toContain('operationsKeptForListEdit(operations, scope)')
    expect(FORM.match(/operationsKeptForListEdit\(/g)).toHaveLength(2)
    expect(state).toContain('const kept = operationsKeptForListEdit(pending, action.scope)')
    expect(state).not.toContain('withoutField')
    expect(FORM).not.toMatch(/stage(Concept|Relationship)ListChange\(document, id, '[a-zA-Z]+', (node|edge)\./)
  })

  it('no list edit goes through the one-operation-at-a-time path', () => {
    expect(FORM).not.toMatch(/stage\(stage(Concept|Relationship)ListChange/)
    expect(FORM).not.toMatch(/stage\(stage(Constraints|Attestations|Succession)Change/)
  })
})

describe('an agent proposal that also touches the list, then the reviewer edits it (#703)', () => {
  const agent = (operation: YarramateOperation) => ({ type: 'changeset.staged', operation }) as const
  const AGENT_LIST: YarramateOperation = {
    op: 'update-concept',
    document: PATH,
    concept: { id: 'next', description: 'New', aka: ['Zed'] },
  }
  const stagedAgent = () => {
    const s = new Inspector()
    s.dispatch(agent(AGENT_LIST))
    return s
  }
  const AKA_SEEN = ['Neo', 'Newt', 'Nova', 'Zed'] // the form shows the proposal applied (the model keeps a list sorted)
  // The file keeps a list sorted, so the rows are compared as sets.
  const sorted = (values: readonly string[]) => [...values].sort()

  it('S1a: the proposal stays whole and in place, the reviewer\'s row holds only what the reviewer added', () => {
    const s = stagedAgent()
    expect(s.overlaid.aka).toEqual(AKA_SEEN)
    s.list('aka', [...AKA_SEEN, 'Nix'])
    expect(s.operations).toEqual([AGENT_LIST, { op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Nix'] } }])
    expect(applied(s.operations).ok).toBe(true)
    expect(sorted(s.file.aka)).toEqual(['Neo', 'Newt', 'Nix', 'Nova', 'Zed']) // main's result
    expect(s.file.description).toBe('New')
    expect(operationGroups(s.operations)).toEqual([[0], [1]])
  })

  it('D1 row 1: discarding the reviewer\'s row leaves the agent\'s whole, so Zed still commits (as on main)', () => {
    const s = stagedAgent()
    s.list('aka', [...AKA_SEEN, 'Nix'])
    s.discard(1)
    expect(s.operations).toEqual([AGENT_LIST])
    expect(sorted(s.file.aka)).toEqual(['Neo', 'Newt', 'Nova', 'Zed'])
    expect(s.file.description).toBe('New')
  })

  it('D1 row 2: discarding the agent\'s row takes Zed and the description with it, and keeps Nix (as on main)', () => {
    const s = stagedAgent()
    s.list('aka', [...AKA_SEEN, 'Nix'])
    s.discard(0)
    expect(s.operations).toEqual([{ op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Nix'] } }])
    expect(sorted(s.file.aka)).toEqual(['Neo', 'Newt', 'Nix', 'Nova'])
    expect(s.file.description).toBe('Old description')
  })

  it('D1 row 3: discarding the reviewer\'s row and undoing brings both rows back whole', () => {
    const s = stagedAgent()
    s.list('aka', [...AKA_SEEN, 'Nix'])
    const both = s.operations
    s.discard(1)
    s.undo()
    expect(s.operations).toEqual(both)
  })

  it('a second edit replaces the reviewer\'s earlier row and leaves the proposal alone', () => {
    const s = stagedAgent()
    s.list('aka', [...AKA_SEEN, 'Nix'])
    s.list('aka', [...AKA_SEEN, 'Nix', 'Nox'])
    expect(s.operations).toEqual([AGENT_LIST, { op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Nix', 'Nox'] } }])
    expect(sorted(s.file.aka)).toEqual(['Neo', 'Newt', 'Nix', 'Nova', 'Nox', 'Zed'])
  })

  it('S1b: a proposal retracting two fields, then an addition: both retractions stay, the addition is one append', () => {
    const s = new Inspector()
    const proposal: YarramateOperation = { op: 'update-concept', document: PATH, concept: { id: 'next' }, remove: ['aka', 'description'] }
    s.dispatch(agent(proposal))
    expect(s.overlaid.aka).toEqual([])
    s.list('aka', ['Nix'])
    expect(s.operations).toEqual([proposal, { op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Nix'] } }])
    expect(s.file.aka).toEqual(['Nix'])
    expect(s.file.description).toBeNull()
  })

  it('S1c: a proposed Supersedes with its respect, then the reviewer removes legacy-a: the respect survives', () => {
    const s = new Inspector()
    s.dispatch(
      agent({
        op: 'update-concept',
        document: PATH,
        concept: { id: 'next', description: 'New', supersedes: [{ subject: 'legacy-d', inRespectOf: 'ops' }] },
      }),
    )
    expect(s.overlaid.supersedes).toEqual(['legacy-a', 'legacy-b', 'legacy-c', 'legacy-d'])
    s.list('supersedes', ['legacy-b', 'legacy-c', 'legacy-d'])
    expect(applied(s.operations).ok).toBe(true)
    expect(ids(s.file)).toEqual(['legacy-b', 'legacy-c', 'legacy-d'])
    expect(s.file.supersedesRespect).toEqual({ ...BILLING, 'legacy-d': 'ops' })
  })

  it('S1d: a proposed Constraint with an expectation keeps it through a removal of another', () => {
    const base = nodeOf(SOURCE)
    const node: CanvasNode = {
      ...base,
      constraints: [
        { id: 'c1', ref: 'legacy-a', expects: null },
        { id: 'c2', ref: 'legacy-b', expects: null },
      ],
    }
    const proposal: YarramateOperation = {
      op: 'update-concept',
      document: PATH,
      concept: { id: 'next', description: 'New', constraints: [{ id: 'cap2', ref: 'legacy-c', expects: { provider: 'git', key: 'k', value: 'v' } }] },
    }
    const shown = overlayConceptFields(node, [proposal]).constraints
    expect(shown.map((row) => row.id)).toEqual(['c1', 'c2', 'cap2'])
    const edit = conceptListEdit(node, [proposal], 'constraints', shown.filter((row) => row.id !== 'c1'))
    expect(edit.operations).toEqual([
      { op: 'update-concept', document: PATH, concept: { id: 'next' }, remove: ['constraints'] },
      {
        op: 'update-concept',
        document: PATH,
        concept: {
          id: 'next',
          constraints: [
            { id: 'c2', ref: 'legacy-b' },
            { id: 'cap2', ref: 'legacy-c', expects: { provider: 'git', key: 'k', value: 'v' } },
          ],
        },
      },
    ])
  })

  it('S1c2: a proposed Supersedes entry stays the proposal\'s: the reviewer\'s addition is one append of the new entry only', () => {
    const n = nodeOf(SOURCE)
    const proposal: YarramateOperation = {
      op: 'update-concept',
      document: PATH,
      concept: { id: 'next', description: 'New', supersedes: [{ subject: 'legacy-d', inRespectOf: 'ops' }] },
    }
    const shown = overlayConceptFields(n, [proposal]).supersedes
    expect(conceptListEdit(n, [proposal], 'supersedes', [...shown, 'legacy-x']).operations).toEqual([
      { op: 'update-concept', document: PATH, concept: { id: 'next', supersedes: ['legacy-x'] } },
    ])
  })

  it('S1c3: a proposal that only sets Supersedes is replaced by the edit, which carries its respect from what was pending', () => {
    const n = nodeOf(SOURCE)
    const proposal: YarramateOperation = {
      op: 'update-concept',
      document: PATH,
      concept: { id: 'next', supersedes: [{ subject: 'legacy-d', inRespectOf: 'ops' }] },
    }
    const shown = overlayConceptFields(n, [proposal]).supersedes
    expect(conceptListEdit(n, [proposal], 'supersedes', [...shown, 'legacy-x']).operations).toEqual([
      {
        op: 'update-concept',
        document: PATH,
        concept: { id: 'next', supersedes: [{ subject: 'legacy-d', inRespectOf: 'ops' }, 'legacy-x'] },
      },
    ])
  })

  it('S1d2: a proposed Constraint stays the proposal\'s: the reviewer\'s addition is one append of the new one only', () => {
    const n: CanvasNode = { ...nodeOf(SOURCE), constraints: [{ id: 'c1', ref: 'legacy-a', expects: null }] }
    const proposal: YarramateOperation = {
      op: 'update-concept',
      document: PATH,
      concept: { id: 'next', description: 'New', constraints: [{ id: 'cap2', ref: 'legacy-c' }] },
    }
    const shown = overlayConceptFields(n, [proposal]).constraints
    expect(conceptListEdit(n, [proposal], 'constraints', [...shown, { id: 'c3', ref: 'legacy-b', expects: null }]).operations).toEqual([
      { op: 'update-concept', document: PATH, concept: { id: 'next', constraints: [{ id: 'c3', ref: 'legacy-b' }] } },
    ])
  })

  it('S1d3: a proposed Attestation stays the proposal\'s: the reviewer\'s addition is one append of the new one only', () => {
    const n = nodeOf(SOURCE)
    const proposal: YarramateOperation = {
      op: 'update-concept',
      document: PATH,
      concept: { id: 'next', description: 'New', attestations: [{ topic: 'a', by: 'agent', recordedBy: 'agent', on: '2026-01-01' }] },
    }
    const shown = overlayConceptFields(n, [proposal]).attestations
    expect(shown).toHaveLength(1)
    const mine = { topic: 'b', by: 'me', recordedBy: 'me', on: '2026-01-02' }
    expect(conceptListEdit(n, [proposal], 'attestations', [...shown, mine]).operations).toEqual([
      { op: 'update-concept', document: PATH, concept: { id: 'next', attestations: [mine] } },
    ])
  })

  it('S1e: a proposed Reference, then the reviewer removes r1: the proposal\'s r4 is in the list written', () => {
    const s = new Inspector()
    s.dispatch(agent({ op: 'update-concept', document: PATH, concept: { id: 'next', description: 'New', references: [{ id: 'r4', ref: 'legacy-d' }] } }))
    const shown = s.overlaid.references
    expect(shown.map((row) => row.id)).toEqual(['r1', 'r2', 'r3', 'r4'])
    const edit = conceptListEdit(s.node, s.operations, 'references', shown.filter((row) => row.id !== 'r1'))
    s.dispatch({ type: 'changeset.listStaged', scope: edit.scope, operations: edit.operations })
    expect(applied(s.operations).ok).toBe(true)
    expect(s.file.references.map((row) => row.id)).toEqual(['r2', 'r3', 'r4'])
  })

  it('S1f: a proposed Zed, then the reviewer takes Zed back out: the list is as committed, the description is the proposal\'s', () => {
    const s = stagedAgent()
    s.list('aka', ['Neo', 'Newt', 'Nova'])
    expect(s.operations).toEqual([
      AGENT_LIST,
      { op: 'update-concept', document: PATH, concept: { id: 'next' }, remove: ['aka'] },
      { op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Neo', 'Newt', 'Nova'] } },
    ])
    expect(applied(s.operations).ok).toBe(true)
    expect(sorted(s.file.aka)).toEqual(['Neo', 'Newt', 'Nova'])
    expect(s.file.description).toBe('New')
  })

  it('S1g: Undo of the reviewer\'s edit brings back the proposal alone', () => {
    const s = stagedAgent()
    s.list('aka', [...AKA_SEEN, 'Nix'])
    s.undo()
    expect(s.operations).toEqual([AGENT_LIST])
  })

  it('S1h: a proposal setting two lists keeps both whole when the reviewer adds to one', () => {
    const s = new Inspector()
    const proposal: YarramateOperation = {
      op: 'update-concept',
      document: PATH,
      concept: { id: 'next', description: 'New', aka: ['Zed'], references: [{ id: 'r4', ref: 'legacy-d' }] },
    }
    s.dispatch(agent(proposal))
    s.list('aka', [...AKA_SEEN, 'Nix'])
    expect(s.operations).toEqual([proposal, { op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Nix'] } }])
    expect(applied(s.operations).ok).toBe(true)
    expect(s.file.references.map((row) => row.id)).toEqual(['r1', 'r2', 'r3', 'r4'])
    expect(sorted(s.file.aka)).toEqual(['Neo', 'Newt', 'Nix', 'Nova', 'Zed'])
  })

  it('S1i: an edit of another list leaves the proposal whole', () => {
    const s = stagedAgent()
    const edit = conceptListEdit(s.node, s.operations, 'distinctFrom', ['legacy-a'])
    s.dispatch({ type: 'changeset.listStaged', scope: edit.scope, operations: edit.operations })
    expect(s.operations[0]).toEqual(AGENT_LIST)
    expect(s.operations).toHaveLength(2)
  })

  it('S1j: a relationship\'s proposal setting a list beside another field, then an addition', () => {
    const s = new Inspector()
    const proposal = {
      op: 'update-relationship',
      document: PATH,
      relationship: { id: 'next-serves-legacy-a', description: 'x', references: [{ id: 'x4', ref: 'legacy-d' }] },
    } as unknown as YarramateOperation
    s.dispatch(agent(proposal))
    const shown = overlayRelationshipFields(s.edge, s.operations).references
    const edit = relationshipListEdit(s.edge, s.operations, 'references', [...shown, { id: 'x5', ref: 'legacy-a' }])
    s.dispatch({ type: 'changeset.listStaged', scope: edit.scope, operations: edit.operations })
    expect(s.operations).toEqual([
      proposal,
      { op: 'update-relationship', document: PATH, relationship: { id: 'next-serves-legacy-a', references: [{ id: 'x5', ref: 'legacy-a' }] } },
    ])
    expect(applied(s.operations).ok).toBe(true)
    expect(s.edgeFile.references.map((row) => row.id).sort()).toEqual(['x1', 'x2', 'x3', 'x4', 'x5'])
  })

  it('a proposal that only sets the list is a staged edit of that field: the reviewer\'s edit replaces it and restates its entries', () => {
    const s = new Inspector()
    s.dispatch(agent({ op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Zed'] } }))
    s.list('aka', [...AKA_SEEN, 'Nix'])
    expect(s.operations).toEqual([{ op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Zed', 'Nix'] } }])
    expect(sorted(s.file.aka)).toEqual(['Neo', 'Newt', 'Nix', 'Nova', 'Zed'])
  })

  it('a proposal retracting only the list is a staged edit of that field as well', () => {
    const s = new Inspector()
    s.dispatch(agent({ op: 'update-concept', document: PATH, concept: { id: 'next' }, remove: ['aka'] }))
    s.list('aka', ['Nix'])
    expect(s.file.aka).toEqual(['Nix'])
  })

  it('a proposal that sets and retracts the field in one operation is left as proposed (it is refused on its own, as on main)', () => {
    const s = new Inspector()
    const proposal: YarramateOperation = { op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Zed'] }, remove: ['aka'] }
    s.dispatch(agent(proposal))
    s.list('aka', ['Nix'])
    expect(s.operations[0]).toEqual(proposal)
    expect(applied(s.operations).ok).toBe(false)
  })

  it('known, #702: when the reviewer REWRITES a list a kept proposal also sets, the list written restates the proposal\'s entries', () => {
    const s = stagedAgent()
    s.list('aka', ['Neo', 'Newt', 'Zed']) // takes Nova out
    expect(s.operations).toEqual([
      AGENT_LIST,
      { op: 'update-concept', document: PATH, concept: { id: 'next' }, remove: ['aka'] },
      { op: 'update-concept', document: PATH, concept: { id: 'next', aka: ['Neo', 'Newt', 'Zed'] } },
    ])
    // Discarding the proposal afterwards takes its description and not its Zed.
    s.discard(0)
    expect(sorted(s.file.aka)).toEqual(['Neo', 'Newt', 'Zed'])
    expect(s.file.description).toBe('Old description')
  })

  it('a list edit leaves a proposal about another subject, document or list alone', () => {
    const s = new Inspector()
    const other: YarramateOperation[] = [
      { op: 'update-concept', document: PATH, concept: { id: 'legacy-a', name: 'A', aka: ['Zed'] } },
      { op: 'update-concept', document: 'architecture/other.yaml', concept: { id: 'next', name: 'N', aka: ['Zed'] } },
      { op: 'update-concept', document: PATH, concept: { id: 'next', name: 'Renamed', references: [{ id: 'r9', ref: 'legacy-d' }] } },
    ]
    for (const operation of other) s.dispatch(agent(operation))
    s.list('aka', ['Neo', 'Newt'])
    expect(s.operations.slice(0, 3)).toEqual(other)
  })

  it('the kind is part of what an edit is about: a relationship\'s operation with the concept\'s id is not the concept\'s edit', () => {
    // A valid model cannot hold both (a subject id is one namespace, YM301), so
    // this pins the rule on the reducer's input alone.
    const relationship = {
      op: 'update-relationship',
      document: PATH,
      relationship: { id: 'next', references: [{ id: 'x9', ref: 'legacy-d' }] },
    } as unknown as YarramateOperation
    const state = [
      agent(relationship),
      {
        type: 'changeset.listStaged',
        scope: { document: PATH, kind: 'concept', id: 'next', field: 'references' },
        operations: [{ op: 'update-concept', document: PATH, concept: { id: 'next', references: [{ id: 'r9', ref: 'legacy-a' }] } }],
      },
    ].reduce((current, action) => visualAppReducer(current, action as VisualAppAction), initialVisualAppState)
    expect(state.pendingChangeset.operations[0]).toEqual(relationship)
    expect(state.pendingChangeset.operations).toHaveLength(2)
    // And the other way round.
    const back = [
      agent({ op: 'update-concept', document: PATH, concept: { id: 'next', references: [{ id: 'r9', ref: 'legacy-a' }] } }),
      {
        type: 'changeset.listStaged',
        scope: { document: PATH, kind: 'relationship', id: 'next', field: 'references' },
        operations: [relationship],
      },
    ].reduce((current, action) => visualAppReducer(current, action as VisualAppAction), initialVisualAppState)
    expect(back.pendingChangeset.operations).toHaveLength(2)
  })
})

describe('a session with no list rewrite stages what it staged before (#703)', () => {
  // The base is the committed list unless an operation that stays says something
  // about the field, so a pure addition (and a scalar edit beside it) is the one
  // operation main's form staged, byte for byte.
  const node = (): CanvasNode => ({
    ...nodeOf(SOURCE),
    distinctFrom: ['legacy-d'],
    presentIn: ['view-a'],
    constraints: [{ id: 'c1', ref: 'legacy-a', expects: null }],
    attestations: [],
  })
  const scalar: YarramateOperation = { op: 'update-concept', document: PATH, concept: { id: 'next', name: 'Renamed' } }

  it('each concept list, a pure addition, with nothing staged and with unrelated operations staged', () => {
    const n = node()
    const main = (field: string, next: readonly unknown[]) => {
      switch (field) {
        case 'supersedes':
          return stageSuccessionChange(PATH, 'next', n.supersedes, carriedRespect(n.supersedesRespect, undefined), next as string[])
        case 'constraints':
          return stageConstraintsChange(PATH, 'next', n.constraints, next as CanvasNode['constraints'])
        case 'attestations':
          return stageAttestationsChange(PATH, 'next', n.attestations, next as CanvasNode['attestations'])
        default:
          return stageConceptListChange(PATH, 'next', field as 'aka', (n as never)[field], next)
      }
    }
    const cases: [ConceptListEditField, readonly unknown[]][] = [
      ['aka', [...n.aka, 'Nix']],
      ['distinctFrom', [...n.distinctFrom, 'legacy-a']],
      ['presentIn', [...n.presentIn, 'view-b']],
      ['references', [...n.references, { id: 'r4', ref: 'legacy-d' }]],
      ['supersedes', [...n.supersedes, 'legacy-d']],
      ['constraints', [...n.constraints, { id: 'c2', ref: 'legacy-b', expects: null }]],
      ['attestations', [{ topic: 't', by: 'b', on: '2026-01-01', recordedBy: 'r' }]],
    ]
    for (const [field, next] of cases) {
      const expected = main(field, next)
      expect(expected.length, field).toBe(1)
      expect(conceptListEdit(n, [], field, next as never).operations, field).toEqual(expected)
      expect(conceptListEdit(n, [scalar], field, next as never).operations, `${field} beside a scalar edit`).toEqual(expected)
    }
  })

  it('a removal is main\'s retraction plus the whole list, as before', () => {
    const n = node()
    const next = n.aka.filter((value) => value !== 'Nova')
    expect(conceptListEdit(n, [], 'aka', next).operations).toEqual(stageConceptListChange(PATH, 'next', 'aka', n.aka, next))
  })

  it('a relationship\'s lists too', () => {
    const e = edgeOf(SOURCE)
    const more = [...e.references, { id: 'x9', ref: 'legacy-d' }]
    expect(relationshipListEdit(e, [], 'references', more).operations).toEqual(
      stageRelationshipListChange(PATH, 'next-serves-legacy-a', 'references', e.references, more),
    )
    expect(relationshipListEdit(e, [], 'presentIn', ['v']).operations).toEqual(
      stageRelationshipListChange(PATH, 'next-serves-legacy-a', 'presentIn', e.presentIn, ['v']),
    )
  })

  it('the reviewer\'s own earlier edit of the field does not move the base', () => {
    const n = node()
    const first = conceptListEdit(n, [], 'aka', [...n.aka, 'Nix'])
    // Staged, then edited again: the base is still the committed list.
    expect(conceptListEdit(n, first.operations, 'aka', [...n.aka, 'Nix', 'Nox']).operations).toEqual(
      conceptListEdit(n, [], 'aka', [...n.aka, 'Nix', 'Nox']).operations,
    )
  })
})

describe('a model frame over a staged rewritten list (#703 with #700)', () => {
  // #700 makes a refused layout save broadcast a `model` frame to every socket;
  // that frame restages whatever is pending.
  const frame = (digest: string): VisualAppAction => ({
    type: 'model.received',
    model: {
      authority: 'canonical',
      initialView: '',
      graph: { nodes: [], edges: [] },
      documents: [],
      vocabulary: { conceptKinds: [], relationshipKinds: [] },
      layouts: {},
      sourceDigests: { [PATH]: digest },
      projectionDigests: {},
    },
    views: [],
  })

  it('keeps the one row, does not move the pin, and the commit still carries both halves', () => {
    const node = nodeOf(SOURCE)
    const edit = conceptListEdit(node, [], 'aka', ['Neo', 'Newt', 'Nix'])
    expect(edit.operations).toHaveLength(2)
    let state = visualAppReducer(initialVisualAppState, frame('first'))
    state = visualAppReducer(state, { type: 'changeset.listStaged', scope: edit.scope, operations: edit.operations })
    const before = state.pendingChangeset
    expect(before.sourceDigests[PATH]).toBe('first')
    state = visualAppReducer(state, frame('after-a-refused-layout-save'))
    state = visualAppReducer(state, frame('and-again'))
    expect(state.pendingChangeset.operations).toEqual(edit.operations)
    expect(operationGroups(state.pendingChangeset.operations)).toEqual([[0, 1]])
    expect(stagedCountOf(state.pendingChangeset)).toBe(1)
    // The pin is what the reviewer saw when the row was staged: a newer frame
    // must not move it (it would vouch for a file the reviewer never saw).
    expect(state.pendingChangeset.sourceDigests[PATH]).toBe('first')
    expect(applied(state.pendingChangeset.operations).ok).toBe(true)
  })
})

describe('what a list edit is about is the document, the subject and the field (#703)', () => {
  const scopeOf = (document: string, id: string, field = 'aka'): ListEditScope => ({ document, kind: 'concept', id, field })
  const edit = (document: string, id: string): readonly YarramateOperation[] =>
    stageConceptListChange(document, id, 'aka', ['a', 'b'], ['b', 'c'])
  const stagedTwice = (first: ListEditScope, second: ListEditScope) => {
    let state = initialVisualAppState
    for (const scope of [first, second]) {
      state = visualAppReducer(state, { type: 'changeset.listStaged', scope, operations: edit(scope.document, scope.id) })
    }
    return state.pendingChangeset.operations
  }

  it('the same field of the same subject in another document is another edit', () => {
    expect(stagedTwice(scopeOf('a.yaml', 'next'), scopeOf('b.yaml', 'next'))).toEqual([
      ...edit('a.yaml', 'next'),
      ...edit('b.yaml', 'next'),
    ])
  })

  it('the same field of another subject is another edit', () => {
    expect(stagedTwice(scopeOf(PATH, 'next'), scopeOf(PATH, 'other'))).toEqual([...edit(PATH, 'next'), ...edit(PATH, 'other')])
  })

  it('saying the same edit again replaces it', () => {
    expect(stagedTwice(scopeOf(PATH, 'next'), scopeOf(PATH, 'next'))).toEqual(edit(PATH, 'next'))
  })

  it('a retraction and a write are one row only on one subject', () => {
    const retraction: YarramateOperation = { op: 'update-concept', document: PATH, concept: { id: 'next' }, remove: ['aka'] }
    const write = (id: string): YarramateOperation => ({ op: 'update-concept', document: PATH, concept: { id, aka: ['x'] } })
    expect(operationGroups([retraction, write('next')])).toEqual([[0, 1]])
    expect(operationGroups([retraction, write('other')])).toEqual([[0], [1]])
  })

  it('an edit that says nothing, with nothing staged, is the same state and no undo step', () => {
    const state = visualAppReducer(initialVisualAppState, { type: 'changeset.listStaged', scope: scopeOf(PATH, 'next'), operations: [] })
    expect(state).toBe(initialVisualAppState)
  })

  it('relationship retractions of different fields are different operations, and of one field are one', () => {
    const retract = (field: string): YarramateOperation => ({
      op: 'update-relationship',
      document: PATH,
      relationship: { id: 'e' },
      remove: [field] as never,
    })
    const staged = (...operations: YarramateOperation[]) =>
      operations.reduce<VisualAppState>(
        (state, operation) => visualAppReducer(state, { type: 'changeset.staged', operation }),
        initialVisualAppState,
      ).pendingChangeset.operations
    expect(staged(retract('references'), retract('presentIn'))).toEqual([retract('references'), retract('presentIn')])
    expect(staged(retract('references'), retract('references'))).toEqual([retract('references')])
  })
})

describe('a constraint staged from the inspector renders (#704)', () => {
  const nodeWithConstraints = (): CanvasNode => {
    const base = nodeOf(SOURCE)
    return {
      ...base,
      constraints: [
        { id: 'c1', ref: 'legacy-a', expects: null },
        { id: 'c2', ref: 'legacy-b', expects: { provider: 'git', key: 'branch', value: 'main' } },
      ],
    }
  }
  const model = {
    authority: 'canonical',
    initialView: '',
    graph: { nodes: [], edges: [] },
    documents: [],
    vocabulary: { conceptKinds: [], relationshipKinds: [] },
    layouts: {},
    sourceDigests: {},
    projectionDigests: {},
  } as never
  const render = (node: CanvasNode, operations: readonly YarramateOperation[]): string =>
    renderToStaticMarkup(
      createElement(ConceptForm, { node, model, operations, onStageChange: () => {}, onStageList: () => {} }),
    )

  it('removing a constraint', () => {
    const node = nodeWithConstraints()
    const operations = stageConstraintsChange(PATH, 'next', node.constraints, [node.constraints[1]!])
    const html = render(node, operations)
    expect(html).toContain('value="c2"')
    expect(html).not.toContain('value="c1"')
    expect(html).toContain('value="main"')
  })

  it('removing the one that expects something leaves a row with no expectation unchecked', () => {
    const node = nodeWithConstraints()
    const operations = stageConstraintsChange(PATH, 'next', node.constraints, [node.constraints[0]!])
    const html = render(node, operations)
    expect(html).toContain('value="c1"')
    expect(html).not.toContain('checked=""')
  })

  it('adding a constraint, and the overlay row says there is no expectation', () => {
    const node = nodeWithConstraints()
    const operations = stageConstraintsChange(PATH, 'next', node.constraints, [
      ...node.constraints,
      { id: 'c3', ref: 'legacy-c', expects: null },
    ])
    expect(overlayConceptFields(node, operations).constraints[2]).toEqual({ id: 'c3', ref: 'legacy-c', expects: null })
    const html = render(node, operations)
    expect(html).toContain('value="c3"')
  })

  it('a proposal that sets a constraint with no expects renders too', () => {
    const node = nodeWithConstraints()
    const html = render(node, [
      { op: 'update-concept', document: PATH, concept: { id: 'next', constraints: [{ id: 'c4', ref: 'legacy-d' }] } },
    ])
    expect(html).toContain('value="c4"')
  })
})
