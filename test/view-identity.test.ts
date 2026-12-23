import { readFileSync } from 'node:fs'
import { compileWorkspaceWithProfileContext, evaluateProjection, loadProjection } from '../src/index.js'
import { describe, expect, it } from 'vitest'
import { composeProjection, withMembership } from '../src/adapters/visual/view-identity.js'
import { validateProjection } from '../src/schema-validation.js'

// What the editor holds of a view goes back to disk through one composer.
// The schema's title and description are non-empty text, and the editor
// reads an undeclared description back as "", so an empty value has to mean
// "no field" or every write of an undescribed view is refused (#509).
describe('composeProjection', () => {
  const query = { subjects: ['checkout', 'ledger'] }

  it('writes no description for a view that has none, and the document validates', () => {
    const projection = composeProjection({
      id: 'api-tiers',
      title: 'API tiers',
      description: '',
      query,
      presentation: { title: 'API tiers', layout: 'layered', nesting: ['composition', 'assignment'] },
    })
    expect(validateProjection(projection), JSON.stringify(validateProjection.errors)).toBe(true)
    expect(projection.presentation).toEqual({
      title: 'API tiers',
      layout: 'layered',
      nesting: ['composition', 'assignment'],
    })
  })

  it('writes the title and description it is given when they say something', () => {
    const projection = composeProjection({
      id: 'landscape',
      title: 'Landscape',
      description: 'Everything, once',
      query,
      presentation: { layout: 'routed' },
    })
    expect(projection.presentation).toEqual({
      layout: 'routed',
      title: 'Landscape',
      description: 'Everything, once',
    })
  })

  it('treats a blank as empty, and an emptied description as removed rather than kept from the declaration', () => {
    const projection = composeProjection({
      id: 'landscape',
      title: 'Landscape',
      description: '   ',
      query,
      presentation: { title: 'Old title', description: 'The one being cleared', direction: 'left-right' },
    })
    expect(projection.presentation).toEqual({ direction: 'left-right', title: 'Landscape' })
    expect(validateProjection(projection)).toBe(true)
  })

  it('composes a membership edit on an undescribed view into a document the schema accepts', () => {
    const saved = composeProjection({
      id: 'api-tiers',
      title: 'API tiers',
      description: '',
      query,
      presentation: { title: 'API tiers' },
    })
    const amended = withMembership(saved, 'fraud-screening', 'add')
    expect(amended).not.toBeNull()
    if (amended === null) return
    expect(validateProjection(amended), JSON.stringify(validateProjection.errors)).toBe(true)
    expect(amended.query.subjects).toEqual(['checkout', 'ledger', 'fraud-screening'])
  })
})

// #734. Real loaded documents, including an instance whose parts can select
// a subject a second time. Exclusion must survive every relationship mode.
describe('membership is an explicit veto over every selection path (#734)', () => {
  const source = (name: string) => ({
    path: name,
    source: readFileSync(new URL(`./fixtures/membership/${name}`, import.meta.url), 'utf8'),
  })
  const loaded = loadProjection(source('view.yaml'))
  const compiled = compileWorkspaceWithProfileContext([source('model.yaml'), source('pattern.yaml')])
  if (!loaded.ok || !compiled.ok) throw new Error(JSON.stringify({ loaded, compiled }))
  const selected = (projection: typeof loaded.projection) =>
    evaluateProjection(compiled.graph, projection, compiled.profileContext, compiled.patternMemberships).subjects.map(({ id }) => id)
  const checked = (projection: typeof loaded.projection) => {
    expect(loadProjection({ path: 'written.yaml', source: JSON.stringify(projection) }).ok).toBe(true)
    return projection
  }
  const shapes = [
    { name: 'listed', query: { subjects: ['a', 'b', 'c'] } },
    { name: 'listed and instances', query: { subjects: ['a', 'b', 'c'], instances: ['box'] } },
    { name: 'faceted', query: { kinds: ['yarramate/core@0.1#applicationComponent'] } },
    { name: 'listed with an existing exclusion', query: { subjects: ['a', 'b', 'c'], exclude: ['a'] } },
  ] as const

  for (const mode of [undefined, 'between', 'connected', 'none'] as const) {
    it.each(shapes)(`removes and adds a selected subject in ${mode ?? 'default between'}: $name`, ({ query }) => {
      const before = { ...loaded.projection, query: { ...query, ...(mode === undefined ? {} : { relationships: mode }) } }
      expect(selected(before)).toContain('b')
      const removed = checked(withMembership(before, 'b', 'remove')!)
      expect(removed.query).toEqual({ ...before.query, exclude: [...('exclude' in query ? query.exclude : []), 'b'] })
      expect(selected(removed)).not.toContain('b')
      expect(selected(removed)).not.toContain('ab')
      expect(selected(removed)).not.toContain('bc')
      expect(withMembership(removed, 'b', 'remove')).toBeNull()
      const added = checked(withMembership(removed, 'b', 'add')!)
      expect(selected(added)).toContain('b')
      expect(added.query.exclude ?? []).not.toContain('b')
      expect(added.presentation).toEqual(before.presentation)
      expect(withMembership(added, 'b', 'add')).toBeNull()
    })

    it(`keeps a schema-valid last seed in ${mode ?? 'default between'}, with and without instances`, () => {
      for (const instances of [undefined, ['box']]) {
        const before = { ...loaded.projection, query: { subjects: ['a'], ...(instances ? { instances } : {}), ...(mode === undefined ? {} : { relationships: mode }) } }
        const removed = checked(withMembership(before, 'a', 'remove')!)
        expect(removed.query.subjects).toEqual(['a'])
        expect(removed.query.instances).toEqual(instances)
        expect(selected(removed)).not.toContain('a')
        if (instances === undefined) expect(selected(removed)).toEqual([])
        else expect(selected(removed)).toContain('c')
      }
    })

    it(`adds an unlisted, excluded seed in ${mode ?? 'default between'}, preserving the other exclusion`, () => {
      const before = { ...loaded.projection, query: { subjects: ['a'], exclude: ['b', 'c'], ...(mode === undefined ? {} : { relationships: mode }) } }
      const added = checked(withMembership(before, 'b', 'add')!)
      expect(added.query.subjects).toEqual(['a', 'b'])
      expect(added.query.exclude).toEqual(['c'])
      expect(selected(added)).toContain('b')
      expect(selected(added)).not.toContain('c')
    })
  }

  it('removes a never-listed walked-in subject, and Add makes it an explicit seed with one-hop reach', () => {
    const before = { ...loaded.projection, query: { subjects: ['a'], relationships: 'connected' as const } }
    expect(selected(before)).toEqual(['a', 'ab', 'b'])
    const removed = checked(withMembership(before, 'b', 'remove')!)
    expect(removed.query.subjects).toEqual(['a'])
    expect(selected(removed)).toEqual(['a'])
    const added = checked(withMembership(removed, 'b', 'add')!)
    expect(added.query.subjects).toEqual(['a', 'b'])
    expect(added.query).not.toHaveProperty('exclude')
    expect(selected(added)).toEqual(['a', 'ab', 'b', 'bc', 'c'])
  })

  it('lifts an exclusion even when its seed is already listed', () => {
    const before = { ...loaded.projection, query: { subjects: ['a', 'b'], exclude: ['b'] } }
    const added = checked(withMembership(before, 'b', 'add')!)
    expect(added.query).toEqual({ subjects: ['a', 'b'] })
    expect(selected(added)).toContain('b')
  })

  it('an excluded seed starts no walk', () => {
    const before = { ...loaded.projection, query: { subjects: ['a', 'b'], exclude: ['b'], relationships: 'connected' as const } }
    expect(selected(checked(before))).toEqual(['a'])
  })

  it('vetoes an instance and a relationship by identity without changing their selectors', () => {
    const before = { ...loaded.projection, query: { subjects: ['a', 'b'], instances: ['box'] } }
    for (const id of ['box', 'ab', 'bc']) {
      const removed = checked(withMembership(before, id, 'remove')!)
      expect(removed.query.subjects).toEqual(before.query.subjects)
      expect(removed.query.instances).toEqual(before.query.instances)
      expect(selected(removed)).not.toContain(id)
      expect(selected(removed)).toContain('c')
    }
  })
})
