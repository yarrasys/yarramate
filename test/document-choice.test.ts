import { describe, expect, it } from 'vitest'
import { documentChoice } from '../src/concept-drafting.js'

/**
 * Which document a draft opens on, and which it may be written to (#611).
 * Pure: the two forms only render what this answers.
 */
const DOCUMENTS = ['a.yaml', 'b.yaml', 'c.yaml']
const KINDS = [
  { label: 'service', authorIn: ['b.yaml'] },
  { label: 'shared', authorIn: ['a.yaml', 'b.yaml', 'c.yaml'] },
  { label: 'pair', authorIn: ['b.yaml', 'c.yaml'] },
  { label: 'orphan', authorIn: [] },
  { label: 'unsaid' },
]

const choose = (
  kind: string,
  rest: {
    readonly current?: string
    readonly selected?: string
    readonly hostDefault?: string
  } = {},
) =>
  documentChoice({
    documents: DOCUMENTS,
    kinds: KINDS,
    kind,
    current: rest.current ?? '',
    ...(rest.selected === undefined ? {} : { selected: rest.selected }),
    ...(rest.hostDefault === undefined ? {} : { hostDefault: rest.hostDefault }),
  })

describe('documentChoice', () => {
  it('picks the one document that can hold the kind, whatever else is near', () => {
    expect(
      choose('service', { selected: 'a.yaml', hostDefault: 'c.yaml' }),
    ).toEqual({ offered: ['b.yaml'], document: 'b.yaml' })
  })

  it("prefers the selected subject's document when it can hold the kind", () => {
    expect(
      choose('pair', { selected: 'c.yaml', hostDefault: 'b.yaml' }).document,
    ).toBe('c.yaml')
  })

  it("falls to the host's default when the selected one cannot", () => {
    expect(
      choose('pair', { selected: 'a.yaml', hostDefault: 'c.yaml' }).document,
    ).toBe('c.yaml')
  })

  it('falls to the first that can when neither can', () => {
    expect(
      choose('pair', { selected: 'a.yaml', hostDefault: 'a.yaml' }).document,
    ).toBe('b.yaml')
  })

  it('keeps a document already chosen if it can hold the kind', () => {
    expect(
      choose('shared', { current: 'c.yaml', selected: 'a.yaml' }).document,
    ).toBe('c.yaml')
  })

  it('moves a document already chosen if it cannot hold the kind', () => {
    expect(
      choose('service', { current: 'c.yaml', selected: 'a.yaml' }).document,
    ).toBe('b.yaml')
  })

  it('with no kind chosen, uses the selected, else the host default, else the first', () => {
    expect(choose('', { selected: 'b.yaml', hostDefault: 'c.yaml' })).toEqual({
      offered: DOCUMENTS,
      document: 'b.yaml',
    })
    expect(choose('', { hostDefault: 'c.yaml' }).document).toBe('c.yaml')
    expect(choose('').document).toBe('a.yaml')
  })

  it('offers every document for a kind the host did not speak to', () => {
    expect(choose('unsaid').offered).toEqual(DOCUMENTS)
    expect(choose('not-a-kind').offered).toEqual(DOCUMENTS)
  })

  it('offers nothing, and no document, when none can hold the kind', () => {
    expect(choose('orphan', { selected: 'a.yaml', hostDefault: 'b.yaml' }))
      .toEqual({ offered: [], document: '' })
  })

  it('unites the options that share a label, because a document names the label', () => {
    const kinds = [
      { label: 'service', authorIn: ['a.yaml'] },
      { label: 'service', authorIn: ['c.yaml'] },
    ]
    expect(
      documentChoice({ documents: DOCUMENTS, kinds, kind: 'service', current: '' })
        .offered,
    ).toEqual(['a.yaml', 'c.yaml'])
  })
})
