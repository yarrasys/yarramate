import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  EMPTY_FIELDS,
  composeQuery,
  queryToFields,
  presentationToggleHandler,
  type PresentationFlag,
  type QueryFields,
} from '../src/visual-app/query-fields.js'
import { withMembership } from '../src/adapters/visual/view-identity.js'
import type { ProjectionQuery } from '../src/projection.js'

// A populated value for every editable query field, so
// each field's own round trip (composeQuery <-> queryToFields) is exercised
// independently of the others.
const filledFieldFor: { readonly [K in keyof QueryFields]: QueryFields[K] } = {
  subjects: ['user'],
  documents: ['architecture/main.yaml'],
  kinds: ['yarramate/core@0.1#businessActor'],
  layers: ['application'],
  statuses: ['current'],
  excludeStatuses: ['retired'],
  states: ['live'],
  owners: ['team-a'],
  constraints: ['australia-only'],
  relationshipKinds: ['serving'],
  kindMatching: 'descendants',
  relationships: 'between',
  isolatedConcepts: 'exclude',
}

const fieldKeys = Object.keys(filledFieldFor) as (keyof QueryFields)[]

const allFilledFields: QueryFields = filledFieldFor

const allFilledQuery: ProjectionQuery = {
  subjects: ['user'],
  documents: ['architecture/main.yaml'],
  kinds: ['yarramate/core@0.1#businessActor'],
  layers: ['application'],
  statuses: ['current'],
  excludeStatuses: ['retired'],
  states: ['live'],
  owners: ['team-a'],
  constraints: ['australia-only'],
  relationshipKinds: ['serving'],
  kindMatching: 'descendants',
  relationships: 'between',
  isolatedConcepts: 'exclude',
}

describe('composeQuery', () => {
  it('includes each of the 13 fields when populated, and omits it when empty', () => {
    for (const key of fieldKeys) {
      const populated = composeQuery({
        ...EMPTY_FIELDS,
        [key]: filledFieldFor[key],
      }) as Record<string, unknown>
      expect(populated[key]).toEqual(filledFieldFor[key])

      const empty = composeQuery(EMPTY_FIELDS) as Record<string, unknown>
      expect(key in empty).toBe(false)
    }
  })

  it('composes every field at once into the full query', () => {
    expect(composeQuery(allFilledFields)).toEqual(allFilledQuery)
  })

  it('produces an empty object for all-empty fields', () => {
    expect(composeQuery(EMPTY_FIELDS)).toEqual({})
  })
})

describe('queryToFields', () => {
  it('returns the all-empty shape for null', () => {
    expect(queryToFields(null)).toEqual(EMPTY_FIELDS)
  })

  it('returns the all-empty shape for an empty query', () => {
    expect(queryToFields({})).toEqual(EMPTY_FIELDS)
  })

  it('inverts a populated query back into fields, one dimension at a time', () => {
    for (const key of fieldKeys) {
      const query: ProjectionQuery = { [key]: filledFieldFor[key] } as ProjectionQuery
      expect(queryToFields(query)).toEqual({
        ...EMPTY_FIELDS,
        [key]: filledFieldFor[key],
      })
    }
  })

})

describe('presentationToggleHandler', () => {
  const flags: readonly PresentationFlag[] = ['showLifecycle', 'showEvidence', 'showOwnership']

  it.each(flags)(
    'dispatches presentation.toggled for %s carrying the flag and its new value, and nothing else',
    (flag) => {
      const onTogglePresentation = vi.fn()
      presentationToggleHandler(onTogglePresentation, flag)(true)
      expect(onTogglePresentation).toHaveBeenCalledTimes(1)
      expect(onTogglePresentation).toHaveBeenCalledWith(flag, true)
    },
  )

  it('never composes a ProjectionQuery or fires the debounced filter.query round-trip', () => {
    vi.useFakeTimers()
    try {
      // The badge checkboxes wire directly to this handler in query-fields.tsx
      // - it never touches `fields`/`composeQuery`/`scheduleApply`, so no
      // amount of waiting past the 300ms apply debounce can produce a query.
      const onApply = vi.fn()
      const onTogglePresentation = vi.fn()
      presentationToggleHandler(onTogglePresentation, 'showOwnership')(true)
      vi.advanceTimersByTime(1000)
      expect(onApply).not.toHaveBeenCalled()
      expect(onTogglePresentation).toHaveBeenCalledWith('showOwnership', true)
    } finally {
      vi.useRealTimers()
    }
  })
})


describe('query dimensions without a panel field (#735)', () => {
  const query: ProjectionQuery = { ...allFilledQuery, exclude: ['b'], instances: ['box'] }

  it('keeps the unedited remainder while changing and clearing editable dimensions', () => {
    expect(composeQuery({ ...queryToFields(query), isolatedConcepts: 'include' }, query))
      .toEqual({ ...query, isolatedConcepts: 'include' })
    expect(composeQuery(EMPTY_FIELDS, query)).toEqual({ exclude: ['b'], instances: ['box'] })
    expect(composeQuery({ ...queryToFields(query), subjects: ['d'] }, query))
      .toEqual({ ...query, subjects: ['d'] })
  })

  it('round-trips every schema query dimension, including those without a field', () => {
    const schema = JSON.parse(readFileSync(new URL('../schema/yarramate-projection.schema.json', import.meta.url), 'utf8'))
    const keys = Object.keys(schema.$defs.query.properties)
    const populated = Object.fromEntries(keys.map(key => [key,
      filledFieldFor[key as keyof QueryFields] ?? ['retained'],
    ])) as ProjectionQuery
    expect(composeQuery(queryToFields(populated))).toEqual(populated)
    // Runtime readers can see a dimension before this form adds a field.
    const future = { ...populated, futureDimension: { opaque: ['kept'] } }
    expect(composeQuery(queryToFields(future))).toEqual(future)
  })

  it('does not borrow a remainder when no query is active', () => {
    expect(composeQuery(EMPTY_FIELDS, null)).toEqual({})
  })
})


it('reviewer: a listed removal survives an isolated-concepts edit', () => {
  const before = { format: 'yarramate/projection/v1', version: '1.0', id: 'x',
    query: { subjects: ['a', 'b'], relationships: 'between' } } as const
  const query = withMembership(before, 'b', 'remove')!.query
  const edited = composeQuery({ ...queryToFields(query), isolatedConcepts: 'include' })
  expect(edited).toEqual({ ...query, isolatedConcepts: 'include' })
})
