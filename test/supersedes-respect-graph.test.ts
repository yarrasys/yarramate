import Ajv2020Module from 'ajv/dist/2020.js'
import { describe, expect, it } from 'vitest'
import { compileWorkspaceWithProfileContext } from '../src/compiler.js'
import { projectGraphForCanvas } from '../src/graph-projection.js'
import type { CanvasNode } from '../src/graph-projection.js'
import visualGraphSchema from '../schema/yarramate-visual-graph.schema.json' with {
  type: 'json',
}

/**
 * A canvas node carries the respect of a scoped succession (#620, ADR 0109), so
 * a list edit can write the entries it does not touch back as they were.
 */

const Ajv2020 = Ajv2020Module.default
const validateVisualGraph = new Ajv2020({ allErrors: true }).compile(visualGraphSchema)

const document = (supersedes: string) => `format: yarramate/v1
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
${supersedes}relationships: []
`

const MIXED = `    supersedes:
      - legacy-a
      - subject: legacy-b
        inRespectOf: reads of the order feed
      - subject: legacy-c
        inRespectOf: nightly batch
`

const project = (source: string) => {
  const result = compileWorkspaceWithProfileContext([{ path: 'main.yaml', source }])
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  return projectGraphForCanvas(result.graph, result.profileContext)
}

const nodeOf = (source: string): CanvasNode => {
  const found = project(source).nodes.find((candidate) => candidate.localId === 'next')
  if (found === undefined) throw new Error('no node')
  return found
}

describe('a node carries the respect of a scoped succession', () => {
  it('keys each respect by the predecessor the list names, and leaves a bare entry out', () => {
    const node = nodeOf(document(MIXED))
    expect(node.supersedes).toEqual(['legacy-a', 'legacy-b', 'legacy-c'])
    expect(node.supersedesRespect).toEqual({
      'legacy-b': 'reads of the order feed',
      'legacy-c': 'nightly batch',
    })
  })

  it('keys a predecessor declared in another document by the id the list shows', () => {
    const result = compileWorkspaceWithProfileContext([
      {
        path: 'old.yaml',
        source: `format: yarramate/v1
id: old
profile: yarramate/core@0.1
concepts:
  - id: legacy
    kind: applicationComponent
    name: Legacy
relationships: []
`,
      },
      {
        path: 'main.yaml',
        source: `format: yarramate/v1
id: main
profile: yarramate/core@0.1
concepts:
  - id: next
    kind: applicationComponent
    name: Next
    supersedes:
      - subject: legacy
        inRespectOf: reads
relationships: []
`,
      },
    ])
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
    const node = projectGraphForCanvas(result.graph, result.profileContext).nodes.find(
      (candidate) => candidate.localId === 'next',
    )!
    expect(node.supersedes).toEqual(['legacy'])
    expect(node.supersedesRespect).toEqual({ legacy: 'reads' })
  })

  it('is absent when no entry is scoped, so the node is what it was before', () => {
    const bare = nodeOf(document('    supersedes:\n      - legacy-a\n      - legacy-b\n'))
    expect('supersedesRespect' in bare).toBe(false)
    const none = nodeOf(document(''))
    expect('supersedesRespect' in none).toBe(false)
    // The same keys, in the same order, as the node had before the field
    // existed: a graph with no scoped succession serialises as it did.
    expect(Object.keys(bare)).toEqual([
      'id',
      'localId',
      'document',
      'kind',
      'kindLabel',
      'coreKindLabel',
      'portKinds',
      'layer',
      'aspect',
      'name',
      'description',
      'aka',
      'status',
      'owner',
      'folder',
      'distinctFrom',
      'supersedes',
      'constraints',
      'references',
      'presentIn',
      'attestations',
    ])
    expect(JSON.stringify(project(document('    supersedes:\n      - legacy-a\n')))).not.toContain(
      'supersedesRespect',
    )
  })

  it('validates against the published schema, and a node without the field still does', () => {
    expect(validateVisualGraph(project(document(MIXED)))).toBe(true)
    expect(validateVisualGraph(project(document('    supersedes:\n      - legacy-a\n')))).toBe(true)
  })

  it('refuses a respect that is not text', () => {
    const graph = JSON.parse(JSON.stringify(project(document(MIXED)))) as {
      nodes: Record<string, unknown>[]
    }
    const next = graph.nodes.find((candidate) => candidate.localId === 'next')!
    next.supersedesRespect = { 'legacy-b': 3 }
    expect(validateVisualGraph(graph)).toBe(false)
  })
})
