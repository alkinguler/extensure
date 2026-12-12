# Versioning

## What is public

Everything a caller can depend on is public:

- every row of [`docs/surface.md`](docs/surface.md): the value exports, the type exports and the commands;
- every CLI flag;
- the exit codes (0–4) and the error `code` strings (`usage_error`, `config_not_found`, `config_invalid_json`, `config_schema`, `no_editors`);
- the key names and key order of the `--json` documents;
- the `extensure.config.json` schema (`schema.json`).

Anything else — internal modules, human-readable output wording, diagnostics on stderr — may change in any release.

## Semantic versioning

- **Patch:** fixes with no public change.
- **Minor:** additive changes — a new optional config key, a new command or flag, a new JSON key appended last, a new export.
- **Major:** removing or re-meaning anything public, changing an exit code, tightening the schema.

While the version is `0.x`, a breaking change bumps the minor version and is listed under **Breaking** in `CHANGELOG.md`.

## Deprecation

A deprecated flag, config key or export keeps working for at least one minor release. While deprecated it prints `extensure: warning: <thing> is deprecated; use <replacement>` on stderr (never stdout), and it is removed only in the next major release.

## Runtime floor

The floor is `engines.node` in `package.json` (`>=22.12.0`). Node 22 reaches end of life on 2027-04-30; the floor is raised only in a major release. Bun and Deno support is "smoke-tested in CI" (`scripts/runtime-smoke.mjs`), not a separate floor.

## Release notes rule

Any change to `docs/surface.md` requires an entry under `## Unreleased` in `CHANGELOG.md`. The `changelog` job in `.github/workflows/ci.yml` enforces this on pull requests.

## How a release happens

Pushing a `v<version>` tag runs `.github/workflows/release.yml`, which builds, verifies and publishes the package. Never publish from a laptop.
