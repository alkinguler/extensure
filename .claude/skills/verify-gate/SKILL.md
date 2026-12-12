---
name: verify-gate
description: Run the full Bun gate (`bun run build && bun run verify` plus the scripted checks) before marking a change done. Use when about to say "done", "finished", "ready to commit", or before a commit.
---

# Verify gate

## When to use

- Before marking any change, task or epic done.
- Before every commit (`git add -A && git commit -m "<type>: <subject>"`).
- After resolving a merge or rebase.

## Steps

1. From the project root (the directory holding `package.json`), run `bun run format`.
2. Run every command in the Verify block below, top to bottom. Do not drop or reorder commands.
3. If a command fails, fix the code — never loosen a config, delete a test, or skip a hook.
4. Commit with a Conventional Commits message (lowercase subject); the pre-commit hook runs lint-staged and commit-msg runs commitlint.

The 18 build steps in `blueprints/extensure/blueprint.md` §9 are complete. Their Verify blocks predate the Bun migration and use `npm`/`node`; they are the historical record, not the current gate.

## Verify

```bash
bun run build                              # expect: exit 0
bun run verify                             # expect: exit 0 (format:check, lint, typecheck, test, fallow)
bun dist/cli/index.js --version            # expect: exit 0
bun scripts/check-surface.ts               # expect: exit 0
bun scripts/check-docs-examples.ts         # expect: exit 0
bun scripts/check-readme-examples.ts       # expect: exit 0
bun scripts/check-workflows.ts             # expect: exit 0
bun scripts/runtime-smoke.mjs              # expect: exit 0
node scripts/runtime-smoke.mjs             # expect: exit 0 — Node stays supported
```

## Do not

- Do not use `git commit --no-verify`.
- Do not treat "exits non-zero" as a pass; assert the specific exit code.
- Do not run gates from inside `blueprints/`.
