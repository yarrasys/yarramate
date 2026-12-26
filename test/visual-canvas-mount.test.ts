import { afterEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import type { Core } from 'cytoscape'
import type { VisualAppState } from '../src/visual-app/state.js'
import type { VisualWorkspaceState } from '../src/visual-app/workspace-state.js'

// Keep the real App, canvas effects and physical Cytoscape elements. Only the
// hook scheduler and the DOM renderer are replaced: effects commit in source
// order, with the same dependency identities as a mounted editor.
class Hooks {
  slots: any[] = []
  cursor = 0
  jobs: (() => void)[] = []
  cleanups: (() => void)[] = []
  state(initial: any) {
    const at = this.cursor++
    if (!(at in this.slots)) this.slots[at] = typeof initial === 'function' ? initial() : initial
    return [this.slots[at], (value: any) => {
      this.slots[at] = typeof value === 'function' ? value(this.slots[at]) : value
    }]
  }
  memo(make: () => any, deps?: readonly unknown[]) {
    const at = this.cursor++, old = this.slots[at]
    if (!old || !deps || deps.some((v, i) => !Object.is(v, old.deps?.[i]))) {
      this.slots[at] = { value: make(), deps }
    }
    return this.slots[at].value
  }
  effect(make: () => void | (() => void), deps?: readonly unknown[]) {
    this.memo(() => { this.jobs.push(() => { const cleanup = make(); if (cleanup) this.cleanups.push(cleanup) }) }, deps)
  }
  render<T>(fn: () => T): T {
    this.cursor = 0; active = this
    try { return fn() } finally { active = null }
  }
  commit() { const jobs = this.jobs.splice(0); for (const job of jobs) job() }
  dispose() { for (const cleanup of this.cleanups.reverse()) cleanup() }
}
let active: Hooks | null = null

afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock('react'); vi.doUnmock('cytoscape');
  vi.doUnmock('../src/visual-app/session-client.js'); vi.doUnmock('../src/visual-app/graph-canvas.js');
  vi.doUnmock('../src/visual-app/workspace-state.js'); vi.doUnmock('../src/visual-app/context-menu.js'); vi.doUnmock('../src/visual-app/view-tree.js'); vi.resetModules() })

it('mounted switches wait before scene mutation, preserve physical marks, and scope local unfolding', async () => {
  vi.resetModules()
  vi.doMock('react', async original => {
    const actual = await original<typeof import('react')>()
    return { ...actual,
      useState: (value: unknown) => active ? active.state(value) : actual.useState(value),
      useReducer: (reducer: any, value: any) => {
        if (!active) return actual.useReducer(reducer, value)
        const [state, set] = active.state(value)
        return [state, (action: any) => set((old: any) => reducer(old, action))]
      },
      useRef: (value: unknown) => active ? active.memo(() => ({ current: value }), []) : actual.useRef(value),
      useMemo: (make: () => unknown, deps: readonly unknown[]) => active ? active.memo(make, deps) : actual.useMemo(make, deps),
      useEffect: (make: () => any, deps: readonly unknown[]) => active ? active.effect(make, deps) : actual.useEffect(make, deps),
      useLayoutEffect: (make: () => any, deps: readonly unknown[]) => active ? active.effect(make, deps) : actual.useLayoutEffect(make, deps),
    }
  })
  let cy: Core | undefined
  vi.doMock('cytoscape', async original => {
    const loaded = await original<any>()
    const real = loaded.default as typeof import('cytoscape')
    const factory = Object.assign((options: any) => {
      cy = real({ ...options, container: undefined, headless: true, styleEnabled: true })
      return cy
    }, real)
    return { default: factory }
  })
  const { initialVisualAppState } = await import('../src/visual-app/state.js')
  const { createVisualWorkspaceState, normalizeSelectedElement } = await import('../src/visual-app/workspace-state.js')
  let workspace: VisualWorkspaceState
  vi.doMock('../src/visual-app/workspace-state.js', async original => ({
    ...await original<typeof import('../src/visual-app/workspace-state.js')>(), createVisualWorkspaceState: () => workspace,
  }))
  let state: VisualAppState = { ...initialVisualAppState }
  vi.doMock('../src/visual-app/session-client.js', () => ({ useVisualSession: () => ({ state, connected: true }) }))
  let canvasProps: any
  vi.doMock('../src/visual-app/graph-canvas.js', async original => {
    const actual = await original<typeof import('../src/visual-app/graph-canvas.js')>()
    return { ...actual, GraphCanvas: (props: any) => { canvasProps = props; return null } }
  })
  let menu: any, rail: any
  vi.doMock('../src/visual-app/context-menu.js', () => ({ ContextMenu: (props: any) => { menu = props; return null } }))
  vi.doMock('../src/visual-app/view-tree.js', async original => {
    const actual = await original<typeof import('../src/visual-app/view-tree.js')>()
    return { ...actual, ViewTree: (props: any) => { rail = props; return actual.ViewTree(props) } }
  })
  const actualCanvas = await vi.importActual<typeof import('../src/visual-app/graph-canvas.js')>('../src/visual-app/graph-canvas.js')
  const { App } = await import('../src/visual-app/App.js')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { installLayoutEngine } = await import('../src/visual-app/elk-layout.js')
  let layoutCalls = 0, holdLayout = true
  const answers: (() => void)[] = []
  installLayoutEngine({ layout: graph => {
    layoutCalls += 1
    return holdLayout ? new Promise(resolve => answers.push(() => resolve(graph))) : Promise.resolve(graph)
  } })
  vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const subject = (id: string) => ({ id, localId: id, document: 'main.yaml', kind: 'applicationComponent',
    kindLabel: 'applicationComponent', coreKindLabel: 'applicationComponent', name: id,
    portKinds: [], layer: 'application', aspect: 'active-structure', description: null, aka: [], status: null,
    owner: null, folder: null, distinctFrom: [], supersedes: [], constraints: [], references: [], presentIn: [], attestations: [] })
  const nodes = ['root', 'middle', 'part', 'other', 'sibling', 'tip'].map(subject) as NonNullable<VisualAppState['model']>['graph']['nodes']
  const edge = (id: string, from: string, to: string) => ({ id, from, to, kind: 'yarramate/core@0.1#composition', kindLabel: 'composition', coreKindLabel: 'composition', responsibility: null })
  state = { ...state, activeView: 'v', commitDiagnostics: [{ severity: 'error', code: 'YM101', message: 'Test fault', path: 'main.yaml', pointer: '/', line: 1, column: 1, subjects: ['other'] }], model: { authority: 'canonical', initialView: 'v',
    graph: { nodes, edges: [edge('rm', 'root', 'middle'), edge('mp', 'middle', 'part'), edge('rs', 'root', 'sibling'), edge('pt', 'part', 'tip')] as any },
    documents: [], vocabulary: { conceptKinds: [], relationshipKinds: [] }, layouts: {}, sourceDigests: {}, projectionDigests: {} },
    activeFilter: { query: { subjects: ['part', 'other'], relationships: 'between' }, matchedIds: ['part', 'other'], picture: { viewId: 'v', own: true } } as any }
  workspace = { ...createVisualWorkspaceState(1280, 800), nesting: ['composition'], selectedSubject: normalizeSelectedElement(nodes[2]!) }
  const decorations = { part: 'changed', other: 'added' } as const
  let appHooks = new Hooks()
  const outer = new Hooks(), drawing = new Hooks()
  let presentation: any = {}
  let changeDirection: (direction: 'top-down' | 'left-right') => void
  const render = async () => {
    const tree = appHooks.render(() => App({ host: { open: () => () => {}, send() {} }, decorations }))
    const commands = (value: any): void => {
      if (!value || typeof value !== 'object') return
      if (Array.isArray(value)) { value.forEach(commands); return }
      if (value.props?.onDirectionChange) changeDirection = value.props.onDirectionChange
      commands(value.props?.children)
    }
    commands(tree)
    renderToStaticMarkup(tree)
    const element = outer.render(() => actualCanvas.GraphCanvas({ ...canvasProps, ...presentation })) as ReactElement<any>
    const drawn = drawing.render(() => (element.type as (props: any) => ReactElement)(element.props))
    const attach = (value: any) => {
      if (!value || typeof value !== 'object') return
      if (Array.isArray(value)) { value.forEach(attach); return }
      if (value.props?.ref) value.props.ref.current = { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800 }) }
      attach(value.props?.children)
    }
    attach(drawn); drawing.commit(); outer.commit()
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  try {
    await render()
    expect(cy!.elements('.picture-waiting').empty()).toBe(true)
    // A view answer during the initial #726 wait does not install a new paint
    // wait or replace that first-open policy.
    state = { ...state, activeView: 'first', activeFilter: { ...state.activeFilter!,
      matchedIds: ['part', 'other'], picture: { viewId: 'first', own: true } } }
    await render()
    expect(cy!.elements('.picture-waiting').empty()).toBe(true)
    holdLayout = false
    answers.splice(0).forEach(answer => answer())
    await new Promise(resolve => setTimeout(resolve, 0))
    state = { ...state, activeView: 'v', activeFilter: { ...state.activeFilter!,
      matchedIds: ['part', 'other'], picture: { viewId: 'v', own: true } } }
    await render()
    const marks = () => {
      expect(cy!.getElementById('part').hasClass('deco-changed')).toBe(true)
      expect(cy!.getElementById('other').hasClass('deco-added')).toBe(true)
      expect(cy!.getElementById('other').hasClass('faulted')).toBe(true)
      expect(cy!.getElementById('part').hasClass('selected')).toBe(true)
    }
    marks()
    // The new tree can exclude every old match before its own answer arrives.
    holdLayout = true
    state = { ...state, activeView: 'opposite' }
    await render()
    state = { ...state, activeFilter: { ...state.activeFilter!,
      query: { subjects: ['sibling'], exclude: ['part', 'other'], relationships: 'between' } } }
    await render()
    expect(cy!.nodes(':visible').empty()).toBe(true)
    expect(cy!.elements('.picture-waiting').nonempty()).toBe(true)
    state = { ...state, activeFilter: { ...state.activeFilter!,
      matchedIds: ['sibling'], picture: { viewId: 'opposite', own: true } } }
    await render()
    expect(cy!.getElementById('sibling').visible()).toBe(true)
    expect(answers.length).toBeGreaterThan(0)
    expect(cy!.getElementById('sibling').hasClass('picture-waiting')).toBe(true)
    holdLayout = false
    answers.splice(0).forEach(answer => answer())
    await new Promise(resolve => setTimeout(resolve, 0))
    state = { ...state, activeView: 'v', activeFilter: { ...state.activeFilter!,
      query: { subjects: ['part', 'other'], relationships: 'between' },
      matchedIds: ['part', 'other'], picture: { viewId: 'v', own: true } } }
    await render()
    // Direction while a quick filter hides everything is not an empty destination.
    holdLayout = true
    state = { ...state, activeView: 'pending', activeFilter: { ...state.activeFilter!,
      matchedIds: ['part', 'other'], picture: { viewId: 'pending', own: true } } }
    await render()
    state = { ...state, quickFilterText: 'zzzz' }
    await render()
    const callsBeforeEmpty = layoutCalls
    changeDirection!('left-right')
    await render()
    expect(canvasProps.direction).toBe('left-right')
    expect(layoutCalls).toBe(callsBeforeEmpty)
    expect(cy!.elements('.picture-waiting').nonempty()).toBe(true)
    state = { ...state, quickFilterText: '' }
    await render()
    expect(answers.length).toBe(2)
    expect(cy!.nodes(':visible').map(node => node.hasClass('picture-waiting')).every(Boolean)).toBe(true)
    answers.shift()!()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(cy!.elements('.picture-waiting').nonempty()).toBe(true)
    holdLayout = false
    answers.splice(0).forEach(answer => answer())
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(cy!.elements('.picture-waiting').empty()).toBe(true)
    changeDirection!('top-down')
    state = { ...state, activeView: 'v', activeFilter: { ...state.activeFilter!,
      matchedIds: ['part', 'other'], picture: { viewId: 'v', own: true } } }
    await render()
    // Isolate each pre-answer presentation effect with the same props the
    // shell supplies: nesting replaces elements; folding uses its own effect.
    for (const [view, incoming] of [['structure', { nesting: ['assignment'] }], ['folds', { folded: new Set(['middle']) }]] as const) {
      holdLayout = true
      state = { ...state, activeView: view }
      presentation = incoming
      await render()
      expect(cy!.elements().map(ele => ele.hasClass('picture-waiting')).every(Boolean)).toBe(true)
      answers.splice(0).forEach(answer => answer())
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(cy!.elements('.picture-waiting').nonempty()).toBe(true)
      state = { ...state, activeFilter: { ...state.activeFilter!, matchedIds: ['part', 'other'], picture: { viewId: view, own: true } } }
      await render()
      holdLayout = false
      answers.splice(0).forEach(answer => answer())
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(cy!.elements('.picture-waiting').empty()).toBe(true)
      presentation = {}
      state = { ...state, activeView: 'v', activeFilter: { ...state.activeFilter!, matchedIds: ['part', 'other'], picture: { viewId: 'v', own: true } } }
      await render()
    }
    // A request abandoned before it changes the old drawing must not turn a
    // later unowned query into a view switch.
    state = { ...state, activeView: 'abandoned' }
    await render()
    holdLayout = true
    state = { ...state, activeView: '', activeFilter: { ...state.activeFilter!, matchedIds: ['part', 'other'], picture: { viewId: '', own: false } } }
    await render()
    expect(cy!.elements('.picture-waiting').empty()).toBe(true)
    holdLayout = false
    answers.splice(0).forEach(answer => answer())
    await new Promise(resolve => setTimeout(resolve, 0))
    state = { ...state, activeView: 'v', activeFilter: { ...state.activeFilter!, matchedIds: ['part', 'other'], picture: { viewId: 'v', own: true } } }
    await render()
    // An unowned query returning to All subjects is a mounted destination switch.
    const namedFilter = state.activeFilter!
    state = { ...state, activeView: '', activeFilter: { ...state.activeFilter!,
      matchedIds: ['part'], picture: { viewId: '', own: false } } }
    await render()
    holdLayout = true
    state = { ...state, activeFilter: null }
    await render()
    expect(cy!.elements('.picture-waiting').nonempty()).toBe(true)
    holdLayout = false
    answers.splice(0).forEach(answer => answer())
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(cy!.elements('.picture-waiting').empty()).toBe(true)
    state = { ...state, activeView: 'v', activeFilter: { ...namedFilter, query: { subjects: ['part', 'other'], relationships: 'between' },
      matchedIds: ['part', 'other'], picture: { viewId: 'v', own: true } } }
    await render()
    // Changing the selected view alone keeps the coherent old picture. The
    // answer is the first mutation here; its nodes and edges take no input.
    state = { ...state, activeView: 'next' }
    await render()
    expect(cy!.elements('.picture-waiting').empty()).toBe(true)
    holdLayout = true
    state = { ...state, activeFilter: { ...state.activeFilter!, matchedIds: ['part', 'other'],
      picture: { viewId: 'next', own: true } } }
    await render()
    expect(cy!.elements().map(ele => ele.hasClass('picture-waiting')).every(Boolean)).toBe(true)
    expect(cy!.getElementById('part').style('events')).toBe('no')
    marks()
    // An exclusion replacement while the incoming view waits retains paint
    // suppression without dropping the other marks.
    state = { ...state, activeFilter: { ...state.activeFilter!, query: { ...state.activeFilter!.query, exclude: ['middle'] } } }
    await render()
    expect(cy!.getElementById('middle').empty()).toBe(true)
    expect(cy!.elements().map(ele => ele.hasClass('picture-waiting')).every(Boolean)).toBe(true)
    marks()
    holdLayout = false
    const older = answers.shift()!; older()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(cy!.elements('.picture-waiting').nonempty()).toBe(true)
    answers.splice(0).forEach(answer => answer())
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(cy!.elements('.picture-waiting').empty()).toBe(true)
    state = { ...state, activeView: 'v', activeFilter: { ...state.activeFilter!,
      query: { subjects: ['part', 'other'], relationships: 'between' }, matchedIds: ['part', 'other'], picture: { viewId: 'v', own: true } } }
    await render()
    const original = cy!.getElementById('part')[0]
    state = { ...state, activeFilter: { ...state.activeFilter!, query: { ...state.activeFilter!.query, exclude: ['middle', 'sibling'] } } }
    await render()
    expect(cy!.getElementById('middle').empty()).toBe(true)
    expect(cy!.getElementById('part')[0]).not.toBe(original)
    marks()
    const replaced = cy!.getElementById('part')[0]
    state = { ...state, activeFilter: { ...state.activeFilter!, query: { ...state.activeFilter!.query, exclude: ['sibling', 'middle', 'middle'], kindMatching: 'exact' } } }
    await render()
    expect(cy!.getElementById('part')[0]).toBe(replaced)
    marks()
    state = { ...state, activeFilter: { ...state.activeFilter!, query: { subjects: ['part', 'other'], relationships: 'between' } } }
    await render()
    expect(cy!.getElementById('middle').nonempty()).toBe(true)
    marks()
    // Local unfolding uses the cut for both eligibility and recursion, and
    // does not replace the saved preferences of independent branches.
    workspace = { ...workspace, foldMode: 'instances', folded: ['middle'], unfolded: ['elsewhere'] }
    appHooks = new Hooks()
    state = { ...state, activeFilter: { ...state.activeFilter!,
      matchedIds: nodes.map(n => n.id).filter(id => id !== 'middle'),
      query: { subjects: nodes.map(n => n.id), exclude: ['middle'], relationships: 'between' } } }
    await render()
    expect(rail.insideCounts.get('root')).toBe(1)
    expect(rail.insideCounts.get('part')).toBe(1)
    expect(cy!.getElementById('root').data('insideCount')).toBe(1)
    canvasProps.onContextMenu({ type: 'node', id: 'root' }, { x: 10, y: 10 })
    await render()
    expect(JSON.stringify(menu.groups)).toContain('subject.unfold-all')
    menu.onChoose({ type: 'subject.unfold-all', id: 'root' })
    await render()
    expect(canvasProps.folded.has('part')).toBe(true)
    expect(canvasProps.folded.has('root')).toBe(false)
    marks()
    expect(cy!.getElementById('part').hasClass('folded')).toBe(true)
    expect(cy!.getElementById('tip').visible()).toBe(false)
    const saved = appHooks.slots.find(value => value?.foldMode === 'instances') as VisualWorkspaceState
    expect(saved.folded).toEqual(['middle'])
    expect(saved.unfolded).toEqual(['elsewhere', 'root', 'sibling'])
    // Restoring an excluded, saved-folded container is already handled by
    // the scene rebuild. It needs graph + filter layouts, not a fold run too.
    const beforeAdd = layoutCalls
    state = { ...state, activeFilter: { ...state.activeFilter!, matchedIds: nodes.map(n => n.id),
      query: { subjects: nodes.map(n => n.id), relationships: 'between' } } }
    await render()
    expect(layoutCalls - beforeAdd).toBe(2)
    expect(cy!.getElementById('middle').hasClass('folded')).toBe(true)
    state = { ...state, activeFilter: { ...state.activeFilter!, matchedIds: nodes.map(n => n.id).filter(id => id !== 'middle'),
      query: { subjects: nodes.map(n => n.id), exclude: ['middle'], relationships: 'between' } } }
    await render()
    // With the surviving sibling removed from the model, root is a leaf and
    // the local command is no longer eligible. The rail agrees.
    state = { ...state, model: { ...state.model!, graph: { ...state.model!.graph,
      edges: state.model!.graph.edges.filter(e => e.id !== 'rs') } } }
    await render()
    canvasProps.onContextMenu({ type: 'node', id: 'root' }, { x: 10, y: 10 })
    await render()
    expect(rail.insideCounts.has('root')).toBe(false)
    expect(JSON.stringify(menu.groups)).not.toContain('subject.unfold-all')
    // Cutting the remaining container leaves no local fold commands, but
    // global commands still act on the full model, including hidden choices.
    state = { ...state, activeFilter: { ...state.activeFilter!,
      matchedIds: nodes.map(n => n.id).filter(id => !['middle', 'part'].includes(id)),
      query: { subjects: nodes.map(n => n.id), exclude: ['middle', 'part'], relationships: 'between' } } }
    await render()
    expect(rail.insideCounts.size).toBe(0)
    // Global commands still replace the whole model's choices, including
    // ids excluded from this drawing and the detached branch.
    canvasProps.onContextMenu({ type: 'canvas', id: null }, { x: 10, y: 10 })
    await render()
    expect(JSON.stringify(menu.groups)).toContain('canvas.fold-all')
    expect(JSON.stringify(menu.groups)).toContain('canvas.unfold-all')
    menu.onChoose({ type: 'canvas.unfold-all' })
    await render()
    const global = appHooks.slots.find(value => value?.foldMode === 'instances') as VisualWorkspaceState
    expect(global.folded).toEqual([])
    expect(global.unfolded).toContain('middle')
    expect(global.unfolded).toContain('part')
    expect(global.unfolded).not.toContain('elsewhere')
  } finally { drawing.dispose(); outer.dispose(); appHooks.dispose(); installLayoutEngine(undefined) }
})
