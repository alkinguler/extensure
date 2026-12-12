# Epic 03: JetBrains, CLI surface & release

> After this epic, extensure detects JetBrains IDEs and installs their plugins from every source,
> ships all four CLI commands under the output and exit-code contract, re-runs every documented
> example against the built CLI, runs a 3-OS × 3-Node CI matrix with Bun/Deno smoke, and proves the
> packed tarball installs and runs outside the repository, with a tag-triggered release workflow.

| | |
|---|---|
| **Epic id** | `03-jetbrains-cli-release` |
| **Tasks** | `E3-T1` … `E3-T6` (blueprint §9 steps 13–18) |
| **Depends on** | `02-vscode-check-sources-install` |
| **Unlocks** | nothing — this is the last epic |
| **Parallel with** | nothing — the task chain is strictly sequential |

Everything except verbatim file contents is repeated here on purpose. Where a task says its exact content, code or types are in blueprint §9 step N, read that one step of `blueprint.md` and nothing else; every acceptance criterion and Verify command below is complete on its own.

---

## Stack

Node.js CLI and library · TypeScript compiled by `tsc` (`tsconfig.build.json` emits `dist/`) ·
`zod` as the only runtime dependency · oxfmt (format) · oxlint (lint) · fallow (from step 17, via
`npm run verify`) · husky + commitlint hooks stay on · GitHub Actions for CI and release (npm trusted
publishing via OIDC). Package manager: `npm`. Package name: `@arukin/extensure`. Dependency versions
are in the lockfile — read it, never guess one. The built CLI is always invoked as
`node dist/cli/index.js …`. Bun and Deno are **not** needed locally; they run only in CI.

| Task | Command |
|---|---|
| Format (write) | `npm run format` |
| Format check | `npm run format:check` |
| Typecheck | `npm run typecheck` |
| Lint | `npm run lint` |
| Test (all) | `npm run test` |
| Test (one file) | `npm run test -- <path>` |
| Build | `npm run build` |
| Full verify (from `E3-T5`) | `npm run verify` — format:check, lint, typecheck, test, fallow |
| README contract | `node scripts/check-readme-examples.ts` |
| Surface check | `node scripts/check-surface.ts` |
| Docs examples vs built CLI (from `E3-T4`) | `node scripts/check-docs-examples.ts` |
| Workflow assertions (from `E3-T5`) | `node scripts/check-workflows.ts` |
| Local services | none — every test uses a fake `fetch`, a fake runner or a temp filesystem tree |

**Gate:** `npm run format:check && npm run lint && npm run typecheck && npm run test` passes before
any task here is marked done; from `E3-T5` on, `npm run verify` is part of the gate.

Verify blocks are literal POSIX `sh` (Git Bash on Windows), run from the project root, in one shell
session — several blocks set a variable on one line and read it on later ones. Run `npm run format`
after writing files and before Verify.

## Directory subtree

Only the parts this epic touches:

```
src/
  editors/jetbrains/detect.ts     # NEW (E3-T1) — search roots, product-info probing, pluginsDir
  editors/jetbrains/plugins.ts    # EDIT (E3-T1) — adds listPluginsDirectory
  editors/jetbrains/adapter.ts    # NEW (E3-T1) detect/listInstalled; EDIT (E3-T2) install
  editors/registry.ts             # EDIT (E3-T1) — registers jetbrainsAdapter
  sources/marketplace.ts          # EDIT (E3-T2) — JetBrains public download endpoint
  cli/output.ts                   # NEW (E3-T3) — every renderer
  cli/commands/check.ts           # NEW (E3-T3)
  cli/commands/editors.ts         # NEW (E3-T3)
  cli/commands/install.ts         # NEW (E3-T4)
  cli/commands/init.ts            # NEW (E3-T4)
  cli/main.ts                     # EDIT (E3-T3, E3-T4) — runCli, dispatch, reportError json envelope
  cli/index.ts                    # exists, NOT changed
  core/*.ts, sources/folder.ts, sources/registry.ts, utils/*.ts   # exist, read-only
scripts/
  check-docs-examples.ts          # NEW (E3-T4)
  check-workflows.ts              # NEW (E3-T5); EDIT (E3-T6) — release assertions appended
  runtime-smoke.mjs               # NEW (E3-T5) — plain JS, run by Node/Bun/Deno
.github/workflows/
  ci.yml                          # NEW (E3-T5)
  release.yml                     # NEW (E3-T6)
VERSIONING.md                     # NEW (E3-T5)
CHANGELOG.md                      # NEW (E3-T5)
README.md                         # EDIT (E3-T6) — prose sections only, no new fenced blocks
test/
  jetbrains-detect.test.ts        # NEW (E3-T1)
  jetbrains-install.test.ts       # NEW (E3-T2)
  cli-contract.test.ts            # NEW (E3-T3)
  cli-commands.test.ts            # NEW (E3-T4)
  fixtures/home-basic/*           # exist (epic 02), read-only
  helpers/fake-context.ts, helpers/zip-writer.ts   # exist (epic 01), read-only
docs/examples/*.txt               # exist (epic 01), read-only
```

Everything outside this subtree is out of scope. If a task seems to require editing a file not
listed here, stop and report — it means the epic boundary is wrong.

## Data model touched here

| Entity | Fields this epic adds or reads | Notes |
|---|---|---|
| `EditorInstallation` (JetBrains) | `family: "jetbrains"`, `kind`, `name`, `version`, `buildNumber`, `productCode`, `pluginsDir` | `kind` mapped from `productCode`: `IU`/`IC`/`IE` intellij, `WS` webstorm, `PY`/`PC` pycharm, `PS` phpstorm, `GO` goland, `RM` rubymine, `CL` clion, `RD` rider, `DB` datagrip, `RR` rustrover, `AI` android-studio; any other code ignored |
| `InstalledExtension` | `id`, `version`, `bundled?: true` | Bundled JetBrains plugins report `version: ""` |
| Install outcome | `restartRequired: true` for JetBrains installs | Restart-required is success (exit 0) |
| Install attempt errors | `not-supported`, `id-mismatch`, `unsafe-archive`, `archive-too-large`, `extract-failed`, `http-<status>`, `network`, `not-found` | |
| `--json` error envelope | `{ ok: false, error: { code, message } }` | For exit 3 and 4; `message` has no `extensure: ` prefix |
| Exit codes | 0 ok · 1 not ok / internal error · 2 usage · 3 config · 4 environment | `reportError` is the single mapping |

## Contracts

**Consumed** — already exists, do not rebuild:

| From | Interface | Guarantee |
|---|---|---|
| `01` | `src/cli/main.ts` → `main`, `reportError`, `CliIo` | step-2 skeleton; `reportError` maps 2/3/4/1 |
| `01` | `src/utils/zip.ts` | extractor with traversal guard (`zip_unsafe_path`) and 512 MiB cap (`zip_too_large`) |
| `01` | `src/utils/exec.ts` → `runCommand`; `src/utils/platform.ts` → `RuntimeContext` | |
| `02` | `src/core/check.ts` → `check`, `detectEditors`, `runCheck` | library functions; never print |
| `02` | `src/core/install.ts` → `install` | source walk, `offline`, `dryRun`, `release()` in `finally` |
| `02` | `src/sources/folder.ts`, `src/sources/registry.ts` | already resolve JetBrains artifacts — no change needed |
| `02` | `src/editors/jetbrains/plugins.ts` → `readPluginDescriptor`, `readPluginArchiveDescriptor` | |
| `02` | `src/utils/url.ts` → `redactUrl` | the only way a URL reaches stderr |
| `02` | `test/fixtures/home-basic/*`, `docs/examples/02-check-json.txt` | golden 02 inputs and expected bytes |

**Produced** — consumers depend on exactly these. Changing one is governed by `VERSIONING.md`:

| Export | Signature | Used by |
|---|---|---|
| `src/editors/jetbrains/adapter.ts` → `jetbrainsAdapter` | `EditorAdapter` with `family: "jetbrains"` | `defaultRegistry` |
| `src/cli/main.ts` → `runCli` | `runCli(argv: string[], io: CliIo, context: Partial<RuntimeContext>): Promise<number>` | tests, `scripts/check-docs-examples.ts` (via `dist/cli/main.js`) |
| `src/cli/output.ts` → `renderJson` | `JSON.stringify(document, null, 2) + "\n"` | every `--json` command |
| CLI commands | `check`, `editors`, `install`, `init` | users, `docs/surface.md` Commands rows |
| `@arukin/extensure` tarball | `bin` `extensure` → `dist/cli/index.js`; ships `schema.json`, never `blueprints/` | npm consumers |

## Conventions that bite in this area

- **`reportError` is the single error → exit-code mapping.** Usage errors write to stderr only,
  never stdout, even with `--json`.
- **`--json` purity.** Exactly one JSON document and one trailing newline on stdout; every
  diagnostic goes to stderr.
- **Color only when stdout is a TTY and `NO_COLOR` is unset or empty.**
- **Flag values are validated before any detection or file access**, so a bad value is always exit 2.
- **JetBrains extraction is staged** in `<pluginsDir>/.extensure-staging-*` (same volume, so the
  final move is a rename), and the staging dir is removed in a `finally`.
- **Bun and Deno never run `npm run verify` or fallow** — fallow runs under Node only.
- **No secrets in workflows.** Release uses OIDC (`id-token: write`), never `NPM_TOKEN`.
- **Never `npm link`, never `-g`, never install the package by name** when proving packaging.
- **README edits in `E3-T6` are prose only** — no new fenced blocks, or the README contract breaks.
- **`docs/surface.md` is frozen.** A change to it requires a `CHANGELOG.md` `## Unreleased` entry.

Full project rules: `CLAUDE.md`. Area rules: `.claude/rules/*.md`. Both sit in the project root.

---

## Tasks

Listed in the same order as `tasks.json`. That order is the build order — work top to bottom and do
not re-rank by priority or by what looks quick.

### `E3-T1` — Detect JetBrains IDEs and list their plugins

**Depends on:** `E2-T6` · **Priority:** p0 — metadata for scope cuts, not a running order

Add the second editor family behind the `EditorAdapter` contract; `check` picks it up through the
registry with no change to `src/core/`. `jetbrainsSearchRoots(context)` is pure (per-OS roots, then
one `self` root per `EXTENSURE_JETBRAINS_HOMES` entry, split on `;` for `win32`, `:` otherwise).
When `context.jetbrainsSearchRoots` is set it replaces the per-OS roots (one `children` root per
entry; `EXTENSURE_JETBRAINS_HOMES` roots still appended); `createFakeContext` sets it to `[]`, and
tests that need IDEs (steps 14–16) pass temp roots, so no host IDE is ever detected.
Candidate layouts: `children`, `toolbox` (incl. `<child>/ch-*/<build>`), `snap` (`<child>/current`),
`self`. `findProductInfo` probes `product-info.json`, `Resources/`, `Contents/Resources/`, then
`*.app/Contents/Resources/`. Invalid JSON or an unknown product code is skipped. `jetbrainsPluginsDir`
uses vendor `Google` for `AI` and has no `plugins` suffix on Linux. `listPluginsDirectory` reads
`<dir>/lib/*.jar` and top-level `*.jar`. `install` returns `failed`/`not-supported` until `E3-T2`.
Pure string tests and filesystem tests are separate so each property is checked in a medium that can
see it. The exact roots table and fixture tree are in blueprint §9 step 13.

**Files**
- `src/editors/jetbrains/detect.ts` — new
- `src/editors/jetbrains/plugins.ts` — edit: add `listPluginsDirectory`
- `src/editors/jetbrains/adapter.ts` — new
- `src/editors/registry.ts` — edit: register `jetbrainsAdapter`
- `test/jetbrains-detect.test.ts` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** `jetbrainsSearchRoots` is called with fake `win32`, `darwin` and `linux` contexts that set no `jetbrainsSearchRoots` override **THE SYSTEM SHALL** return exactly these roots in this order — `win32`: `{ProgramFiles}\JetBrains` children, `{LOCALAPPDATA}\Programs` children, `{LOCALAPPDATA}\JetBrains\Toolbox\apps` toolbox; `darwin`: `/Applications` children, `<home>/Applications` children, `<home>/Library/Application Support/JetBrains/Toolbox/apps` toolbox; `linux`: `/opt` children, `/snap` snap, `{XDG_DATA_HOME or <home>/.local/share}/JetBrains/Toolbox/apps` toolbox — omitting any root whose env variable is unset, then one `self` root per non-empty `EXTENSURE_JETBRAINS_HOMES` entry (§9 step 13).
2. **WHEN** detection runs over standalone, Toolbox `ch-*`, macOS `.app/Contents/Resources` and Linux snap `current` fixture trees **THE SYSTEM SHALL** report each IDE with the `kind` mapped from its `productCode` and its `buildNumber`.
3. **WHEN** a `product-info.json` carries an unrecognised product code or is not valid JSON **THE SYSTEM SHALL** omit that directory from the detected installations without throwing.
4. **WHEN** an IDE's product code is `AI` **THE SYSTEM SHALL** derive its plugins directory under the `Google` vendor folder.
5. **WHEN** a plugins directory holds a `<dir>/lib/*.jar` plugin, a single `*.jar` plugin and a folder without `lib/` **THE SYSTEM SHALL** list the first two by their `plugin.xml` id and version and ignore the third.
6. **WHEN** `product-info.json` lists `bundledPlugins` **THE SYSTEM SHALL** report each as installed with `bundled: true`.

**Verify** — every command, in order, run from the project root. Each one exits 0 when this task is
correct; the last one exiting 0 is what makes the task done.

```bash
npm run test -- test/jetbrains-detect.test.ts
npm run typecheck
npm run lint
npm run format:check
npm run test
status=0; grep -rnE '\.(skip|only|todo|skipIf|runIf)[.(]' test/jetbrains-detect.test.ts || status=$?; test "$status" -eq 1
status=0; grep -rnE 'from "(\.\./)+(core|cli)/' src/editors src/sources || status=$?; test "$status" -eq 1
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 13 jetbrains detection and plugin listing"
git tag step-13-jetbrains-detect
```

Run both after the last `Verify` command exits 0, before starting the next task. The tag is this
task's rollback target and the thing the build's final gate counts — if the next task goes wrong,
`git reset --hard` to *this* tag rather than debugging forward. Never invent the tag: copy the
`checkpoint` field. If it is missing from `tasks.json`, stop and report rather than making one up.

### `E3-T2` — Install JetBrains plugins from every source

**Depends on:** `E3-T1` · **Priority:** p0 — metadata for scope cuts, not a running order

The marketplace source requests exactly
`https://plugins.jetbrains.com/pluginManager?action=download&id=<id>&build=<productCode>-<buildNumber>`
(each part `encodeURIComponent`-ed) through `context.fetch`, saves the body as `<ruleId>.jar` when it
has a root-level `META-INF/plugin.xml`, else `<ruleId>.zip`; non-2xx → `http-<status>`, rejected
fetch → `network`, unreadable body → `not-found`. The VS Code branch is untouched. The adapter's
`install` creates `pluginsDir`, checks the descriptor id (`id-mismatch`), extracts a `.zip` into a
same-volume staging dir with the guarded extractor, removes older same-id locations, renames the
top-level dir into place (a `.jar` is copied), and removes staging in a `finally`. Success →
`installed`, `restartRequired: true`. `ZipError` `zip_unsafe_path` → `unsafe-archive`,
`zip_too_large` → `archive-too-large`, anything else → `extract-failed`. Tests use a fake `fetch` only;
the six cases are in blueprint §9 step 14.

**Files**
- `src/editors/jetbrains/adapter.ts` — edit: implement `install`
- `src/sources/marketplace.ts` — edit: replace the JetBrains placeholder branch
- `test/jetbrains-install.test.ts` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** the marketplace source resolves a JetBrains plugin **THE SYSTEM SHALL** request exactly `https://plugins.jetbrains.com/pluginManager?action=download&id=<id>&build=<productCode>-<buildNumber>` through the injected `fetch`.
2. **WHEN** a plugin zip is installed **THE SYSTEM SHALL** extract it into the installation's plugins directory, replace any older same-id plugin, and report `status: "installed"` with `restartRequired: true`.
3. **WHEN** an archive contains an entry resolving outside the destination **THE SYSTEM SHALL** report `failed` with error `unsafe-archive` and write no file outside or inside the plugins directory.
4. **WHEN** an archive entry declares more than 512 MiB uncompressed **THE SYSTEM SHALL** report `failed` with error `archive-too-large`.
5. **WHEN** the marketplace download answers 404 **THE SYSTEM SHALL** record `http-404` and install from the next configured source.
6. **WHEN** an install succeeds with `restartRequired: true` **THE SYSTEM SHALL** keep the report's `ok` true.

**Verify** — every command, in order, run from the project root.

```bash
npm run test -- test/jetbrains-install.test.ts
npm run typecheck
npm run lint
npm run format:check
npm run test
grep -q 'https://plugins.jetbrains.com/pluginManager?action=download&id=' src/sources/marketplace.ts
status=0; grep -rnE '\.(skip|only|todo|skipIf|runIf)[.(]' test/jetbrains-install.test.ts || status=$?; test "$status" -eq 1
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 14 jetbrains install"
git tag step-14-jetbrains-install
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-14-jetbrains-install`.

### `E3-T3` — Wire check and editors with the output contract

**Depends on:** `E3-T2` · **Priority:** p0 — metadata for scope cuts, not a running order

Turn the skeleton into a real CLI for the two read-only commands. `main.ts` widens `CliIo` with an
optional `stdoutIsTty`, exports `runCli(argv, io, context)` (fills missing `RuntimeContext` fields
from `process.*`, `os.homedir()`, `runCommand` and global `fetch`), and extends `reportError` with a
`json` parameter that adds the `{ ok: false, error: { code, message } }` envelope on stdout for exits
3 and 4. `main` stays exported; `src/cli/index.ts` is not changed. `output.ts` owns every renderer:
`renderJson`, `useColor`, `renderCheckHuman`, `renderEditorsHuman`, `renderDiagnosticUrl`
(= `redactUrl`). `CheckReport.configPath` and `InstallReport.configPath` are already display paths
(step 8); the CLI never re-renders them — `--json` → `renderJson(report)`, unchanged. `check`
returns 0 when `report.ok`, else 1; `editors` throws `no_editors` on zero installations. The
contract test has one `it` per exit-code row plus JSON purity, `NO_COLOR` and the golden-02 CLI
comparison; spawned cases run the built CLI by the absolute path
`fileURLToPath(new URL("../dist/cli/index.js", import.meta.url))` (case 4 runs with `cwd` an empty
temp dir), so `npm run build` precedes it. Full render formats are in blueprint §9 step 15.

**Files**
- `src/cli/output.ts` — new
- `src/cli/commands/check.ts` — new
- `src/cli/commands/editors.ts` — new
- `src/cli/main.ts` — edit: `runCli`, dispatch for `check`/`editors`, `reportError` json envelope
- `test/cli-contract.test.ts` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** `extensure check --json` runs against the `test/fixtures/home-basic` context **THE SYSTEM SHALL** write stdout byte-identical to `docs/examples/02-check-json.txt`.
2. **WHEN** any command runs with `--json` **THE SYSTEM SHALL** write exactly one JSON document followed by one newline to stdout and every diagnostic to stderr.
3. **WHEN** stdout is not a TTY or `NO_COLOR` is set to a non-empty value **THE SYSTEM SHALL** emit no ANSI escape sequence.
4. **WHEN** the CLI contract test runs **THE SYSTEM SHALL** exit 0 when every rule is satisfied, 1 when a rule is missing, 2 on a usage error, 3 on a config error (`config_not_found`) and 4 when no editor is detected (`no_editors`) (§5 exit-code table).
5. **WHEN** a usage error occurs with `--json` **THE SYSTEM SHALL** write nothing to stdout and exit 2.
6. **WHEN** `extensure editors --json` detects installations **THE SYSTEM SHALL** print `{ "installations": [...] }` and exit 0, and SHALL exit 4 when it detects none.

The five exit-code rows of criterion 4 are: 0 = every rule satisfied, 1 = a rule missing, 2 = usage
error, 3 = config error (`config_not_found`), 4 = no editors detected (`no_editors`).

**Verify** — every command, in order, run from the project root.

```bash
npm run build
npm run test -- test/cli-contract.test.ts
node dist/cli/index.js --help
status=0; node dist/cli/index.js check --bogus || status=$?; test "$status" -eq 2
status=0; node dist/cli/index.js check --json --config does-not-exist.json || status=$?; test "$status" -eq 3
node scripts/check-readme-examples.ts
node scripts/check-surface.ts
npm run typecheck
npm run lint
npm run format:check
npm run test
status=0; grep -rnE '\.(skip|only|todo|skipIf|runIf)[.(]' test/cli-contract.test.ts || status=$?; test "$status" -eq 1
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 15 check and editors commands with output contract"
git tag step-15-cli-check
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-15-cli-check`.

### `E3-T4` — Wire install and init, and test docs examples

**Depends on:** `E3-T3` · **Priority:** p0 — metadata for scope cuts, not a running order

Finish the command set and make every documented example executable. `main.ts` dispatches `install`
and `init` and validates `--editors` (a comma-separated subset of `vscode,jetbrains`) before any
detection. `install` renders JSON or human output (status padded to 11, `installed, restart
required`, a dry-run trailer) and one stderr line per failed attempt, URLs through
`renderDiagnosticUrl`; returns 0 when `report.ok`, else 1. `init` refuses to overwrite an existing
`extensure.config.json` without `--force` (exit 1, file unchanged), otherwise writes the detected
extensions (bundled JetBrains plugins excluded, VS Code ids de-duplicated case-insensitively, default
sort) with `"$schema": "./node_modules/@arukin/extensure/schema.json"`. `check-docs-examples.ts`
runs under plain Node, keeps a runner per golden (an unregistered golden fails, and so does a listing
with zero goldens; `--self-test` feeds both cases to the same listing check and expects exit code 1), spawns the built
CLI for 01 and 03, and imports `dist/cli/main.js` through a computed specifier for 02. Exact formats
and the six test cases are in blueprint §9 step 16.

**Files**
- `src/cli/commands/install.ts` — new
- `src/cli/commands/init.ts` — new
- `src/cli/main.ts` — edit: dispatch `install`/`init`, `--editors` validation
- `test/cli-commands.test.ts` — new
- `scripts/check-docs-examples.ts` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** `node scripts/check-docs-examples.ts` runs after `npm run build` **THE SYSTEM SHALL** re-run every `docs/examples` golden against the built CLI and exit 0 only if each reproduces byte for byte.
2. **WHEN** a `docs/examples/*.txt` file has no registered runner **THE SYSTEM SHALL** make `scripts/check-docs-examples.ts` exit 1 naming that file.
3. **WHEN** `extensure install --dry-run` runs **THE SYSTEM SHALL** spawn no install command and exit 0.
4. **WHEN** a JetBrains plugin is installed in human mode **THE SYSTEM SHALL** print `installed, restart required` and exit 0.
5. **WHEN** `extensure init` runs and `extensure.config.json` already exists without `--force` **THE SYSTEM SHALL** leave the file unchanged, print the overwrite refusal on stderr and exit 1.
6. **WHEN** an install attempt fails against a registry URL containing credentials or a query string **THE SYSTEM SHALL** print a stderr diagnostic containing neither.

**Verify** — every command, in order, run from the project root.

```bash
npm run build
npm run test -- test/cli-commands.test.ts
node scripts/check-docs-examples.ts
node scripts/check-docs-examples.ts --self-test
status=0; node dist/cli/index.js init --editors emacs || status=$?; test "$status" -eq 2
status=0; node dist/cli/index.js install --bogus || status=$?; test "$status" -eq 2
node scripts/check-surface.ts
node scripts/check-readme-examples.ts
npm run typecheck
npm run lint
npm run format:check
npm run test
status=0; grep -rnE '\.(skip|only|todo|skipIf|runIf)[.(]' test/cli-commands.test.ts || status=$?; test "$status" -eq 1
```

**Checkpoint**

```bash
git add -A && git commit -m "feat: step 16 install and init commands with tested docs"
git tag step-16-cli-install-docs
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-16-cli-install-docs`.

### `E3-T5` — Add the CI matrix, runtime smoke and versioning policy

**Depends on:** `E3-T4` · **Priority:** p1 — metadata for scope cuts, not a running order

Write `.github/workflows/ci.yml` verbatim from blueprint §9 step 17 (3 OS × Node 22/24/26 running
`npm ci`, `npm run build`, `npm run verify`, `node dist/cli/index.js --version`, surface, docs examples, workflow assertions and the Node smoke;
Bun 1.4.5 and Deno 2.9.9 running only `scripts/runtime-smoke.mjs` against the built CLI; a
`changelog:` job requiring a `CHANGELOG.md` entry when `docs/surface.md` changes; `contents: read`,
no `secrets.`). `scripts/runtime-smoke.mjs` is plain JS (`node:` built-ins only), content verbatim
from the blueprint. `scripts/check-workflows.ts` is plain-Node TypeScript with no YAML parser: a
`WorkflowAssertion[]` over trimmed lines, one stderr line per failure, including the assertion that
the `- run: npm run build` line comes before the `- run: npm run verify` line. `--self-test` appends
`- run: bun run verify` to the `ci.yml` text in memory and expects the same runner to return exit code 1. `VERSIONING.md` has six
sections in order (What is public, Semantic versioning, Deprecation, Runtime floor `>=22.12.0`,
Release notes rule, How a release happens). `CHANGELOG.md` has `## Unreleased` / `### Added` with the
initial-release bullet. fallow's bundle-path exclusion is the emitted `.fallowrc.json`
(`"ignorePatterns": ["blueprints/**"]`, plus `ignoreExportsUsedInFile: true` so exports referenced
only inside their own file are not reported), and the standalone scripts are entry points because `package.json` registers each as a script. No
`package.json` edit is needed; the task does not pass until `npm run verify` exits 0.

**Files**
- `.github/workflows/ci.yml` — new
- `scripts/check-workflows.ts` — new
- `scripts/runtime-smoke.mjs` — new
- `VERSIONING.md` — new
- `CHANGELOG.md` — new

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** `node scripts/check-workflows.ts` runs **THE SYSTEM SHALL** exit 0 only if `ci.yml` runs `npm ci`, `npm run build`, `npm run verify`, `node dist/cli/index.js --version`, `node scripts/check-surface.ts`, `node scripts/check-docs-examples.ts` and `node scripts/check-workflows.ts` (every §20.1 line except the local-only skip/only grep), with `npm run build` before `npm run verify`, on ubuntu, macOS and Windows for Node 22, 24 and 26, and runs `scripts/runtime-smoke.mjs` under Bun 1.4.5 and Deno 2.9.9.
2. **WHEN** `node scripts/runtime-smoke.mjs` runs under Node after `npm run build` **THE SYSTEM SHALL** exit 0 after `--help` matches `docs/examples/01-help.txt`, `--version` prints the `package.json` version, an unknown flag exits 2, and `check --json` against its temp fixture exits 0 with one JSON document.
3. **WHEN** `ci.yml` contains a step running `npm run verify` or `fallow` under Bun or Deno **THE SYSTEM SHALL** make `scripts/check-workflows.ts` exit 1.
4. **WHEN** `npm run verify` runs locally under Node **THE SYSTEM SHALL** exit 0 including `npm run fallow`.
5. **WHEN** `npm run format:check` runs **THE SYSTEM SHALL** exit 0 with `ci.yml`, `VERSIONING.md` and `CHANGELOG.md` present.

**Verify** — every command, in order, run from the project root.

```bash
node scripts/check-workflows.ts
node scripts/check-workflows.ts --self-test
npm run build
node scripts/runtime-smoke.mjs
test -f VERSIONING.md
grep -q '^## Unreleased' CHANGELOG.md
npm run verify
node scripts/check-surface.ts
node scripts/check-docs-examples.ts
```

**Checkpoint**

```bash
git add -A && git commit -m "ci: step 17 ci matrix, runtime smoke and versioning policy"
git tag step-17-ci
```

Run both after the last `Verify` command exits 0. If the next task goes wrong,
`git reset --hard step-17-ci`.

### `E3-T6` — Package, prove the install, and automate release

**Depends on:** `E3-T5` · **Priority:** p1 — metadata for scope cuts, not a running order

Prove that at install and run time nothing resolves to the workspace copy: `npm pack` into one fresh
temp dir, install that tarball by path into a second fresh temp dir outside the repo that has its own
`package.json` (`npm init -y`), and run the installed binary. Never `npm link`, never `-g`, never
install by name. Write `.github/workflows/release.yml` verbatim from blueprint §9 step 18 (tags `v*`,
`id-token: write`, `contents: read`, Node 24, build/verify/surface/docs checks with build first, tag-matches-version
check, `npm publish --provenance --access public`; no `NPM_TOKEN`, no `secrets.`). Append the release
assertions to `scripts/check-workflows.ts`, leaving the `ci.yml` ones unchanged. Extend `README.md`
with prose sections only (Install, Sources, Restricted networks, JetBrains, Exit codes, Versioning) —
no new fenced blocks. Publishing happens only in the workflow, never from a laptop.

**Files**
- `.github/workflows/release.yml` — new
- `scripts/check-workflows.ts` — edit: append release assertions
- `README.md` — edit: prose sections only

**Acceptance**

Copied from this task's `acceptance` array in `tasks.json` — identical after the emphasis normalization defined in `agents/blueprint-writer.md` *Acceptance strings*. Each one is decidable by a
command below, on this machine, during the build.

1. **WHEN** the packed tarball is installed by path into a fresh `mktemp -d` directory with its own `package.json` and its `extensure --version` runs **THE SYSTEM SHALL** print exactly the `version` field of the repository's `package.json`.
2. **WHEN** the tarball is installed **THE SYSTEM SHALL** include `schema.json` and SHALL NOT include a `blueprints/` directory.
3. **WHEN** `npm publish --dry-run` runs in the repository **THE SYSTEM SHALL** exit 0.
4. **WHEN** `node scripts/check-workflows.ts` runs **THE SYSTEM SHALL** exit 0 only if `release.yml` triggers on tags `v*`, grants `id-token: write` and `contents: read`, runs `npm run build` before `npm run verify`, and publishes only with `npm publish --provenance --access public`, with no `NPM_TOKEN` or other secret.
5. **WHEN** `node scripts/check-readme-examples.ts` runs after the README is extended **THE SYSTEM SHALL** still exit 0.

**Verify** — every command, in order, run from the project root. Every line is self-contained: the
line that sets `$pack_dir`, `$install_dir` and `$installed_version` also reads them, joined with `&&`.

```bash
pack_dir=$(mktemp -d) && install_dir=$(mktemp -d) && npm pack --pack-destination "$pack_dir" && (cd "$install_dir" && npm init -y) && npm i --prefix "$install_dir" "$pack_dir"/*.tgz && installed_version=$(npm --prefix "$install_dir" exec --no -- extensure --version) && test -n "$installed_version" && grep -qF "\"version\": \"$installed_version\"," package.json && test -f "$install_dir/node_modules/@arukin/extensure/schema.json" && { status=0; test -e "$install_dir/node_modules/@arukin/extensure/blueprints" || status=$?; test "$status" -eq 1; } && rm -rf "$pack_dir" "$install_dir"
npm publish --dry-run
node scripts/check-workflows.ts
node scripts/check-readme-examples.ts
npm run verify
node scripts/check-docs-examples.ts
```

**Checkpoint**

```bash
git add -A && git commit -m "ci: step 18 packaging proof and release workflow"
git tag step-18-release
```

Run both after the last `Verify` command exits 0. The all-18-tags check lives in blueprint §20.1's
manual gates, which run after this tag exists.

---

## Epic acceptance

The epic is done when every task is `done` **and**:

1. **WHEN** `npm run verify`, `node scripts/check-docs-examples.ts`, `node scripts/check-workflows.ts` and `node scripts/check-surface.ts` run after `npm run build` **THE SYSTEM SHALL** exit 0 on each.
2. **WHEN** the built CLI receives an unknown flag **THE SYSTEM SHALL** exit exactly 2, and **WHEN** `check --json` names a missing config file **THE SYSTEM SHALL** exit exactly 3.

```bash
npm run build && npm run verify && node scripts/check-docs-examples.ts && node scripts/check-workflows.ts && node scripts/check-surface.ts
status=0; node dist/cli/index.js check --bogus || status=$?; test "$status" -eq 2
status=0; node dist/cli/index.js check --json --config does-not-exist.json || status=$?; test "$status" -eq 3
```

Run from the project root. Both criteria are decided by these commands. The Bun/Deno CI cells and
the npm trusted-publisher setup are not build gates — they are post-build manual gates in blueprint
§20.1.

## Pitfalls

- **A real RustRover breaking the local smoke.** `scripts/runtime-smoke.mjs` redirects every
  per-user and Windows root into its temp dir, but not the absolute system roots `/Applications`,
  `/opt` and `/snap`. On a macOS or Linux host with RustRover installed there, its local `check`
  sees the real IDE and exits 1. That is the host, not the script: run the gate in CI or on a host
  without it, and never edit the smoke to pass.
- **Writing to stdout on a usage error.** Even with `--json`, exit 2 writes stderr only; the
  contract test checks stdout is empty.
- **Zip-slip leftovers.** A rejected archive must leave no `oxc-plugin` folder and no
  `.extensure-staging-*` directory — clean up in `finally`.
- **Cross-volume rename.** Staging lives inside `pluginsDir` so the final move is a rename, not a
  copy.
- **Static `import` of `dist/` in a script.** `check-docs-examples.ts` uses a computed specifier so
  `npm run typecheck` never needs `dist/` to exist.
- **Adding a fenced block to the README.** `check-readme-examples.ts` expects exactly three
  invocation blocks.
- **Proving packaging from inside the repo.** An install root without its own `package.json`, or a
  `-g`/`link` install, lets dependencies resolve from the repo and hides a broken `files` list.
- **fallow flagging standalone scripts as unused files.** Every `scripts/*` file is registered as a
  `package.json` script (`check:readme`, `check:surface`, `check:docs`, `check:workflows`,
  `smoke:runtime`), which makes it a fallow entry point. `.fallowrc.json` excludes `blueprints/**`
  with a literal `ignorePatterns` entry, so the bundle's second `package.json` is never analysed.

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
