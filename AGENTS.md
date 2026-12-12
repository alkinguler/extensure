# extensure — agent instructions

CLI and importable library (`@arukin/extensure`, binary `extensure`) that checks a team's agreed VS Code-family and JetBrains extensions are installed, and installs what is missing.

## Commands

Run from the project root (the directory holding `package.json`). The toolchain is Bun; Node is a smoke-tested secondary runtime.

| Task | Command |
|---|---|
| Install | `bun install` (CI: `bun install --frozen-lockfile`) |
| Build | `bun run build` |
| Run the built CLI | `bun dist/cli/index.js --help` (Node: `node dist/cli/index.js --help`) |
| Typecheck | `bun run typecheck` |
| Lint / format check | `bun run lint` · `bun run format:check` |
| Unit tests | `bun run test` · one file: `bun test test/config.test.ts` |
| Dead code / dupes | `bun run fallow` |
| Full gate | `bun run build && bun run verify` |

## Non-negotiable

1. `--json` prints exactly one JSON document on stdout; diagnostics go to stderr; never prompt.
2. Exit codes: 0 success, 1 expected failure, 2 usage, 3 config, 4 environment. Tests assert the specific code.
3. `src/index.ts` exports exactly the names in `docs/surface.md`; `bun scripts/check-surface.ts` must pass.
4. The built CLI lives at `dist/cli/index.js`; `package.json` `bin` and `tsconfig.build.json` agree.
5. Relative imports use `.ts` extensions; no barrel files except `src/index.ts`; meaningful names only.
6. Never commit secrets, `dist/`, `coverage/` or `*.tgz`; never publish from a laptop.
7. Never mark a task done with a failing gate command.

Full architecture, boundaries, conventions and exit-code details: see `CLAUDE.md` in this directory.
