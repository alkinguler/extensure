---
description: CLI output, exit-code and argument conventions
paths:
  - "src/cli/**"
---

# CLI output contract

- Data goes to stdout; diagnostics, warnings and usage text for errors go to stderr.
- `--json` prints exactly one JSON document on stdout followed by a single newline, and nothing else on stdout — no banners, no progress lines.
- Human output is rendered only by `src/cli/output.ts`. Color (green ok, yellow outdated, red missing) is off when `NO_COLOR` is set to a non-empty value or stdout is not a TTY.
- `check` and `install` print the config path they used (human) and include `configPath` (JSON).
- JetBrains installs with `restartRequired: true` are success: human text `installed, restart required`, exit 0.
- Never prompt, never read stdin, never wait for a keypress.
- Parse arguments only with `node:util` `parseArgs` in `src/cli/main.ts`, `strict: true`. Unknown command or flag → `UsageError` → usage on stderr, exit exactly 2.
- Map errors to exit codes in one place (`src/cli/main.ts`): `UsageError` 2, `ConfigError` 3, `EnvironmentError` 4, expected failures 1, success 0. Any other thrown error: message on stderr, exit 1.
- `--help` text and every documented output are mirrored in `docs/examples/*.txt`; change a golden and its README block together, then run `node scripts/check-readme-examples.ts`.
- New commands or flags get a row in `docs/surface.md` (Commands section) in the same change.
- `src/cli/index.ts` keeps `#!/usr/bin/env node` as its first line and contains nothing but the call into `main.ts`.
