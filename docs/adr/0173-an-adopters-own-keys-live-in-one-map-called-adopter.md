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
  `yarramate/workspace/v1`. Its value must be a map. An empty map is accepted
  (it is a map, and a manifest that has been emptied of its entries should still
  open). A string, a list, a number and null are refused, as `YM201` at
  `/adopter`: those are shapes a hand-edit produces by mistake, and nothing
  below the key is checked, so the one thing the key can be wrong about is
  being a map.
- **Opaque below it.** Anything may be written under `adopter:`, to any depth,
  with any keys, including keys named like real ones (`documents`, `coverage`).
  YarraMate never reads, validates, resolves, expands or reports it, and never
  defines a key inside it, so a later release cannot take a name an adopter is
  using. A path written there is not matched against files, not checked for
  traversal, and not required to exist.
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
- **Nothing writes the manifest after `init`.** `init` creates it and refuses to
  overwrite one; `apply`, `import` and the editor's commit write documents,
  views and sidecars through a store that touches only the paths the manifest
  names, an export writes only to the output its caller names, and an operation
  aimed at the manifest itself is refused (`YM912`). So the map and its comments stay as the adopter wrote them. A
  later decision that adds a writer must preserve the map and the comments it
  finds, and a test pins that no source file other than `init` writes to a path
  that names the manifest, so adding one is a decision that fails first.
- **Versions.** A manifest that uses `adopter:` is refused by every version
  before the one that ships this (`YM201 Property "adopter" is not allowed`). The
  published JSON Schema `yarramate/schema/workspace` changes with it, and an
  adopter who validates its manifest with an older copy sees the same refusal.
  The CHANGELOG says both.
- **A file that should not depend on the YarraMate version** belongs beside the
  manifest, not in it. YarraMate reads the manifest and the files its patterns
  name and nothing else in that directory, so an adopter's own file there is
  ignored by every command, the MCP tools and the editor; this needs no release
  and stays available. `docs/WORKSPACES.md` says so.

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
