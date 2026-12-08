import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * #618: the shell fills its host. jsdom does not lay out, so no height can be
 * asserted here; this pins the rules that decide it, read off the stylesheet.
 * The browser pass is what shows the rules do what they say.
 */
const styles = readFileSync(
  new URL('../src/visual-app/styles.css', import.meta.url),
  'utf8',
)
const withoutComments = styles.replace(/\/\*[\s\S]*?\*\//g, '')

/** Declarations of a rule at the top level or in the given media block. */
const declarations = (selector: string, media?: string): string => {
  let scope = withoutComments
  if (media !== undefined) {
    const at = scope.indexOf(`@media ${media} {`)
    expect(at, `no ${media} block`).toBeGreaterThan(-1)
    scope = scope.slice(at)
  } else {
    // Top level only: stop at the first media block.
    scope = scope.slice(0, scope.indexOf('@media'))
  }
  const at = scope.search(new RegExp(`(^|\\n)\\s*${selector.replace('.', '\\.')} \\{`))
  expect(at, `${selector} has no rule there`).toBeGreaterThan(-1)
  const open = scope.indexOf('{', at)
  return scope.slice(open + 1, scope.indexOf('}', open))
}

describe('the shell takes the height its host gives it (#618)', () => {
  it('is capped at its host, not pinned to the viewport unconditionally', () => {
    const shell = declarations('.visual-shell')
    expect(shell).toMatch(/max-height:\s*100%;/)
  })

  it('still asks for the viewport where a host has no height to give', () => {
    // A percentage max-height against an indefinite height is `none`, so this
    // is what a full-page mount and the session page get.
    expect(declarations('.visual-shell')).toMatch(/(^|\s)height:\s*100dvh;/)
  })

  it('lifts the cap in the narrow layout, whose rows are sized to the viewport', () => {
    expect(declarations('.visual-shell', '(max-width: 899px)')).toMatch(
      /max-height:\s*none;/,
    )
  })
})
