# Epic 01: Contract, config & primitives

> After this epic, extensure has a README contract with three byte-exact goldens, a built and
> runnable CLI skeleton, a declared public surface, a validated config loader, the generic
> process/zip/runtime primitives, and the editor adapter contract with its registry.

| | |
|---|---|
| **Epic id** | `01-contract-config-primitives` |
| **Tasks** | `E1-T1` … `E1-T6` (blueprint §9 steps 1–6) |
| **Depends on** | nothing — start here |
| **Unlocks** | `02-vscode-check-sources-install` |
| **Parallel with** | nothing — every later epic builds on the adapter contract and primitives produced here |

Everything except verbatim file contents is repeated here on purpose. Where a task says its exact content, code or types are in blueprint §9 step N, read that one step of `blueprint.md` and nothing else; every acceptance criterion and Verify command below is complete on its own.

---

## Stack

Node.js CLI and library · TypeScript compiled by `tsc` (`tsconfig.build.json` emits `dist/`) ·
`zod` as the only runtime dependency (installed in `E1-T4`) · oxfmt (format) · oxlint (lint) ·
husky + commitlint hooks stay on. Package manager: `npm`. Dependency versions are in the lockfile —
read it, never guess one. The built CLI is always invoked as `node dist/cli/index.js …`.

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
| Local services | none — no task in this epic needs a service |

**Gate:** `npm run format:check && npm run lint && npm run typecheck && npm run test` passes before
any task here is marked done. `npm run verify` and `npm run fallow` are **not** part of the step 1–9
gates — run the four components one at a time.

Verify blocks are literal POSIX `sh` (Git Bash on Windows), run from the project root. Run
`npm run format` after writing files and before Verify.

## Directory subtree

Only the parts this epic touches:

```
README.md                         # NEW (E1-T1) — the consumer contract
docs/
  examples/01-help.txt            # NEW (E1-T1) — `extensure --help` stdout, exit 0
  examples/02-check-json.txt      # NEW (E1-T1) — `extensure check --json` stdout, exit 1
  examples/03-unknown-flag.txt    # NEW (E1-T1) — `extensure --bogus` stderr, exit 2
  surface.md                      # NEW (E1-T3) — the public surface declaration
scripts/
  check-readme-examples.ts        # NEW (E1-T1) — README blocks vs goldens
  generate-schema.ts              # NEW (E1-T2) — stub run by `npm run build`; replaced in step 9
  check-surface.ts                # NEW (E1-T3) — drift check, command rows gated
package.json, package-lock.json   # EDIT (E1-T4) — only via `npm install zod@^4.6.7`
src/
  cli/index.ts                    # NEW (E1-T2) — shebang entry
  cli/main.ts                     # NEW (E1-T2) — parseArgs, help, version, error mapping
  config/errors.ts                # NEW (E1-T2) — UsageError, ConfigError, EnvironmentError
  config/schema.ts                # NEW (E1-T4) — zod config schema
  config/load.ts                  # NEW (E1-T4) — precedence and validation
  utils/exec.ts                   # NEW (E1-T5) — the only node:child_process importer in src/
  utils/zip.ts                    # NEW (E1-T5) — zip reader, 512 MiB cap, traversal guard
  utils/platform.ts               # NEW (E1-T5) — RuntimeContext and per-OS path helpers
  editors/types.ts                # NEW (E1-T6) — adapter contract types
  editors/registry.ts             # NEW (E1-T6) — createAdapterRegistry, defaultRegistry (empty)
  sources/types.ts                # NEW (E1-T6) — InstallArtifact
test/
  cli.test.ts                     # NEW (E1-T2) — in-process main() vs goldens
  fixtures/surface-drift.md       # NEW (E1-T3) — deliberately drifted surface
  config.test.ts                  # NEW (E1-T4) — real temp files
  helpers/zip-writer.ts           # NEW (E1-T5) — in-memory zip builder
  utils.test.ts                   # NEW (E1-T5)
  helpers/fake-context.ts         # NEW (E1-T6) — fake runner and fake RuntimeContext
  registry.test.ts                # NEW (E1-T6)
```

Everything outside this subtree is out of scope. If a task seems to require editing a file not
listed here, stop and report — it means the epic boundary is wrong.

## Data model touched here

| Entity | Fields this epic adds or reads | Notes |
|---|---|---|
| Config file (`extensure.config.json`) | the full zod schema in `src/config/schema.ts` | Loaded with precedence `--config` → `EXTENSURE_CONFIG` → nearest `extensure.config.json` upward from the cwd |
| `ConfigError` | `code`: `config_invalid_json`, `config_schema`, `config_not_found` | Mapped to an exit code by `reportError` in `src/cli/main.ts` |
| `ZipError` | `code`: `zip_unsafe_path`, `zip_too_large` | Raised by `src/utils/zip.ts` before any file is written |
| `EditorInstallation`, `InstalledExtension`, `InstallOutcome` | adapter result shapes | Defined in `src/editors/types.ts` |

## Contracts

**Consumed** — nothing; this epic is the root.

**Produced** — later epics depend on exactly these. Changing one breaks them:

| Export | Signature | Used by |
|---|---|---|
| `src/cli/main.ts` → `main` | `main(argv, io) → Promise<number>` (exit code) | `02`, `03` (steps 15, 16 replace the dispatch) |
| `src/config/errors.ts` → `UsageError`, `ConfigError`, `EnvironmentError` | classes with stable `.code` | `02`, `03` |
| `src/config/load.ts` | config loader with flag → env → upward search precedence | `02`, `03` |
| `src/utils/exec.ts` → `runCommand`, `buildSpawnPlan` | `runCommand` resolves `{ exitCode, stdout, stderr }`, never rejects (`exitCode` -1 on spawn error) | `02`, `03` |
| `src/utils/zip.ts` | list / read / extract with `ZipError` | `02`, `03` |
| `src/utils/platform.ts` → `RuntimeContext` | injected runtime (platform, env, cwd, runner, fetch) | `02`, `03` |
| `src/editors/registry.ts` → `createAdapterRegistry`, `defaultRegistry` | `get(family)`, `all()`; throws on duplicate family | `02` (step 7 adds VS Code), `03` (step 13 adds JetBrains) |
| `test/helpers/fake-context.ts` | fake runner + fake `RuntimeContext` | every later unit test |

## Conventions that bite in this area

- **Goldens hold only text extensure's own code produces.** No Node, zod or OS message text goes
  into `docs/examples/*.txt`. Goldens are LF and end in exactly one `\n`.
- **Line endings.** Every text-vs-golden comparison replaces `\r\n` with `\n` on both sides; every
  shell `diff` uses `--strip-trailing-cr`.
- **A gate exits 0 when the step is correct.** Expected non-zero outcomes are written
  `status=0; <command> || status=$?; test "$status" -eq <code>`. No bare `!`, no `test $? -ne 0`.
- **`zod` is installed by `E1-T4` and nowhere earlier**, and only via `npm install zod@^4.6.7` —
  never by hand-editing `package.json`.
- **`src/utils/` is domain-free.** Nothing in it knows about editors or extensions. Small fs helpers
  stay private inside the files that use them.
- **`src/editors` and `src/sources` import neither `src/core` nor `src/cli`.**
- Use `type` for internal shapes and `interface` only for shipped public API (`EditorInstallation`
  is public).

Full project rules: `CLAUDE.md`. Area rules: `.claude/rules/*.md`. Both sit in the project root —
the builder copied them there from the bundle's `workspace/` before task one.

---

## Tasks

Listed in the same order as `tasks.json`. That order is the build order — work top to bottom and do
not re-rank by priority or by what looks quick.

### `E1-T1` — Write the README contract and three byte-exact goldens

**Depends on:** nothing · **Priority:** p0 — metadata for scope cuts, not a running order

Write the consumer contract before any code: three real invocations, each paired with the exact
output extensure will print. The goldens contain only extensure's own text — the help string
literal (step 2), a `CheckReport` serialised with `JSON.stringify(report, null, 2)` plus `\n`
(steps 8 and 15), and extensure's usage-error wording. `02-check-json.txt` is the `home-basic`
fixture run (`cwd` = that fixture directory, `platform: "linux"`, `env: {}`), exit 1. The README
must contain no leftover builder instruction (`verbatim>` markers). The full golden contents are in
blueprint §9 step 1.

**Files**
- `README.md` — new (whole file; step 18 extends it)
- `docs/examples/01-help.txt` — new
- `docs/examples/02-check-json.txt` — new
- `docs/examples/03-unknown-flag.txt` — new
- `scripts/check-readme-examples.ts` — new (exit 0 = all match, 1 = drift / missing golden / malformed pair)

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** `node scripts/check-readme-examples.ts` runs **THE SYSTEM SHALL** exit 0, with `README.md` holding exactly three example markers, each followed by a one-line `sh` block and a `text` block byte-identical to its `docs/examples/*.txt` golden
2. **WHEN** `docs/examples/` holds a `.txt` file that no README marker references, or a marker names a missing file, **THE SYSTEM SHALL** make `node scripts/check-readme-examples.ts` exit 1 and name the file
3. **WHEN** `docs/examples/03-unknown-flag.txt` is read **THE SYSTEM SHALL** contain exactly the two lines `extensure: unknown option '--bogus'` and `Run 'extensure --help' for usage.`
4. **WHEN** `npm run format:check`, `npm run lint` and `npm run typecheck` run **THE SYSTEM SHALL** exit 0 on each

**Verify** — every command, in order, run from the project root. Each one exits 0 when this task is
correct; the last one exiting 0 is what makes the task done.

```bash
npm run format:check
npm run lint
npm run typecheck
node scripts/check-readme-examples.ts
node scripts/check-readme-examples.ts --self-test
test -s docs/examples/01-help.txt
test -s docs/examples/02-check-json.txt
test -s docs/examples/03-unknown-flag.txt
grep -q "extensure: unknown option '--bogus'" docs/examples/03-unknown-flag.txt
grep -q '"reason": "below-min-version"' docs/examples/02-check-json.txt
status=0; grep -q "verbatim>" README.md || status=$?; test "$status" -eq 1
```

**Checkpoint**

```bash
git add -A && git commit -m "docs: step 01 readme contract and goldens"
git tag step-01-readme-contract
```

Run both after the last `Verify` command exits 0, before starting the next task. The tag is this
task's rollback target and the thing the build's final gate counts — if the next task goes wrong,
`git reset --hard` to *this* tag rather than debugging forward. Never invent the tag: copy the
`checkpoint` field. If it is missing from `tasks.json`, stop and report rather than making one up.

### `E1-T2` — Build and run the CLI skeleton

**Depends on:** `E1-T1` · **Priority:** p0 — metadata for scope cuts, not a running order

Create the binary's entry point, argument parsing and the error-to-exit-code mapping. No command
does any work yet: each of `check`, `install`, `init` and `editors` parses its flags, then exits 1
with a placeholder message (steps 15 and 16 replace the dispatch). `HELP_LINES` in `main.ts`
reproduces `docs/examples/01-help.txt` line for line. `reportError` maps `UsageError` → 2,
`ConfigError` → 3, `EnvironmentError` → 4, anything else → 1. `scripts/generate-schema.ts` is a stub
only because `npm run build` runs it. This is the first step that produces the executable, so the
gate builds it **and runs it**. `dist/cli/index.js` is the path `tsconfig.build.json` produces and
`package.json` `bin` declares.

**Files**
- `src/cli/index.ts` — new (shebang entry only)
- `src/cli/main.ts` — new
- `src/config/errors.ts` — new (whole file)
- `scripts/generate-schema.ts` — new (stub; step 9 replaces it)
- `test/cli.test.ts` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** `node dist/cli/index.js --help` runs after `npm run build` **THE SYSTEM SHALL** exit 0 and print stdout byte-identical to `docs/examples/01-help.txt`
2. **WHEN** `node dist/cli/index.js --version` runs **THE SYSTEM SHALL** exit 0 and print the `version` field of `package.json` followed by a newline
3. **WHEN** `node dist/cli/index.js --bogus` runs **THE SYSTEM SHALL** exit exactly 2, write stderr byte-identical to `docs/examples/03-unknown-flag.txt`, and write nothing to stdout
4. **WHEN** `node dist/cli/index.js frobnicate` runs **THE SYSTEM SHALL** exit exactly 2
5. **WHEN** `npm run test -- test/cli.test.ts` runs **THE SYSTEM SHALL** exit 0, covering help, version, unknown option, unknown command, missing option value, invalid `--editors` value and the exit-code mapping 2/3/4/1 of `reportError`
6. **WHEN** `npm run format:check`, `npm run lint` and `npm run typecheck` run **THE SYSTEM SHALL** exit 0 on each

**Verify** — every command, in order, run from the project root. Each one exits 0 when this task is
correct; the last one exiting 0 is what makes the task done. Every line is self-contained — the
line that sets `$out_dir` also reads it, joined with `&&`.

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test -- test/cli.test.ts
npm run test
node scripts/check-readme-examples.ts
npm run build
test -f dist/cli/index.js
grep -q "\"version\": \"$(node dist/cli/index.js --version)\"" package.json
out_dir=$(mktemp -d) && node dist/cli/index.js --help > "$out_dir/help.txt" && diff --strip-trailing-cr docs/examples/01-help.txt "$out_dir/help.txt" && { status=0; node dist/cli/index.js --bogus > "$out_dir/bogus-stdout.txt" 2> "$out_dir/bogus-stderr.txt" || status=$?; test "$status" -eq 2; } && diff --strip-trailing-cr docs/examples/03-unknown-flag.txt "$out_dir/bogus-stderr.txt" && test ! -s "$out_dir/bogus-stdout.txt" && { status=0; node dist/cli/index.js frobnicate 2> "$out_dir/unknown-command.txt" || status=$?; test "$status" -eq 2; } && grep -q "unknown command 'frobnicate'" "$out_dir/unknown-command.txt"
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 02 cli skeleton"
git tag step-02-cli-skeleton
```

Run both after the last `Verify` command exits 0, before starting the next task. If the next task
goes wrong, `git reset --hard step-02-cli-skeleton`.

### `E1-T3` — Declare the public surface and gate command rows

**Depends on:** `E1-T2` · **Priority:** p0 — metadata for scope cuts, not a running order

Declare everything extensure exposes in `docs/surface.md`, split by what survives to runtime: value
exports (compared from step 9 with the runtime exports of `dist/index.js`), type exports (compared
from step 9 with the `export type` declarations in `dist/index.d.ts` — types are erased, so a runtime
import cannot see them), and commands (compared **now** with the built CLI's `--help`). In this step
value and type rows are only checked for being well-formed. `check-surface.ts` exits 1 on drift and
2 on a setup error such as a missing `--surface` file. `test/fixtures/surface-drift.md` declares
`frobnicate` and omits `editors`, proving the check fails for the stated reason. The full
`docs/surface.md` content is in blueprint §9 step 3; run `npm run format` afterwards.

**Files**
- `docs/surface.md` — new
- `scripts/check-surface.ts` — new
- `test/fixtures/surface-drift.md` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** `node scripts/check-surface.ts` runs after `npm run build` **THE SYSTEM SHALL** exit 0, with every Commands row of `docs/surface.md` matching a command and its flags in the built CLI's `--help`, and every value and type row naming a backticked `src/**/*.ts` module
2. **WHEN** `node scripts/check-surface.ts --surface test/fixtures/surface-drift.md` runs **THE SYSTEM SHALL** exit exactly 1 and report `'frobnicate'` as declared but missing and `'editors'` as present in `--help` but not declared
3. **WHEN** `node scripts/check-surface.ts --surface test/fixtures/no-such-file.md` runs **THE SYSTEM SHALL** exit exactly 2 (setup error, distinct from drift)
4. **WHEN** `npm run format:check`, `npm run lint`, `npm run typecheck` and `npm run test` run **THE SYSTEM SHALL** exit 0 on each

**Verify** — every command, in order, run from the project root; every line is self-contained.
`test/fixtures/no-such-file.md` is deliberately never created.

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test
node scripts/check-readme-examples.ts
npm run build
node scripts/check-surface.ts
out_dir=$(mktemp -d) && { status=0; node scripts/check-surface.ts --surface test/fixtures/surface-drift.md 2> "$out_dir/drift.txt" || status=$?; test "$status" -eq 1; } && grep -q "'frobnicate' is declared but missing from --help" "$out_dir/drift.txt" && grep -q "'editors' is in --help but not declared" "$out_dir/drift.txt"
status=0; node scripts/check-surface.ts --surface test/fixtures/no-such-file.md || status=$?; test "$status" -eq 2
```

**Checkpoint**

```bash
git add -A && git commit -m "docs: step 03 public surface declaration"
git tag step-03-surface-declared
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-03-surface-declared`.

### `E1-T4` — Install zod and load the config with precedence

**Depends on:** `E1-T3` · **Priority:** p0 — metadata for scope cuts, not a running order

First data-layer step. **First action:** `npm install zod@^4.6.7` — it adds `"zod": "^4.6.7"` to
`dependencies` and updates `package-lock.json`; never edit either by hand. `zod` is absent from the
workspace `package.json` on purpose (fallow would flag an unused dependency). `schema.ts` is the
blueprint §4 schema field for field plus the duplicate-source refinement; the default try order
lives in `DEFAULT_SOURCES` and is applied by the loader, so `schema.json` carries no runtime
default. `configPath` in messages is relative to the cwd and uses `/`. Tests write real config files
into temp directories. The complete `schema.ts` and loader behaviour are in blueprint §9 step 4.

**Files**
- `package.json` — edit (by `npm install` only)
- `package-lock.json` — edit (by `npm install` only)
- `src/config/schema.ts` — new
- `src/config/load.ts` — new
- `test/config.test.ts` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** `--config`, `EXTENSURE_CONFIG` and an upward-search file all exist **THE SYSTEM SHALL** load the `--config` file, then `EXTENSURE_CONFIG` when no `configPath` is given, then the nearest `extensure.config.json` above the cwd when neither is set
2. **WHEN** the selected file is not valid JSON **THE SYSTEM SHALL** reject with `ConfigError` code `config_invalid_json` and message `<configPath> is not valid JSON`, with `configPath` relative to the cwd using `/`
3. **WHEN** the JSON violates the schema **THE SYSTEM SHALL** reject with `ConfigError` code `config_schema` and a message naming the JSON path of the first offending value, such as `editors.vscode.required[0].only[1]`
4. **WHEN** no config is given and none exists upward from the cwd **THE SYSTEM SHALL** reject with `ConfigError` code `config_not_found`
5. **WHEN** `npm run test -- test/config.test.ts` runs **THE SYSTEM SHALL** exit 0 with every case reading real temp files from disk
6. **WHEN** `npm run format:check`, `npm run lint`, `npm run typecheck` and `npm run build` run **THE SYSTEM SHALL** exit 0 on each

**Verify** — every command, in order, run from the project root.

```bash
grep -qF '"zod": "^4.6.7"' package.json
test -d node_modules/zod
npm run format:check
npm run lint
npm run typecheck
npm run test -- test/config.test.ts
npm run test
npm run build
node scripts/check-surface.ts
node scripts/check-readme-examples.ts
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 04 config schema and loader"
git tag step-04-config
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-04-config`.

### `E1-T5` — Build the exec runner, zip reader and runtime context

**Depends on:** `E1-T4` · **Priority:** p0 — metadata for scope cuts, not a running order

Write the three domain-free utilities every adapter depends on. `exec.ts` is the **only** importer of
`node:child_process` in `src/` and never uses `shell: true`; on `win32`, `.cmd`/`.bat` targets run as
`cmd.exe /d /s /c "<quoted command line>"` with `windowsVerbatimArguments: true`, and a missing binary
resolves with `exitCode` -1 instead of rejecting. `zip.ts` handles stored and deflated entries
(including a nested jar), caps total extracted bytes at 512 MiB, and rejects absolute, drive-letter
or `..` entry names before writing anything. `platform.ts` holds the `RuntimeContext` interface (including the
optional `jetbrainsSearchRoots?: string[]`, which replaces the default per-OS JetBrains roots when
set), its default factory and per-OS path helpers. Zips are built in memory at test time — no binary fixture is
ever committed. Exact exports are in blueprint §9 step 5.

**Files**
- `src/utils/exec.ts` — new
- `src/utils/zip.ts` — new
- `src/utils/platform.ts` — new
- `test/helpers/zip-writer.ts` — new
- `test/utils.test.ts` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** `buildSpawnPlan` targets a `.cmd` or `.bat` file with injected platform `win32` **THE SYSTEM SHALL** return file `cmd.exe`, arguments `/d /s /c "<quoted command line>"` and `windowsVerbatimArguments: true`, and SHALL pass every other target through unchanged
2. **WHEN** `runCommand` runs a fake editor script through `process.execPath` **THE SYSTEM SHALL** resolve with that script's exit code, stdout and stderr, and **WHEN** the binary does not exist **THE SYSTEM SHALL** resolve with `exitCode` -1 instead of rejecting
3. **WHEN** a zip holds stored and deflated entries, including a jar nested inside it, **THE SYSTEM SHALL** list them, read each one from memory, and extract them to a directory
4. **WHEN** a zip entry name is absolute, carries a drive letter or climbs with `..` **THE SYSTEM SHALL** reject the extraction with `ZipError` code `zip_unsafe_path` before writing any file
5. **WHEN** the declared or actual uncompressed total exceeds the cap (512 MiB by default) **THE SYSTEM SHALL** reject with `ZipError` code `zip_too_large`
6. **WHEN** `npm run test -- test/utils.test.ts` runs **THE SYSTEM SHALL** exit 0

**Verify** — every command, in order, run from the project root.

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test -- test/utils.test.ts
npm run test
status=0; grep -rn "shell: true" src || status=$?; test "$status" -eq 1
status=0; grep -rln "node:child_process" src --exclude=exec.ts || status=$?; test "$status" -eq 1
npm run build
node scripts/check-surface.ts
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 05 exec runner, zip reader and runtime context"
git tag step-05-utils
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-05-utils`.

### `E1-T6` — Define the editor adapter contract and registry

**Depends on:** `E1-T5` · **Priority:** p0 — metadata for scope cuts, not a running order

Fix the extension point every editor family plugs into: one `EditorAdapter` per family, looked up
through a registry. `src/core/` will talk to families only through the registry. `defaultRegistry`
is empty until step 7 adds VS Code and step 13 adds JetBrains. `src/sources/types.ts` is created
here with `InstallArtifact` (step 10 adds `Source`). The fake runner in
`test/helpers/fake-context.ts` returns `{ exitCode: -1, stdout: "", stderr: "spawn-error: ENOENT" }`
for an unscripted command, and `createFakeContext` sets `jetbrainsSearchRoots: []` by default so no
test ever sees a real IDE under the host's absolute paths. Exact types are in blueprint §9 step 6.

**Files**
- `src/editors/types.ts` — new
- `src/editors/registry.ts` — new
- `src/sources/types.ts` — new
- `test/helpers/fake-context.ts` — new
- `test/registry.test.ts` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** a registry is created with one adapter per family **THE SYSTEM SHALL** return that adapter from `get(family)`, `undefined` for an unregistered family, and every adapter from `all()`
2. **WHEN** two adapters register the same family **THE SYSTEM SHALL** throw `duplicate editor adapter for family '<family>'`
3. **WHEN** a fake adapter's `detect`, `listInstalled` and `install` are called through the registry with a fake `RuntimeContext` **THE SYSTEM SHALL** return `[{ family: "vscode", kind: "vscode", name: "Fake Code", version: "1.0.0", cliPath: "/fake/code" }]` from `detect`, `[{ id: "a.b", version: "1.2.3" }]` from `listInstalled`, and from `install` the outcome `{ ruleId: "a.b", installation, source: "folder", status: "installed", restartRequired: false, attempts: [{ source: "folder" }] }` (§4 shapes)
4. **WHEN** `npm run test -- test/registry.test.ts`, `npm run typecheck` and `npm run lint` run **THE SYSTEM SHALL** exit 0 on each

**Verify** — every command, in order, run from the project root.

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test -- test/registry.test.ts
npm run test
status=0; grep -rnE 'from "(\.\./)+(core|cli)/' src/editors src/sources || status=$?; test "$status" -eq 1
npm run build
node scripts/check-surface.ts
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 06 editor adapter contract and registry"
git tag step-06-adapter-contract
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-06-adapter-contract`.

---

## Epic acceptance

The epic is done when every task is `done` **and**:

1. **WHEN** `npm run build` runs and `node dist/cli/index.js --help` is invoked **THE SYSTEM SHALL** exit 0 with stdout byte-identical to `docs/examples/01-help.txt`, and `node scripts/check-surface.ts` and `node scripts/check-readme-examples.ts` SHALL each exit 0.
2. **WHEN** `node dist/cli/index.js --bogus` runs **THE SYSTEM SHALL** exit exactly 2, and the full test suite (CLI, config, utils, registry) SHALL exit 0 with no failures.

```bash
npm run format:check && npm run lint && npm run typecheck && npm run test
npm run build && node dist/cli/index.js --help > /dev/null && node scripts/check-surface.ts && node scripts/check-readme-examples.ts
status=0; node dist/cli/index.js --bogus 2> /dev/null || status=$?; test "$status" -eq 2
```

Run from the project root. Both criteria are decided by these commands.

## Pitfalls

- **Hand-typed goldens drift from the code.** `HELP_LINES` must reproduce `01-help.txt` line for
  line; never "fix" a golden to match the code — fix the code.
- **CRLF checkouts.** On Windows with `core.autocrlf=true`, a plain `diff` fails on a correct tree.
  Always `--strip-trailing-cr`, and normalise `\r\n` in scripts.
- **Installing zod early.** Any import of `zod` before `E1-T4` breaks earlier gates; any manual
  `package.json` edit drifts from the lockfile.
- **`spawn` with `shell: true`.** Forbidden; the grep gate in `E1-T5` fails on it. Windows `.cmd`
  shims go through `buildSpawnPlan`.
- **Layering.** `src/editors` and `src/sources` must not import `src/core` or `src/cli` — the
  `E1-T6` grep gate enforces it.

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
