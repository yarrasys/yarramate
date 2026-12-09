import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * #619: below 900px the editor stacks its panes in rows, whichever of them are
 * collapsed. There is no layout engine here, so these tests pin the
 * declarations' text, read off the stylesheet; the browser pass is the proof of
 * behaviour. Every rule for a selector in a scope is read, not only the first,
 * and the narrow scope is bounded by its block's closing brace.
 */
const styles = readFileSync(
  new URL('../src/visual-app/styles.css', import.meta.url),
  'utf8',
)
const withoutComments = styles.replace(/\/\*[\s\S]*?\*\//g, '')

/** The text between the brace at `open` and the brace that closes it. */
const blockAt = (text: string, open: number): string => {
  let depth = 0
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    else if (text[index] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(open + 1, index)
    }
  }
  throw new Error('unbalanced braces in styles.css')
}

/** The stacked layout's rules (#637), as the 899px block's body used to read:
 * the text between the sheet's two markers, with the scope prefix cut off each
 * selector so the rules compare as they always did. */
const stackedBlock = (): string => {
  const begin = styles.indexOf('/* stacked:begin */')
  const end = styles.indexOf('/* stacked:end */')
  expect(begin, 'no stacked:begin marker').toBeGreaterThan(-1)
  expect(end, 'no stacked:end marker').toBeGreaterThan(begin)
  expect(styles.indexOf('/* stacked:begin */', begin + 1), 'two stacked blocks').toBe(-1)
  return styles
    .slice(begin, end)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replaceAll(':where(.visual-shell[data-layout="stacked"]) ', '')
}

/** The top level of the sheet: every at-rule block cut out. */
const topLevel = (): string => {
  let text = styles
    .replace(/\/\* stacked:begin \*\/[\s\S]*\/\* stacked:end \*\//, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
  for (let at = text.indexOf('@'); at > -1; at = text.indexOf('@')) {
    const open = text.indexOf('{', at)
    const body = blockAt(text, open)
    text = text.slice(0, at) + text.slice(open + body.length + 2)
  }
  return text
}

/** The body of the one `@media <query>` block, bounded by its closing brace. */
const mediaBlock = (query: string): string => {
  const at = withoutComments.indexOf(`@media ${query} {`)
  expect(at, `no @media ${query} block`).toBeGreaterThan(-1)
  expect(
    withoutComments.indexOf(`@media ${query} {`, at + 1),
    `more than one @media ${query} block`,
  ).toBe(-1)
  return blockAt(withoutComments, withoutComments.indexOf('{', at))
}

interface Rule {
  readonly selectors: readonly string[]
  readonly declarations: ReadonlyArray<readonly [string, string]>
}

/** The plain rules of a scope with no nested blocks left in it. */
const rulesOf = (scope: string): Rule[] =>
  [...scope.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selectors: match[1]!.split(',').map((selector) => selector.trim()),
    declarations: match[2]!
      .split(';')
      .map((declaration) => declaration.split(':'))
      .filter((parts) => parts.length > 1)
      .map(([name, ...value]) => [name!.trim(), value.join(':').trim()] as const),
  }))

/** Every value of `property` in rules naming exactly `selector`. */
const valuesOf = (rules: readonly Rule[], selector: string, property: string) =>
  rules
    .filter((rule) => rule.selectors.includes(selector))
    .flatMap((rule) =>
      rule.declarations
        .filter(([name]) => name === property)
        .map(([, value]) => value),
    )

const narrow = () => rulesOf(stackedBlock())

describe('the narrow layout declarations (#619)', () => {
  it('declares one column in the 899px block for every .workspace selector that declares columns at the top level', () => {
    // A wide rule more specific than the narrow `.workspace` one outlives it,
    // so each needs its own narrow twin.
    const wide = rulesOf(topLevel())
      .filter((rule) => rule.declarations.some(([name]) => name === 'grid-template-columns'))
      .flatMap((rule) => rule.selectors)
      .filter((selector) => selector.startsWith('.workspace'))
    expect(wide).toEqual(['.workspace', '.workspace[data-rail="hidden"]'])
    for (const selector of wide) {
      expect(
        valuesOf(narrow(), selector, 'grid-template-columns'),
        selector,
      ).toEqual(['minmax(0, 1fr)'])
    }
  })

  it('declares one column for the query tab, whose three columns the top level declares (#637)', () => {
    expect(
      valuesOf(rulesOf(topLevel()), '.query-tab', 'grid-template-columns'),
    ).toEqual(['minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)'])
    expect(valuesOf(narrow(), '.query-tab', 'grid-template-columns')).toEqual([
      'minmax(0, 1fr)',
    ])
  })

  it('declares the three rows, canvas in the middle, once in the 899px block', () => {
    expect(valuesOf(narrow(), '.workspace', 'grid-template-rows')).toEqual([
      'auto minmax(min-content, 1fr) auto',
    ])
  })

  it('declares both reopen strips as auto-height rows in the 899px block', () => {
    for (const strip of ['.rail-reopen', '.conversation-reopen']) {
      expect(valuesOf(narrow(), strip, 'flex-direction'), strip).toEqual(['row'])
      expect(valuesOf(narrow(), strip, 'width'), strip).toEqual(['auto'])
      expect(valuesOf(narrow(), strip, 'height'), strip).toEqual(['auto'])
    }
  })
})
