import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import type { VisualViewSummary } from '../src/adapters/visual/protocol-contract.js'
import type { ProjectionQuery } from '../src/projection.js'
import type { QueryFields } from '../src/visual-app/query-fields.js'

// The real form handlers and source-order layout effects, without a DOM. A
// persisted frame and an edit are separate renders, as in the mounted editor.
class Hooks {
  slots: any[] = []
  effects = new Map<number, { deps?: readonly unknown[]; cleanup?: (() => void) | void; make: () => (() => void) | void }>()
  jobs: (() => void)[] = []
  cursor = 0
  state(initial: any) {
    const at = this.cursor++
    if (!(at in this.slots)) this.slots[at] = typeof initial === 'function' ? initial() : initial
    return [this.slots[at], (next: any) => { this.slots[at] = typeof next === 'function' ? next(this.slots[at]) : next }]
  }
  ref(initial: any) {
    const at = this.cursor++
    if (!(at in this.slots)) this.slots[at] = { current: initial }
    return this.slots[at]
  }
  effect(make: () => (() => void) | void, deps?: readonly unknown[]) {
    const at = this.cursor++, previous = this.effects.get(at)
    if (!deps || !previous?.deps || deps.some((v, i) => !Object.is(v, previous.deps![i]))) {
      this.jobs.push(() => { previous?.cleanup?.(); this.effects.set(at, { deps, cleanup: make(), make }) })
    }
  }
  render<T>(make: () => T): T {
    this.cursor = 0; active = this
    let tree: T
    try { tree = make() } finally { active = null }
    for (const job of this.jobs.splice(0)) job()
    return tree
  }
  restartEffects() {
    for (const effect of this.effects.values()) effect.cleanup?.()
    for (const effect of this.effects.values()) effect.cleanup = effect.make()
  }
  dispose() { for (const effect of this.effects.values()) effect.cleanup?.() }
}
let active: Hooks | null = null
const mounted: Hooks[] = []
const find = (tree: any, predicate: (element: any) => boolean): any => {
  if (Array.isArray(tree)) { for (const child of tree) { const found = find(child, predicate); if (found) return found } }
  else if (tree && typeof tree === 'object') return predicate(tree) ? tree : find(tree.props?.children, predicate)
}
const setup = async () => {
  vi.resetModules(); vi.useFakeTimers(); vi.stubGlobal('window', globalThis)
  vi.doMock('react', async original => ({ ...await original<typeof import('react')>(),
    useState: (initial: any) => active!.state(initial), useRef: (initial: any) => active!.ref(initial),
    useLayoutEffect: (make: any, deps: any) => active!.effect(make, deps),
  }))
  const hooks = new Hooks(); mounted.push(hooks)
  return hooks
}
afterEach(() => {
  for (const h of mounted.splice(0)) h.dispose()
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.doUnmock('react'); vi.resetModules()
})
const savedView = (query: ProjectionQuery): VisualViewSummary => ({ id: 'v', title: 'Original', description: 'Original description',
  path: '.yarramate/projections/v.yaml', query, presentation: {}, subjectCount: 2 })
const badges = { showLifecycle: true, showEvidence: true, showOwnership: false, showResponsibility: false, showKindLabels: true }
const panel = async (query: ProjectionQuery = { subjects: ['a', 'b'], relationships: 'between' }) => {
  const hooks = await setup()
  const { QueryPanel, APPLY_DEBOUNCE_MS } = await import('../src/visual-app/query-panel.js')
  const { QueryFacets, PresentationToggles } = await import('../src/visual-app/query-fields.js')
  let view = savedView(query)
  let pendingView: import("../src/projection.js").ProjectionDefinition | undefined
  let canvasBadges = { ...badges }
  const onApply = vi.fn(), onStage = vi.fn(), onTogglePresentation = vi.fn((flag: string, value: boolean) => {
    if (Object.hasOwn(canvasBadges, flag)) canvasBadges = { ...canvasBadges, [flag]: value }
  })
  const render = () => hooks.render(() => QueryPanel({ nodes: [], view, pendingView, activeFilter: null, open: true, tab: 'view-query',
    ...canvasBadges, showNudges: false, onTogglePresentation, onToggleOpen() {}, onSelectTab() {}, onApply, onStage }))
  const fields = () => find(render(), e => e.type === QueryFacets).props.fields as QueryFields
  const edit = <K extends keyof QueryFields>(key: K, value: QueryFields[K]) => find(render(), e => e.type === QueryFacets).props.onChange(key, value)
  const preview = () => parse(find(render(), e => e.type === 'pre' && e.props.className === 'query-document').props.children).query
  const stageButton = () => find(render(), e => e.type === 'button' && e.props.children === 'Stage view change')
  render()
  return { hooks, onApply, onStage, fields, edit, preview, stageButton, onTogglePresentation,
    presentation(next: import('../src/projection.js').ProjectionDefinition['presentation']) { view = { ...view, presentation: next }; render() },
    toggle(flag: import('../src/visual-app/query-fields.js').PresentationFlag, value: boolean) { find(render(), e => e.type === PresentationToggles).props.onTogglePresentation(flag, value) },
    toggles: () => find(render(), e => e.type === PresentationToggles).props,
    document: () => parse(find(render(), e => e.type === 'pre' && e.props.className === 'query-document').props.children),
    status: () => find(render(), e => e.props?.className === "query-stage-status").props.children,
    pending(next: import("../src/projection.js").ProjectionDefinition) { pendingView = next; render() },
    incoming(next: ProjectionQuery) { view = { ...view, query: next }; render() },
    navigate(next: ProjectionQuery) { view = { ...savedView(next), id: 'other' }; render(); render() },
    fire() { vi.advanceTimersByTime(APPLY_DEBOUNCE_MS) },
  }
}

const incomingFields: Partial<QueryFields> = {
  subjects: ['b'], documents: ['architecture/other.yaml'], kinds: ['yarramate/core@0.1#businessActor'], layers: ['business'],
  statuses: ['planned'], excludeStatuses: ['retired'], states: ['future'], owners: ['other'], constraints: ['controlled'],
  relationshipKinds: ['serving'], kindMatching: 'descendants', relationships: 'none', isolatedConcepts: 'exclude',
}
describe('form ownership (#736)', () => {
  it.each(Object.keys(incomingFields) as (keyof QueryFields)[])('takes an incoming unedited %s in the form, preview, Apply and Stage', async key => {
    const base: ProjectionQuery = { subjects: ['a', 'b'], relationships: 'between', exclude: ['b'], instances: ['holder'] }
    const p = await panel(base)
    const other = key === 'kindMatching' ? 'isolatedConcepts' : 'kindMatching'
    const local = other === 'isolatedConcepts' ? 'include' : 'exact'
    p.edit(other, local)
    const incoming = { ...base, [key]: incomingFields[key] }
    p.incoming(incoming)
    const expected = { ...incoming, [other]: local }
    expect(p.fields()[key]).toEqual(incomingFields[key])
    expect(p.preview()).toEqual(expected)
    p.fire()
    expect(p.onApply).toHaveBeenCalledExactlyOnceWith(expected)
    p.stageButton().props.onClick()
    expect(p.onStage).toHaveBeenCalledWith(expect.objectContaining({ projection: expect.objectContaining({ query: expected }) }), expect.any(Function))
  })

  it('an idle panel takes incoming fields without enabling an unintended write', async () => {
    const p = await panel()
    p.incoming({ subjects: ['b'], relationships: 'none', isolatedConcepts: 'include' })
    expect(p.fields().subjects).toEqual(['b'])
    expect(p.preview()).toEqual({ subjects: ['b'], relationships: 'none', isolatedConcepts: 'include' })
    expect(p.stageButton().props.disabled).toBe(true)
    p.fire(); expect(p.onApply).not.toHaveBeenCalled()
  })

  it('keeps intentional empty arrays and choices owned across an incoming conflict', async () => {
    const p = await panel({ subjects: ['a'], relationships: 'between', kindMatching: 'descendants' })
    p.edit('subjects', []); p.edit('kindMatching', '')
    p.incoming({ subjects: ['b'], relationships: 'none', kindMatching: 'exact' })
    const expected = { relationships: 'none' }
    expect(p.fields().subjects).toEqual([])
    expect(p.fields().kindMatching).toBe('')
    expect(p.preview()).toEqual(expected)
    p.fire(); expect(p.onApply).toHaveBeenCalledExactlyOnceWith(expected)
    p.stageButton().props.onClick()
    expect(p.onStage.mock.lastCall![0].projection.query).toEqual(expected)
  })

  it('Apply and Stage do not acknowledge ownership; a matching persisted value does', async () => {
    const p = await panel()
    p.edit('kindMatching', 'exact'); p.fire(); p.stageButton().props.onClick()
    p.incoming({ subjects: ['b'], relationships: 'none' })
    expect(p.fields().kindMatching).toBe('exact')
    expect(p.preview()).toEqual({ subjects: ['b'], relationships: 'none', kindMatching: 'exact' })
    expect(p.onApply).toHaveBeenCalledTimes(1)
    p.incoming({ subjects: ['b'], relationships: 'none', kindMatching: 'exact' })
    p.incoming({ subjects: ['b'], relationships: 'none', kindMatching: 'descendants' })
    expect(p.fields().kindMatching).toBe('descendants')
    expect(p.stageButton().props.disabled).toBe(true)
  })

  it('a queued Apply cannot revive a key acknowledged before its timer fires', async () => {
    const p = await panel()
    p.edit('kindMatching', 'exact')
    p.incoming({ subjects: ['a'], kindMatching: 'exact' })
    p.incoming({ subjects: ['b'], kindMatching: 'descendants' })
    p.fire()
    expect(p.onApply).toHaveBeenCalledExactlyOnceWith({ subjects: ['b'], kindMatching: 'descendants' })
  })

  it('returning a control to its original value stays intentional until a persisted acknowledgement', async () => {
    const p = await panel({ subjects: ['a'], kindMatching: 'descendants' })
    p.edit('kindMatching', 'exact'); p.edit('kindMatching', 'descendants')
    expect(p.fields().kindMatching).toBe('descendants')
    p.incoming({ subjects: ['a'], kindMatching: 'exact' })
    expect(p.fields().kindMatching).toBe('descendants')
  })

  it('restarting layout effects is not a persisted acknowledgement', async () => {
    const p = await panel({ subjects: ['a'], kindMatching: 'descendants' })
    p.edit('kindMatching', 'exact'); p.edit('kindMatching', 'descendants')
    p.fields(); p.hooks.restartEffects()
    p.incoming({ subjects: ['a'], kindMatching: 'exact' })
    expect(p.fields().kindMatching).toBe('descendants')
  })

  it('a fresh persisted array acknowledges equal content, not just the same array object', async () => {
    const p = await panel()
    p.edit('subjects', ['a', 'local'])
    p.incoming({ subjects: ['a', 'local'], relationships: 'between' })
    p.incoming({ subjects: ['peer'], relationships: 'between' })
    expect(p.fields().subjects).toEqual(['peer'])
    p.fire(); expect(p.onApply).toHaveBeenCalledExactlyOnceWith({ subjects: ['peer'], relationships: 'between' })
  })

  it('navigation resets owned values and cancels Apply from the previous owner', async () => {
    const p = await panel()
    p.edit('subjects', []); p.edit('kindMatching', 'exact')
    p.navigate({ subjects: ['new'], kindMatching: 'descendants' })
    expect(p.fields().subjects).toEqual(['new'])
    expect(p.fields().kindMatching).toBe('descendants')
    p.fire(); expect(p.onApply).not.toHaveBeenCalled()
  })
})

it.each(['title', 'description'] as const)('Save keeps edited %s, takes unedited metadata, and retires acknowledged ownership', async owned => {
  const h = await setup()
  const { SaveViewDialog } = await import('../src/visual-app/save-view.js')
  let view = savedView({ subjects: ['a'] })
  const onStage = vi.fn(), onClose = vi.fn()
  const render = () => {
    const outer: any = SaveViewDialog({ views: [view], activeViewId: view.id, query: view.query, layout: 'layered', direction: 'top-down',
      ...badges, open: true, folder: undefined, onStage, onClose })
    const form = outer.props.children
    return h.render(() => form.type(form.props))
  }
  const input = (key: 'title' | 'description') => find(render(), e => e.props?.id === 'save-view-' + key)
  const edit = (key: 'title' | 'description', value: string) => input(key).props.onChange({ currentTarget: { value } })
  const submit = () => find(render(), e => e.type === 'form').props.onSubmit({ preventDefault() {} })
  render(); edit(owned, 'Local')
  view = { ...view, title: 'Peer title', description: 'Peer description' }
  expect(input(owned).props.value).toBe('Local')
  const other = owned === 'title' ? 'description' : 'title'
  expect(input(other).props.value).toBe(view[other])
  submit()
  expect(onStage.mock.lastCall![0].projection.presentation).toMatchObject({ [owned]: 'Local', [other]: view[other] })
  view = { ...view, [other]: 'Another peer value' }
  expect(input(owned).props.value).toBe('Local')
  view = { ...view, [owned]: 'Local' }; render()
  view = { ...view, [owned]: 'Acknowledged then changed' }
  expect(input(owned).props.value).toBe('Acknowledged then changed')
  edit(owned, '')
  view = { ...view, [owned]: 'Do not restore this' }
  expect(input(owned).props.value).toBe('')
  expect(find(render(), e => e.type === 'button' && e.props.children === 'Save').props.disabled).toBe(true)
})


it.each(['refresh-draft', 'agent-draft'] as const)('%s stays a pinned #722 limit: the model re-asks the saved query while the form keeps its edit', async scenario => {
  const query: ProjectionQuery = { subjects: ['a'], relationships: 'between' }
  const p = await panel(query)
  const { initialVisualAppState, visualAppReducer, visualAppActionsForFrame, filterToReresolve } = await import('../src/visual-app/state.js')
  const view = savedView(query)
  let state = { ...initialVisualAppState, activeView: view.id, views: [view] }
  if (scenario === 'refresh-draft') p.edit('subjects', ['a', 'sys-api'])
  else p.edit('kindMatching', 'exact')
  p.fire()
  const edited = p.onApply.mock.lastCall![0]
  state = visualAppReducer(state, { type: 'filter.applied', source: 'editor', query: edited,
    matchedIds: scenario === 'refresh-draft' ? ['a', 'sys-api'] : ['a'], excluded: [] }) as typeof state
  if (scenario === 'agent-draft') {
    for (const action of visualAppActionsForFrame({ kind: 'response', response: {
      format: 'yarramate/visual-response/v1', sessionId: 'a'.repeat(32), responseId: 'b'.repeat(32), eventId: 'c'.repeat(32),
      timestamp: '2026-12-26T00:00:00Z', type: 'operations.propose', payload: { note: 'Proposed description',
        operations: [{ op: 'update-concept', document: 'architecture/main.yaml', concept: { id: 'a', description: 'Proposed' } }] },
    } })) state = visualAppReducer(state, action) as typeof state
    expect(state.pendingChangeset.operations).toHaveLength(1)
    expect(state.pendingChangeset.viewOperations).toEqual([])
  }
  const frame = { kind: 'model' as const, views: [{ ...view, query: { ...query } }], model: {
    authority: 'canonical' as const, initialView: view.id, graph: { nodes: [], edges: [] }, documents: [],
    vocabulary: { conceptKinds: [], relationshipKinds: [] }, layouts: {}, sourceDigests: {}, projectionDigests: {},
  } }
  const again = filterToReresolve(frame, state)!
  expect(again.query).toEqual(query)
  for (const action of visualAppActionsForFrame(frame)) state = visualAppReducer(state, action) as typeof state
  state = visualAppReducer(state, { type: 'filter.applied', source: again.source, query: again.query, matchedIds: ['a'], excluded: [] }) as typeof state
  p.incoming(frame.views[0]!.query); p.fire()
  expect(state.activeFilter?.query).toEqual(query)
  expect(p.preview()).toEqual(edited)
  expect(p.onApply).toHaveBeenCalledTimes(1)
})


it('retires just the matching key, preserving the other local edit through the timer', async () => {
  const p = await panel()
  p.edit('kindMatching','exact')
  p.edit('subjects',['b'])
  p.incoming({subjects:['a'],kindMatching:'exact'})
  p.incoming({subjects:['a'],kindMatching:'descendants'})
  const q = {subjects:['b'],kindMatching:'descendants'}
  expect(p.preview()).toEqual(q)
  p.fire(); expect(p.onApply).toHaveBeenCalledExactlyOnceWith(q)
  p.stageButton().props.onClick()
  expect(p.onStage.mock.lastCall![0].projection.query).toEqual(q)
})
it('retires intentional clears on absence, so a later value returns', async () => {
  const p = await panel({subjects:['a'],kindMatching:'exact'})
  p.edit('subjects',[]); p.edit('kindMatching','')
  p.incoming({})
  p.incoming({subjects:['b'],kindMatching:'descendants'})
  expect(p.stageButton().props.disabled).toBe(true)
  p.fire(); expect(p.onApply).toHaveBeenCalledExactlyOnceWith({subjects:['b'],kindMatching:'descendants'})
})
it('treats order as authored and omission as distinct from explicit between', async () => {
  const p = await panel({subjects:['a','b','c'],relationships:'between'})
  p.edit('subjects',['a','b']);p.edit('relationships','')
  p.incoming({subjects:['b','a'],relationships:'between'})
  p.incoming({subjects:['c'],relationships:'none'})
  expect(p.preview()).toEqual({subjects:['a','b']})
})


const saveForm = async (description = 'Original description') => {
  const h = await setup()
  const { SaveViewDialog } = await import('../src/visual-app/save-view.js')
  let view = { ...savedView({ subjects: ['a'] }), description }
  const onStage = vi.fn()
  let formKey: string | null = null
  const render = () => {
    const outer: any = SaveViewDialog({ views: [view], activeViewId: view.id, query: view.query,
      layout: 'layered', direction: 'top-down', ...badges, open: true, folder: undefined, onStage, onClose() {} })
    formKey = outer.props.children.key
    return h.render(() => outer.props.children.type(outer.props.children.props))
  }
  const input = (key: 'title' | 'description') => find(render(), e => e.props?.id === 'save-view-' + key)
  render()
  return { input, onStage,
    key() { render(); return formKey },
    navigate(id: string) { view = { ...view, id }; render() },
    actions: () => ['Save', 'Save As New'].map(name => find(render(), e => e.type === 'button' && e.props.children === name).props.disabled),
    incoming(key: 'title' | 'description', value: string) { view = { ...view, [key]: value }; render() },
    focus(key: 'title' | 'description') { const field = input(key); field.props.onFocus({ currentTarget: { value: field.props.value } }) },
    blur(key: 'title' | 'description') { input(key).props.onBlur() },
    type(key: 'title' | 'description', value: string) { input(key).props.onChange({ currentTarget: { value } }) },
    form: () => find(render(), e => e.type === 'form'),
    submit() { find(render(), e => e.type === 'form').props.onSubmit({ preventDefault() {} }) },
    copy() { find(render(), e => e.type === 'button' && e.props.children === 'Save As New').props.onClick() },
  }
}

it.each(['title', 'description'] as const)('focus holds %s without owning it; submit uses the latest value and blur adopts it', async key => {
  const p = await saveForm(), original = p.input(key).props.value
  p.focus(key)
  p.incoming(key, 'Incoming peer text')
  expect(p.input(key).props.value).toBe(original)
  p.blur(key)
  expect(p.input(key).props.value).toBe('Incoming peer text')
  p.incoming(key, 'Later incoming text')
  expect(p.input(key).props.value).toBe('Later incoming text')
  p.focus(key); p.incoming(key, 'Latest persisted text')
  expect(p.input(key).props.value).toBe('Later incoming text')
  p.submit()
  expect(p.onStage.mock.lastCall![0].projection.presentation[key]).toBe('Latest persisted text')
})

it.each(['title', 'description'] as const)('typing into focused %s owns the text on screen and keeps it on blur', async key => {
  const p = await saveForm(), original = p.input(key).props.value
  p.focus(key)
  p.incoming(key, 'Peer text never displayed')
  p.type(key, original + 'Z')
  expect(p.input(key).props.value).toBe(original + 'Z')
  p.incoming(key, 'Another peer text')
  expect(p.input(key).props.value).toBe(original + 'Z')
  p.blur(key)
  expect(p.input(key).props.value).toBe(original + 'Z')
  p.submit()
  expect(p.onStage.mock.lastCall![0].projection.presentation[key]).toBe(original + 'Z')
})

it.each(['title', 'description'] as const)('Save As New uses effective %s while the unedited display is held', async key => {
  const p = await saveForm(), original = p.input(key).props.value
  p.focus(key); p.incoming(key, 'New persisted text')
  expect(p.input(key).props.value).toBe(original)
  p.copy()
  expect(p.onStage.mock.lastCall![0].projection.presentation[key]).toBe('New persisted text')
})

it.each(['title', 'description'] as const)('an acknowledged focused %s stays displayed but submits the later persisted value', async key => {
  const p = await saveForm()
  p.focus(key); p.type(key, 'Locally edited')
  p.incoming(key, 'Locally edited')
  p.incoming(key, 'Later peer text')
  expect(p.input(key).props.value).toBe('Locally edited')
  p.submit()
  expect(p.onStage.mock.lastCall![0].projection.presentation[key]).toBe('Later peer text')
  const q = await saveForm()
  q.focus(key); q.type(key, 'Locally edited')
  q.incoming(key, 'Locally edited'); q.incoming(key, 'Later peer text')
  q.type(key, 'Locally editedZ'); q.submit()
  expect(q.onStage.mock.lastCall![0].projection.presentation[key]).toBe('Locally editedZ')
})

it('validation uses effective metadata when the unowned focused Description still displays an empty string', async () => {
  const p = await saveForm('')
  p.focus('description'); p.incoming('description', 'Peer supplied the description')
  expect(p.input('description').props.value).toBe('')
  expect(p.form().props.noValidate).toBe(true)
  expect(p.actions()).toEqual([false, false])
  p.submit()
  expect(p.onStage.mock.lastCall![0].projection.presentation.description).toBe('Peer supplied the description')
})

it('a held nonempty Description cannot enable saving an empty effective value', async () => {
  const p = await saveForm()
  p.focus('description'); p.incoming('description', '')
  expect(p.input('description').props.value).toBe('Original description')
  expect(p.actions()).toEqual([true, true])
  p.submit(); p.copy()
  expect(p.onStage).not.toHaveBeenCalled()
})

it('the Save form is keyed by the active view, so navigation remounts its local state', async () => {
  const p = await saveForm()
  expect(p.key()).toBe('v')
  p.navigate('other')
  expect(p.key()).toBe('other')
})

// These calls use the actual component's private edit callback, not a
// reconstructed full document. The reducer can apply it to a newer staged base.
describe('forms compose only their owned fields on a staged view (#736 B)', () => {
  it.each([undefined, ['a'], []] as const)('an owned Subjects value %j wins, while an unowned one follows the staged chips', async subjects => {
    const p = await panel({ subjects: ['a'], relationships: 'between' })
    if (subjects !== undefined) p.edit('subjects', subjects)
    const base = { format: 'yarramate/projection/v1' as const, id: 'v', version: '1.0',
      query: { subjects: ['a', 'b'], relationships: 'between' as const, exclude: ['c'] },
      presentation: { title: 'Pending title', description: 'Pending description' } }
    p.pending(base)
    expect(p.fields().subjects).toEqual(subjects ?? ['a', 'b'])
    p.edit('kindMatching', 'exact')
    p.stageButton().props.onClick()
    const [operation, amend] = p.onStage.mock.lastCall!
    const amended = amend(base)
    expect(amended.query).toEqual({
      ...(subjects?.length === 0 ? {} : { subjects: subjects ?? ['a', 'b'] }),
      relationships: 'between', exclude: ['c'], kindMatching: 'exact',
    })
    expect(amended.presentation).toMatchObject(base.presentation)
    expect(operation.projection.query).toEqual(amended.query)
  })

  it('the pending value does not acknowledge an owned key when persisted data changes', async () => {
    const p = await panel()
    p.edit('kindMatching', 'exact')
    p.pending({ format: 'yarramate/projection/v1', id: 'v', version: '1.0', query: { kindMatching: 'exact' } })
    p.incoming({ subjects: ['b'], relationships: 'none' })
    p.pending({ format: 'yarramate/projection/v1', id: 'v', version: '1.0', query: { kindMatching: 'descendants' } })
    expect(p.fields().kindMatching).toBe('exact')
  })

  it('a refused Stage never reports Staged', async () => {
    const p = await panel(); p.edit('kindMatching', 'exact')
    p.onStage.mockReturnValue(false)
    p.stageButton().props.onClick()
    expect(p.stageButton().props.disabled).toBe(false)
    expect(p.status()).toBe('')
    expect(p.onStage).toHaveReturnedWith(false)
  })

  it.each([false, true])('Save over keeps staged metadata and uses the canvas query only if changed: %s', async changed => {
    const h = await setup()
    const { SaveViewDialog } = await import('../src/visual-app/save-view.js')
    const view = savedView({ subjects: ['a', 'b'], relationships: 'between' })
    const base = { format: 'yarramate/projection/v1' as const, id: view.id, version: '1.0',
      query: { ...view.query, exclude: ['b'] }, presentation: { title: 'Pending rename', description: 'Pending description' } }
    const onStage = vi.fn().mockReturnValue(false), onClose = vi.fn()
    const render = () => {
      const outer: any = SaveViewDialog({ views: [view], activeViewId: view.id,
        query: changed ? { ...view.query, kindMatching: 'exact' } : view.query,
        layout: 'layered', direction: 'top-down', ...badges, open: true, folder: undefined, onStage, onClose })
      return h.render(() => outer.props.children.type(outer.props.children.props))
    }
    const field = (key: string) => find(render(), e => e.props?.id === 'save-view-' + key)
    expect(field('title').props.value).toBe('Original')
    field('description').props.onChange({ currentTarget: { value: 'Only this edit' } })
    find(render(), e => e.type === 'form').props.onSubmit({ preventDefault() {} })
    const [, amend] = onStage.mock.lastCall!
    const amended = amend(base, { ...base, query: view.query })
    expect(amended.presentation).toMatchObject({ title: 'Pending rename', description: 'Only this edit' })
    expect(amended.query).toEqual(changed ? { ...view.query, kindMatching: 'exact' } : base.query)
    expect(onClose).not.toHaveBeenCalled()
  })
})

it('the session staging callback returns refusal without sending or cancelling a Delete', async () => {
  await setup()
  const { initialVisualAppState, visualAppReducer } = await import('../src/visual-app/state.js')
  const state = visualAppReducer(initialVisualAppState, { type: 'changeset.viewStaged',
    operation: { op: 'delete-view', path: '.yarramate/projections/v.yaml' } })
  const dispatch = vi.fn(), send = vi.fn()
  vi.doMock('react', async original => ({ ...await original<typeof import('react')>(),
    useReducer: () => [state, dispatch], useRef: (value: unknown) => ({ current: value }),
    useCallback: (callback: unknown) => callback, useEffect() {}, useState: () => [false, vi.fn()],
  }))
  const { useVisualSession } = await import('../src/visual-app/session-client.js')
  const session = useVisualSession({ open: vi.fn(), send } as any)
  const projection = { format: 'yarramate/projection/v1' as const, id: 'v', version: '1.0', query: {} }
  expect(session.stageViewChange({ op: 'write-view', path: '.yarramate/projections/v.yaml', projection })).toBe(false)
  const reduced = visualAppReducer(state, dispatch.mock.lastCall![0])
  expect(reduced.pendingChangeset).toBe(state.pendingChangeset)
  expect(reduced.stagingNotice).toBe('This view is staged for deletion. Discard that change to edit the view. Nothing was staged.')
  expect(send).not.toHaveBeenCalled()
})

it('an untouched panel badge follows the persisted declaration without applying or enabling Stage', async () => {
  const p = await panel()
  p.presentation({ showLifecycle: true })
  p.presentation({ showLifecycle: false })
  expect(p.toggles().showLifecycle).toBe(false)
  expect(p.document().presentation.showLifecycle).toBe(false)
  expect(p.stageButton().props.disabled).toBe(true)
  p.fire()
  expect(p.onApply).not.toHaveBeenCalled()
  expect(p.onTogglePresentation).not.toHaveBeenCalled()
})

it('a panel badge owns only actual edits, including false, until its declaration acknowledges them', async () => {
  const p = await panel()
  p.presentation({ showLifecycle: true, showEvidence: true })
  p.toggle('showLifecycle', false)
  p.presentation({ showLifecycle: true, showEvidence: false })
  expect(p.toggles().showLifecycle).toBe(false)
  expect(p.toggles().showEvidence).toBe(false)
  expect(p.document().presentation).toMatchObject({ showLifecycle: false, showEvidence: false })
  expect(p.stageButton().props.disabled).toBe(false)
  p.stageButton().props.onClick()
  const [, amend] = p.onStage.mock.lastCall!
  const base = p.document()
  expect(amend({ ...base, presentation: { ...base.presentation, showLifecycle: true } }).presentation.showLifecycle).toBe(false)
  p.presentation({ showLifecycle: false, showEvidence: false })
  p.presentation({ showLifecycle: true, showEvidence: false })
  expect(p.toggles().showLifecycle).toBe(true)
  expect(p.stageButton().props.disabled).toBe(true)
  expect(p.onTogglePresentation).toHaveBeenCalledExactlyOnceWith('showLifecycle', false)
})

it('an omitted badge does not acknowledge an explicit edit, and an unowned pending badge is retained', async () => {
  const p = await panel()
  p.toggle('showLifecycle', false)
  p.presentation({ showEvidence: false })
  p.pending({ format: 'yarramate/projection/v1', id: 'v', version: '1.0', query: {},
    presentation: { title: 'Pending', description: 'Pending', showLifecycle: true, showEvidence: false } })
  expect(p.toggles().showLifecycle).toBe(false)
  expect(p.toggles().showEvidence).toBe(false)
  expect(p.document().presentation).toMatchObject({ showLifecycle: false, showEvidence: false })
})

it('metadata-only Save still writes the canvas badges, even after a peer declaration changes (ADR 0147)', async () => {
  const h = await setup()
  const { SaveViewDialog } = await import('../src/visual-app/save-view.js')
  const view = { ...savedView({}), presentation: { showLifecycle: false } }
  const onStage = vi.fn()
  const render = () => {
    const outer: any = SaveViewDialog({ views: [view], activeViewId: view.id, query: view.query,
      layout: 'layered', direction: 'top-down', ...badges, open: true, folder: undefined, onStage, onClose() {} })
    return h.render(() => outer.props.children.type(outer.props.children.props))
  }
  find(render(), e => e.props?.id === 'save-view-description').props.onChange({ currentTarget: { value: 'Metadata only' } })
  find(render(), e => e.type === 'form').props.onSubmit({ preventDefault() {} })
  const [operation, amend] = onStage.mock.lastCall!
  const base = { ...operation.projection, presentation: { ...operation.projection.presentation, showLifecycle: false } }
  expect(amend(base, base).presentation.showLifecycle).toBe(true)
})

it('Save As New keeps its live query and persisted metadata source when replacing a pending copy', async () => {
  const h = await setup()
  const { SaveViewDialog } = await import('../src/visual-app/save-view.js')
  const { initialVisualAppState, visualAppReducer } = await import('../src/visual-app/state.js')
  const view = savedView({ subjects: ['a', 'b'] })
  const query: ProjectionQuery = { subjects: ['a', 'b'], kindMatching: 'exact' }
  const onStage = vi.fn()
  const outer: any = SaveViewDialog({ views: [view], activeViewId: view.id, query,
    layout: 'layered', direction: 'top-down', ...badges, open: true, folder: undefined, onStage, onClose() {} })
  const form = h.render(() => outer.props.children.type(outer.props.children.props))
  find(form, e => e.type === 'button' && e.props.children === 'Save As New').props.onClick()
  const [operation, edit] = onStage.mock.lastCall!
  const earlier = { ...operation, projection: { ...operation.projection, query: { subjects: ['b'] },
    presentation: { ...operation.projection.presentation, title: 'Earlier copy', description: 'Earlier description' } } }
  const state = { ...initialVisualAppState, views: [view],
    pendingChangeset: { ...initialVisualAppState.pendingChangeset, viewOperations: [earlier] } }
  const next = visualAppReducer(state, { type: 'changeset.viewStaged', operation, edit })
  expect(next.pendingChangeset.viewOperations).toEqual([operation])
  expect(operation.projection.query).toEqual(query)
  expect(operation.projection.presentation).toMatchObject({ title: view.title, description: view.description })
})

it('a single Save preserves its previous serialization when equal query values have different key order', async () => {
  const h = await setup()
  const { SaveViewDialog } = await import('../src/visual-app/save-view.js')
  const { initialVisualAppState, visualAppReducer } = await import('../src/visual-app/state.js')
  const view = savedView({ relationships: 'between', subjects: ['a'] })
  const query: ProjectionQuery = { subjects: ['a'], relationships: 'between' }
  const onStage = vi.fn()
  const outer: any = SaveViewDialog({ views: [view], activeViewId: view.id, query,
    layout: 'layered', direction: 'top-down', ...badges, open: true, folder: undefined, onStage, onClose() {} })
  const form = h.render(() => outer.props.children.type(outer.props.children.props))
  find(form, e => e.type === 'form').props.onSubmit({ preventDefault() {} })
  const [operation, edit] = onStage.mock.lastCall!
  const state = { ...initialVisualAppState, views: [view] }
  const next = visualAppReducer(state, { type: 'changeset.viewStaged', operation, edit })
  expect(JSON.stringify(next.pendingChangeset.viewOperations[0])).toBe(JSON.stringify(operation))
})

it('panel Stage applies only its owned query keys to the base present when the action reduces', async () => {
  const p = await panel({ subjects: ['a'], relationships: 'between' })
  p.edit('kindMatching', 'exact'); p.stageButton().props.onClick()
  const [, amend] = p.onStage.mock.lastCall!
  const newer = { format: 'yarramate/projection/v1', id: 'v', version: '1.0',
    query: { subjects: ['a', 'b'], relationships: 'connected', exclude: ['c'], kindMatching: 'descendants' },
    presentation: { title: 'Newer title', description: 'Newer description', showEvidence: false } }
  expect(amend(newer)).toMatchObject({ query: {
    subjects: ['a', 'b'], relationships: 'connected', exclude: ['c'], kindMatching: 'exact',
  }, presentation: newer.presentation })
})
