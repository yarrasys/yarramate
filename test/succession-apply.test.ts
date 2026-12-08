import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFileSystemStore } from '../src/source-store.js'
import { applyBatch } from '../src/tools/apply.js'
import { loadWorkspaceManifest } from '../src/workspace.js'

/**
 * YM316 at apply's compile gate. `update-concept` APPENDS to `supersedes`, so
 * an agent appending a predecessor the list already names produced the
 * duplicate this refuses (#606), whichever form the appended entry takes.
 */
const MANIFEST = 'workspace.yaml'
const DOCUMENT = 'architecture/main.yaml'
const original = `format: yarramate/v1
id: main
profile: yarramate/core@0.1
concepts:
  - id: zoekt
    kind: applicationComponent
    name: Zoekt
    supersedes:
      - subject: es-indexer
        inRespectOf: code search
  - id: es-indexer
    kind: applicationComponent
    name: ES indexer
  - id: grep-service
    kind: applicationComponent
    name: Grep service
relationships: []
`
const files: Readonly<Record<string, string>> = {
  [MANIFEST]: `format: yarramate/workspace/v1
id: succession-once
documents:
  - ${DOCUMENT}
profiles: []
projections: []
adapterMappings: []
evidence: []
`,
  [DOCUMENT]: original,
}

const appending = (predecessor: string) => `format: yarramate/operations/v1
operations:
  - op: update-concept
    document: ${DOCUMENT}
    concept:
      id: zoekt
      supersedes:
        - ${predecessor}
`

describe('apply refuses appending a predecessor already named (YM316)', () => {
  let cwd: string
  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'yarramate-succession-once-'))
    for (const [path, source] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true })
      writeFileSync(join(cwd, path), source)
    }
  })
  afterEach(() => rmSync(cwd, { recursive: true, force: true }))

  const apply = (operations: string) => {
    const loaded = loadWorkspaceManifest(
      { path: MANIFEST, source: files[MANIFEST]! },
      cwd,
    )
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.diagnostics))
    return applyBatch(
      { store: createFileSystemStore(cwd), workspace: loaded.workspace },
      operations,
    )
  }
  const onDisk = () => readFileSync(join(cwd, DOCUMENT), 'utf8')

  it('still appends a different predecessor (a merge)', () => {
    const landed = apply(appending('grep-service'))
    expect(landed.ok).toBe(true)
    expect(onDisk()).toContain('- grep-service')
  })

  it('refuses a bare entry for a predecessor named scoped, and writes nothing', () => {
    const landed = apply(appending('es-indexer'))
    expect(landed.ok).toBe(false)
    if (landed.ok) return
    expect(JSON.stringify(landed)).toContain('YM316')
    expect(onDisk()).toBe(original)
  })

  it('refuses a scoped entry for a predecessor already named, and writes nothing', () => {
    const landed = apply(
      appending('{ subject: es-indexer, inRespectOf: commit search }'),
    )
    expect(landed.ok).toBe(false)
    if (landed.ok) return
    expect(JSON.stringify(landed)).toContain('YM316')
    expect(onDisk()).toBe(original)
  })
})
