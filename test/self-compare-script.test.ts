import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runCli } from '../src/cli.js'

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url))

// `pnpm self:compare` named its two states as `document#state` for three
// months after subject ids went flat (ADR 0099), and exited 2 the whole time
// (#605). Nothing ran it, so nothing noticed. This reads the script out of
// package.json rather than repeating its arguments, so the script that ships
// is the one that is checked.
describe('pnpm self:compare', () => {
  const script: string = JSON.parse(
    readFileSync(`${repositoryRoot}/package.json`, 'utf8'),
  ).scripts['self:compare']
  const args = script
    .slice(script.indexOf('dist/cli.js') + 'dist/cli.js'.length)
    .trim()
    .split(/\s+/)

  it('still has the shape this test reads', () => {
    expect(args.slice(0, 3)).toEqual(['ask', '.yarramate/workspace.yaml', '--compare'])
    expect(args).toHaveLength(5)
  })

  it('compares two states the self-model declares', () => {
    const result = runCli(args, repositoryRoot)
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain(`States ${args[3]} -> ${args[4]}`)
  })
})
