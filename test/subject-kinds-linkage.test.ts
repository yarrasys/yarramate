import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import Ajv2020Module from 'ajv/dist/2020.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runCli } from '../src/cli.js'
import {
  compileWorkspaceWithProfileContext,
  evaluateCatalogue,
  loadQuestionCatalogue,
} from '../src/index.js'

// `subjectKinds` on `exists-linkage` and `no-linkage-exists` (#648, ADR 0174).
//
// The defect: a wave gate could name the far end of a link but never the near
// end, and a gate takes workspace-scope conditions only, so no condition it may
// use could name BOTH ends of one link. Two conditions were met by two
// different links and the stage opened with no pair at all.

const Ajv2020 = Ajv2020Module.default

const repositoryRoot = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '..',
)

const schema = (name: string) =>
  JSON.parse(
    readFileSync(join(repositoryRoot, 'schema', name), 'utf8'),
  ) as object

const PLANE = 'yarramate/core@0.1#technologyService'
const APP = 'yarramate/core@0.1#applicationComponent'
const SERVING = 'yarramate/core@0.1#serving'

const workspaceOf = (concepts: string, relationships: string) => {
  const result = compileWorkspaceWithProfileContext([
    {
      path: 'architecture/main.yaml',
      source: `format: yarramate/v1
id: main
profile: yarramate/core@0.1
concepts:
${concepts}
relationships:${relationships}
`,
    },
  ])
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  return result
}

const C = (id: string, kind: string) =>
  `  - {id: ${id}, kind: ${kind}, name: ${id}}`
const R = (id: string, from: string, to: string) =>
  `\n  - {id: ${id}, kind: serving, from: ${from}, to: ${to}}`

// m1: the pair we mean. m2: both halves true, by two different links, and no
// plane serves any application. m3: only one half.
const M1 = workspaceOf(
  [C('plane', 'technologyService'), C('app', 'applicationComponent')].join('\n'),
  R('plane-serves-app', 'plane', 'app'),
)
const M2 = workspaceOf(
  [
    C('plane', 'technologyService'),
    C('actor', 'businessActor'),
    C('svc', 'applicationService'),
    C('app', 'applicationComponent'),
  ].join('\n'),
  R('plane-serves-actor', 'plane', 'actor') + R('svc-serves-app', 'svc', 'app'),
)
const M3 = workspaceOf(
  [C('plane', 'technologyService'), C('actor', 'businessActor')].join('\n'),
  R('plane-serves-actor', 'plane', 'actor'),
)
const EMPTY = workspaceOf(' []', ' []')

const catalogueSource = (gate: string, trigger = '      - condition: has-any-subject') =>
  `format: yarramate/question-catalogue/v1
id: stage
version: "1.0"
profile: yarramate/core@0.1
waves:
  - id: runtime
    name: Runtime plane
    opensWhen:
${gate}
questions:
  - id: plane-hosts-app
    wave: runtime
    since: "1.0"
    scope: workspace
    trigger:
${trigger}
    question: Which runtime plane hosts which application?
    materiality: A plane nobody placed an application on is not a deployment.
    authority: human
    resolution: Record the serving relationship from the plane to the application.
`

const lines = (...rows: string[]) => rows.join('\n') + '\n'

// Two conditions, as an author had to write it before: each half true on its
// own, so the stage opens on the wrong model.
const TWO_CONDITIONS = lines(
  '      - condition: exists-linkage',
  `        kinds: ["${SERVING}"]`,
  '        direction: incoming',
  `        counterpartKinds: ["${PLANE}"]`,
  '      - condition: exists-linkage',
  `        kinds: ["${SERVING}"]`,
  '        direction: outgoing',
  `        counterpartKinds: ["${APP}"]`,
).trimEnd()

const ONE_PAIR = (condition: string, extra = '') =>
  lines(
    `      - condition: ${condition}`,
    `        kinds: ["${SERVING}"]`,
    '        direction: outgoing',
    `        subjectKinds: ["${PLANE}"]`,
    `        counterpartKinds: ["${APP}"]`,
    extra,
  )
    .replace(/\n\n$/, '\n')
    .trimEnd()

const load = (source: string) => {
  const loaded = loadQuestionCatalogue({
    path: 'catalogues/stage.yaml',
    source,
  })
  if (!loaded.ok) throw new Error(JSON.stringify(loaded.diagnostics))
  return loaded.catalogue
}

const waveOpened = (gate: string, model: typeof M1): boolean =>
  evaluateCatalogue(
    load(catalogueSource(gate)),
    model.graph,
    model.profileContext,
  ).waves.find(({ id }) => id.endsWith('runtime'))!.opened

describe('a stage opens on one particular pair', () => {
  it('opens early today when two conditions are met by two different links', () => {
    // The defect, pinned: m2 has no plane serving any application, and the
    // stage opens anyway. This row must NOT change; it is what the old
    // spelling still does, and what subjectKinds exists to fix.
    expect(waveOpened(TWO_CONDITIONS, M1)).toBe(true)
    expect(waveOpened(TWO_CONDITIONS, M2)).toBe(true)
    expect(waveOpened(TWO_CONDITIONS, M3)).toBe(false)
  })

  it('opens only on the real pair when the near end is named', () => {
    const gate = ONE_PAIR('exists-linkage')
    expect(waveOpened(gate, M1)).toBe(true)
    expect(waveOpened(gate, M2)).toBe(false)
    expect(waveOpened(gate, M3)).toBe(false)
    expect(waveOpened(gate, EMPTY)).toBe(false)
  })

  it('no-linkage-exists answers the opposite in every model', () => {
    const exists = ONE_PAIR('exists-linkage')
    const none = ONE_PAIR('no-linkage-exists')
    for (const [name, model] of [
      ['m1', M1],
      ['m2', M2],
      ['m3', M3],
      ['empty', EMPTY],
    ] as const) {
      expect(waveOpened(none, model), name).toBe(!waveOpened(exists, model))
    }
  })

  it('honours the direction: the near end is the one the direction is read from', () => {
    // plane serves app. Read outgoing from the plane it is found; read
    // outgoing from the application it is not.
    const fromApp = ONE_PAIR('exists-linkage').replace(
      `subjectKinds: ["${PLANE}"]`,
      `subjectKinds: ["${APP}"]`,
    )
    expect(waveOpened(fromApp, M1)).toBe(false)
    // Read incoming from the application, the plane is the counterpart.
    const incoming = fromApp
      .replace('direction: outgoing', 'direction: incoming')
      .replace(`counterpartKinds: ["${APP}"]`, `counterpartKinds: ["${PLANE}"]`)
    expect(waveOpened(incoming, M1)).toBe(true)
  })

  it('direction either tries the pair both ways round', () => {
    const either = (near: string, far: string) =>
      ONE_PAIR('exists-linkage')
        .replace('direction: outgoing', 'direction: either')
        .replace(`subjectKinds: ["${PLANE}"]`, `subjectKinds: ["${near}"]`)
        .replace(`counterpartKinds: ["${APP}"]`, `counterpartKinds: ["${far}"]`)
    // Whichever way round the pair is named, the one link is found.
    expect(waveOpened(either(PLANE, APP), M1)).toBe(true)
    expect(waveOpened(either(APP, PLANE), M1)).toBe(true)
    // And a near end that is neither end of any link is not found.
    expect(
      waveOpened(either('yarramate/core@0.1#goal', APP), M1),
    ).toBe(false)
  })

  it('absent subjectKinds still means any kind', () => {
    const bare = lines(
      '      - condition: exists-linkage',
      `        kinds: ["${SERVING}"]`,
      '        direction: outgoing',
      `        counterpartKinds: ["${APP}"]`,
    ).trimEnd()
    expect(waveOpened(bare, M1)).toBe(true)
    // m2: a service serves the application, so ANY near end finds it.
    expect(waveOpened(bare, M2)).toBe(true)
    expect(waveOpened(bare, M3)).toBe(false)
  })
})

describe('subjectKinds is matched like counterpartKinds, kindMatching included', () => {
  // A profile kind below `grouping`, so descendant matching is observable.
  const withClass = compileWorkspaceWithProfileContext([
    {
      path: 'profile.yaml',
      source: `format: yarramate/profile/v1
id: acme/consulting
version: "1.0"
extends: yarramate/core@0.1
conceptKinds:
  - id: sensitivity-class
    name: Sensitivity class
    parent: yarramate/core@0.1#grouping
relationshipKinds: []
`,
    },
    {
      path: 'architecture/main.yaml',
      source: `format: yarramate/v1
id: main
profile: acme/consulting@1.0
concepts:
  - {id: scheme, kind: grouping, name: Scheme}
  - {id: confidential, kind: sensitivity-class, name: Confidential}
relationships:
  - {id: scheme-aggregates-confidential, kind: aggregation, from: scheme, to: confidential}
`,
    },
  ])
  if (!withClass.ok) throw new Error(JSON.stringify(withClass.diagnostics))

  const AGGREGATION = 'yarramate/core@0.1#aggregation'
  const GROUPING = 'yarramate/core@0.1#grouping'
  const gate = (matching: string) =>
    lines(
      '      - condition: exists-linkage',
      `        kinds: ["${AGGREGATION}"]`,
      '        direction: incoming',
      // The near end is the class, read from the class: something aggregates it.
      `        subjectKinds: ["${GROUPING}"]`,
      `        counterpartKinds: ["${GROUPING}"]`,
      `        kindMatching: ${matching}`,
    ).trimEnd()
  const opened = (matching: string): boolean => {
    const loaded = loadQuestionCatalogue({
      path: 'catalogues/stage.yaml',
      source: catalogueSource(gate(matching)).replace(
        'profile: yarramate/core@0.1',
        'profile: acme/consulting@1.0',
      ),
    })
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.diagnostics))
    return evaluateCatalogue(
      loaded.catalogue,
      withClass.graph,
      withClass.profileContext,
    ).waves.find(({ id }) => id.endsWith('runtime'))!.opened
  }

  it('descendants (the default) lets a specialisation be the near end', () => {
    // The class (a specialisation of grouping) is the near end, aggregated by
    // the scheme (a plain grouping): one link, found when the near end may be
    // any grouping, and the scheme is also a grouping that aggregates.
    expect(opened('descendants')).toBe(true)
  })

  it('exact does not let a specialisation stand for its ancestor', () => {
    // With `exact`, the only concepts whose kind IS grouping are the scheme,
    // which nothing aggregates, so the link read incoming from it is absent.
    expect(opened('exact')).toBe(false)
  })
})

describe('the field is only for the two workspace-scope conditions', () => {
  const subjectScope = (condition: string) =>
    lines(
      `      - condition: ${condition}`,
      `        kinds: ["${SERVING}"]`,
      '        direction: outgoing',
      `        subjectKinds: ["${PLANE}"]`,
      `        counterpartKinds: ["${APP}"]`,
    ).trimEnd()

  const source = (condition: string) =>
    catalogueSource('', subjectScope(condition))
      .replace('    opensWhen:\n\n', '')
      .replace('    scope: workspace\n', '    scope: subject\n')
      .replace(
        '    trigger:',
        `    subjects:\n      kinds: ["${PLANE}"]\n    trigger:`,
      )

  for (const condition of ['has-linkage', 'missing-linkage']) {
    it(`${condition} refuses it as an unknown property`, () => {
      const result = loadQuestionCatalogue({
        path: 'catalogues/stage.yaml',
        source: source(condition),
      })
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(JSON.stringify(result.diagnostics)).toContain('subjectKinds')
    })
  }

  it('the same text with exists-linkage in the same position loads', () => {
    // The control: the refusal above is about the condition, not the fixture.
    const result = loadQuestionCatalogue({
      path: 'catalogues/stage.yaml',
      source: catalogueSource(ONE_PAIR('exists-linkage')),
    })
    expect(result.ok).toBe(true)
  })

  // Each half of the schema change is pinned on BOTH conditions: a rule that
  // held on one condition and was dropped from the other would load a
  // catalogue that means nothing (an empty list matches no kind, so a
  // `no-linkage-exists` over it is always true) or one that was never meant.
  for (const condition of ['exists-linkage', 'no-linkage-exists']) {
    for (const [what, bad] of [
      ['an empty list', '[]'],
      ['a repeated kind', `["${PLANE}", "${PLANE}"]`],
      ['an unqualified kind', '["technologyService"]'],
    ] as const) {
      it(`${condition}: ${what} is refused`, () => {
        const result = loadQuestionCatalogue({
          path: 'catalogues/stage.yaml',
          source: catalogueSource(
            ONE_PAIR(condition).replace(`["${PLANE}"]`, bad),
          ),
        })
        expect(result.ok, bad).toBe(false)
        if (result.ok) return
        expect(JSON.stringify(result.diagnostics)).toContain('subjectKinds')
      })
    }
  }

  it('works as a question trigger as well as a gate', () => {
    const trigger = ONE_PAIR('no-linkage-exists').replace(/^ {6}/, '      ')
    const catalogue = load(
      catalogueSource(
        '      - condition: has-any-subject',
        trigger,
      ),
    )
    const report = evaluateCatalogue(catalogue, M2.graph, M2.profileContext)
    const question = report.waves
      .flatMap(({ questions }) => questions)
      .find(({ id }) => id.endsWith('plane-hosts-app'))!
    // No plane serves an application in m2, so the question is open.
    expect(question.open).toBe(true)
  })
})

describe('through the CLI', () => {
  let workspace: string

  const write = (catalogue: string, documentSource?: string) => {
    writeFileSync(join(workspace, 'catalogue.yaml'), catalogue, 'utf8')
    if (documentSource !== undefined) {
      writeFileSync(join(workspace, 'architecture/main.yaml'), documentSource, 'utf8')
    }
  }

  const modelOf = (concepts: string, relationships: string) =>
    `format: yarramate/v1\nid: main\nprofile: yarramate/core@0.1\nconcepts:\n${concepts}\nrelationships:${relationships}\n`

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), 'yarramate-subject-kinds-'))
    mkdirSync(join(workspace, 'architecture'))
    writeFileSync(
      join(workspace, 'workspace.yaml'),
      `format: yarramate/workspace/v1
id: subject-kinds-fixture
documents:
  - architecture/main.yaml
profiles: []
projections: []
adapterMappings: []
evidence: []
`,
      'utf8',
    )
  })

  afterEach(() => {
    rmSync(workspace, { recursive: true, force: true })
  })

  const ask = () =>
    runCli(
      ['ask', 'workspace.yaml', '--open', '--json', '--catalogue', 'catalogue.yaml'],
      workspace,
    )

  const stageOpen = () => {
    const result = ask()
    expect(result.exitCode).toBe(0)
    const report = JSON.parse(result.stdout) as {
      report: { waves: { id: string; opened: boolean }[] }
    }
    return report.report.waves.find(({ id }) => id.endsWith('runtime'))!.opened
  }

  it('m1, m2, m3 as the shipped CLI answers them', () => {
    const gate = ONE_PAIR('exists-linkage')
    const m = (concepts: string[], relationships: string) =>
      modelOf(concepts.join('\n'), relationships)
    write(
      catalogueSource(gate),
      m(
        [C('plane', 'technologyService'), C('app', 'applicationComponent')],
        R('plane-serves-app', 'plane', 'app'),
      ),
    )
    expect(stageOpen()).toBe(true)
    write(
      catalogueSource(gate),
      m(
        [
          C('plane', 'technologyService'),
          C('actor', 'businessActor'),
          C('svc', 'applicationService'),
          C('app', 'applicationComponent'),
        ],
        R('plane-serves-actor', 'plane', 'actor') +
          R('svc-serves-app', 'svc', 'app'),
      ),
    )
    // m2 must stay closed: both halves are true, by two different links.
    expect(stageOpen()).toBe(false)
    write(
      catalogueSource(gate),
      m(
        [C('plane', 'technologyService'), C('actor', 'businessActor')],
        R('plane-serves-actor', 'plane', 'actor'),
      ),
    )
    expect(stageOpen()).toBe(false)
  })

  it('refuses a misspelled subject kind of a loaded profile with YM914', () => {
    write(
      catalogueSource(
        ONE_PAIR('exists-linkage').replace('#technologyService', '#technologyServise'),
      ),
      modelOf(C('plane', 'technologyService'), ' []'),
    )
    const result = ask()
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('YM914')
    expect(result.stdout).toContain('technologyServise')
  })

  it('stays quiet about a subject kind whose profile is not loaded', () => {
    write(
      catalogueSource(
        ONE_PAIR('exists-linkage').replace(
          PLANE,
          'yarramate/policy@0.1#rate-limit-constraint',
        ),
      ),
      modelOf(C('plane', 'technologyService'), ' []'),
    )
    const result = ask()
    expect(result.exitCode).toBe(0)
    expect(result.stdout).not.toContain('YM914')
  })

  it('a question whose subject kind lives in a profile that is not selected is dormant', () => {
    const question = (subjectKind: string) =>
      catalogueSource(
        '      - condition: has-any-subject',
        ONE_PAIR('no-linkage-exists').replace(PLANE, subjectKind),
      )
    write(
      question(PLANE),
      modelOf(C('plane', 'technologyService'), ' []'),
    )
    const live = JSON.parse(ask().stdout) as {
      report: { waves: { questions: { id: string }[] }[] }
    }
    expect(
      live.report.waves.flatMap(({ questions }) => questions).map(({ id }) => id),
    ).toContain('stage#plane-hosts-app')

    write(question('yarramate/policy@0.1#rate-limit-constraint'))
    const dormant = JSON.parse(ask().stdout) as typeof live
    expect(
      dormant.report.waves
        .flatMap(({ questions }) => questions)
        .map(({ id }) => id),
    ).not.toContain('stage#plane-hosts-app')
  })

  // The field is echoed through the report and the design step for BOTH
  // conditions, and what is echoed validates against the published schemas: a
  // schema that took the field on one condition only would fail on the other.
  // The question is open in each model (a plane that serves an application for
  // `exists-linkage`, a plane that serves none for `no-linkage-exists`), so it
  // is in the open report and the step.
  for (const condition of ['exists-linkage', 'no-linkage-exists']) {
    it(`the report and the design step echo ${condition} with the field and validate`, () => {
      write(
        catalogueSource(
          '      - condition: has-any-subject',
          ONE_PAIR(condition),
        ),
        condition === 'exists-linkage'
          ? modelOf(
              [C('plane', 'technologyService'), C('app', 'applicationComponent')].join('\n'),
              R('plane-serves-app', 'plane', 'app'),
            )
          : modelOf(C('plane', 'technologyService'), ' []'),
      )
      const report = ask()
      expect(report.exitCode).toBe(0)
      // `ask --json` wraps the report with the workspace and mode.
      const parsed = (JSON.parse(report.stdout) as { report: object }).report
      const validateReport = new Ajv2020({ allErrors: true }).compile(
        schema('yarramate-interrogation-report.schema.json'),
      )
      expect(validateReport(parsed), JSON.stringify(validateReport.errors)).toBe(true)
      expect(report.stdout).toContain(`"condition": "${condition}"`)
      expect(report.stdout).toContain('"subjectKinds"')

      const step = runCli(
        ['design', 'workspace.yaml', '--json', '--catalogue', 'catalogue.yaml'],
        workspace,
      )
      expect(step.exitCode).toBe(0)
      const validateStep = new Ajv2020({ allErrors: true }).compile(
        schema('yarramate-design-step.schema.json'),
      )
      expect(
        validateStep(JSON.parse(step.stdout)),
        JSON.stringify(validateStep.errors),
      ).toBe(true)
      expect(step.stdout).toContain(`"condition": "${condition}"`)
      expect(step.stdout).toContain('"subjectKinds"')
    })
  }
})

describe('the shipped catalogue is untouched', () => {
  it('its four exists-linkage uses name no near end, so they mean what they meant', () => {
    const source = readFileSync(
      join(repositoryRoot, 'catalogues/core-enrichment.yaml'),
      'utf8',
    )
    expect(source.match(/condition: exists-linkage/g)).toHaveLength(4)
    expect(source).not.toContain('subjectKinds')
  })
})
