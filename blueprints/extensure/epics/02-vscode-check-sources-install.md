# Epic 02: VS Code check path, sources & install

> After this epic, extensure detects VS Code family installations, produces a `CheckReport` that
> byte-matches golden 02, exposes a frozen public library surface with a generated `schema.json`,
> resolves install artifacts from a local folder and a custom registry, and installs VS Code
> extensions with source fallback, `offline` and `dryRun`.

| | |
|---|---|
| **Epic id** | `02-vscode-check-sources-install` |
| **Tasks** | `E2-T1` … `E2-T6` (blueprint §9 steps 7–12) |
| **Depends on** | `01-contract-config-primitives` |
| **Unlocks** | `03-jetbrains-cli-release` |
| **Parallel with** | nothing — the task chain is strictly sequential |

Everything except verbatim file contents is repeated here on purpose. Where a task says its exact content, code or types are in blueprint §9 step N, read that one step of `blueprint.md` and nothing else; every acceptance criterion and Verify command below is complete on its own.

---

## Stack

Node.js CLI and library · TypeScript compiled by `tsc` (`tsconfig.build.json` emits `dist/`) ·
`zod` as the only runtime dependency (already installed by `E1-T4`) · oxfmt (format) · oxlint
(lint) · husky + commitlint hooks stay on. Package manager: `npm`. Dependency versions are in the
lockfile — read it, never guess one. The built CLI is always invoked as `node dist/cli/index.js …`.

| Task | Command |
|---|---|
| Format (write) | `npm run format` |
| Format check | `npm run format:check` |
| Typecheck | `npm run typecheck` |
| Lint | `npm run lint` |
| Test (all) | `npm run test` |
| Test (one file) | `npm run test -- <path>` |
| Build | `npm run build` |
| README contract | `node scripts/check-readme-examples.ts` |
| Surface check | `node scripts/check-surface.ts` |
| Local services | none — the registry tests start their own `node:http` server on `127.0.0.1` inside the test file |

**Gate:** `npm run format:check && npm run lint && npm run typecheck && npm run test` passes before
any task here is marked done. `npm run verify` and `npm run fallow` are not part of the step 1–9
gates.

Verify blocks are literal POSIX `sh` (Git Bash on Windows), run from the project root. Run
`npm run format` after writing files and before Verify.

## Directory subtree

Only the parts this epic touches:

```
src/
  editors/vscode/variants.ts      # NEW (E2-T1) — variant table and per-OS known CLI paths
  editors/vscode/detect.ts        # NEW (E2-T1) — PATH search + known-path probing
  editors/vscode/adapter.ts       # NEW (E2-T1) detect/listInstalled; EDIT (E2-T6) install
  editors/registry.ts             # EDIT (E2-T1) — defaultRegistry = [vscodeAdapter]
  editors/jetbrains/plugins.ts    # NEW (E2-T4) — plugin.xml descriptor readers
  core/version.ts                 # NEW (E2-T2) — dotted-numeric parse and compare
  core/check.ts                   # NEW (E2-T2) — check, detectEditors, runCheck
  core/install.ts                 # NEW (E2-T3) typed stub; EDIT (E2-T6) real body
  index.ts                        # NEW (E2-T3) — the only barrel, explicit allowlist
  sources/types.ts                # EDIT (E2-T4, E2-T5) — Source, SourceRequest, SourceResolution
  sources/folder.ts               # NEW (E2-T4)
  sources/registry.ts             # NEW (E2-T5)
  sources/marketplace.ts          # NEW (E2-T6)
  utils/url.ts                    # NEW (E2-T5) — redactUrl, resolveUrl
  editors/types.ts, utils/*.ts, config/*.ts   # exist, read-only for this epic
scripts/
  check-surface.ts                # EDIT (E2-T3) — value-row and type-row comparisons vs dist/
  generate-schema.ts              # EDIT (E2-T3) — real generator from configSchema
schema.json                       # GENERATED (E2-T3) by `npm run build`, committed
test/
  vscode.test.ts                  # NEW (E2-T1)
  check.test.ts                   # NEW (E2-T2) — includes the golden-02 comparison
  fixtures/home-basic/extensure.config.json   # NEW (E2-T2)
  fixtures/home-basic/commands.json           # NEW (E2-T2) — fake runner table
  folder-source.test.ts           # NEW (E2-T4)
  registry-source.test.ts         # NEW (E2-T5)
  install.test.ts                 # NEW (E2-T6)
  helpers/fake-context.ts, helpers/zip-writer.ts   # exist (epic 01), read-only
docs/examples/02-check-json.txt   # exists (epic 01), read-only — the golden check() must match
```

Everything outside this subtree is out of scope. If a task seems to require editing a file not
listed here, stop and report — it means the epic boundary is wrong.

## Data model touched here

| Entity | Fields this epic adds or reads | Notes |
|---|---|---|
| `EditorInstallation` | `family`, `kind`, `name`, `version`, `cliPath` — in that key order | Public `interface` |
| `InstalledExtension` | `id`, `version` | One per non-empty `--list-extensions --show-versions` line |
| `RuleResult` | verdicts `ok`, `skipped`/`excluded-by-only`, `missing`/`not-installed`, `outdated`/`below-min-version`, `outdated`/`unparsable-version` | Produced by `check()` |
| `CheckReport` | serialised with `JSON.stringify(report, null, 2)` + `\n` | Must byte-match `docs/examples/02-check-json.txt` for `home-basic` |
| `InstallArtifact` | `delegated` \| `file` (a `file` always carries absolute `filePath`) | Discriminated union from `E2-T4` |
| `SourceResolution` failure | `error`: `not-found`, `network`, `http-<status>`, `offline`, `not-configured`; `detail?` built from `redactUrl` | |
| `InstallReport` / outcome | `ruleId`, `installation`, `source`, `status`, `restartRequired`, `attempts` (in that order); `ok`, `dryRun`, `configPath`, `installations` | `status`: `installed`, `already-ok`, `skipped`, `failed` |

## Contracts

**Consumed** — already exists, do not rebuild:

| From | Interface | Guarantee |
|---|---|---|
| `01` | `src/utils/exec.ts` → `runCommand` | resolves `{ exitCode, stdout, stderr }`; `exitCode` -1 with stderr `spawn-error: …` when the binary cannot be spawned; never rejects |
| `01` | `src/utils/zip.ts` | list / read / extract; `ZipError` `zip_unsafe_path`, `zip_too_large` |
| `01` | `src/utils/platform.ts` → `RuntimeContext` | injected platform, env, cwd, runner, fetch |
| `01` | `src/editors/registry.ts` → `createAdapterRegistry`, `defaultRegistry` | `get(family)`, `all()` |
| `01` | `src/config/load.ts`, `src/config/errors.ts` | config precedence; `ConfigError`, `EnvironmentError`, `UsageError` with stable codes |
| `01` | `test/helpers/fake-context.ts`, `test/helpers/zip-writer.ts` | fake runner/context; in-memory zips |

**Produced** — later epics depend on exactly these. Changing one breaks them:

| Export | Signature | Used by |
|---|---|---|
| `src/core/check.ts` → `check`, `runCheck`, `detectEditors` | `check(options?: CheckOptions) → Promise<CheckReport>`; rejects `EnvironmentError` `no_editors` when nothing is detected | `03` (step 15 CLI) |
| `src/core/install.ts` → `install` | `install(options?: InstallOptions) → Promise<InstallReport>` | `03` (steps 14, 16) |
| `src/core/version.ts` → `parseVersion`, `compareVersions`, `checkMinVersion` | dotted-numeric policy | `03` |
| `src/sources/types.ts` → `Source`, `VersionPolicy`, `ResolvedSourceConfig` | see `E2-T4` | `03` (step 14) |
| `src/sources/marketplace.ts` → `marketplaceSource` | VS Code: delegated, no network | `03` (step 14 replaces the JetBrains branch) |
| `src/editors/jetbrains/plugins.ts` → `readPluginDescriptor`, `readPluginArchiveDescriptor` | `(Buffer) → { id, version } \| null` | `03` (step 13 extends the file) |
| `src/index.ts` | the frozen public allowlist | `03`, consumers |
| `schema.json` | generated from `configSchema` | package surface (`exports["./schema.json"]`) |

## Conventions that bite in this area

- **Adapters read only the injected context.** No `process.env`, `process.platform` or `os.homedir`
  in `src/editors` — a grep gate enforces it.
- **The core never prints or exits.** No `process.stdout`, `process.stderr`, `process.exit` in
  `src/core`.
- **`src/sources/` never imports `src/core/`.** `VersionPolicy` is injected.
- **extensure never contacts the Microsoft Marketplace.** The VS Code marketplace source delegates
  to the editor's own CLI; no `marketplace.visualstudio.com`, `gallerycdn` or `vscode-unpkg` URL
  appears anywhere.
- **Diagnostics never carry credentials.** `detail` is always built from `redactUrl(...)`.
- **The surface is frozen at `E2-T3`.** From then on `docs/surface.md` is not edited to match the
  code; the code changes, or the change goes through `VERSIONING.md` (step 17).
- **`schema.json` is generated by `npm run build`, never hand-edited, and committed.**
- **No skipped or focused tests.** `.skip`, `.only`, `.todo`, `.skipIf` and `.runIf` are grep-gated.
- Use `type` for internal shapes and `interface` only for shipped public API.

Full project rules: `CLAUDE.md`. Area rules: `.claude/rules/*.md`. Both sit in the project root.

---

## Tasks

Listed in the same order as `tasks.json`. That order is the build order — work top to bottom and do
not re-rank by priority or by what looks quick.

### `E2-T1` — Detect VS Code installations and list extensions

**Depends on:** `E1-T6` · **Priority:** p0 — metadata for scope cuts, not a running order

Implement the read half of the VS Code family adapter: find each variant's CLI and list the
extensions it reports. Every spawn goes through `context.runCommand`, so tests run with a fake runner
on any host OS. PATH directories are probed before known per-OS paths; a candidate counts only when
its `--version` probe exits 0, and `version` is the first output line. `install` is a placeholder
that throws `VS Code install is implemented in step 12`. `defaultRegistry` becomes
`createAdapterRegistry([vscodeAdapter])`. The variant table (order matters) is in blueprint §9
step 7.

**Files**
- `src/editors/vscode/variants.ts` — new
- `src/editors/vscode/detect.ts` — new
- `src/editors/vscode/adapter.ts` — new
- `src/editors/registry.ts` — edit: default list gains `vscodeAdapter`
- `test/vscode.test.ts` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** a VS Code family CLI answers `--version` with exit 0 at a known per-OS path (Linux `/usr/bin`, `/snap/bin`; macOS `/Applications/<App>.app/…/bin`; Windows `%LOCALAPPDATA%\Programs\…` and `%ProgramFiles%\…` `.cmd`) **THE SYSTEM SHALL** return one `EditorInstallation` for that variant, with `family`, `kind`, `name`, `version` (first output line) and `cliPath` in that key order
2. **WHEN** the CLI file exists in a `PATH` directory **THE SYSTEM SHALL** probe that path before the known paths and report it as `cliPath`
3. **WHEN** no candidate's `--version` probe exits 0 **THE SYSTEM SHALL** report no installation for that variant
4. **WHEN** `listInstalled` reads `--list-extensions --show-versions` output **THE SYSTEM SHALL** return one `{ id, version }` per non-empty line, and **WHEN** that command exits non-zero **THE SYSTEM SHALL** reject with a message naming the exit code
5. **WHEN** `npm run test -- test/vscode.test.ts` runs **THE SYSTEM SHALL** exit 0 on the current host (all three OSes are proven by the step-17 CI matrix)

**Verify** — every command, in order, run from the project root. Each one exits 0 when this task is
correct; the last one exiting 0 is what makes the task done.

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test -- test/vscode.test.ts
npm run test
status=0; grep -rn "process\.env\|process\.platform\|os\.homedir" src/editors || status=$?; test "$status" -eq 1
npm run build
node scripts/check-surface.ts
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 07 vs code detection and installed list"
git tag step-07-vscode-detect
```

Run both after the last `Verify` command exits 0, before starting the next task. The tag is this
task's rollback target and the thing the build's final gate counts — if the next task goes wrong,
`git reset --hard` to *this* tag rather than debugging forward. Never invent the tag: copy the
`checkpoint` field. If it is missing from `tasks.json`, stop and report rather than making one up.

### `E2-T2` — Build version compare and the check engine

**Depends on:** `E2-T1` · **Priority:** p0 — metadata for scope cuts, not a running order

Implement the version policy and `check()`, completing the first vertical slice: config → detect →
list → verdicts. The engine is a library function; it never prints and never exits. Missing version
segments are 0; any suffix after `-` or `+` is ignored; a non-numeric segment is `unparsable`. This
task also proves golden `docs/examples/02-check-json.txt` at library level: the test runs `check()`
against `test/fixtures/home-basic` with the fake runner table, `platform: "linux"` and `env: {}`, and
compares after `\r\n` → `\n`. Step 15 reuses both fixture files. Their complete contents are in
blueprint §9 step 8.

**Files**
- `src/core/version.ts` — new
- `src/core/check.ts` — new (`check`, `detectEditors`, `runCheck`, public `CheckOptions`, `CheckReport`, `RuleResult`)
- `test/check.test.ts` — new
- `test/fixtures/home-basic/extensure.config.json` — new
- `test/fixtures/home-basic/commands.json` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** `checkMinVersion` compares dotted versions **THE SYSTEM SHALL** treat missing segments as 0, ignore any suffix after `-` or `+`, and return `unparsable` for a version with a non-numeric segment
2. **WHEN** a rule's `only` excludes the installation's kind, its id is absent, its installed version is below `minVersion`, or its installed version is unparsable **THE SYSTEM SHALL** report `skipped`/`excluded-by-only`, `missing`/`not-installed`, `outdated`/`below-min-version` or `outdated`/`unparsable-version` respectively, and `ok` otherwise
3. **WHEN** no configured family detects an installation **THE SYSTEM SHALL** reject with `EnvironmentError` code `no_editors`
4. **WHEN** `check()` runs against `test/fixtures/home-basic` with the fake runner table, `platform: "linux"` and `env: {}` **THE SYSTEM SHALL** return a report whose `JSON.stringify(report, null, 2)` plus a newline is byte-identical to `docs/examples/02-check-json.txt`
5. **WHEN** `npm run test -- test/check.test.ts` runs **THE SYSTEM SHALL** exit 0

**Verify** — every command, in order, run from the project root.

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test -- test/check.test.ts
npm run test
node scripts/check-readme-examples.ts
status=0; grep -rn "process\.stdout\|process\.stderr\|process\.exit" src/core || status=$?; test "$status" -eq 1
npm run build
node scripts/check-surface.ts
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 08 version policy and check engine"
git tag step-08-check-engine
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-08-check-engine`.

### `E2-T3` — Write the export allowlist and freeze the surface

**Depends on:** `E2-T2` · **Priority:** p0 — metadata for scope cuts, not a running order

Create the only barrel and turn the surface check into a two-directional gate for the library rows:
value rows against `Object.keys` of the runtime exports of `dist/index.js` — imported by package name
(`await import(packageName)` with `packageName = "@arukin/extensure"`), so Node resolves it through
`package.json` `exports["."]` exactly as a consumer would — type rows against the
`export type` names in `dist/index.d.ts` (a runtime import cannot see erased types). `src/index.ts`
is an explicit allowlist — no `export *`. `src/core/install.ts` gets the public `InstallOptions` and
`InstallReport` interfaces plus an `install()` that rejects until `E2-T6`, so every declared row is
backed by a real export at the freeze. Replace the schema stub with the real generator; `npm run
build` writes `schema.json` at the project root, which is committed (the Checkpoint proves it is not
ignored). From this task on, `docs/surface.md` is frozen.

**Files**
- `src/index.ts` — new
- `src/core/install.ts` — new (typed stub)
- `scripts/check-surface.ts` — edit: add value-row and type-row comparisons against `dist/`
- `scripts/generate-schema.ts` — edit: replace the stub with the real generator
- `schema.json` — generated by `npm run build`, never hand-edited

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** `node scripts/check-surface.ts` runs after `npm run build` **THE SYSTEM SHALL** exit 0, with the Value exports rows equal to `Object.keys` of `dist/index.js` and the Type exports rows equal to the `export type` names in `dist/index.d.ts`, compared in both directions
2. **WHEN** `node scripts/check-surface.ts --surface test/fixtures/surface-drift.md` runs **THE SYSTEM SHALL** exit exactly 1 and report `'install' is in dist/index.js but not declared` and `'RuntimeContext' is in dist/index.d.ts but not declared`
3. **WHEN** `npm run build` runs **THE SYSTEM SHALL** write `schema.json` at the project root containing the `sources`, `registry`, `folder` and `editors` properties generated from `configSchema`
4. **WHEN** `src/index.ts` is searched for `export *` **THE SYSTEM SHALL** find none
5. **WHEN** `npm run format:check`, `npm run lint`, `npm run typecheck` and `npm run test` run **THE SYSTEM SHALL** exit 0 on each

**Verify** — every command, in order, run from the project root. Every line is self-contained: the
line that sets `$out_dir` also reads it, joined with `&&`.

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test
npm run build
test -f dist/index.js
test -f dist/index.d.ts
node scripts/check-surface.ts
out_dir=$(mktemp -d) && { status=0; node scripts/check-surface.ts --surface test/fixtures/surface-drift.md 2> "$out_dir/drift.txt" || status=$?; test "$status" -eq 1; } && grep -q "'install' is in dist/index.js but not declared" "$out_dir/drift.txt" && grep -q "'RuntimeContext' is in dist/index.d.ts but not declared" "$out_dir/drift.txt"
test -s schema.json
grep -q '"editors"' schema.json
grep -q '"registry"' schema.json
grep -q '"sources"' schema.json
grep -q '"folder"' schema.json
status=0; grep -n "export \*" src/index.ts || status=$?; test "$status" -eq 1
node dist/cli/index.js --version
node scripts/check-readme-examples.ts
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 09 public allowlist and surface freeze"
git tag step-09-surface-freeze
git ls-files --error-unmatch schema.json   # expect: exit 0 — the generated schema is committed (it is not ignored)
```

Run all three after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-09-surface-freeze`.

### `E2-T4` — Resolve install artifacts from a local folder

**Depends on:** `E2-T3` · **Priority:** p0 — metadata for scope cuts, not a running order

Create the source abstraction and the offline source. A source only *resolves* an `InstallArtifact`;
the engine that uses it ships in `E2-T6`. Add `Source`, `SourceRequest`, `SourceResolution`,
`VersionPolicy` and `ResolvedSourceConfig` to `src/sources/types.ts` and narrow `InstallArtifact` to
a `delegated` | `file` union. `VersionPolicy` is injected so `src/sources/` never imports
`src/core/`; tests build it from the real `parseVersion`, `compareVersions` and `checkMinVersion`.
`folderSource` lists `folderPath` non-recursively: VS Code `*.vsix` (id `publisher.name` from
`extension/package.json`, matched case-insensitively), JetBrains `*.zip` (nested `lib/*.jar` read in
memory) and `*.jar`, id matched exactly; picks the highest satisfying version; a corrupt archive is
skipped, never thrown. `readPluginDescriptor` uses a regex over `META-INF/plugin.xml`, `<name>` as id
fallback. The complete `types.ts` content and the five test cases are in blueprint §9 step 10.

**Files**
- `src/sources/types.ts` — edit: add `Source` and request/resolution shapes
- `src/sources/folder.ts` — new
- `src/editors/jetbrains/plugins.ts` — new (`readPluginDescriptor`, `readPluginArchiveDescriptor`)
- `test/folder-source.test.ts` — new (archives built at test time in a per-test temp dir)

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** the folder source resolves rule `oxc.oxc-vscode` with minVersion `1.0.0` against a folder holding versions `0.9.0`, `1.2.0` and `1.10.0` **THE SYSTEM SHALL** return a `file` artifact whose `version` is `1.10.0` and whose `filePath` is absolute.
2. **WHEN** no archive in the folder satisfies the rule's minVersion **THE SYSTEM SHALL** return `found: false` with error `not-found`.
3. **WHEN** a JetBrains plugin zip contains `<dir>/lib/<name>.jar` with a `META-INF/plugin.xml` **THE SYSTEM SHALL** read the nested jar in memory and match the plugin `<id>` exactly.
4. **WHEN** a plugin jar's `plugin.xml` has no `<id>` **THE SYSTEM SHALL** use its `<name>` as the id.
5. **WHEN** the folder contains a file with a matching extension that is not a readable zip **THE SYSTEM SHALL** skip it without throwing.

**Verify** — every command, in order, run from the project root.

```bash
npm run test -- test/folder-source.test.ts
npm run typecheck
npm run lint
npm run format:check
npm run test
status=0; grep -rnE '\.(skip|only|todo|skipIf|runIf)[.(]' test/folder-source.test.ts || status=$?; test "$status" -eq 1
status=0; grep -rn 'from "../core/' src/sources || status=$?; test "$status" -eq 1
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 10 folder source"
git tag step-10-folder-source
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-10-folder-source`.

### `E2-T5` — Resolve install artifacts from a custom registry

**Depends on:** `E2-T4` · **Priority:** p0 — metadata for scope cuts, not a running order

Add the restricted-network source. VS Code: `GET {base}/api/{namespace}/{name}/latest` (Open VSX),
then download `files.download` into `<mkdtemp(os.tmpdir()/extensure-)>/<ruleId>-<version>.vsix`;
skip the download when the advertised version does not satisfy minVersion. JetBrains: `GET` the
`updatePlugins.xml`, regex over `<plugin …>` start tags (attributes in any order), pick the highest
satisfying version, save as `.jar` or `.zip`. Every request goes through the injected
`RuntimeContext.fetch`. Failure mapping, in order: fetch rejects → `network`; 404 → `not-found`;
other non-2xx → `http-<status>`; bad metadata / no matching plugin → `not-found`; the temp dir is
removed on any failure. `src/utils/url.ts` adds `redactUrl` (clears userinfo, query, hash; unparsable
→ `<invalid url>`) and `resolveUrl`; every `detail` is built from `redactUrl`. Tests start a
`node:http` server on `127.0.0.1` port 0 per test. Sample payloads and the seven test cases are in
blueprint §9 step 11.

**Files**
- `src/sources/registry.ts` — new
- `src/sources/types.ts` — edit: failure branch gains `detail?: string`
- `src/utils/url.ts` — new
- `test/registry-source.test.ts` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** the registry source resolves `oxc.oxc-vscode` against a local `node:http` server on `127.0.0.1` serving Open VSX metadata **THE SYSTEM SHALL** download the `.vsix` into a fresh temp directory and return its absolute path, and `release()` SHALL delete that directory.
2. **WHEN** the advertised registry version does not satisfy the rule's minVersion **THE SYSTEM SHALL** return `not-found` without requesting the download URL.
3. **WHEN** a registry request answers 404, answers 503, or cannot connect **THE SYSTEM SHALL** return `not-found`, `http-503` and `network` respectively.
4. **WHEN** `updatePlugins.xml` lists several versions of the requested plugin id **THE SYSTEM SHALL** download the highest version satisfying minVersion.
5. **WHEN** a registry URL carries userinfo or a query string **THE SYSTEM SHALL** emit diagnostics containing neither.

**Verify** — every command, in order, run from the project root.

```bash
npm run test -- test/registry-source.test.ts
npm run typecheck
npm run lint
npm run format:check
npm run test
status=0; grep -rnE '\.(skip|only|todo|skipIf|runIf)[.(]' test/registry-source.test.ts || status=$?; test "$status" -eq 1
status=0; grep -rniE 'marketplace\.visualstudio\.com|vscode-unpkg|gallerycdn' src test || status=$?; test "$status" -eq 1
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 11 registry source"
git tag step-11-registry-source
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-11-registry-source`.

### `E2-T6` — Ship the install engine and VS Code installs

**Depends on:** `E2-T5` · **Priority:** p0 — metadata for scope cuts, not a running order

Replace only the body of the `install()` stub; the public interfaces and `src/index.ts` do not
change. `marketplaceSource` delegates VS Code installs to the editor CLI with no network request
(JetBrains returns `not-found` until step 14). The VS Code adapter's `install` runs
`<cliPath> --install-extension <id|absolute .vsix> --force`; exit 0 → `installed`, `-1` with
`spawn-error:` → `failed`/`spawn-error`, other code → `cli-exit-<code>`. The engine runs `runCheck`,
walks `config.sources ?? ["marketplace", "registry", "folder"]` per rule, records `offline` and
`not-configured` attempts, stops at the first `installed`, calls `release()` in a `finally`, and in
`dryRun` stops at the first usable source with `status: "skipped"` and no resolve/spawn/fetch.
`folderPath` resolves against the config file's directory. The full algorithm and six test cases are
in blueprint §9 step 12.

**Files**
- `src/core/install.ts` — edit: replace the stub body
- `src/sources/marketplace.ts` — new
- `src/editors/vscode/adapter.ts` — edit: replace the `install` placeholder
- `test/install.test.ts` — new (uses `createFakeContext` and `test/helpers/zip-writer.ts`)

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** a VS Code-family rule is installed from the `marketplace` source **THE SYSTEM SHALL** run `<cli> --install-extension <id> --force` through `runCommand` and SHALL make zero `fetch` calls.
2. **WHEN** the registry or folder source supplies a `.vsix` **THE SYSTEM SHALL** install it with `<cli> --install-extension <absolute .vsix path> --force` and delete any downloaded temp directory afterwards.
3. **WHEN** a source fails or is unconfigured **THE SYSTEM SHALL** record `{ source, error }` in `attempts` and try the next source in `sources` order, stopping at the first `installed`.
4. **WHEN** `offline` is true **THE SYSTEM SHALL** record `offline` for `marketplace` and `registry` and try only `folder`.
5. **WHEN** `dryRun` is true **THE SYSTEM SHALL** spawn no install command, make no `fetch` call, and report would-be installs as `skipped` with the first usable source and empty `attempts`.
6. **WHEN** every source fails for a rule **THE SYSTEM SHALL** report that outcome `failed` and the report `ok: false`.

**Verify** — every command, in order, run from the project root.

```bash
npm run test -- test/install.test.ts
npm run typecheck
npm run lint
npm run format:check
npm run test
npm run build
node scripts/check-surface.ts
status=0; grep -rnE '\.(skip|only|todo|skipIf|runIf)[.(]' test/install.test.ts || status=$?; test "$status" -eq 1
status=0; grep -rniE 'marketplace\.visualstudio\.com|gallerycdn|vscode-unpkg' src || status=$?; test "$status" -eq 1
status=0; grep -rn 'shell: true' src || status=$?; test "$status" -eq 1
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 12 install engine and vscode installs"
git tag step-12-install-engine
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-12-install-engine`.

---

## Epic acceptance

The epic is done when every task is `done` **and**:

1. **WHEN** `npm run build` runs and `node scripts/check-surface.ts` and `node scripts/check-readme-examples.ts` are invoked **THE SYSTEM SHALL** exit 0 on each, with the frozen surface matching `dist/index.js` and `dist/index.d.ts`.
2. **WHEN** the full test suite runs **THE SYSTEM SHALL** exit 0, including the golden-02 library comparison, the registry failure mapping and the install fallback cases, and no source file SHALL reference a Microsoft Marketplace URL.

```bash
npm run format:check && npm run lint && npm run typecheck && npm run test
npm run build && node scripts/check-surface.ts && node scripts/check-readme-examples.ts
status=0; grep -rniE 'marketplace\.visualstudio\.com|gallerycdn|vscode-unpkg' src || status=$?; test "$status" -eq 1
```

Run from the project root. Both criteria are decided by these commands.

## Pitfalls

- **Lexical version sorting.** `1.10.0` > `1.2.0`; always compare through `VersionPolicy.compare`.
- **Editing `docs/surface.md` after the freeze.** From `E2-T3` the code changes to match the
  surface, not the reverse.
- **Raw URLs in diagnostics.** A registry URL may carry a token; build every `detail` from
  `redactUrl`.
- **Leaking temp directories.** `release()` must run in a `finally`, and a failed resolve removes
  its temp dir before returning.
- **Relative `.vsix` paths.** The editor CLI resolves relative paths against its own cwd; always pass
  `path.resolve(artifact.filePath)`.
- **Golden 02 on Windows.** Normalise `\r\n` → `\n` before comparing.

## Before moving on

- [ ] Every task in this epic is `done` in `tasks.json` — no task left `in_progress`.
- [ ] Every `verify` command of every task in this epic passed, not just the first one.
- [ ] No `verify` command was edited, and none was skipped because a file it names did not exist.
- [ ] **Every task in this epic has its `checkpoint` tag in version control** — one tag per task,
      matching the `checkpoint` value in `tasks.json`. `git tag -l 'step-*'` lists them.
- [ ] Gate command passes clean, run from the project root.
- [ ] Every "Produced" contract above exists with the stated signature.
- [ ] No file outside the subtree was modified.
- [ ] No `.env.example` exists (§10); new variables are documented in §10's table and CLAUDE.md.
- [ ] One commit per task, each followed by its checkpoint tag.
