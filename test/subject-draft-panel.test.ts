import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { compileWorkspaceWithProfileContext } from '../src/compiler.js'
import { projectGraphForCanvas } from '../src/graph-projection.js'
import { SubjectDraftPanel } from '../src/visual-app/subject-draft-panel.js'
import type { CanvasGraph } from '../src/graph-projection.js'
import type { YarramateOperation } from '../src/operations.js'

/**
 * What the form puts on screen. What it produces when submitted is
 * `draftConcept`, covered in `concept-drafting.test.ts` by compiling every
 * draft it makes.
 */
const graphOf = (source: string): CanvasGraph => {
  const result = compileWorkspaceWithProfileContext([
    { path: 'architecture/main.yaml', source },
  ])
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  return projectGraphForCanvas(result.graph, result.profileContext)
}

const graph = graphOf(`format: yarramate/v1
id: main
profile: yarramate/core@0.1
concepts:
  - id: orders
    kind: applicationComponent
    name: Orders
relationships: []
`)

const KINDS = [
  // id is the full identity the wire carries; label is the short name a
  // document names. The two differ, which is the whole point.
  {
    id: 'yarramate/core@0.1#applicationComponent',
    label: 'applicationComponent',
    coreLabel: 'applicationComponent',
  },
  {
    id: 'yarramate/core@0.1#businessActor',
    label: 'businessActor',
    coreLabel: 'businessActor',
  },
  // A profile kind that authored a display name, which core kinds never do.
  {
    id: 'aperturex/mule@1.0#mule-api',
    label: 'mule-api',
    coreLabel: 'applicationInterface',
    name: 'Mule API interface',
  },
]

const render = (overrides: { readonly initialKind?: string } = {}) =>
  renderToStaticMarkup(
    createElement(SubjectDraftPanel, {
      ...overrides,
      graph,
      kinds: KINDS,
      documents: ['architecture/main.yaml', 'architecture/other.yaml'],
      defaultDocument: 'architecture/main.yaml',
      reservedIds: [],
      onStage: () => undefined,
      onCancel: () => undefined,
    }),
  )

describe('SubjectDraftPanel', () => {
  it('offers the workspace vocabulary rather than a list of its own', () => {
    const markup = render()

    expect(markup).toContain('applicationComponent')
    expect(markup).toContain('businessActor')
  })

  it('offers every document the workspace declares', () => {
    const markup = render()

    expect(markup).toContain('architecture/main.yaml')
    expect(markup).toContain('architecture/other.yaml')
  })

  /**
   * The bug this exists for: the form offered `option.id`, the full kind
   * identity, where a document names a kind the short way. Every Add was
   * refused on commit with `YM401 Unknown concept kind`.
   *
   * This half asserts what the form puts in the DOM. The other half - that a
   * short name is what `apply` accepts and an identity is not - is in
   * `concept-drafting.test.ts`, because the engine cannot be imported here:
   * `tsconfig.visual.json` lists what the browser program may see, and
   * reaching past it is the same mistake in a different direction.
   */
  it('offers kind values a document accepts, never the full identity', () => {
    const markup = render()
    const values = [...markup.matchAll(/<option value="([^"]*)"/g)]
      .map((match) => match[1]!)
      .filter((value) => value !== '')

    expect(values).toContain('applicationComponent')
    expect(values.some((value) => value.includes('#'))).toBe(false)
  })

  /**
   * The palette's half of #295: a kind dragged or clicked there arrives as
   * `initialKind` and the select opens on it. Not a default - the reviewer's
   * own pick riding the gesture in - so the untouched form's no-default rule
   * (below) stands, and the guidance moves on to the name the id still needs.
   */
  it('seeds the kind a palette gesture picked up', () => {
    const markup = render({ initialKind: 'businessActor' })

    // Only the Kind select: Document legitimately opens on its default too.
    const kindSelect =
      /<select id="subject-draft-kind"[^>]*>([\s\S]*?)<\/select>/.exec(
        markup,
      )?.[1] ?? ''
    const seeded = [...kindSelect.matchAll(/<option ([^>]*)>/g)]
      .filter((match) => match[1]!.includes('selected'))
      .map((match) => /value="([^"]*)"/.exec(match[1]!)?.[1])
    expect(seeded).toEqual(['businessActor'])
    expect(markup).toContain('Give it a name.')
    expect(markup).not.toContain('Choose a kind.')
  })

  it('picks no kind for the reviewer', () => {
    // The first kind alphabetically is `andJunction`. A form that defaults to
    // it makes junctions by accident.
    const markup = render()
    expect(markup).toContain('Choose a kind')
    expect(markup).toContain('disabled')
  })

  it('shows guidance rather than an id until it has what it needs', () => {
    // The id is derived, so there is nothing to show yet. An untouched form
    // asks for the kind first, because that is what it now has no default for.
    const markup = render()
    expect(markup).toContain('Choose a kind')
    expect(markup).not.toContain('Id:')
  })

  it('cannot be submitted while there is nothing to submit', () => {
    expect(render()).toContain('disabled')
  })

  it('can always be backed out of', () => {
    expect(render()).toContain('Cancel')
  })

  /**
   * The concept half of #315, threaded through the form: the reserved id
   * plays a first subject that is staged but not landed, so submitting a
   * name that slugs to the same id must stage `-2`, not silently collide.
   *
   * The form holds its fields in `useState`, which `renderToStaticMarkup`
   * cannot be typed into, so `useState` is answered with a filled form and
   * the panel runs as a plain function - the ConnectionPanel threading
   * test's shape (#306), adapted for a panel with hooks.
   */
  it('threads reserved ids into the draft it stages (#315)', async () => {
    vi.resetModules()
    vi.doMock('react', async (importOriginal) => {
      const actual = await importOriginal<typeof import('react')>()
      // The panel's three fields, in declaration order: name, kind, document.
      const answers: unknown[] = [
        'Payment Service',
        'applicationComponent',
        'architecture/main.yaml',
      ]
      return {
        ...actual,
        useState: (initial: unknown) => [
          answers.shift() ?? initial,
          () => undefined,
        ],
      }
    })
    try {
      const { SubjectDraftPanel: Panel } = await import(
        '../src/visual-app/subject-draft-panel.js'
      )
      const staged: YarramateOperation[] = []
      const buttonsOf = (
        node: unknown,
        found: Array<{ children?: unknown; onClick?: () => void }> = [],
      ): Array<{ children?: unknown; onClick?: () => void }> => {
        if (Array.isArray(node)) {
          for (const child of node) buttonsOf(child, found)
          return found
        }
        if (node === null || typeof node !== 'object') return found
        const element = node as {
          type?: unknown
          props?: { children?: unknown; onClick?: () => void }
        }
        if (element.type === 'button' && element.props !== undefined) {
          found.push(element.props)
        }
        buttonsOf(element.props?.children, found)
        return found
      }

      const tree = Panel({
        graph,
        kinds: KINDS,
        documents: ['architecture/main.yaml'],
        defaultDocument: 'architecture/main.yaml',
        reservedIds: ['payment-service'],
        onStage: (operation) => staged.push(operation),
        onCancel: () => undefined,
      })
      const add = buttonsOf(tree).find((button) => button.children === 'Add')
      expect(add).toBeDefined()
      add!.onClick!()

      expect(staged).toHaveLength(1)
      expect(staged[0]).toMatchObject({
        op: 'add-concept',
        concept: { id: 'payment-service-2', name: 'Payment Service' },
      })
    } finally {
      vi.doUnmock('react')
      vi.resetModules()
    }
  })

  /**
   * The a11y half of #296: the labels wrapped their controls but named them
   * for nothing else — no `for`/`id`, so `getByLabel`-style queries and some
   * assistive tech could not resolve Name, Kind or Document. Every label must
   * point at a control that exists, and every id must be unique, or two
   * fields would answer to one name.
   */
  it('associates every label with its control', () => {
    const markup = render()

    const fors = [...markup.matchAll(/<label[^>]*\bfor="([^"]*)"/g)].map(
      (match) => match[1]!,
    )
    const ids = [...markup.matchAll(/\bid="([^"]*)"/g)].map(
      (match) => match[1]!,
    )

    // One association per field: Name, Kind, Document.
    expect(fors).toHaveLength(3)
    expect(fors.every((target) => target !== '')).toBe(true)
    // Each names a control that is really there…
    for (const target of fors) {
      expect(ids).toContain(target)
    }
    // …and no id is claimed twice, in the panel or by two labels.
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(fors).size).toBe(fors.length)
  })
})

describe('the documents that can hold the chosen kind (#611)', () => {
  const FIRST = 'architecture/main.yaml'
  const SECOND = 'architecture/other.yaml'
  const SCOPED = [
    { id: 'p/a@1.0#service', label: 'service', coreLabel: 'applicationComponent', authorIn: [FIRST] },
    { id: 'p/b@1.0#mule-api', label: 'mule-api', coreLabel: 'applicationInterface', authorIn: [SECOND] },
    { id: 'core#grouping', label: 'grouping', coreLabel: 'grouping', authorIn: [FIRST, SECOND] },
    { id: 'p/b@1.0#nowhere', label: 'nowhere', coreLabel: 'grouping', authorIn: [] },
  ]
  const markupFor = (
    kind: string | undefined,
    extra: {
      readonly picked?: string
      readonly defaultDocument?: string
      readonly selectedDocument?: string
    } = {},
  ) =>
    renderToStaticMarkup(
      createElement(SubjectDraftPanel, {
        graph,
        kinds: SCOPED,
        documents: [FIRST, SECOND],
        ...(extra.defaultDocument === undefined ? {} : { defaultDocument: extra.defaultDocument }),
        ...(extra.selectedDocument === undefined ? {} : { selectedDocument: extra.selectedDocument }),
        ...(kind === undefined ? {} : { initialKind: kind }),
        reservedIds: [],
        onStage: () => undefined,
        onCancel: () => undefined,
      }),
    )
  const documentSelect = (markup: string) =>
    /<select id="subject-draft-document"[^>]*>([\s\S]*?)<\/select>/.exec(markup)?.[1] ?? ''
  const optionValues = (select: string) =>
    [...select.matchAll(/<option [^>]*value="([^"]*)"/g)].map((match) => match[1])
  const selectedIn = (select: string) =>
    [...select.matchAll(/<option ([^>]*)>/g)]
      .filter((match) => match[1]!.includes('selected'))
      .map((match) => /value="([^"]*)"/.exec(match[1]!)?.[1])

  it('lists only the documents that can hold the chosen kind', () => {
    expect(optionValues(documentSelect(markupFor('mule-api')))).toEqual([SECOND])
    expect(optionValues(documentSelect(markupFor('grouping')))).toEqual([FIRST, SECOND])
  })

  it('lists every document until a kind is chosen', () => {
    expect(optionValues(documentSelect(markupFor(undefined)))).toEqual([FIRST, SECOND])
  })

  it('selects the one document that can hold the kind, over the selected subject', () => {
    const select = documentSelect(
      markupFor('mule-api', { selectedDocument: FIRST, defaultDocument: FIRST }),
    )
    expect(selectedIn(select)).toEqual([SECOND])
  })

  it('says so, and cannot stage, when no document can hold the kind', () => {
    const markup = markupFor('nowhere')
    expect(optionValues(documentSelect(markup))).toEqual([])
    expect(markup).toContain('No document in this workspace can hold this kind.')
    expect(markup).toContain('disabled')
  })

  it('opens on the document the host named, when nothing nearer can hold the kind', () => {
    const select = documentSelect(
      markupFor('grouping', { defaultDocument: SECOND }),
    )
    expect(selectedIn(select)).toEqual([SECOND])
    // Not a default for a kind it cannot hold.
    expect(
      selectedIn(documentSelect(markupFor('service', { defaultDocument: SECOND }))),
    ).toEqual([FIRST])
  })

  /**
   * The pin on a change of kind. Open on D0, choose a kind D0 cannot hold (the
   * form moves to D1), then a kind both hold: it must stay on D1. Without the
   * pin the form falls back to D0, a document the reviewer was never on.
   * Hooks are answered by a real slot store so the panel runs through the
   * change handlers, as `renderToStaticMarkup` cannot.
   */
  it('stays on the document a kind moved it to, when the next kind fits both', async () => {
    vi.resetModules()
    vi.doMock('react', async (importOriginal) => {
      const actual = await importOriginal<typeof import('react')>()
      const slots: unknown[] = []
      let next = 0
      ;(globalThis as { __renderStart?: () => void }).__renderStart = () => {
        next = 0
      }
      return {
        ...actual,
        useState: (initial: unknown) => {
          const at = next++
          if (!(at in slots)) {
            slots[at] = typeof initial === 'function' ? (initial as () => unknown)() : initial
          }
          return [
            slots[at],
            (value: unknown) => {
              slots[at] = value
            },
          ]
        },
      }
    })
    try {
      const { SubjectDraftPanel: Panel } = await import('../src/visual-app/subject-draft-panel.js')
      const props = {
        graph,
        kinds: SCOPED,
        documents: [FIRST, SECOND],
        selectedDocument: FIRST,
        reservedIds: [] as string[],
        onStage: () => undefined,
        onCancel: () => undefined,
      }
      type Found = { props?: { id?: string; value?: string; onChange?: (event: unknown) => void; children?: unknown } }
      const find = (node: unknown, id: string): Found | undefined => {
        if (Array.isArray(node)) {
          for (const child of node) {
            const hit = find(child, id)
            if (hit !== undefined) return hit
          }
          return undefined
        }
        if (node === null || typeof node !== 'object') return undefined
        const element = node as Found
        if (element.props?.id === id) return element
        return find(element.props?.children, id)
      }
      const render = () => {
        ;(globalThis as unknown as { __renderStart: () => void }).__renderStart()
        return Panel(props)
      }
      const choose = (value: string) => {
        find(render(), 'subject-draft-kind')!.props!.onChange!({ target: { value } })
      }
      const showing = () => find(render(), 'subject-draft-document')!.props!.value

      expect(showing()).toBe(FIRST)
      choose('mule-api')
      expect(showing()).toBe(SECOND)
      choose('grouping')
      expect(showing()).toBe(SECOND)
    } finally {
      delete (globalThis as { __renderStart?: () => void }).__renderStart
      vi.doUnmock('react')
      vi.resetModules()
    }
  })

  it('cannot stage a named draft of a kind no document can hold', async () => {
    vi.resetModules()
    vi.doMock('react', async (importOriginal) => {
      const actual = await importOriginal<typeof import('react')>()
      const answers: unknown[] = ['Payment Service', 'nowhere', '']
      return {
        ...actual,
        useState: (initial: unknown) => [answers.shift() ?? initial, () => undefined],
      }
    })
    try {
      const { SubjectDraftPanel: Panel } = await import('../src/visual-app/subject-draft-panel.js')
      const markup = renderToStaticMarkup(
        createElement(Panel, {
          graph,
          kinds: SCOPED,
          documents: [FIRST, SECOND],
          defaultDocument: FIRST,
          reservedIds: [],
          onStage: () => undefined,
          onCancel: () => undefined,
        }),
      )
      expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Add<\/button>/)
    } finally {
      vi.doUnmock('react')
      vi.resetModules()
    }
  })

  it('keeps a hand-picked document that also holds the kind it changes to', async () => {
    vi.resetModules()
    vi.doMock('react', async (importOriginal) => {
      const actual = await importOriginal<typeof import('react')>()
      // name, kind, then the document picked by hand.
      const answers: unknown[] = ['', 'grouping', SECOND]
      return {
        ...actual,
        useState: (initial: unknown) => [answers.shift() ?? initial, () => undefined],
      }
    })
    try {
      const { SubjectDraftPanel: Panel } = await import('../src/visual-app/subject-draft-panel.js')
      const markup = renderToStaticMarkup(
        createElement(Panel, {
          graph,
          kinds: SCOPED,
          documents: [FIRST, SECOND],
          selectedDocument: FIRST,
          reservedIds: [],
          onStage: () => undefined,
          onCancel: () => undefined,
        }),
      )
      expect(selectedIn(documentSelect(markup))).toEqual([SECOND])
    } finally {
      vi.doUnmock('react')
      vi.resetModules()
    }
  })

  it('moves a hand-picked document that cannot hold the kind it changes to', async () => {
    vi.resetModules()
    vi.doMock('react', async (importOriginal) => {
      const actual = await importOriginal<typeof import('react')>()
      const answers: unknown[] = ['', 'mule-api', FIRST]
      return {
        ...actual,
        useState: (initial: unknown) => [answers.shift() ?? initial, () => undefined],
      }
    })
    try {
      const { SubjectDraftPanel: Panel } = await import('../src/visual-app/subject-draft-panel.js')
      const markup = renderToStaticMarkup(
        createElement(Panel, {
          graph,
          kinds: SCOPED,
          documents: [FIRST, SECOND],
          reservedIds: [],
          onStage: () => undefined,
          onCancel: () => undefined,
        }),
      )
      expect(selectedIn(documentSelect(markup))).toEqual([SECOND])
    } finally {
      vi.doUnmock('react')
      vi.resetModules()
    }
  })
})

describe('a kind that authored a display name', () => {
  it('offers the name AND the id, so a reader knows what the token means', () => {
    // `VisualKindOption.name` shipped in phase 4 with no consumer at all: a
    // profile could author "Mule API interface" and see it nowhere. Found by
    // the ApertureX session reading a mounted host.
    expect(render()).toContain('Mule API interface (mule-api)')
  })

  it('keeps the bare label as the VALUE the option carries', () => {
    // The half that must not move. A document names a kind the short way and
    // `apply` refuses anything else as an unknown kind (YM401), so the text a
    // reader sees and the token a stage writes are different things.
    expect(render()).toContain('value="mule-api"')
    expect(render()).not.toContain('value="Mule API interface (mule-api)"')
  })

  it('leaves a kind with no authored name exactly as it was', () => {
    expect(render()).toContain('>applicationComponent</option>')
  })
})
