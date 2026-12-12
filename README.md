# extensure

Check that every developer and every coding agent on a team has the editor extensions the team
agreed on, and install what is missing: from the marketplace when online, from a custom registry or
mirror on restricted networks, or from a local folder when fully offline.

Supports the VS Code family (VS Code, VS Code Insiders, Cursor, VSCodium, Windsurf) and JetBrains
IDEs (including Toolbox installs and Android Studio).

## Run it

```sh
bunx --bun @arukin/extensure check
```

The same package runs on Node with `npx @arukin/extensure` and on Deno with
`deno run -A npm:@arukin/extensure`.

## Usage

The three examples below are the documented contract. Each output block is byte-identical to a file
in `docs/examples/`, and `bun scripts/check-readme-examples.ts` fails if they drift.

<!-- example: docs/examples/01-help.txt -->

Show every command and option (stdout, exit code 0):

```sh
extensure --help
```

```text
extensure - check and install the editor extensions your team agreed on

Usage:
  extensure <command> [options]

Commands:
  check      Report missing or outdated extensions
  install    Install missing or outdated extensions
  init       Write extensure.config.json from the installed extensions
  editors    List detected editor installations

Options for check:
  --config <path>    Use this config file instead of searching for one
  --json             Print one JSON document on stdout
  --offline          Never use the marketplace or registry sources

Options for install:
  --config <path>    Use this config file instead of searching for one
  --json             Print one JSON document on stdout
  --offline          Never use the marketplace or registry sources
  --dry-run          Report what would be installed and change nothing

Options for init:
  --editors <list>   Comma-separated families: vscode,jetbrains
  --force            Overwrite an existing extensure.config.json

Options for editors:
  --json             Print one JSON document on stdout

Global options:
  -h, --help         Show this help
  -v, --version      Print the version

Config lookup: --config <path>, then EXTENSURE_CONFIG, then the nearest
extensure.config.json found searching upward from the current directory.

Exit codes: 0 success, 1 missing, outdated or failed, 2 usage error,
3 config error, 4 no supported editor installation found.
```

<!-- example: docs/examples/02-check-json.txt -->

Check this machine against the team's `extensure.config.json`. One extension is outdated, one is
missing and one is excluded by `only`, so the command exits 1:

```sh
extensure check --json
```

```text
{
  "configPath": "extensure.config.json",
  "installations": [
    {
      "family": "vscode",
      "kind": "vscode",
      "name": "Visual Studio Code",
      "version": "1.99.0",
      "cliPath": "/usr/bin/code"
    }
  ],
  "results": [
    {
      "ruleId": "oxc.oxc-vscode",
      "installation": {
        "family": "vscode",
        "kind": "vscode",
        "name": "Visual Studio Code",
        "version": "1.99.0",
        "cliPath": "/usr/bin/code"
      },
      "status": "outdated",
      "installedVersion": "0.9.0",
      "reason": "below-min-version"
    },
    {
      "ruleId": "esbenp.prettier-vscode",
      "installation": {
        "family": "vscode",
        "kind": "vscode",
        "name": "Visual Studio Code",
        "version": "1.99.0",
        "cliPath": "/usr/bin/code"
      },
      "status": "missing",
      "reason": "not-installed"
    },
    {
      "ruleId": "dbaeumer.vscode-eslint",
      "installation": {
        "family": "vscode",
        "kind": "vscode",
        "name": "Visual Studio Code",
        "version": "1.99.0",
        "cliPath": "/usr/bin/code"
      },
      "status": "skipped",
      "reason": "excluded-by-only"
    }
  ],
  "ok": false
}
```

<!-- example: docs/examples/03-unknown-flag.txt -->

An unknown option prints a usage error on stderr, prints nothing on stdout, and exits 2:

```sh
extensure --bogus
```

```text
extensure: unknown option '--bogus'
Run 'extensure --help' for usage.
```

## Install

Run it without installing: `bunx --bun @arukin/extensure`, `npx @arukin/extensure` or
`deno run -A npm:@arukin/extensure`. Bun is the primary runtime (`>=1.3.13`) and runs the full test
suite in CI; Node (`>=22.12.0`) and Deno are smoke-tested in CI. To pin it for a team, add
`@arukin/extensure` as a dev dependency (`bun add -d @arukin/extensure`) and call
`extensure check` from a script or a CI job. The same package is an importable library; its exports
are listed in `docs/surface.md`.

## Sources

`install` tries the sources listed in the config's `sources` array, in order, and stops at the first
one that installs the extension. The default order is `marketplace`, then `registry`, then `folder`.
`--offline` skips `marketplace` and `registry` and tries only `folder`. `--dry-run` reports which
source each missing or outdated extension would come from and downloads, spawns and installs nothing.

For the VS Code family, a marketplace install is delegated to the editor's own CLI
(`<cli> --install-extension <id> --force`): the editor downloads the extension, and extensure never
downloads from the Microsoft Marketplace itself. For JetBrains IDEs, the marketplace source downloads
from the public JetBrains plugin repository for the IDE's exact build.

## Restricted networks

On a network that cannot reach the public marketplaces, point `registry` at an internal mirror.
`registry.vscode` is the base URL of an Open VSX–compatible API; `registry.jetbrains` is the full URL
of a custom plugin repository's `updatePlugins.xml`. Plain `http:` registry URLs are accepted as the
team's explicit choice for internal mirrors. Requests are anonymous, and diagnostics never print a
URL's credentials or query string. With no network at all, set `folder` to a directory of `.vsix`,
`.zip` and `.jar` files, relative to the config file.

## JetBrains

extensure finds JetBrains IDEs in their standard install locations, including Toolbox installs and
Android Studio. Set `EXTENSURE_JETBRAINS_HOMES` (path-delimiter separated) to add IDE roots it would
not find on its own. A plugin install takes effect after the IDE restarts; it is reported as
`installed, restart required` and still exits 0.

## Exit codes

- `0` — success: every rule is satisfied, every install succeeded (a JetBrains restart still counts),
  or a dry run finished.
- `1` — an expected failure: an extension is missing or outdated, an install failed, or `init`
  refused to overwrite an existing config.
- `2` — a usage error: an unknown command or option, or a bad option value.
- `3` — a config error: the config was not found, is not valid JSON, or breaks the schema (the
  message names the JSON path).
- `4` — no supported editor installation was detected.

## Versioning

What counts as public, how versions are bumped and how deprecations work are defined in
[`VERSIONING.md`](VERSIONING.md). Changes are recorded in [`CHANGELOG.md`](CHANGELOG.md).
