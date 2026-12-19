#!/usr/bin/env node
// Reports every file under test/ that is not typechecked by exactly one of the
// two TypeScript programs.
//
// `pnpm typecheck` runs two programs: tsconfig.json (Node) and
// tsconfig.visual.json (the browser application). tsconfig.json takes every
// test file and EXCLUDES, by name, the ones that import the browser app;
// tsconfig.visual.json INCLUDES, by name, the ones it excludes. Two lists kept
// in step by hand drift: a test excluded from the first and forgotten in the
// second is checked by neither, and a type error in it passes `typecheck` and
// `verify` (vitest does not type-check). Two files were found like that, one
// with four errors. A test listed in both is checked twice under different
// options, which is not what either list says.
//
// The programs' file lists are what `tsc --showConfig` resolves from each
// config (the include, exclude and files `tsc` itself would use), so this reads
// no list of its own and cannot disagree with the compiler. Run by
// `pnpm typecheck`, so by `pnpm verify`.
//
// Usage:
//   node scripts/check-test-programs.mjs [<tsconfig> <tsconfig>]
//
// The repository is the working directory. Exits 1 on any file in neither or in
// both programs.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = process.cwd()
const configs = process.argv.length > 3 ? process.argv.slice(2, 4) : ['tsconfig.json', 'tsconfig.visual.json']
const tsc = resolve(root, 'node_modules/.bin/tsc')

/** The `test/` files a config's program holds, as repo-relative paths. */
const testFilesOf = (config) => {
  const shown = JSON.parse(execFileSync(tsc, ['--showConfig', '-p', config], { cwd: root, encoding: 'utf8' }))
  return new Set(
    (shown.files ?? []).map((file) => file.replace(/^\.\//, '')).filter((file) => file.startsWith('test/')),
  )
}

/** Every `.ts` file under test/, however deep. */
const onDisk = (dir) =>
  readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return onDisk(path)
    return entry.name.endsWith('.ts') ? [path] : []
  })

const [first, second] = configs.map(testFilesOf)
const files = onDisk('test').sort()
const neither = files.filter((file) => !first.has(file) && !second.has(file))
const both = files.filter((file) => first.has(file) && second.has(file))

if (neither.length === 0 && both.length === 0) {
  console.log(`Every one of the ${files.length} files under test/ is in exactly one of ${configs.join(' and ')}.`)
} else {
  for (const file of neither) console.error(`${file}: in neither ${configs.join(' nor ')}, so no type error in it is ever reported`)
  for (const file of both) console.error(`${file}: in both ${configs.join(' and ')}; list it in one (the browser app's tests are excluded from the first and included in the second)`)
  process.exit(1)
}
