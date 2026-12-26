import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasNode } from '../src/graph-projection.js'
import type { ProjectionExclusion } from '../src/projection.js'
import { initialVisualAppState, visualAppReducer } from '../src/visual-app/state.js'
import type { VisualViewSummary } from '../src/adapters/visual/protocol-contract.js'
import {
  BOTTOM_PANEL_TABS,
  EXCLUSION_PREVIEW,
  QueryPanel,
  documentChanged,
  exclusionGroups,
  matchedSubjectCount,
  pulledBackIn,
  sameQuery,
  stagedViewEdit,
  viewDocument,
} from '../src/visual-app/query-panel.js'

const node = (id: string, name: string): CanvasNode => ({
  id,
  localId: id,
  document: 'architecture/main.yaml',
  kind: 'yarramate/core@0.1#applicationComponent',
  kindLabel: 'applicationComponent',
  coreKindLabel: 'applicationComponent',
  portKinds: [],
  layer: 'application',
  aspect: 'active-structure',
  name,
  description: null,
  aka: [],
  status: null,
  owner: null,
  folder: null,
  distinctFrom: [],
  supersedes: [],
  constraints: [],
  references: [],
  presentIn: [],
  attestations: [],
})

const nodes = [
  node('checkout', 'Checkout'),
  node('ledger', 'Ledger'),
  node('billing', 'Billing'),
]

const view: VisualViewSummary = {
  id: 'v1',
  title: 'View One',
  description: 'The first view',
  query: { layers: ['application'] },
  presentation: { layout: 'layered', direction: 'left-right' },
  path: '.yarramate/projections/v1.yaml',
  subjectCount: 2,
}

const badges = {
  showLifecycle: true,
  showEvidence: true,
  showOwnership: false,
  showResponsibility: false,
  showKindLabels: true,
} as const

const documentInput = {
  view,
  query: { layers: ['application'] },
  badges,
  // What the view opened with, so an untouched badge is not written into a
  // document that never declared it.
  opened: badges,
} as const

describe('sameQuery', () => {
  it('reads two queries with the same fields in a different order as the same', () => {
    // The seed comes off a YAML document and the form composes its own key
    // order, so key-order equality would report every view's own query as an
    // unapplied edit the moment the panel opened.
    expect(
      sameQuery(
        { layers: ['application'], subjects: ['checkout'] },
        { subjects: ['checkout'], layers: ['application'] },
      ),
    ).toBe(true)
  })

  it('tells two different queries apart', () => {
    expect(sameQuery({ layers: ['application'] }, { layers: ['business'] })).toBe(
      false,
    )
    expect(sameQuery({}, { layers: ['application'] })).toBe(false)
  })
})

describe('matchedSubjectCount', () => {
  it('counts subjects, never the relationships the match set also names', () => {
    // The count beside a query is the number of boxes the reviewer can see. A
    // match set holds concepts and relationships together, so counting it
    // whole reports five for three components with two relationships.
    expect(
      matchedSubjectCount(nodes, ['checkout', 'ledger', 'checkout-serves-ledger']),
    ).toBe(2)
  })

  it('counts the whole model when no filter is standing', () => {
    expect(matchedSubjectCount(nodes, null)).toBe(3)
  })
})

describe('exclusionGroups', () => {
  const excluded: readonly ProjectionExclusion[] = [
    { id: 'ledger', facet: 'layers' },
    { id: 'billing', facet: 'subjects' },
  ]

  it('groups what the canvas is not drawing under the facet that dropped it', () => {
    const groups = exclusionGroups(nodes, ['checkout'], excluded)

    expect(groups).toEqual([
      { reason: 'subjects', label: 'Subjects', subjects: [{ id: 'billing', title: 'Billing' }] },
      { reason: 'layers', label: 'Layers', subjects: [{ id: 'ledger', title: 'Ledger' }] },
    ])
  })

  it('orders the groups the way the query applies its facets', () => {
    // "The first reason" is the one a reader would reach first themselves, so
    // the groups arrive in the order `explainProjection` checks them.
    const groups = exclusionGroups(nodes, [], [
      { id: 'checkout', facet: 'constraints' },
      { id: 'ledger', facet: 'states' },
      { id: 'billing', facet: 'kinds' },
    ])

    expect(groups.map(({ reason }) => reason)).toEqual([
      'states',
      'kinds',
      'constraints',
    ])
  })

  it('takes the SET from what the canvas draws, so the list cannot disagree with it', () => {
    // `ledger` was dropped by a facet and drawn anyway, which is what
    // `relationships: connected` does. The list describes the diagram.
    const groups = exclusionGroups(nodes, ['checkout', 'ledger'], excluded)

    expect(groups).toEqual([
      { reason: 'subjects', label: 'Subjects', subjects: [{ id: 'billing', title: 'Billing' }] },
    ])
  })

  it('names the isolated-concepts rule for a subject no facet reports', () => {
    // The facets are not the only thing that removes a concept:
    // `isolatedConcepts: exclude` runs after them and reports nothing.
    expect(exclusionGroups(nodes, ['checkout', 'ledger'], [])).toEqual([
      {
        reason: 'isolatedConcepts',
        label: 'Isolated concepts',
        subjects: [{ id: 'billing', title: 'Billing' }],
      },
    ])
  })

  it('says nothing rather than inventing a reason when none was reported', () => {
    // A chat filter's answer carries no exclusions at all.
    expect(exclusionGroups(nodes, ['checkout'], null)).toEqual([
      {
        reason: 'unreported',
        label: 'Not reported',
        subjects: [
          { id: 'ledger', title: 'Ledger' },
          { id: 'billing', title: 'Billing' },
        ],
      },
    ])
  })

  it('has nothing to report when no filter is standing', () => {
    expect(exclusionGroups(nodes, null, null)).toEqual([])
  })
})

describe('pulledBackIn', () => {
  it('counts the subjects a facet dropped that the canvas draws anyway', () => {
    expect(
      pulledBackIn(['checkout', 'ledger'], [{ id: 'ledger', facet: 'layers' }]),
    ).toBe(1)
  })

  it('counts none where nothing was reported', () => {
    expect(pulledBackIn(['checkout'], null)).toBe(0)
    expect(pulledBackIn(null, [{ id: 'ledger', facet: 'layers' }])).toBe(0)
  })
})

describe('viewDocument', () => {
  it('carries every presentation field the view already declared', () => {
    // The canvas has no direction control, so a document composed without one
    // would silently drop what the view declared and the reviewer never saw.
    expect(viewDocument(documentInput).presentation).toMatchObject({
      direction: 'left-right',
      layout: 'layered',
      title: 'View One',
      description: 'The first view',
    })
  })

  it('writes no badge the view never declared and the reviewer never moved', () => {
    // Not one projection in this repository declares `showOwnership`, so a
    // document that wrote all three would add fields the author never wrote
    // every time a query was staged.
    expect(viewDocument(documentInput).presentation).not.toHaveProperty(
      'showOwnership',
    )
    expect(viewDocument(documentInput).presentation).not.toHaveProperty(
      'showLifecycle',
    )
  })

  it('writes a badge the reviewer moved', () => {
    expect(
      viewDocument({
        ...documentInput,
        badges: { ...badges, showOwnership: true },
      }).presentation,
    ).toMatchObject({ showOwnership: true })
  })

  it('keeps writing a badge the view already declares', () => {
    expect(
      viewDocument({
        ...documentInput,
        view: {
          ...view,
          presentation: { layout: 'layered', showLifecycle: true },
        },
      }).presentation,
    ).toMatchObject({ showLifecycle: true })
  })

  it('writes the edited query, keeping the view id and its document', () => {
    const operation = stagedViewEdit({
      ...documentInput,
      query: { layers: ['business'] },
    })

    expect(operation).toEqual({
      op: 'write-view',
      path: '.yarramate/projections/v1.yaml',
      projection: expect.objectContaining({
        id: 'v1',
        query: { layers: ['business'] },
      }),
    })
  })
})

describe('documentChanged', () => {
  it('is false where the fields still say what the view already says', () => {
    expect(documentChanged(documentInput)).toBe(false)
  })

  it('is false where the view states its query in a different key order', () => {
    // A query read off a YAML document holds its fields in the order the
    // author wrote them; the form composes its own. Comparing the documents as
    // text would report every view as edited the moment it was opened.
    expect(
      documentChanged({
        ...documentInput,
        query: { layers: ['application'], subjects: ['checkout'] },
        view: {
          ...view,
          query: { subjects: ['checkout'], layers: ['application'] },
        },
      }),
    ).toBe(false)
  })

  it('is true for an edited query', () => {
    expect(
      documentChanged({ ...documentInput, query: { layers: ['business'] } }),
    ).toBe(true)
  })

  it('is true for a presentation change alone', () => {
    // Staging is about the document, not the query: a badge the reviewer
    // turned off is a change to what the view declares.
    expect(
      documentChanged({
        ...documentInput,
        badges: { ...badges, showOwnership: true },
      }),
    ).toBe(true)
  })
})

describe('QueryPanel', () => {
  const render = (
    overrides: Partial<Parameters<typeof QueryPanel>[0]> = {},
  ): string =>
    renderToStaticMarkup(
      createElement(QueryPanel, {
        nodes,
        activeFilter: {
          query: { layers: ['application'] },
          matchedIds: ['checkout'],
          excluded: [
            { id: 'ledger', facet: 'layers' },
            { id: 'billing', facet: 'layers' },
          ],
          source: 'editor',
          picture: { viewId: "", own: false },
        },
        view,
        open: true,
        tab: 'view-query',
        showLifecycle: true,
        showEvidence: true,
        showOwnership: false,
        showResponsibility: false,
        showKindLabels: true,
        showNudges: true,
        onTogglePresentation: vi.fn(),
        onToggleOpen: vi.fn(),
        onSelectTab: vi.fn(),
        onApply: vi.fn(),
        onStage: vi.fn(),
        ...overrides,
      }),
    )

  it('is collapsed at rest, and still says what the query matched', () => {
    const markup = render({ open: false })

    expect(markup).not.toContain('role="tabpanel"')
    expect(markup).toContain('aria-expanded="false"')
    // The count survives the collapse: the panel is shut, not silent.
    expect(markup).toContain('1 subject')
    expect(markup).toContain('2 excluded')
  })

  it('names its tabs so a second one can land beside the first', () => {
    expect(BOTTOM_PANEL_TABS.map(({ id }) => id)).toEqual(['next-question', 'view-query'])
    const markup = render()

    expect(markup).toContain('role="tablist"')
    expect(markup).toContain('id="bottom-tab-view-query"')
    expect(markup).toContain('aria-selected="true"')
    // Without a next question there is no tab for it (#534).
    expect(markup).not.toContain('id="bottom-tab-next-question"')
  })

  /**
   * The next question (#534, ADR 0154): offered only when the overlay named
   * one; the strip says it while the panel is shut; the tab carries the same
   * doors a questions row has, and a viewer keeps only the way there.
   */
  describe('the next question', () => {
    const next = {
      questionId: 'fixture#actor-owner-missing',
      question: 'Who is accountable for Teller?',
      authority: 'human' as const,
      scope: 'subject' as const,
      materiality: 'Unowned work is re-litigated in every review.',
      resolution: 'Add an ownership claim.',
      trigger: [{ condition: 'missing-claim' as const, predicate: 'yarramate/ownership/owner' }],
      wave: 'motivation',
      subjectId: 'teller',
      subjectName: 'Teller',
    }

    it('says the question in the strip while the panel is shut', () => {
      const markup = render({ open: false, tab: 'next-question', next })
      expect(markup).toContain('id="bottom-tab-next-question"')
      expect(markup).toContain('Who is accountable for Teller?')
      expect(markup).toContain('bottom-panel-summary-next')
      expect(markup).not.toContain('1 subject')
      expect(markup).not.toContain('role="tabpanel"')
    })

    it('keeps the status line and the collapse control out of the tablist (#529)', () => {
      const markup = render({ open: false, tab: 'next-question', next })
      const tablist = markup.slice(markup.indexOf('role="tablist"'))
      const inside = tablist.slice(0, tablist.indexOf('</div>'))
      expect(inside).not.toContain('role="status"')
      expect(inside).not.toContain('aria-expanded')
    })

    it('falls back to the query when the remembered tab has no question', () => {
      const markup = render({ open: false, tab: 'next-question' })
      expect(markup).not.toContain('id="bottom-tab-next-question"')
      expect(markup).toContain('1 subject')
      const opened = render({ open: true, tab: 'next-question' })
      expect(opened).toContain('id="bottom-panel-view-query"')
      expect(opened).toContain('aria-selected="true"')
    })

    it('carries where it is open, why, what would close it, and the three doors', () => {
      const onNextGo = vi.fn()
      const markup = render({
        open: true,
        tab: 'next-question',
        next,
        delegateLabel: 'Answer via agent',
        onNextVerb: vi.fn(),
        onNextDelegate: vi.fn(),
        onNextGo,
      })
      expect(markup).toContain('id="bottom-panel-next-question"')
      expect(markup).toContain('about Teller')
      expect(markup).toContain('motivation')
      expect(markup).toContain('Unowned work is re-litigated in every review.')
      expect(markup).toContain('Add an ownership claim.')
      expect(markup).toContain('Go to Teller')
      expect(markup).toContain('question-verb-describe')
      expect(markup).toContain('Answer via agent')
    })

    it('names the whole record for a workspace-scoped question', () => {
      const markup = render({
        open: true,
        tab: 'next-question',
        next: { ...next, subjectId: undefined, subjectName: undefined, scope: 'workspace' },
        onNextGo: vi.fn(),
      })
      expect(markup).toContain('the whole record')
      expect(markup).toContain('Open the questions')
    })

    it('leaves a viewer the way there and nothing that stages (#298)', () => {
      const markup = render({
        open: true,
        tab: 'next-question',
        next,
        readOnly: true,
        delegateLabel: 'Answer via agent',
        onNextVerb: vi.fn(),
        onNextDelegate: vi.fn(),
        onNextGo: vi.fn(),
      })
      expect(markup).toContain('Go to Teller')
      expect(markup).not.toContain('question-verb-describe')
      expect(markup).not.toContain('Answer via agent')
    })
  })

  it('shows the facets, the count, the excluded list and the document together', () => {
    const markup = render()

    // The facets, reused rather than restated.
    expect(markup).toContain('id="filter-layers"')
    expect(markup).toContain('id="filter-isolated-concepts"')
    // The count, against the checked model.
    expect(markup).toContain('<strong>1</strong>')
    expect(markup).toContain('of 3')
    // The excluded, and why.
    expect(markup).toContain('Layers')
    expect(markup).toContain('Ledger')
    expect(markup).toContain('Billing')
    // The document, as the query resolves to it.
    expect(markup).toContain('id: v1')
    expect(markup).toContain('layers:')
    expect(markup).toContain('Stage view change')
  })

  it('says so when a query selects nothing, before it is staged', () => {
    const markup = render({
      activeFilter: {
        query: { layers: ['nothing'] },
        matchedIds: [],
        excluded: nodes.map(({ id }) => ({ id, facet: 'layers' as const })),
        source: 'editor',
        picture: { viewId: "", own: false },
      },
    })

    expect(markup).toContain('This query selects nothing')
  })

  it('offers no document to stage where no view is active', () => {
    const markup = render({ view: null })

    expect(markup).not.toContain('Stage view change')
    expect(markup).toContain('No view is active')
  })

  it('counts the rest rather than listing an exclusion group without end', () => {
    const many = Array.from({ length: EXCLUSION_PREVIEW + 5 }, (_, index) =>
      node(`subject-${index}`, `Subject ${index}`),
    )
    const markup = render({
      nodes: many,
      activeFilter: {
        query: { layers: ['application'] },
        matchedIds: [],
        excluded: many.map(({ id }) => ({ id, facet: 'layers' as const })),
        source: 'editor',
        picture: { viewId: "", own: false },
      },
    })

    expect(markup).toContain('and 5 more')
  })
})


describe('the real panel handlers keep uneditable query dimensions (#735)', () => {
  it.each(['between', 'none'] as const)('applies and stages both ways in %s without dropping exclusions or instances', async relationships => {
    vi.resetModules()
    const slots: unknown[] = []
    let cursor = 0
    vi.doMock('react', async importOriginal => {
      const actual = await importOriginal<typeof import('react')>()
      return { ...actual,
        useLayoutEffect: (effect: () => void) => { effect() },
        useRef: (initial: unknown) => {
          const at = cursor++
          if (!(at in slots)) slots[at] = { current: initial }
          return slots[at]
        },
        useState: (initial: unknown) => {
          const at = cursor++
          if (!(at in slots)) slots[at] = typeof initial === 'function' ? (initial as () => unknown)() : initial
          return [slots[at], (value: unknown) => {
            slots[at] = typeof value === 'function' ? (value as (previous: unknown) => unknown)(slots[at]) : value
          }]
        },
      }
    })
    vi.useFakeTimers()
    vi.stubGlobal('window', globalThis)
    try {
      const { QueryPanel: Panel, APPLY_DEBOUNCE_MS } = await import('../src/visual-app/query-panel.js')
      const { QueryFacets } = await import('../src/visual-app/query-fields.js')
      let saved: VisualViewSummary = { ...view, query: {
        subjects: ['a', 'b', 'c', 'd'], relationships, exclude: ['b', 'c'], instances: ['box'],
      } }
      let state = { ...initialVisualAppState, activeView: saved.id, views: [saved] }
      const applied: unknown[] = []
      const render = () => {
        cursor = 0
        return Panel({
          nodes: [node('a', 'A'), node('b', 'B'), node('c', 'C'), node('d', 'D')],
          view: saved, activeFilter: state.activeFilter, open: true, tab: 'view-query',
          ...badges, showNudges: false,
          onTogglePresentation: () => undefined, onToggleOpen: () => undefined,
          onSelectTab: () => undefined,
          onApply: query => {
            applied.push(query)
            state = visualAppReducer(state, { type: 'filter.applied', source: 'editor', query,
              matchedIds: ['a', 'd'], excluded: [{ id: 'b', facet: 'exclude' }, { id: 'c', facet: 'exclude' }],
            }) as typeof state
          },
          onStage: operation => {
            state = visualAppReducer(state, { type: 'changeset.viewStaged', operation }) as typeof state
          },
        })
      }
      type Element = { type?: unknown; props?: { children?: unknown; disabled?: boolean; onClick?: () => void;
        onChange?: (key: 'isolatedConcepts', value: 'include' | '') => void } }
      const find = (tree: unknown, predicate: (element: Element) => boolean): Element | undefined => {
        if (Array.isArray(tree)) {
          for (const child of tree) { const found = find(child, predicate); if (found) return found }
          return undefined
        }
        if (tree === null || typeof tree !== 'object') return undefined
        const element = tree as Element
        return predicate(element) ? element : find(element.props?.children, predicate)
      }
      expect(find(render(), element => element.type === 'button' && element.props?.children === 'Stage view change')!
        .props!.disabled).toBe(true)
      for (const value of ['include', ''] as const) {
        find(render(), element => element.type === QueryFacets)!.props!.onChange!('isolatedConcepts', value)
        vi.advanceTimersByTime(APPLY_DEBOUNCE_MS)
        const expected = { ...saved.query, ...(value === '' ? {} : { isolatedConcepts: value }) }
        expect(applied.at(-1)).toEqual(expected)
        expect(state.activeFilter?.query).toEqual(expected)
        expect(state.activeView).toBe(saved.id)
        find(render(), element => element.type === 'button' && element.props?.children === 'Stage view change')!
          .props!.onClick!()
        expect(state.pendingChangeset.operations).toEqual([])
        expect(state.pendingChangeset.viewOperations).toHaveLength(1)
        expect(state.pendingChangeset.viewOperations[0]).toMatchObject({ projection: { query: expected } })
      }
      // A membership commit can update this same view without remounting the
      // query panel. Uneditable dimensions must come from that current view.
      find(render(), element => element.type === QueryFacets)!.props!.onChange!('isolatedConcepts', 'include')
      saved = { ...saved, query: { ...saved.query, exclude: ['b'] } }
      render()
      vi.advanceTimersByTime(APPLY_DEBOUNCE_MS)
      expect(state.activeFilter?.query.exclude).toEqual(['b'])
      find(render(), element => element.type === 'button' && element.props?.children === 'Stage view change')!
        .props!.onClick!()
      expect(state.pendingChangeset.viewOperations[0]).toMatchObject({ projection: { query: { exclude: ['b'] } } })
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
      vi.doUnmock('react')
      vi.resetModules()
    }
  })
})


describe('a debounced query belongs to its current panel and query (#735 B2/B3)', () => {
  it.each(['refresh', 'commit', 'switch', 'unmount', 'strict', 'stage-before-fire', 'latest-callback'] as const)(
    '%s inside the debounce cannot write a stale query', async scenario => {
      vi.resetModules()
      const slots: unknown[] = []
      const effects = new Map<number, { deps: readonly unknown[] | undefined; cleanup: (() => void) | void }>()
      let cursor = 0
      vi.doMock('react', async importOriginal => {
        const actual = await importOriginal<typeof import('react')>()
        return { ...actual,
          useRef: (initial: unknown) => {
            const at = cursor++
            if (!(at in slots)) slots[at] = { current: initial }
            return slots[at]
          },
          useState: (initial: unknown) => {
            const at = cursor++
            if (!(at in slots)) slots[at] = typeof initial === 'function' ? (initial as () => unknown)() : initial
            return [slots[at], (value: unknown) => {
              // StrictMode can invoke an updater twice; its first result is discarded.
              if (scenario === 'strict' && typeof value === 'function') (value as (old: unknown) => unknown)(slots[at])
              slots[at] = typeof value === 'function' ? (value as (old: unknown) => unknown)(slots[at]) : value
            }]
          },
          useLayoutEffect: (effect: () => (() => void) | void, deps?: readonly unknown[]) => {
            const at = cursor++, previous = effects.get(at)
            if (deps === undefined || previous?.deps === undefined || deps.some((value, i) => value !== previous.deps![i])) {
              previous?.cleanup?.()
              effects.set(at, { deps, cleanup: effect() })
            }
          },
        }
      })
      vi.useFakeTimers()
      vi.stubGlobal('window', globalThis)
      try {
        const { QueryPanel: Panel, APPLY_DEBOUNCE_MS } = await import('../src/visual-app/query-panel.js')
        const { QueryFacets } = await import('../src/visual-app/query-fields.js')
        const { withMembership } = await import('../src/adapters/visual/view-identity.js')
        let saved: VisualViewSummary = { ...view, query: {
          subjects: ['a', 'b', 'c', 'd'], relationships: 'between',
          ...(scenario === 'commit' ? {} : { exclude: ['b'] }),
        } }
        const originalApply = vi.fn(), newerApply = vi.fn(), onStage = vi.fn()
        let onApply = originalApply
        const render = () => {
          cursor = 0
          return Panel({ nodes, view: saved, activeFilter: null, open: true, tab: 'view-query',
            ...badges, showNudges: false, onTogglePresentation: () => undefined,
            onToggleOpen: () => undefined, onSelectTab: () => undefined, onApply, onStage,
          })
        }
        type Element = { type?: unknown; props?: { children?: unknown; onClick?: () => void;
          onChange?: (key: 'kindMatching', value: 'exact') => void } }
        const find = (tree: unknown, predicate: (element: Element) => boolean): Element | undefined => {
          if (Array.isArray(tree)) {
            for (const child of tree) { const found = find(child, predicate); if (found) return found }
            return undefined
          }
          if (tree === null || typeof tree !== 'object') return undefined
          const element = tree as Element
          return predicate(element) ? element : find(element.props?.children, predicate)
        }
        const edit = () => find(render(), e => e.type === QueryFacets)!.props!.onChange!('kindMatching', 'exact')
        const unmount = () => { for (const effect of effects.values()) effect.cleanup?.(); effects.clear() }
        render()
        if (scenario === 'strict') { unmount(); render() }
        edit()
        expect(vi.getTimerCount()).toBe(1)
        if (scenario === 'unmount' || scenario === 'strict') {
          unmount()
          expect(vi.getTimerCount()).toBe(0)
        } else if (scenario === 'switch') {
          saved = { ...saved, id: 'second', path: 'projections/second.yaml', query: {
            subjects: ['a', 'b', 'c', 'd'], relationships: 'between',
          } }
          render()
          expect(vi.getTimerCount()).toBe(0)
        } else if (scenario === 'commit') {
          const projection = withMembership({ format: 'yarramate/projection/v1', id: saved.id,
            version: '1.0', query: saved.query }, 'b', 'remove')!
          saved = { ...saved, query: projection.query }
          render()
        } else if (scenario === 'refresh') {
          const { exclude: _removed, ...query } = saved.query
          saved = { ...saved, query }
          render()
        } else if (scenario === 'stage-before-fire') {
          saved = { ...saved, query: { ...saved.query, exclude: ['c'] } }
          find(render(), e => e.type === 'button' && e.props?.children === 'Stage view change')!.props!.onClick!()
          expect(onStage).toHaveBeenCalledWith(expect.objectContaining({ projection: expect.objectContaining({
            query: { ...saved.query, kindMatching: 'exact' },
          }) }), expect.any(Function))
        } else {
          onApply = newerApply
          render()
        }
        vi.advanceTimersByTime(APPLY_DEBOUNCE_MS + 1000)
        if (['switch', 'unmount', 'strict'].includes(scenario)) {
          expect(originalApply).not.toHaveBeenCalled()
          expect(newerApply).not.toHaveBeenCalled()
        } else {
          const used = scenario === 'latest-callback' ? newerApply : originalApply
          expect(used).toHaveBeenCalledExactlyOnceWith({ ...saved.query, kindMatching: 'exact' })
          if (scenario === 'latest-callback') expect(originalApply).not.toHaveBeenCalled()
        }
        unmount()
      } finally {
        vi.useRealTimers(); vi.unstubAllGlobals(); vi.doUnmock('react'); vi.resetModules()
      }
    },
  )
})
