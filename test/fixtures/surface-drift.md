# Surface drift fixture

Step 3's gate runs `node scripts/check-surface.ts --surface test/fixtures/surface-drift.md` and
asserts exit code 1 (drift), not 2 (setup error).

## Value exports

| Name    | Module              | Signature                                          |
| ------- | ------------------- | -------------------------------------------------- |
| `check` | `src/core/check.ts` | `(options?: CheckOptions) => Promise<CheckReport>` |

## Type exports

| Name          | Module              | Kind      |
| ------------- | ------------------- | --------- |
| `CheckReport` | `src/core/check.ts` | interface |

## Commands

| Command      | Flags                                                 |
| ------------ | ----------------------------------------------------- |
| `check`      | `--config <path>`, `--json`, `--offline`              |
| `install`    | `--config <path>`, `--json`, `--offline`, `--dry-run` |
| `init`       | `--editors <list>`, `--force`                         |
| `frobnicate` | `--json`                                              |
