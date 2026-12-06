import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { compileWorkspaceWithProfileContext } from '../src/compiler.js'
import { draftConcept } from '../src/concept-drafting.js'
import { createLocalHost } from '../src/host/local-host.js'
import { createFileSystemStore } from '../src/source-store.js'
import { applyBatch } from '../src/tools/apply.js'
import { emitYaml } from '../src/yaml-emission.js'
import { loadWorkspaceManifest } from '../src/workspace.js'
import type { VisualServerFrame } from '../src/adapters/visual/wire.js'
import type { YarramateOperation } from '../src/operations.js'

/**
 * #611 through the seam: a workspace on disk with two model documents on two
 * profiles, the model built the way a host builds it, and the answer applied
 * through the real apply path.
 *
 * The manifest and its documents sit in a SUBFOLDER on purpose. What the form
 * hands back as a document is what `VisualRenderedModel.documents` spells, so
 * `authorIn` has to be spelled the same way or no document ever matches.
 */
const MANIFEST = 'arch/workspace.yaml'
const FIRST = 'arch/docs/first.yaml'
const SECOND = 'arch/docs/second.yaml'

const files: Readonly<Record<string, string>> = {
  [MANIFEST]: `format: yarramate/workspace/v1
id: two-profiles
documents:
  - docs/first.yaml
  - docs/second.yaml
profiles:
  - profiles/*.yaml
projections: []
adapterMappings: []
evidence: []
`,
  'arch/profiles/first.yaml': `format: yarramate/profile/v1
id: acme/first
version: "1.0"
extends: yarramate/core@0.1
conceptKinds:
  - id: service
    name: Service
    parent: yarramate/core@0.1#applicationComponent
relationshipKinds: []
`,
  'arch/profiles/second.yaml': `format: yarramate/profile/v1
id: acme/second
version: "1.0"
extends: yarramate/core@0.1
conceptKinds:
  - id: mule-api
    name: Mule API
    parent: yarramate/core@0.1#applicationInterface
relationshipKinds: []
`,
  [FIRST]: `format: yarramate/v1
id: first
profile: acme/first@1.0
concepts:
  - id: checkout
    kind: service
    name: Checkout
relationships: []
`,
  [SECOND]: `format: yarramate/v1
id: second
profile: acme/second@1.0
concepts:
  - id: gateway
    kind: mule-api
    name: Gateway
relationships: []
`,
}

describe('which documents can author a kind (#611)', () => {
  let cwd: string

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'yarramate-author-in-'))
    for (const [path, source] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true })
      writeFileSync(join(cwd, path), source)
    }
  })
  afterEach(() => rmSync(cwd, { recursive: true, force: true }))

  const resolved = () => {
    const loaded = loadWorkspaceManifest(
      { path: MANIFEST, source: files[MANIFEST]! },
      cwd,
    )
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.diagnostics))
    return loaded.workspace
  }

  const readyModel = (
    extra: { readonly defaultDocument?: string } = {},
    workspace = resolved(),
  ) => {
    const frames: VisualServerFrame[] = []
    const host = createLocalHost({
      store: createFileSystemStore(cwd),
      workspace,
      ...extra,
    })
    host.open({
      frame: (frame) => frames.push(frame),
      connected: () => {},
      lost: () => {},
      session: () => ({ lastSequence: 0, closed: false }),
    })
    const ready = frames[0]
    if (ready?.kind !== 'ready') throw new Error('host did not open ready')
    return ready.snapshot.model
  }

  const authorIn = (label: string) =>
    readyModel().vocabulary.conceptKinds.find((kind) => kind.label === label)
      ?.authorIn

  it('spells every document as the model lists them, under the subfolder', () => {
    const model = readyModel()
    expect(model.documents).toEqual([FIRST, SECOND])
    // Not merely "some document": the exact strings, or no document matches.
    for (const kind of model.vocabulary.conceptKinds) {
      for (const path of kind.authorIn ?? []) {
        expect(model.documents).toContain(path)
      }
    }
  })

  it('lists only the document whose profile declares a kind', () => {
    expect(authorIn('service')).toEqual([FIRST])
    expect(authorIn('mule-api')).toEqual([SECOND])
  })

  it('lists every document for a kind both profiles hold through core', () => {
    expect(authorIn('applicationComponent')).toEqual([FIRST, SECOND])
  })

  it('carries the default document a host names onto the frame', () => {
    const model = readyModel({ defaultDocument: SECOND })
    expect(model.defaultDocument).toBe(SECOND)
    // A kind both documents can hold: the default is a real choice here.
    expect(
      model.vocabulary.conceptKinds.find(
        (kind) => kind.label === 'applicationComponent',
      )?.authorIn,
    ).toEqual([FIRST, SECOND])
    expect('defaultDocument' in readyModel()).toBe(false)
  })

  it('treats a listed document the compile never saw as unknown, per kind', () => {
    const workspace = resolved()
    rmSync(join(cwd, SECOND))
    const model = readyModel({}, workspace)
    const authorsOf = (label: string) =>
      model.vocabulary.conceptKinds.find((kind) => kind.label === label)
        ?.authorIn
    expect(model.documents).toEqual([FIRST, SECOND])
    // Its own document, plus the unknown one; never the known one that cannot.
    expect(authorsOf('service')).toEqual([FIRST, SECOND])
    expect(authorsOf('mule-api')).toEqual([SECOND])
  })

  it('lands what the form would stage for a kind only one profile declares', () => {
    const model = readyModel()
    const kind = model.vocabulary.conceptKinds.find(
      (option) => option.label === 'mule-api',
    )!
    const [document] = kind.authorIn!
    const draft = draftConcept(
      model.graph,
      { name: 'Orders API', kind: kind.label, document: document! },
      model.vocabulary.conceptKinds.map((option) => option.label),
      [],
    ) as YarramateOperation

    const landed = applyBatch(
      { store: createFileSystemStore(cwd), workspace: resolved() },
      emitYaml({ format: 'yarramate/operations/v1', operations: [draft] }),
    )
    expect(landed.ok).toBe(true)
    expect(
      createFileSystemStore(cwd).read(SECOND)?.source,
    ).toContain('id: orders-api')
  })

  it('refuses the same kind forced into a document whose profile lacks it', () => {
    const model = readyModel()
    const draft = draftConcept(
      model.graph,
      { name: 'Orders API', kind: 'mule-api', document: FIRST },
      model.vocabulary.conceptKinds.map((option) => option.label),
      [],
    ) as YarramateOperation

    const landed = applyBatch(
      { store: createFileSystemStore(cwd), workspace: resolved() },
      emitYaml({ format: 'yarramate/operations/v1', operations: [draft] }),
    )
    expect(landed.ok).toBe(false)
    expect(JSON.stringify(landed)).toContain('YM401')
  })

  it('knows nothing of a document whose profile does not resolve', () => {
    const result = compileWorkspaceWithProfileContext([
      {
        path: 'orphan.yaml',
        source: `format: yarramate/v1
id: orphan
profile: nobody/home@1.0
concepts: []
relationships: []
`,
      },
    ])
    expect(result.ok).toBe(false)
    // No compile, no context: it cannot be reported as able to author anything.
    expect('profileContext' in result).toBe(false)
  })
})
