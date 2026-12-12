# Public surface — @arukin/extensure

Declared at step 3, frozen at step 9. `scripts/check-surface.ts` enforces this file. From step 3 it
checks the Commands rows against the built CLI's `--help`. From step 9 it also checks the Value
exports rows against the runtime exports of `dist/index.js` and the Type exports rows against the
`export type` declarations in `dist/index.d.ts`. `src/index.ts` is the only barrel and re-exports
every row. The Module column names the file that defines the export. After step 9, this file changes
only through the policy in `VERSIONING.md`.

## Value exports

| Name               | Module                 | Signature                                                                                                                                                                |
| ------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `check`            | `src/core/check.ts`    | `(options?: CheckOptions) => Promise<CheckReport>`                                                                                                                       |
| `install`          | `src/core/install.ts`  | `(options?: InstallOptions) => Promise<InstallReport>`                                                                                                                   |
| `detectEditors`    | `src/core/check.ts`    | `(options?: { context?: Partial<RuntimeContext> }) => Promise<EditorInstallation[]>`                                                                                     |
| `loadConfig`       | `src/config/load.ts`   | `(options?: { configPath?: string; context?: { cwd?: string; env?: Record<string, string \| undefined> } }) => Promise<{ config: ExtensureConfig; configPath: string }>` |
| `defineConfig`     | `src/config/schema.ts` | `(config: ExtensureConfig) => ExtensureConfig`                                                                                                                           |
| `configSchema`     | `src/config/schema.ts` | the zod schema of `extensure.config.json`                                                                                                                                |
| `ConfigError`      | `src/config/errors.ts` | `class extends Error`; `code`: `config_not_found` \| `config_invalid_json` \| `config_schema`                                                                            |
| `UsageError`       | `src/config/errors.ts` | `class extends Error`; `code`: `usage_error`                                                                                                                             |
| `EnvironmentError` | `src/config/errors.ts` | `class extends Error`; `code`: `no_editors`                                                                                                                              |

## Type exports

| Name                 | Module                  | Kind                                                  |
| -------------------- | ----------------------- | ----------------------------------------------------- |
| `ExtensureConfig`    | `src/config/schema.ts`  | type alias of `z.infer<typeof configSchema>`          |
| `SourceKind`         | `src/config/schema.ts`  | union alias `"marketplace" \| "registry" \| "folder"` |
| `CheckOptions`       | `src/core/check.ts`     | interface                                             |
| `CheckReport`        | `src/core/check.ts`     | interface                                             |
| `RuleResult`         | `src/core/check.ts`     | interface                                             |
| `InstallOptions`     | `src/core/install.ts`   | interface                                             |
| `InstallReport`      | `src/core/install.ts`   | interface                                             |
| `EditorInstallation` | `src/editors/types.ts`  | interface                                             |
| `RuntimeContext`     | `src/utils/platform.ts` | interface                                             |

## Commands

| Command   | Flags                                                 |
| --------- | ----------------------------------------------------- |
| `check`   | `--config <path>`, `--json`, `--offline`              |
| `install` | `--config <path>`, `--json`, `--offline`, `--dry-run` |
| `init`    | `--editors <list>`, `--force`                         |
| `editors` | `--json`                                              |
