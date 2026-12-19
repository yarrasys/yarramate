import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildVisualSessionRequest } from '../src/adapters/visual/request.js'
import { runCli } from '../src/cli.js'
import { loadWorkspaceManifest } from '../src/index.js'
import { resolveWorkspaceFrom } from '../src/tools-entry.js'

// #640, ADR 0173: one top-level key, `adopter:`, a map the adopter owns and
// YarraMate never looks inside. Every other unknown top-level key is still
// YM201, with a hint that says where a key of one's own goes.

const repositoryRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')

const HINT = 'keys of your own go under "adopter:"'

const document = `format: yarramate/v1
id: main
profile: yarramate/core@0.1
concepts:
  - id: checkout
    kind: applicationComponent
    name: Checkout
relationships: []
`

const projection = `format: yarramate/projection/v1
id: everything
version: "1.0"
query:
  subjects:
    - checkout
`

const BASE =
  'format: yarramate/workspace/v1\n' +
  'id: adopter-fixture\n' +
  'documents:\n' +
  '  - architecture/main.yaml\n' +
  'profiles: []\n' +
  'projections:\n' +
  '  - projections/*.yaml\n' +
  'adapterMappings: []\n' +
  'evidence: []\n'

const ADOPTER_BLOCK =
  '# adopter-owned, travels with the manifest\n' +
  'adopter:\n' +
  '  templates:   # a list the adopter\'s own loader reads\n' +
  '    - templates/hld.md\n' +
  '    - templates/lld.md\n' +
  '  nested:\n' +
  '    deeper: { a: [1, 2, { b: null }], c: true }\n' +
  '  documents: not-a-list-and-not-checked\n' +
  '  coverage: 7\n'

let cwd: string

const write = (relative: string, source: string): void => {
  const absolute = join(cwd, relative)
  mkdirSync(join(absolute, '..'), { recursive: true })
  writeFileSync(absolute, source, 'utf8')
}

/** A workspace under `.yarramate/` like `init` makes, with the given manifest. */
const workspaceWith = (manifestSource: string): void => {
  write('.yarramate/workspace.yaml', manifestSource)
  write('.yarramate/architecture/main.yaml', document)
  write('.yarramate/projections/everything.yaml', projection)
  write('.yarramate/templates/hld.md', '# hld\n')
}

const MANIFEST = '.yarramate/workspace.yaml'
const manifestBytes = (): string => readFileSync(join(cwd, MANIFEST), 'utf8')

const load = (source: string) =>
  loadWorkspaceManifest({ path: MANIFEST, source }, cwd)

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'yarramate-adopter-key-'))
  workspaceWith(BASE)
})

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true })
})

describe('the schema: one map the adopter owns', () => {
  const accepted: readonly [string, string][] = [
    ['templates as a list', 'adopter:\n  templates:\n    - a.md\n    - b.md\n'],
    ['an empty map', 'adopter: {}\n'],
    ['a map with a nested map and lists', 'adopter:\n  x:\n    y: [1, [2, 3], { z: null }]\n'],
    ['keys named like real ones', 'adopter:\n  documents: nope\n  profiles: 3\n  coverage: [a]\n  adopter: {}\n'],
    ['any scalar values', 'adopter:\n  a: 1\n  b: false\n  c: ~\n  d: "text"\n'],
    ['keys that are not slugs', 'adopter:\n  "Any Key": 1\n  "x-y": 2\n  Capital: 3\n'],
  ]
  it.each(accepted)('accepts %s', (_name, block) => {
    const result = load(BASE + block)
    expect(result.ok, JSON.stringify(!result.ok && result.diagnostics)).toBe(true)
  })

  const refused: readonly [string, string, string][] = [
    ['a string', 'adopter: a string\n', 'must be object'],
    ['a list', 'adopter:\n  - a\n', 'must be object'],
    ['null', 'adopter:\n', 'must be object'],
    ['a number', 'adopter: 3\n', 'must be object'],
  ]
  it.each(refused)('refuses adopter as %s', (_name, block, why) => {
    const result = load(BASE + block)
    expect(result.ok).toBe(false)
    if (result.ok) return
    const [first] = result.diagnostics
    expect(first).toMatchObject({ code: 'YM201', pointer: '/adopter' })
    expect(first!.message).toContain(why)
    // Not an unknown-key diagnostic, so no hint on it.
    expect(first!.message).not.toContain(HINT)
  })

  const unknown: readonly [string, string][] = [
    ['Adopter', 'Adopter:\n  a: 1\n'],
    ['adopters', 'adopters:\n  a: 1\n'],
    ['adoptor', 'adoptor:\n  a: 1\n'],
    ['x-templates', 'x-templates:\n  - a.md\n'],
    ['templates', 'templates:\n  - a.md\n'],
    ['extensions', 'extensions:\n  a: 1\n'],
    ['documnts (a typo of a real key)', 'documnts:\n  - a.yaml\n'],
    ['coverge (a typo of a real key)', 'coverge:\n  - a\n'],
    ['output', 'output: graph.json\n'],
  ]
  it.each(unknown)('still refuses the top-level key %s, naming it and the hint', (key, block) => {
    const result = load(BASE + block)
    expect(result.ok).toBe(false)
    if (result.ok) return
    const name = key.split(' ')[0]!
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'YM201',
        message: `Property "${name}" is not allowed (${HINT})`,
        pointer: `/${name}`,
      }),
    ])
  })

  it('does not look inside the map: a typo of a real key in there is accepted', () => {
    // The consequence ADR 0173 states: the map is the adopter's, unchecked.
    expect(load(BASE + 'adopter:\n  documnts: [a]\n  coverge: [b]\n').ok).toBe(true)
  })

  it('keeps every other diagnostic exactly as it was', () => {
    // A required key missing, and a wrong type, carry no hint.
    const missing = load('format: yarramate/workspace/v1\nid: x\n')
    expect(missing.ok).toBe(false)
    if (!missing.ok) {
      for (const diagnostic of missing.diagnostics) {
        expect(diagnostic.message).not.toContain(HINT)
      }
    }
    const wrongType = load(BASE + 'coverage: not-a-list\n')
    expect(wrongType.ok).toBe(false)
    if (!wrongType.ok) expect(wrongType.diagnostics[0]!.message).not.toContain(HINT)
  })

  it('names the hint on the manifest only: a projection with an unknown key reads as before', () => {
    write('.yarramate/projections/everything.yaml', projection + 'output: x\n')
    workspaceWith(BASE + ADOPTER_BLOCK)
    write('.yarramate/projections/everything.yaml', projection + 'output: x\n')
    const checked = runCli(['check', MANIFEST], cwd)
    expect(checked.exitCode).toBe(1)
    const output = checked.stdout + checked.stderr
    expect(output).toContain('Property "output" is not allowed')
    expect(output).not.toContain(HINT)
  })
})

describe('the library: the map comes back in the manifest, never in the resolved workspace', () => {
  it('returns the map whole in WorkspaceManifestResult.manifest', () => {
    workspaceWith(BASE + ADOPTER_BLOCK)
    const result = load(manifestBytes())
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
    expect(result.manifest.adopter).toEqual({
      templates: ['templates/hld.md', 'templates/lld.md'],
      nested: { deeper: { a: [1, 2, { b: null }], c: true } },
      documents: 'not-a-list-and-not-checked',
      coverage: 7,
    })
  })

  it('never carries it into ResolvedWorkspace, and nothing in the map is resolved or required to exist', () => {
    workspaceWith(BASE + 'adopter:\n  templates: [templates/missing.md, ../outside.md, /abs.md]\n')
    const result = load(manifestBytes())
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
    expect(Object.keys(result.workspace)).not.toContain('adopter')
    expect(JSON.stringify(result.workspace)).not.toContain('missing.md')
    expect(result.manifest.adopter).toEqual({
      templates: ['templates/missing.md', '../outside.md', '/abs.md'],
    })
  })

  it('has no adopter on a manifest without one', () => {
    const result = load(BASE)
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
    expect('adopter' in result.manifest).toBe(false)
  })

  it('resolves the same workspace over a file list (resolveWorkspaceFrom), with or without the map', () => {
    const listed = [
      '.yarramate/architecture/main.yaml',
      '.yarramate/projections/everything.yaml',
      '.yarramate/templates/hld.md',
    ]
    const plain = resolveWorkspaceFrom({ path: MANIFEST, source: BASE }, listed)
    const withMap = resolveWorkspaceFrom(
      { path: MANIFEST, source: BASE + ADOPTER_BLOCK },
      listed,
    )
    if (!plain.ok || !withMap.ok) throw new Error('did not resolve')
    expect(withMap.workspace).toEqual(plain.workspace)
    expect(withMap.manifest.adopter).toMatchObject({ nested: { deeper: { c: true } } })
    const refused = resolveWorkspaceFrom(
      { path: MANIFEST, source: BASE + 'templates:\n  - a.md\n' },
      listed,
    )
    expect(refused.ok).toBe(false)
  })
})

describe('the CLI: every command exits as it does without the key', () => {
  const OPS = `format: yarramate/operations/v1
operations:
  - op: add-concept
    document: architecture/main.yaml
    concept:
      id: billing
      kind: applicationComponent
      name: Billing
`
  // Each command is run twice, on a workspace without the key and on one with
  // it and comments, and the pair must agree on the exit code and the output
  // (paths in the output are relative to the workspace, so they agree too).
  const commands: readonly [string, (out: string) => string[]][] = [
    ['check', () => ['check', MANIFEST]],
    ['ask', () => ['ask', MANIFEST]],
    ['ask --subjects', () => ['ask', MANIFEST, '--subjects']],
    ['ask --kinds', () => ['ask', MANIFEST, '--kinds']],
    ['ask --next', () => ['ask', MANIFEST, '--next']],
    ['ask --open', () => ['ask', MANIFEST, '--open']],
    ['ask --where', () => ['ask', MANIFEST, '--where', 'checkout']],
    ['ask --advise', () => ['ask', MANIFEST, '--advise', 'checkout']],
    ['ask <free text>', () => ['ask', MANIFEST, 'checkout']],
    ['design', () => ['design', MANIFEST]],
    ['reconcile', () => ['reconcile', MANIFEST]],
    ['export graph', (out) => ['export', 'graph', MANIFEST, '--out', join(out, 'graph.json')]],
    ['export rtm', (out) => ['export', 'rtm', MANIFEST, '--out', join(out, 'rtm')]],
    ['export governance', (out) => ['export', 'governance', MANIFEST, '--out', join(out, 'gov')]],
    ['export markdown', (out) => ['export', 'markdown', '.yarramate/projections/everything.yaml', MANIFEST, '--out', join(out, 'm.md')]],
  ]
  const outcome = (manifestSource: string, argv: (out: string) => string[]) => {
    workspaceWith(manifestSource)
    const out = join(cwd, 'out')
    rmSync(out, { recursive: true, force: true })
    mkdirSync(out, { recursive: true })
    const result = runCli(argv(out), cwd)
    return {
      exitCode: result.exitCode,
      output: (result.stdout + result.stderr).split(out).join('<out>'),
    }
  }

  it.each(commands)('%s', (_name, argv) => {
    const control = outcome(BASE, argv)
    const withKey = outcome(BASE + ADOPTER_BLOCK, argv)
    expect(withKey).toEqual(control)
    // The control is a real answer, not a refusal both sides share.
    expect(control.output).not.toContain('YM201')
  })

  it('check passes, and says so, on a manifest with the map and comments', () => {
    workspaceWith(BASE + ADOPTER_BLOCK)
    const result = runCli(['check', MANIFEST], cwd)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('no errors')
  })

  it('apply writes the document and leaves the manifest bytes identical', () => {
    workspaceWith(BASE + ADOPTER_BLOCK)
    write('ops.yaml', OPS)
    const before = manifestBytes()
    const result = runCli(['apply', 'ops.yaml', MANIFEST], cwd)
    expect(result.exitCode, result.stdout + result.stderr).toBe(0)
    expect(readFileSync(join(cwd, '.yarramate/architecture/main.yaml'), 'utf8')).toContain('billing')
    expect(manifestBytes()).toBe(before)
  })

  it('an operation aimed at the manifest is refused and the manifest is unchanged', () => {
    workspaceWith(BASE + ADOPTER_BLOCK)
    write('ops.yaml', OPS.replace('architecture/main.yaml', 'workspace.yaml'))
    const before = manifestBytes()
    const result = runCli(['apply', 'ops.yaml', MANIFEST], cwd)
    expect(result.exitCode).toBe(1)
    expect(result.stdout + result.stderr).toContain('YM912')
    expect(manifestBytes()).toBe(before)
  })

  it('a manifest with a typo of a real key beside the map is still refused, with the hint', () => {
    workspaceWith(BASE + ADOPTER_BLOCK + 'documnts:\n  - a.yaml\n')
    const result = runCli(['check', MANIFEST], cwd)
    expect(result.exitCode).toBe(1)
    expect(result.stdout + result.stderr).toContain(
      `Property "documnts" is not allowed (${HINT})`,
    )
  })
})

describe('the adapters: a visual request and the MCP tools accept it', () => {
  it('buildVisualSessionRequest (yarramate-visual request) builds the same request with the map', () => {
    const plain = buildVisualSessionRequest({ cwd })
    workspaceWith(BASE + ADOPTER_BLOCK)
    const withMap = buildVisualSessionRequest({ cwd })
    if (!plain.ok || !withMap.ok) {
      throw new Error(JSON.stringify([plain, withMap]))
    }
    expect(withMap.request).toEqual(plain.request)
  })

  it('buildVisualSessionRequest still refuses a top-level key it does not know', () => {
    workspaceWith(BASE + 'templates:\n  - a.md\n')
    const built = buildVisualSessionRequest({ cwd })
    expect(built.ok).toBe(false)
    if (built.ok) return
    expect(built.diagnostics[0]!.message).toBe(
      `Property "templates" is not allowed (${HINT})`,
    )
  })

  const dist = join(repositoryRoot, 'dist/adapters/mcp-cli.js')
  const mcp = (args: Record<string, unknown>, tool: string) => {
    const lines = execFileSync(process.execPath, [dist], {
      cwd,
      encoding: 'utf8',
      input:
        [
          { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } },
          { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } },
        ]
          .map((request) => JSON.stringify(request))
          .join('\n') + '\n',
    })
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: number; result: { isError: boolean; content: { text: string }[] } })
    return lines.find((line) => line.id === 2)!.result
  }
  // dist/ is built by `pnpm verify` before the tests run (the other MCP tests
  // here read it the same way).
  const mcpIt = statSafe(dist) ? it : it.skip
  mcpIt('the MCP tools check and ask accept a manifest with the map', () => {
    workspaceWith(BASE + ADOPTER_BLOCK)
    for (const tool of ['yarramate_check', 'yarramate_ask']) {
      const result = mcp({ workspace: join(cwd, MANIFEST) }, tool)
      expect(result.isError, `${tool}: ${result.content[0]!.text}`).toBe(false)
    }
  })
  mcpIt('the MCP tools still refuse an unknown key, with the hint', () => {
    workspaceWith(BASE + 'templates:\n  - a.md\n')
    const result = mcp({ workspace: join(cwd, MANIFEST) }, 'yarramate_check')
    expect(result.isError).toBe(true)
    const body = JSON.parse(result.content[0]!.text) as { diagnostics: { code: string; message: string }[] }
    expect(body.diagnostics[0]).toMatchObject({
      code: 'YM201',
      message: `Property "templates" is not allowed (${HINT})`,
    })
  })
})

function statSafe(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

describe('only init writes the manifest', () => {
  // The decision in ADR 0173: nothing writes a manifest after `init` created
  // it, which is what lets the map and its comments stay as written. A new
  // writer has to be a decision, so it has to fail here first.
  const walk = (directory: string): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name)
      return entry.isDirectory()
        ? walk(path)
        : /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.generated.ts')
          ? [path]
          : []
    })
  // A write, rename or copy call whose destination argument names the manifest.
  const WRITE_CALL = /\b(?:writeFileSync|writeFile|appendFileSync|appendFile|renameSync|rename|copyFileSync|copyFile|createWriteStream)\(\s*([^,)]*)/g

  it('no source file but cli.ts writes to a path that names the manifest', () => {
    const offenders: string[] = []
    const writers: string[] = []
    for (const file of walk(join(repositoryRoot, 'src'))) {
      const source = readFileSync(file, 'utf8')
      for (const [, destination] of source.matchAll(WRITE_CALL)) {
        if (/manifest|workspace\.ya?ml/i.test(destination!)) {
          writers.push(file.slice(repositoryRoot.length + 1))
          if (!file.endsWith('src/cli.ts')) offenders.push(`${file}: ${destination}`)
        }
      }
    }
    expect(offenders).toEqual([])
    // And it is exactly one write in cli.ts: init's.
    expect(writers).toEqual(['src/cli.ts'])
    expect(readFileSync(join(repositoryRoot, 'src/cli.ts'), 'utf8')).toMatch(
      /writeFileSync\(\s*manifestPath,\s*'format: yarramate\/workspace\/v1\\n'/,
    )
  })

  it('init refuses to overwrite a manifest, so a map written later is never replaced', () => {
    workspaceWith(BASE + ADOPTER_BLOCK)
    const before = manifestBytes()
    const result = runCli(['init', '.'], cwd)
    expect(result.exitCode).toBe(2)
    expect(manifestBytes()).toBe(before)
  })
})
