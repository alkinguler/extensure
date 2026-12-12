# extensure

Check that every developer and every coding agent on a team has the editor extensions the team
agreed on, and install what is missing: from the marketplace when online, from a custom registry or
mirror on restricted networks, or from a local folder when fully offline.

Supports the VS Code family (VS Code, VS Code Insiders, Cursor, VSCodium, Windsurf) and JetBrains
IDEs (including Toolbox installs and Android Studio).

## Run it

```sh
npx @arukin/extensure check
```

The same package runs with `bunx @arukin/extensure` and `deno run -A npm:@arukin/extensure`.

## Usage

The three examples below are the documented contract. Each output block is byte-identical to a file
in `docs/examples/`, and `node scripts/check-readme-examples.ts` fails if they drift.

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
