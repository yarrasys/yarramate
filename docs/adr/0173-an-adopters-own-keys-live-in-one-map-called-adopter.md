# An adopter's own keys live in one map, `adopter:`

Status: accepted. Amends 0012 (explicit workspace manifests), which said the
manifest cannot carry anything it does not own without a new explicit contract.
This is that contract, for one key.

An adopter keeps files of its own beside the model (document templates, in the
case that raised it) and wants to list them in the workspace manifest so they
travel with it. Its own loader reads the list and YarraMate has no use for it.
The manifest was closed, so any key YarraMate does not define was refused as
`YM201` and the refusal was total: every command, the MCP tools, the editor and
a host calling the library stopped at the manifest, so a workspace the adopter
exported could not be opened with the CLI at all (#640).

No input document of YarraMate has an extension point, and every one of them is
closed on purpose: a misspelled key being a loud error is what makes a closed
schema worth having. The decision keeps that and opens exactly one place.

Decision: **the manifest has one key of its own for the adopter, `adopter:`, a
map, and nothing below it is YarraMate's.**

- **The key.** `adopter` is an optional top-level property of
  `yarramate/workspace/v1`. Its value must be a plain map. An empty map,
  `adopter: {}`, is accepted because an empty map is a map. A string, a list, a
  number, a boolean and null are refused, as `YM201` at `/adopter`: those are
  shapes a hand-edit produces by mistake, and nothing below the key is checked,
  so the one thing the key can be wrong about is being a map. **Null is
  refused, and that includes the block map whose every entry has been commented
  out**: `adopter:` followed by nothing but comments is null in YAML, so write
  `adopter: {}` to empty it. Accepting null as "no entries" would be additive,
  so it can be decided later without breaking a manifest that opens today.
  **A YAML tag that makes the loader build something other than a map is
  refused too**: `!!set` (a `Set`), `!!omap` (a `Map`), `!!binary` (a `Buffer`)
  and `!!pairs` (a list) at the top of the value, with the same message every
  other non-map gets. `!!map`, an untagged map and a map under a tag the loader
  does not know are plain maps and are accepted. The schema's `type: object` is
  not enough on its own, because Ajv's `object` is any non-null non-array value,
  and the manifest type promises a host a `Record`.
- **Opaque below it.** What is under `adopter:` is any YAML map the loader
  accepts, and its keys come back as strings. That includes keys named like real
  ones (`documents`, `coverage`) and keys that start with a digit, a dot or a
  dash. YarraMate never reads, validates, resolves, expands or reports it, and
  never defines a key inside it, so a later release cannot take a name an
  adopter is using. A path written there is not matched against files, not
  checked for traversal, and not required to exist. The loader's own limits
  apply as they do to any document: a duplicate key inside the map is refused
  (`YM101`, `Map keys must be unique`), a nesting deep enough to exhaust the
  stack is refused. **What a host can rely on:** plain maps, lists, strings,
  numbers, booleans and null inside the map come back as written, and a key
  written as a string comes back as a string. **What it cannot rely on:** a
  value under a YAML tag (`!!set`, `!!omap`, `!!binary`, `!!pairs` and the
  rest), a merge key (`<<`) and a key that is not a string (a number, a
  boolean, `~`, a collection) are passed through as the YAML loader produces
  them today and may change with the loader. An adopter should not use them.
  Only the value of `adopter:` itself is held to being a plain map, and that
  rule is the contract; below it nothing is looked at. The tests that pin what
  the loader does with those cases today say so in their names: they record
  today's behaviour, they do not promise it.
- **Every other unknown key is still `YM201`.** `Adopter`, `adopters`,
  `x-templates`, `templates`, `extensions` and a misspelled `documents` or
  `coverage` are refused exactly as before, at the same position. The message of
  that one diagnostic, on the manifest only, now ends with where a key of one's
  own goes: `Property "templates" is not allowed (keys of your own go under
  "adopter:")`. Every other diagnostic, and every other document, reads as it
  did.
- **Where a host finds it.** `loadWorkspaceManifest` and `resolveWorkspaceFrom`
  return the map in `WorkspaceManifestResult.manifest` (`WorkspaceManifest.adopter`,
  `Readonly<Record<string, unknown>>`). It is never in `ResolvedWorkspace`: that
  holds what the manifest expands to, and this expands to nothing, so no
  command, tool or export can come to depend on it.
- **No command writes the manifest on its own.** `init` creates it and refuses
  to overwrite one; `apply`, `import` and the editor's commit write documents,
  views and sidecars and leave the manifest's bytes as they were, and an
  operation aimed at the manifest itself is refused (`YM912`). An export writes
  the output path it is given, **even when that path is the manifest**
  (`export markdown ... --out workspace.yaml` replaces it; that is the
  behaviour of every earlier version and is tracked as #716, not decided here).
  So the map and its comments stay as the adopter wrote them unless the adopter
  names the manifest as an output. A later decision that adds a writer must
  preserve the map and the comments it finds. Two things guard this, and what
  each can and cannot see is stated. Behavioural tests run the four routes that
  write a workspace's files over a manifest with comments and the map and
  compare its bytes afterwards: the CLI's `apply`, `import xlsx`, an editor
  commit through the session server, and the library `applyBatch` (the MCP
  `yarramate_apply` shares it and has its own test). And a source scan fails
  when a call to `writeFileSync`, `writeFile`, `appendFileSync`, `appendFile`,
  `renameSync`, `rename`, `copyFileSync`, `copyFile` or `createWriteStream`,
  other than `init`'s, has a first argument that matches `manifest`,
  `workspace.yaml` or `workspace.yml`, `workspacePath`, `workspaceFile` or
  `workspaceSource` (any case): **by name only**. The scan does not see a write
  through a `SourceStore`, a verb outside that list (`rmSync`, `unlinkSync`,
  `truncateSync`, `cpSync`, `openSync` with `writeSync`), a path that goes by
  another name or is built from parts. The byte tests are what cover those
  routes.
- **Versions.** A manifest that uses `adopter:` is refused by every version
  before the one that ships this (`YM201 Property "adopter" is not allowed`). The
  published JSON Schema `yarramate/schema/workspace` changes with it, and an
  adopter who validates its manifest with an older copy sees the same refusal.
  The CHANGELOG says both.
- **A file that should not depend on the YarraMate version** belongs beside the
  manifest, not in it. YarraMate reads the manifest and the files its patterns
  name, and nothing else in that directory except what the editor keeps there
  for itself (the layout sidecars under `visual-layout/`, and the views it
  writes under `projections/`), so an adopter's own file there is ignored by
  every command, the MCP tools and the editor; this needs no release and stays
  available. `docs/WORKSPACES.md` says so.

## Consequences

- An adopter carries its own per-project lists in the manifest without a
  release of YarraMate and without a second file, and the CLI opens the
  workspace.
- A typo INSIDE the map is not caught (`documnts` under `adopter:` is accepted),
  because nothing inside it is looked at. That is the cost of opaque, and it is
  the adopter's to check.
- A typo of `adopter` itself, or of any real key, is still caught.
- `extensions` and `templates` stay free for YarraMate to define later, and
  `extensions` is not spent on a word that already means a profile here
  (0079).
- The manifest still holds no claims, ownership, approvals, output paths or
  layout. It now holds one map it does not read.

## Considered

- **A reserved prefix (`x-*`).** Generic, and YarraMate would never define such
  a key, but a slip such as `x-coverage` for `coverage` passes silently and
  every adopter's keys sit among YarraMate's at the top level.
- **A named key for the one adopter's need (`templates:`).** No migration for
  that adopter, but it makes the manifest carry one adopter's vocabulary, and
  the next adopter's key is another release.
- **No change, a sidecar file.** Kept as the documented alternative above.
