# extensure

CLI and importable library (`@arukin/extensure`, binary `extensure`) that checks every developer and coding agent on a team has the agreed VS Code-family and JetBrains extensions, and installs what is missing from the marketplace, a custom registry/mirror, or a local folder.

## Commands

Run every command from the project root (the directory holding `package.json`).

| Task | Command |
|---|---|
| Install | `bun install` (CI: `bun install --frozen-lockfile`) |
| Build | `bun run build` — `tsc -p tsconfig.build.json` then `bun scripts/generate-schema.ts` |
| Run the built CLI | `bun dist/cli/index.js --help` (Node: `node dist/cli/index.js --help`) |
| Typecheck | `bun run typecheck` |
| Lint | `bun run lint` (`oxlint --deny-warnings` — a warning fails) |
| Format / check | `bun run format` · `bun run format:check` |
| Unit tests | `bun run test` (`bun test`, root `test/` from `bunfig.toml`) · one file: `bun test test/config.test.ts` |
| Coverage | `bun run test:coverage` (text summary; `bun test --coverage --coverage-reporter=lcov` writes `coverage/lcov.info`) |
| Dead code / dupes | `bun run fallow` · health: `bun run fallow:health` |
| Full gate | `bun run build && bun run verify` |
| Scripted checks | `bun run check:readme` · `check:surface` · `check:docs` · `check:workflows` · `smoke:runtime` (each runs `bun scripts/<name>`; every script also runs under `node`) |
| Pack | `npm pack --pack-destination <dir>` (runs `prepack` → `bun run build`, so Bun must be on PATH) |

**Gate:** a change is done only when the `verify-gate` skill's Verify block passes: `bun run build`, `bun run verify` (format:check → lint → typecheck → test → fallow), the scripted checks, and `node scripts/runtime-smoke.mjs` so Node keeps working.

Bun is the primary runtime and the toolchain: CI pins Bun `1.4.5`; the published floors are `engines.bun` and `engines.node` in `package.json`. `.nvmrc` (`24`) is the Node for local runs of `node scripts/runtime-smoke.mjs` and for the release job (`node-version-file: .nvmrc`); the CI smoke matrix covers Node 22, 24 and 26. Dependency versions live in `bun.lock` — read it, never guess one. `npm` is used only to publish, from `.github/workflows/release.yml`.

Commits are checked by commitlint (Conventional Commits): `feat: …`, `fix: …`, `chore: …`, `docs: …`, `test: …`, `ci: …`, lowercase subject, header ≤ 100 chars. The pre-commit hook runs lint-staged (`oxlint --fix`, `oxfmt --no-error-on-unmatched-pattern`).

## Stack

TypeScript 6 (ESM, `nodenext`) · Node `node:` built-ins + global `fetch` only · `zod` (the only runtime dependency) · `bun test` (`bun:test`, Vitest-compatible API) · oxlint + oxfmt · husky + lint-staged + commitlint · fallow · Bun (package manager, test runner, script runner). Runs on Bun (primary), Node and Deno.

## Architecture

**Request path.** `extensure check --json` → `src/cli/index.ts` (shebang entry) → `src/cli/main.ts` (`node:util` `parseArgs`, dispatch) → `src/cli/commands/check.ts` → `src/config/load.ts` (precedence: `--config` → `EXTENSURE_CONFIG` → search upward for `extensure.config.json`) → `src/core/check.ts` → `src/editors/registry.ts` → each adapter (`src/editors/vscode/adapter.ts`, `src/editors/jetbrains/adapter.ts`) → `src/core/version.ts` → `CheckReport` → `src/cli/output.ts` renders JSON or human text → exit code.

`install` follows the same path into `src/core/install.ts`, which tries `sources` in config order through `src/sources/{marketplace,registry,folder}.ts`, then calls the adapter's `install()`.

**Boundaries.**

| Layer | May import from | Must never |
|---|---|---|
| `src/cli/**` | `core`, `config`, `editors/registry.ts`, `utils` | Contain domain logic; read `process.env` outside `main.ts` (build the `RuntimeContext` there) |
| `src/core/**` | `config`, `editors`, `sources`, `utils` | Write to stdout/stderr; call `process.exit` |
| `src/editors/**` | `editors/types.ts`, `sources/types.ts`, `utils`, `config/schema.ts` (types only) | Import `core` or `cli`; spawn processes except through the injected `runCommand` |
| `src/sources/**` | `sources/types.ts`, `utils`, `config/schema.ts` (types), `editors/types.ts` (types), `editors/jetbrains/plugins.ts` (the `plugin.xml` reader) | Import `editors` adapters, `core` or `cli` |
| `src/config/**` | `zod`, `utils` | Import `core`, `editors`, `cli` |
| `src/utils/**` | `node:` built-ins only | Contain anything editor- or extension-specific |
| `src/index.ts` | anything above | Export a name not listed in `docs/surface.md` |

**Where things live.**

| Concern | Single source of truth |
|---|---|
| Config shape + types | `src/config/schema.ts` (zod) → `z.infer` types and `schema.json` via `scripts/generate-schema.ts` |
| Typed errors + codes | `src/config/errors.ts` — `UsageError`, `ConfigError`, `EnvironmentError` |
| Process spawning | `src/utils/exec.ts` `runCommand()` — the only place `node:child_process` is used |
| Zip / jar reading | `src/utils/zip.ts` |
| Editor adapter contract | `src/editors/types.ts` (`EditorAdapter`) + `src/editors/registry.ts` |
| Check / install result and option types | `src/core/types.ts` (`CheckReport`, `RuleResult`, `InstallReport`, …) — a layer's `types.ts` holds only types other layers or the public API use; every other type stays in the file that uses it |
| Public library surface | `src/index.ts` (only barrel) ↔ `docs/surface.md`, checked by `scripts/check-surface.ts` |
| Documented CLI output | `docs/examples/*.txt` goldens ↔ README blocks, checked by `scripts/check-readme-examples.ts` |
| Environment access | `RuntimeContext` `{ cwd, env, platform, homeDir, runCommand, fetch, jetbrainsSearchRoots? }` defined with `createRuntimeContext()` in `src/utils/runtime-context.ts`, built in `src/cli/main.ts`; library callers inject their own |

## Exit codes

| Code | Meaning | Error code strings |
|---|---|---|
| 0 | Success — check all ok; install all ok/installed (JetBrains restart-required counts); dry-run | — |
| 1 | Expected failure — missing/outdated found; ≥1 install failed; `init` refused to overwrite | — |
| 2 | Usage error — unknown command/flag, bad value | `usage_error` |
| 3 | Config error — not found, invalid JSON, schema violation (message names the JSON path) | `config_not_found`, `config_invalid_json`, `config_schema` |
| 4 | Environment error — no supported editor installation detected | `no_editors` |

## Code rules

1. **Meaningful names only.** No single-letter or cryptic identifiers, loop indices included (`for (const extension of extensions)`, `extensionIndex`, never `i`, `e`, `x`).
2. **Relative imports use the `.ts` extension** (`import { runCommand } from "../utils/exec.ts";`). `tsc` rewrites them to `.js` on build; Node runs `scripts/*.ts` directly by type stripping. No path aliases.
3. **No barrel files** except `src/index.ts`. Import from the source module.
4. **`type` only, never `interface`** — internal shapes and the public API types exported from `src/index.ts` alike.
5. **Private helpers stay in the file that uses them.** Split files by purpose; only generic, domain-free code goes in `src/utils/`.
6. **Erasable syntax only** — no `enum`, `namespace`, or constructor parameter properties (`erasableSyntaxOnly` is on).
7. **Only `node:` built-ins and global `fetch` at runtime**, plus `zod`. No new runtime dependency.
8. **Every side effect goes through `RuntimeContext`** — filesystem roots, env, platform, home dir, spawning, network — so tests inject fakes.
9. **Never `shell: true`.** Windows `.cmd`/`.bat` targets go through `runCommand`, which spawns `cmd.exe /d /s /c` with `windowsVerbatimArguments`.
10. **Never download from the Microsoft Marketplace.** Marketplace installs for the VS Code family are delegated to `<cli> --install-extension <id> --force`.

## Environment

| Variable | Required | Used by | Source |
|---|---|---|---|
| `EXTENSURE_CONFIG` | no | `src/config/load.ts` | path to a config file; set by the user or CI |
| `EXTENSURE_JETBRAINS_HOMES` | no | `src/editors/jetbrains/detect.ts` | extra IDE roots, path-delimiter separated |
| `NO_COLOR` | no | `src/cli/output.ts` | any non-empty value disables ANSI color |

No `.env` file exists or is read. Tests never read `process.env`; they pass `env` in a `RuntimeContext`.

## Rules

Deferred conventions — read the matching file before editing that area:

| File | Applies to |
|---|---|
| `.claude/rules/typescript.md` | `src/**/*.ts`, `test/**/*.ts`, `scripts/**/*.ts` |
| `.claude/rules/cli-output.md` | `src/cli/**` |

Skills: `.claude/skills/add-editor-adapter/SKILL.md` (adding an editor family), `.claude/skills/verify-gate/SKILL.md` (running the Verify block before marking work done).

## Non-negotiable

1. `--json` prints exactly one JSON document on stdout; every diagnostic goes to stderr. Never prompt for input.
2. Exit codes follow the table above exactly; tests assert the specific code, never just "non-zero".
3. `src/index.ts` exports exactly the names in `docs/surface.md`; `bun scripts/check-surface.ts` must pass after any change to it.
4. The built CLI lives at `dist/cli/index.js` — the `bin` in `package.json`, `tsconfig.build.json` (`rootDir` `src`, `outDir` `dist`) and every command agree on that path.
5. Never edit `package.json`, `tsconfig*.json`, `bunfig.toml`, `.oxlintrc.json`, `.oxfmtrc.json`, `.fallowrc.json` or the husky hooks unless the current task says so. Never edit `schema.json` by hand — `bun run build` writes it.
6. Never commit secrets, `dist/`, `coverage/` or `*.tgz`. Never publish from a laptop — releases go through `.github/workflows/release.yml`.
7. Never mark a task done with a failing gate command.
