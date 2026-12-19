import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url))

// `--ignore-scripts` because `prepack` is `pnpm build`, and a build here
// rewrites the repository's `dist/` underneath every other test file that
// reads it: `vite build` empties `dist/visual-app-lib` before rewriting it,
// so a concurrent reader sees the gap and fails on an artifact that exists
// either side of it. `verify` builds before it tests, so the tree this packs
// is already the built one, and `prepack` itself is asserted below by
// declaration rather than by running it.
//
// npm's own output still shares stdout with the JSON report, so parse from
// the array delimiter rather than the first byte. Returns the tarball path.
const packTarball = (destination: string): string => {
  const stdout = execFileSync(
    'npm',
    ['pack', '--json', '--ignore-scripts', '--pack-destination', destination],
    {
      cwd: repositoryRoot,
      encoding: 'utf8',
      env: { ...process.env, npm_config_cache: join(destination, 'npm-cache') },
    },
  )
  const report = JSON.parse(stdout.slice(stdout.indexOf('[')))
  return join(destination, report[0].filename)
}

describe('consumer package contract', () => {
  it('declares a narrow runtime, schema, skill, and consumer-document surface', () => {
    const packageJson = JSON.parse(
      readFileSync(join(repositoryRoot, 'package.json'), 'utf8'),
    )

    expect(packageJson.files).toEqual([
      'dist',
      'assets/likec4',
      'schema',
      'catalogues',
      'profiles',
      'skills/yarramate-architecture',
      'docs/CONSUMING-YARRAMATE.md',
      // The floor belongs in the package for the same reason the consumer
      // guide does: it is written for an adopter, and an adopter arrives
      // through npm. Left in the repository it sat exactly where the people
      // it is for would not find it, which is the condition it exists to end.
      'docs/MODEL-FLOOR.md',
      // The catalogue-authoring reference, by the same test. 1.14.0 recorded
      // an adopter's answered question here rather than only on the issue,
      // on the grounds that a decision living on a closed issue is one the
      // next adopter re-asks — and then did not ship the file, so it reached
      // nobody. The release notes claimed it did.
      'docs/INTERROGATION.md',
      // The four these three cite BY PATH. A shipped document that names a
      // document you do not have is worse than one that stays silent: it
      // tells the reader where to look and the place is not there. None of
      // these is a new commitment; each was already normative and merely
      // unreachable. `test/shipped-docs.test.ts` holds the property that
      // makes this list the right length — the shipped set is closed under
      // reference — so the next document added here brings whatever it cites.
      'docs/NATIVE-DOCUMENT.md',
      'docs/SEMANTIC-GRAPH.md',
      'docs/EVIDENCE.md',
      'docs/ARCHITECTURE-STATES.md',
    ])
    expect(packageJson.scripts.prepack).toBe('pnpm build')
    expect(
      packageJson.exports['./skill/yarramate-architecture'],
    ).toBe('./skills/yarramate-architecture/SKILL.md')
    expect(
      packageJson.exports['./schema/reconciliation-report'],
    ).toBe('./schema/yarramate-reconciliation-report.schema.json')
    expect(packageJson.bin['yarramate-visual']).toBe(
      'dist/adapters/visual-cli.js',
    )
    expect(packageJson.files).toContain('dist')
    expect(
      packageJson.exports['./schema/visual-diagnostic-result'],
    ).toBe('./schema/yarramate-visual-diagnostic-result.schema.json')
    expect(packageJson.exports['./visual-app']).toEqual({
      types: './dist/visual-app-lib/editor.d.ts',
      import: './dist/visual-app-lib/editor.js',
    })
    expect(packageJson.exports['./visual-app/styles.css']).toBe(
      './dist/visual-app-lib/styles.css',
    )

    const consumerGuide = readFileSync(
      join(repositoryRoot, 'docs/CONSUMING-YARRAMATE.md'),
      'utf8',
    )
    expect(consumerGuide).toContain(
      'npx skills add yarrasys/yarramate --skill yarramate-architecture',
    )
    expect(consumerGuide).toContain('yarramate init .')
    expect(consumerGuide).toContain('visually explain')
    expect(consumerGuide).toContain('diagram-only mode')
    expect(consumerGuide).toContain('yarramate-visual')
    expect(consumerGuide).not.toContain('pnpm exec yarramate')

    const visualGuide = readFileSync(
      join(
        repositoryRoot,
        'skills/yarramate-architecture/references/visual-conversations.md',
      ),
      'utf8',
    )
    // The journey a consumer follows: transcribe the workspace into a request,
    // then land reviewer edits through `apply`. No compiler shell-out survives.
    expect(visualGuide).toContain('yarramate-visual request')
    expect(visualGuide).toContain('changeset.commit')
    expect(visualGuide).toContain('the same `apply` write path')
    expect(visualGuide).not.toContain('node_modules/.bin/likec4')
  })

  it('packs only a self-contained consumer surface', { timeout: 30_000 }, () => {
    const parent = mkdtempSync(join(tmpdir(), 'yarramate-package-'))
    try {
      const archive = packTarball(parent)
      const files = execFileSync('tar', ['-tzf', archive], {
        encoding: 'utf8',
      }).trim().split('\n')

      expect(files).toContain('package/dist/cli.js')
      expect(files).toContain('package/assets/likec4/specification.likec4')
      expect(files).toContain('package/schema/yarramate-document.schema.json')
      expect(files).toContain('package/profiles/yarramate-policy.yaml')
      expect(files).toContain('package/catalogues/core-enrichment.yaml')
      expect(files).toContain(
        'package/schema/yarramate-reconciliation-report.schema.json',
      )
      expect(files).toContain(
        'package/skills/yarramate-architecture/SKILL.md',
      )
      expect(files).toContain(
        'package/skills/yarramate-architecture/references/native-authoring.md',
      )
      expect(files).toContain(
        'package/skills/yarramate-architecture/references/visual-conversations.md',
      )
      expect(files).toContain('package/dist/adapters/visual-cli.js')
      expect(files).toContain('package/dist/visual-app-lib/editor.js')
      expect(files).toContain('package/dist/visual-app-lib/editor.d.ts')
      expect(files).toContain('package/dist/visual-app-lib/styles.css')
      expect(files).toContain('package/dist/visual-app/index.html')
      // The eleven standalone visual documents a consumer validates against,
      // each exported under `./schema/visual-*`.
      for (const schema of [
        'session-request',
        'session-started',
        'session-descriptor',
        'event',
        'response',
        'model',
        'graph',
        'handoff',
        'layout',
        'status',
        'diagnostic-result',
      ]) {
        expect(files).toContain(
          `package/schema/yarramate-visual-${schema}.schema.json`,
        )
      }
      expect(files).toContain('package/docs/CONSUMING-YARRAMATE.md')
      expect(
        files.some((file) =>
          [
            'package/src/',
            'package/test/',
            'package/.yarramate/',
          ].some((prefix) => file.startsWith(prefix)),
        ),
      ).toBe(false)
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })

  it(
    'runs both journey primitives from the packed CLI in a clean consumer project',
    { timeout: 30_000 },
    () => {
    const consumer = mkdtempSync(
      join(repositoryRoot, 'node_modules/.yarramate-consumer-'),
    )
    try {
      const archive = packTarball(consumer)
      const packagePath = join(consumer, 'node_modules/yarramate')
      mkdirSync(packagePath, { recursive: true })
      execFileSync(
        'tar',
        [
          '-xzf',
          archive,
          '-C',
          packagePath,
          '--strip-components=1',
        ],
      )
      const binDirectory = join(consumer, 'node_modules/.bin')
      mkdirSync(binDirectory, { recursive: true })
      const cli = join(binDirectory, 'yarramate')
      chmodSync(join(packagePath, 'dist/cli.js'), 0o755)
      symlinkSync('../yarramate/dist/cli.js', cli)
      const likec4Cli = join(binDirectory, 'yarramate-likec4')
      chmodSync(join(packagePath, 'dist/adapters/likec4-cli.js'), 0o755)
      symlinkSync('../yarramate/dist/adapters/likec4-cli.js', likec4Cli)
      const graphifyCli = join(binDirectory, 'yarramate-graphify')
      chmodSync(join(packagePath, 'dist/adapters/graphify-cli.js'), 0o755)
      symlinkSync(
        '../yarramate/dist/adapters/graphify-cli.js',
        graphifyCli,
      )
      const mcpCli = join(binDirectory, 'yarramate-mcp')
      chmodSync(join(packagePath, 'dist/adapters/mcp-cli.js'), 0o755)
      symlinkSync('../yarramate/dist/adapters/mcp-cli.js', mcpCli)
      const visualCli = join(binDirectory, 'yarramate-visual')
      chmodSync(join(packagePath, 'dist/adapters/visual-cli.js'), 0o755)
      symlinkSync('../yarramate/dist/adapters/visual-cli.js', visualCli)
      const run = (args: readonly string[]) =>
        execFileSync(cli, args, {
          cwd: consumer,
          encoding: 'utf8',
        })

      expect(run(['init', '.'])).toBe(
        'Created .yarramate/architecture/main.yaml and .yarramate/workspace.yaml\n' +
          'Created AGENTS.md with the YarraMate pointer\n' +
          'Created CLAUDE.md with the YarraMate pointer\n',
      )
      writeFileSync(
        join(consumer, '.yarramate/architecture/main.yaml'),
        `format: yarramate/v1
id: consumer
profile: yarramate/core@0.1
states:
  - id: baseline
    kind: baseline
    name: Before implementation
  - id: target
    kind: target
    name: Target solution
    after: baseline
concepts:
  - id: australia-only
    kind: constraint
    name: Australian data residency
  - id: delivery-api
    kind: applicationComponent
    name: Delivery API
    status: planned
    presentIn: [target]
  - id: delivery-data
    kind: dataObject
    name: Delivery data
    status: planned
    constraints:
      - id: residency
        ref: australia-only
    presentIn: [target]
relationships:
  - id: api-accesses-data
    kind: access
    from: delivery-api
    to: delivery-data
    mode: read-write
    presentIn: [target]
`,
      )
      mkdirSync(join(consumer, '.yarramate/projections'))
      mkdirSync(join(consumer, '.yarramate/evidence'))
      writeFileSync(
        join(consumer, '.yarramate/projections/target.yaml'),
        `format: yarramate/projection/v1
id: consumer-target
version: "1.0"
query:
  subjects:
    - delivery-api
    - delivery-data
  states:
    - target
  relationships: between
`,
      )
      writeFileSync(
        join(consumer, 'implementation.ts'),
        'export const deliveryApi = true\n',
      )
      writeFileSync(
        join(consumer, '.yarramate/evidence/repository.yaml'),
        `format: yarramate/evidence/v1
id: consumer-repository
version: "1.0"
provider: repository-inspection
observations:
  - subject: delivery-api
    result: confirmed
    evidence:
      uri: repo:implementation.ts
`,
      )
      writeFileSync(
        join(consumer, '.yarramate/workspace.yaml'),
        `format: yarramate/workspace/v1
id: consumer
documents:
  - architecture/*.yaml
profiles: []
projections:
  - projections/*.yaml
adapterMappings: []
evidence:
  - evidence/*.yaml
`,
      )

      expect(
        JSON.parse(run(['check', '.yarramate/workspace.yaml', '--json'])),
      ).toEqual({
        format: 'yarramate/check-result/v1',
        ok: true,
        diagnostics: [],
        counted: {
          documents: 1,
          concepts: 3,
          relationships: 1,
          states: 2,
        },
      })
      expect(
        JSON.parse(
          run([
            'ask',
            '.yarramate/workspace.yaml',
            '.yarramate/projections/target.yaml',
            '--json',
          ]),
        ).result.subjects,
      ).toEqual([
        { id: 'api-accesses-data', type: 'relationship' },
        { id: 'delivery-api', type: 'concept' },
        { id: 'delivery-data', type: 'concept' },
      ])
      const reconciliationReport = JSON.parse(
        run(['reconcile', '.yarramate/workspace.yaml']),
      )
      expect(reconciliationReport).toMatchObject({
        format: 'yarramate/reconciliation-report/v1',
        workspace: 'consumer',
        summary: {
          evidenceDocuments: 1,
          observations: 1,
          confirmed: 1,
          findings: 0,
        },
        findings: [],
      })
      // A report that never assessed artifact coverage says so (ADR 0130),
      // and this asserts it through the packed CLI, not the source tree.
      expect(reconciliationReport.notes).toContain(
        'Artifact coverage was not assessed: the workspace manifest declares no coverage scope.',
      )
      expect(
        JSON.parse(
          run([
            'ask',
            '.yarramate/workspace.yaml',
            '--compare',
            'baseline',
            'target',
            '--json',
          ]),
        ).comparison.added,
      ).toHaveLength(3)

      mkdirSync(join(consumer, '.yarramate/integrations/likec4'), {
        recursive: true,
      })
      writeFileSync(
        join(consumer, '.yarramate/integrations/likec4/mapping.yaml'),
        `format: yarramate/adapter-mapping/v1
id: consumer-likec4
version: "1.0"
adapter: likec4
mappings:
  - native: delivery-api
    external: deliveryApi
    type: concept
  - native: delivery-data
    external: deliveryData
    type: concept
  - native: api-accesses-data
    external: deliveryAccess
    type: relationship
`,
      )
      writeFileSync(
        join(consumer, '.yarramate/likec4-project.yaml'),
        `format: yarramate/likec4-project/v1
id: consumer
version: "1.0"
title: Consumer architecture
mapping: integrations/likec4/mapping.yaml
views:
  - projection: projections/target.yaml
`,
      )
      const likec4Project = spawnSync(
        likec4Cli,
        [
          'export-project',
          '.yarramate/likec4-project.yaml',
          '.yarramate-out/likec4',
          '.yarramate/workspace.yaml',
        ],
        {
          cwd: consumer,
          encoding: 'utf8',
        },
      )
      expect(likec4Project).toMatchObject({
        status: 0,
        stderr: '',
      })
      expect(
        readFileSync(
          join(consumer, '.yarramate-out/likec4/specification.likec4'),
          'utf8',
        ),
      ).toContain('specification')

      const likec4Invocation = spawnSync(likec4Cli, [], {
        cwd: consumer,
        encoding: 'utf8',
      })
      expect(likec4Invocation.status).toBe(2)
      expect(likec4Invocation.stderr).toContain('yarramate-likec4 check')
      const graphifyInvocation = spawnSync(graphifyCli, [], {
        cwd: consumer,
        encoding: 'utf8',
      })
      expect(graphifyInvocation.status).toBe(2)
      expect(graphifyInvocation.stderr).toContain(
        'yarramate-graphify observe',
      )

      const packedVersion = (
        JSON.parse(
          readFileSync(join(packagePath, 'package.json'), 'utf8'),
        ) as { version: string }
      ).version
      expect(run(['--version'])).toBe(`yarramate ${packedVersion}\n`)
      for (const [binary, name] of [
        [likec4Cli, 'yarramate-likec4'],
        [graphifyCli, 'yarramate-graphify'],
        [mcpCli, 'yarramate-mcp'],
        [visualCli, 'yarramate-visual'],
      ] as const) {
        expect(
          spawnSync(binary, ['--version'], {
            cwd: consumer,
            encoding: 'utf8',
          }),
        ).toMatchObject({
          status: 0,
          stdout: `${name} ${packedVersion}\n`,
          stderr: '',
        })
      }

      const requireFromConsumer = createRequire(
        join(consumer, 'consumer.js'),
      )
      expect(
        requireFromConsumer.resolve(
          'yarramate/skill/yarramate-architecture',
        ),
      ).toBe(join(packagePath, 'skills/yarramate-architecture/SKILL.md'))
      expect(
        requireFromConsumer.resolve(
          'yarramate/schema/reconciliation-report',
        ),
      ).toBe(
        join(
          packagePath,
          'schema/yarramate-reconciliation-report.schema.json',
        ),
      )
      expect(
        requireFromConsumer.resolve('yarramate/schema/workspace-comparison'),
      ).toBe(
        join(packagePath, 'schema/yarramate-workspace-comparison.schema.json'),
      )
      expect(
        requireFromConsumer.resolve('yarramate/schema/visual-handoff'),
      ).toBe(
        join(packagePath, 'schema/yarramate-visual-handoff.schema.json'),
      )

      for (const harness of ['.agents', '.claude']) {
        const skillDirectory = join(consumer, harness, 'skills')
        mkdirSync(skillDirectory, { recursive: true })
        const linkedSkill = join(skillDirectory, 'yarramate-architecture')
        symlinkSync(
          '../../node_modules/yarramate/skills/yarramate-architecture',
          linkedSkill,
        )
        expect(realpathSync(linkedSkill)).toBe(
          realpathSync(join(packagePath, 'skills/yarramate-architecture')),
        )
      }
    } finally {
      rmSync(consumer, { recursive: true, force: true })
    }
    },
  )

  it(
    'typechecks a local editor consumer without React',
    { timeout: 30_000 },
    () => {
      const consumer = mkdtempSync(
        join(tmpdir(), 'yarramate-editor-consumer-'),
      )
      try {
        const archive = packTarball(consumer)
        const packagePath = join(consumer, 'node_modules/yarramate')
        mkdirSync(packagePath, { recursive: true })
        execFileSync(
          'tar',
          [
            '-xzf',
            archive,
            '-C',
            packagePath,
            '--strip-components=1',
          ],
        )
        writeFileSync(
          join(consumer, 'editor.ts'),
          `import {
  createLocalHost,
  mountEditor,
  type EditorHost,
  type LocalHostOptions,
  type MountOptions,
  type MountedEditor,
  type OpenView,
  type RightSectionId,
} from 'yarramate/visual-app'
import { resolveWorkspaceFrom } from 'yarramate/tools'
import 'yarramate/visual-app/styles.css'

const options: LocalHostOptions = {
  store: {
    list: () => [],
    read: () => undefined,
    writeAll: () => ({ ok: true, revisions: new Map() }),
  },
  workspace: {
    id: 'consumer',
    documents: [],
    profiles: [],
    projections: [],
    adapterMappings: [],
    patterns: [],
    evidence: [],
    contracts: [],
  },
}
const host: EditorHost = createLocalHost(options)
const sections: readonly RightSectionId[] = ['properties', 'changes']
const mountOptions: MountOptions = { ...options, sections }
const mounted: MountedEditor = mountEditor(
  document.createElement('main'),
  mountOptions,
)

void host
// The shape the docs give: the manifest resolved over the store's own listing,
// its result unwrapped, a fresh workspace each call.
const manifest = { path: 'workspace.yaml', source: 'format: yarramate/workspace/v1' }
const refreshing: LocalHostOptions = {
  ...options,
  resolveWorkspace: () => {
    const resolved = resolveWorkspaceFrom(manifest, options.store.list())
    if (!resolved.ok) throw new Error('workspace did not resolve')
    return resolved.workspace
  },
}
const refreshingHost: EditorHost = createLocalHost(refreshing)
void refreshingHost
const refreshingMount: MountedEditor = mountEditor(document.createElement('main'), {
  ...refreshing,
  sections,
})
refreshingMount.unmount()
const saved: boolean = mounted.saveLayout()
void saved
const open: OpenView | null = mounted.view()
void open
const mountedWithView: MountedEditor = mountEditor(document.createElement('main'), {
  ...mountOptions,
  onViewChange: (view: OpenView) => void view.viewId,
})
void mountedWithView
// A host hands back what it was told: null is All subjects (#654).
const showedAll: boolean = mounted.showView(null)
const handedBack: boolean = mounted.showView(open === null ? null : open.viewId)
void showedAll
void handedBack
const mountedOnAll: MountedEditor = mountEditor(document.createElement('main'), {
  ...mountOptions,
  view: null,
})
mountedOnAll.unmount()
mounted.unmount()
`,
        )
        // The comparison of two compiled graphs (#677), typed from the package root.
        writeFileSync(
          join(consumer, 'comparison.ts'),
          `import {
  compareWorkspaces,
  type SemanticGraph,
  type WorkspaceComparison,
  type WorkspaceComparisonIssue,
  type WorkspaceComparisonResult,
  type WorkspaceFactChange,
  type WorkspaceMove,
} from 'yarramate'

declare const earlier: SemanticGraph
declare const later: SemanticGraph
const moves: readonly WorkspaceMove[] = [{ from: 'booking-api', to: 'reservation-api' }]
const result: WorkspaceComparisonResult = compareWorkspaces(earlier, later, { moves })
const bare: WorkspaceComparisonResult = compareWorkspaces(earlier, later)
if (result.ok) {
  const comparison: WorkspaceComparison = result.comparison
  const format: 'yarramate/workspace-comparison/v1' = comparison.format
  const first: WorkspaceFactChange | undefined = comparison.facts[0]
  const change: 'added' | 'removed' | 'changed' | undefined = first?.change
  const recorder: string | null | undefined =
    first?.to !== null && first?.to !== undefined && 'attestation' in first.to.object
      ? first.to.object.attestation.recordedBy
      : undefined
  const moved: string | undefined = comparison.subjects.moved[0]?.to
  void [format, change, recorder, moved]
} else {
  const issue: WorkspaceComparisonIssue | undefined = result.issues[0]
  const code: 'YMW101' | 'YMW102' | 'YMW103' | 'YMW104' | 'YMW105' | 'YMW106' | 'YMW107' | 'YMW108' | 'YMW109' | undefined = issue?.code
  const repeated: string | undefined = issue?.code === 'YMW108' ? issue.claim : undefined
  const position: number | null | undefined = issue?.code === 'YMW109' ? issue.index : undefined
  void [code, repeated, position]
}
void bare
`,
        )
        // The one ambient declaration a bundler-based TypeScript project
        // already carries - vite consumers get it from `vite/client`, Next
        // from `next-env.d.ts`. Without it the documented `import
        // 'yarramate/visual-app/styles.css'` is TS2882: TypeScript resolves
        // the export, finds a `.css`, and has no types for it. That is a
        // property of importing CSS from TypeScript at all, not of this
        // package, so the fixture states it the way a consumer would rather
        // than dropping the line the docs publish.
        writeFileSync(join(consumer, 'css.d.ts'), "declare module '*.css'\n")
        writeFileSync(
          join(consumer, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              target: 'ES2022',
              lib: ['ES2022', 'DOM', 'DOM.Iterable'],
              module: 'ESNext',
              moduleResolution: 'Bundler',
              strict: true,
              noEmit: true,
              skipLibCheck: true,
              types: [],
            },
            files: ['css.d.ts', 'editor.ts', 'comparison.ts'],
          }),
        )

        execFileSync(
          process.execPath,
          [
            join(repositoryRoot, 'node_modules/typescript/bin/tsc'),
            '--project',
            join(consumer, 'tsconfig.json'),
          ],
          { cwd: consumer, encoding: 'utf8' },
        )
      } finally {
        rmSync(consumer, { recursive: true, force: true })
      }
    },
  )
})
