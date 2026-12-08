import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * #618: the shell fills its host. There is no layout engine here, so these
 * tests pin the declarations' text, read off the stylesheet; the browser pass
 * is the proof of behaviour. Every rule for `.visual-shell` in a scope is read,
 * not only the first, so a later rule or a second declaration that undoes the
 * cap is caught.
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

/** The top level of the sheet: every at-rule block cut out. */
const topLevel = (): string => {
  let text = withoutComments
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

/** Every declaration of `property` in rules whose selector is exactly `.visual-shell`. */
const shellDeclarations = (scope: string, property: string): string[] => {
  const values: string[] = []
  const rule = /(?:^|[}\s;])\.visual-shell\s*\{([^{}]*)\}/g
  for (const match of scope.matchAll(rule)) {
    for (const declaration of match[1]!.split(';')) {
      const [name, ...value] = declaration.split(':')
      if (name?.trim() === property) values.push(value.join(':').trim())
    }
  }
  return values
}

describe('the shell height declarations (#618)', () => {
  it('declares max-height: 100% exactly once at the top level, across every .visual-shell rule', () => {
    expect(shellDeclarations(topLevel(), 'max-height')).toEqual(['100%'])
  })

  it('declares height: 100dvh exactly once at the top level', () => {
    // A percentage max-height against an indefinite height is `none`, so this
    // is what a full-page mount and the session page get.
    expect(shellDeclarations(topLevel(), 'height')).toEqual(['100dvh'])
  })

  it('declares max-height: none exactly once inside the 899px block itself', () => {
    expect(
      shellDeclarations(mediaBlock('(max-width: 899px)'), 'max-height'),
    ).toEqual(['none'])
  })
})
