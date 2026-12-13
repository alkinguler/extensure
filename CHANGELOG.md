# Changelog

Entries follow Conventional Commit types, grouped as **Breaking**, **Added**, **Changed** and **Fixed**. [`VERSIONING.md`](VERSIONING.md) defines what counts as public.

## Unreleased

### Added

- Initial release: check, install, init and editors commands; library API per docs/surface.md.

### Changed

- Bun is the primary runtime (`engines.bun` `>=1.3.13`); Node `>=22.12.0` stays supported and smoke-tested. The toolchain moved from npm and Vitest to Bun (`bun install`, `bun test`); releases still publish to npm with provenance.
- `init` writes each extension's lowest installed version as its `minVersion`, and leaves it out when any installed copy has a version that cannot be parsed, so the generated config passes `check` on the machine that wrote it.
- `RuntimeContext.fetch` is typed as any function callable like the global `fetch`, so Bun's, Node's and Deno's fetch all fit.
- The public types `CheckOptions`, `CheckReport`, `RuleResult`, `InstallOptions`, `InstallReport`, `EditorInstallation` and `RuntimeContext` are object type aliases instead of interfaces, so they can no longer be extended through declaration merging.
- `docs/surface.md` names the new defining modules of the public types: `src/core/types.ts` for `CheckOptions`, `CheckReport`, `RuleResult`, `InstallOptions` and `InstallReport`, and `src/utils/runtime-context.ts` for `RuntimeContext`. The exported names and their shapes are unchanged.
