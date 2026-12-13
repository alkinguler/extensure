---
description: TypeScript conventions for source, tests and scripts
paths:
  - "src/**/*.ts"
  - "test/**/*.ts"
  - "scripts/**/*.ts"
---

# TypeScript conventions

- Relative imports carry the `.ts` extension: `import { loadConfig } from "../config/load.ts";`. No path aliases, no extensionless or `.js` relative specifiers.
- Type-only imports use `import type` (`verbatimModuleSyntax` is on).
- No `enum`, `namespace`, or constructor parameter properties (`erasableSyntaxOnly`); use `as const` objects and string-literal unions.
- `type` only, never `interface`: internal shapes and the public types re-exported from `src/index.ts` alike.
- Meaningful names everywhere, loop variables and callbacks included: `for (const rule of rules)`, `entries.map((entry) => …)`. Never `i`, `e`, `x`, `cb`, `tmp`.
- Private helpers stay in the file that uses them and are not exported. Split files by purpose; `src/utils/` holds only generic, domain-free code (`exec.ts`, `zip.ts`, `platform.ts`, `runtime-context.ts`, `url.ts`, `guards.ts`, `http.ts`, `temp-file.ts`); small fs helpers stay private in the file that uses them.
- Types live next to the code that uses them. Only a type that another layer or the public API uses moves to its layer's `types.ts` (`src/core/types.ts`, `src/editors/types.ts`, `src/sources/types.ts`); no `types/` folders or `*.types.ts` files.
- No barrel files except `src/index.ts`.
- Runtime code imports only `node:`-prefixed built-ins, global `fetch`, and `zod`.
- Throw only `UsageError`, `ConfigError` or `EnvironmentError` (from `src/config/errors.ts`) for user-facing failures; each carries a stable `code` string.
- Tests live in `test/**/*.test.ts`; fixtures in `test/fixtures/`; helpers in `test/helpers/`. Zips are built at test time with `test/helpers/zip-writer.ts` — never commit binary fixtures.
- Tests inject a fake `RuntimeContext`; they never read `process.env`, the real home directory, or spawn a real editor.
- Scripts in `scripts/` run under Bun (`bun scripts/<name>.ts`) and must also run under plain Node (`node scripts/<name>.ts`): no Bun-only APIs, no decorators, no non-erasable syntax, and import project code from `../src/**/*.ts`, `../dist/**/*.js`, or the package's own name `@arukin/extensure` (resolved through `package.json` `exports`; `scripts/check-surface.ts` must use this form so the `exports` map is exercised, not bypassed).
