# Explicit workspace manifests

A workspace manifest is a closed, versioned index of repository inputs. Its
normative structure is `schema/yarramate-workspace.schema.json`.

```yaml
format: yarramate/workspace/v1
id: checkout
documents:
  - architecture/*.yaml
profiles:
  - profiles/*.yaml
projections:
  - projections/*.yaml
adapterMappings:
  - adapters/*.mapping.yaml
patterns:
  - patterns/*.yaml
questions:
  - questions/*.yaml
evidence:
  - evidence/*.yaml
contracts:
  - contracts/*.yaml
coverage:
  - src/**/*.ts
```

`questions` carries question catalogues the workspace itself declares, ADDITIVE
to the shipped catalogue (#345, ADR 0129). It is how a question true of one
engagement and nowhere else gets versioned with the model, reviewed as a diff,
and asked by the same interview loop as everything else. See
[docs/INTERROGATION.md](INTERROGATION.md).

`coverage` is not a document category: nothing it names is loaded or
compiled, and it is the one field that does not resolve relative to the
manifest directory. It declares the artifacts the model intends to cover,
and `reconcile` — only `reconcile` — resolves the patterns against the root
of the git repository the manifest lives in and reports every selected file
no evidence observation claims (#175, ADR 0130). Load-time validation covers
pattern safety alone, with the same `YM701` every other category uses. See
[docs/EVIDENCE.md](EVIDENCE.md).

`adopter` is a map that belongs to whoever adopted the workspace (#640, ADR
0173). What is under it is any YAML map the loader accepts, and its keys come
back as strings:

```yaml
adopter:
  templates:
    - templates/hld.md
    - templates/lld.md
```

YarraMate never reads, validates, resolves or reports anything inside it, and
never defines a key there, so a path under it is not matched against files and a
typo inside it is not caught. The value of `adopter:` must be a plain map. An
empty map is accepted, so write `adopter: {}` to empty it; a string, a list, a
number, a boolean or null is refused, and **`adopter:` with every entry commented
out is null, so it is refused too**. So are the YAML tags `!!set`, `!!omap`,
`!!binary` and `!!pairs` on the value itself. A duplicate key inside the map is
refused (`YM101`), as it is in any document. A library host receives it in
`loadWorkspaceManifest(...).manifest.adopter`, never in the resolved workspace,
and plain maps, lists, strings, numbers, booleans and null inside it arrive as
written. A value under a YAML tag, a merge key (`<<`) and a key that is not a
string are passed through as the YAML loader produces them today and may change
with the loader: do not use them.
Every other unknown top-level key is still `YM201`, and its message says where a
key of your own goes. A manifest that uses `adopter` is refused by versions of
YarraMate before the one that added it. If a file should not depend on the
YarraMate version, put it beside the manifest instead: YarraMate reads the
manifest and the files its patterns name and nothing else in that directory,
except the layout sidecars the editor keeps under `visual-layout/` and the views
it writes under `projections/`.

Patterns are relative to the directory containing the manifest and use
forward-slash paths. Resolution:

- rejects absolute paths, backslashes, and `..` traversal;
- rejects symlink targets outside the manifest directory;
- expands patterns to regular files only;
- reports every pattern that matches no files;
- sorts and deduplicates resolved paths;
- rejects a file declared in more than one category.

Empty categories are written as `[]`. A manifest never searches parent
directories, reads an environment override, contacts a registry, or infers a
source category from a filename. Manifest resolution keeps that rule even
now that `coverage` exists: the coverage patterns resolve to nothing at
load, and `reconcile` alone interprets them against the repository root
(ADR 0130).

## CLI use

The manifest is passed explicitly wherever a command otherwise accepts
workspace source files:

```sh
yarramate check .yarramate/workspace.yaml
yarramate export graph .yarramate/workspace.yaml
yarramate ask .yarramate/workspace.yaml .yarramate/projections/current.yaml
yarramate export markdown .yarramate/projections/current.yaml .yarramate/workspace.yaml
```

`check` validates declared projection structures, adapter mappings, and Core
contract manifests in addition to compiling profiles and native documents. It
also evaluates declared evidence against the resulting graph. Contract checks
verify their schema files and package surface. `export graph`, projection
`ask`, and `export markdown` compile only profiles and native documents
because projections, adapter mappings, evidence, and contracts do not become
semantic claims. Projection files remain explicit command arguments; the
manifest catalogue makes them discoverable without selecting a default.

Writes use the manifest as their explicit companion source: `yarramate apply`
takes one atomic `yarramate/operations/v1` batch whose operations address
documents by their manifest paths:

```yaml
format: yarramate/operations/v1
operations:
  - op: add-concept
    document: .yarramate/architecture/engine.yaml
    concept:
      id: compiler
      kind: compiler-module
      name: Compiler
```

```sh
yarramate apply operations.yaml .yarramate/workspace.yaml
```

Each edited target is replaced in memory, so its original manifest entry is
not compiled twice.

`yarramate init <directory>` creates both `.yarramate/architecture/main.yaml` and
`.yarramate/workspace.yaml`, and refuses to overwrite either. It also delivers
the agent-harness pointer to both `AGENTS.md` (the cross-harness convention)
and `CLAUDE.md` (which Claude Code auto-loads), creating or extending each
without duplicating the pointer; pass `--no-pointer` to skip both, e.g. when
analyzing a third-party clone.

## Boundary

The manifest is deterministic input configuration, not architecture or
governance. It does not contain claims, ownership, approvals, output paths,
layout, adapter-specific options, secrets, remote dependencies, or generated
graph artifacts. The one thing it carries that it does not own is the
`adopter` map, which YarraMate does not read (ADR 0173). No command writes the
manifest on its own, so that map and its comments stay as written; an export
writes the output path it is given, even when that is the manifest (#716).

Resolution diagnostics use:

- `YM701` for an unsafe pattern;
- `YM702` for an unmatched pattern;
- `YM703` for a file declared in multiple categories.

The typed package API exposes `loadWorkspaceManifest`. The schema is exported
as `yarramate/schema/workspace`.
