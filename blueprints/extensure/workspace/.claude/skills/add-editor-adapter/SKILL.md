---
name: add-editor-adapter
description: Add support for a new editor family (for example Zed, Neovim, Visual Studio) to extensure by implementing the EditorAdapter interface and registering it. Use when asked to "support another editor", "add an editor family", or "add a new adapter".
---

# Add an editor adapter

## When to use

- A new editor family must be detected, listed and installed into by `extensure check`/`install`.
- An existing family (VS Code family, JetBrains) only needs a new variant: do NOT use this skill — add the variant to `src/editors/vscode/variants.ts` or the product-code map in `src/editors/jetbrains/detect.ts` instead.

## Steps

1. Read `src/editors/types.ts` (`EditorAdapter`, `EditorInstallation`, `InstalledExtension`, `InstallOutcome`) and one existing adapter end to end (`src/editors/vscode/adapter.ts`).
2. Create `src/editors/<family>/detect.ts` (returns `EditorInstallation[]` from `RuntimeContext` roots and PATH only), `src/editors/<family>/adapter.ts` (implements `detect`, `listInstalled`, `install`). Private helpers stay in those files.
3. Spawn processes only through `context.runCommand`; read files only under paths derived from `context.homeDir`, `context.env` and `context.platform`. Never touch `process.env` or `node:child_process` directly.
4. Register the adapter in `src/editors/registry.ts`. Add the family key to the `editors` object and its variant kinds to the `only` enum in `src/config/schema.ts`.
5. Generate fixture trees into a per-test temp dir (`mkdtemp`) — never commit them — and write `test/<family>.test.ts` using a fake runner and a fake `RuntimeContext` per OS (`win32`, `darwin`, `linux`).
6. If a public type changes, update `docs/surface.md` in the same change.

## Verify

```bash
npm run test -- test/<family>.test.ts   # expect: exit 0, 0 failed
npm run build                            # expect: exit 0 — verify's scripted checks read dist/
npm run verify                           # expect: exit 0
node scripts/check-surface.ts            # expect: exit 0
```

## Do not

- Do not add a runtime dependency — `node:` built-ins, global `fetch` and `zod` only.
- Do not use `shell: true` or spawn a `.cmd` directly; `runCommand` handles Windows.
- Do not download from the Microsoft Marketplace; delegate marketplace installs to the editor's own CLI.
- Do not export the adapter from `src/index.ts` unless `docs/surface.md` lists it.
