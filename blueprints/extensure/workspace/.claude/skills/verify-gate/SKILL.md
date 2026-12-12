---
name: verify-gate
description: Run the current step's Verify block from blueprint.md §9, verbatim, before marking a task or step done (from step 17 on that block includes the full `npm run verify` gate). Use when about to say "done", "finished", "ready to commit", or before a Checkpoint commit.
---

# Verify gate

## When to use

- Before marking any task, step or epic done.
- Before every Checkpoint commit (`git add -A && git commit -m "<type>: <subject>"`).
- After resolving a merge or rebase.

## Steps

1. From the project root (the directory holding `package.json`), run `npm run format`.
2. Run the current step's Verify block from `blueprints/extensure/blueprint.md` §9, verbatim, top to bottom (the same commands as that task's `verify` array in `tasks.json`). Do not add, drop or reorder commands: the build, built-CLI and drift-check commands a step needs are already in its block.
3. `npm run verify` is part of the gate only from step 17 on, where the step's Verify block names it; steps 1–16 run its components individually.
4. If a command fails, fix the code — never loosen a config, delete a test, or skip a hook.
5. Commit with a Conventional Commits message (lowercase subject); the pre-commit hook runs lint-staged and commit-msg runs commitlint.

## Verify

```bash
# The commands are the current step's Verify block in blueprints/extensure/blueprint.md §9, run verbatim.
# Every line in that block exits 0 when the step is correct; the block passing is the gate.
```

## Do not

- Do not use `git commit --no-verify` for a Checkpoint (only §10 Bootstrap's first commit uses it).
- Do not treat "exits non-zero" as a pass; assert the specific exit code.
- Do not run gates from inside `blueprints/`.
