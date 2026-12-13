import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import { ConfigError, EnvironmentError, UsageError } from "../config/errors.ts";
import type { EditorFamily } from "../editors/types.ts";
import { hasStringFields } from "../utils/guards.ts";
import { createRuntimeContext } from "../utils/runtime-context.ts";
import type { RuntimeContext } from "../utils/runtime-context.ts";
import { runCheckCommand } from "./commands/check.ts";
import { runEditorsCommand } from "./commands/editors.ts";
import { runInitCommand } from "./commands/init.ts";
import { runInstallCommand } from "./commands/install.ts";
import { renderJson } from "./output.ts";

export type CliIo = {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Absent means false: no color. */
  stdoutIsTty?: boolean;
};

type OutputState = { json: boolean };

type OptionSpec = { type: "string" | "boolean"; short?: string };
type OptionTable = Record<string, OptionSpec>;
type FlagValues = Record<string, string | boolean | undefined>;
type ParsedTokens = { values: FlagValues; positionals: string[] };

// One CLI command: the flags it accepts and how its validated flags start it.
type CommandDefinition = {
  options: OptionTable;
  run: (flags: FlagValues, io: CliIo, context: RuntimeContext) => Promise<number>;
};

const HELP_LINES: readonly string[] = [
  "extensure - check and install the editor extensions your team agreed on",
  "",
  "Usage:",
  "  extensure <command> [options]",
  "",
  "Commands:",
  "  check      Report missing or outdated extensions",
  "  install    Install missing or outdated extensions",
  "  init       Write extensure.config.json from the installed extensions",
  "  editors    List detected editor installations",
  "",
  "Options for check:",
  "  --config <path>    Use this config file instead of searching for one",
  "  --json             Print one JSON document on stdout",
  "  --offline          Never use the marketplace or registry sources",
  "",
  "Options for install:",
  "  --config <path>    Use this config file instead of searching for one",
  "  --json             Print one JSON document on stdout",
  "  --offline          Never use the marketplace or registry sources",
  "  --dry-run          Report what would be installed and change nothing",
  "",
  "Options for init:",
  "  --editors <list>   Comma-separated families: vscode,jetbrains",
  "  --force            Overwrite an existing extensure.config.json",
  "",
  "Options for editors:",
  "  --json             Print one JSON document on stdout",
  "",
  "Global options:",
  "  -h, --help         Show this help",
  "  -v, --version      Print the version",
  "",
  "Config lookup: --config <path>, then EXTENSURE_CONFIG, then the nearest",
  "extensure.config.json found searching upward from the current directory.",
  "",
  "Exit codes: 0 success, 1 missing, outdated or failed, 2 usage error,",
  "3 config error, 4 no supported editor installation found.",
];

export const HELP_TEXT = `${HELP_LINES.join("\n")}\n`;

const globalOptions: OptionTable = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

const CONFIG_OPTION: OptionSpec = { type: "string" };
const BOOLEAN_OPTION: OptionSpec = { type: "boolean" };

const allowedEditorFamilies: ReadonlySet<string> = new Set<EditorFamily>(["vscode", "jetbrains"]);

function isEditorFamily(name: string): name is EditorFamily {
  return allowedEditorFamilies.has(name);
}

function parseEditorFamilies(value: string | boolean | undefined): EditorFamily[] | undefined {
  if (typeof value !== "string") return undefined;
  const families: EditorFamily[] = [];
  for (const item of value.split(",")) {
    if (!isEditorFamily(item)) {
      throw new UsageError(`invalid value for --editors: '${item}'`);
    }
    if (!families.includes(item)) families.push(item);
  }
  return families;
}

function stringFlag(value: string | boolean | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

// Flag values are validated before a command runs, so a bad value is always exit 2.
const COMMANDS: Readonly<Record<string, CommandDefinition>> = {
  check: {
    options: { config: CONFIG_OPTION, json: BOOLEAN_OPTION, offline: BOOLEAN_OPTION },
    run: (flags, io, context) =>
      runCheckCommand(
        {
          configPath: stringFlag(flags.config),
          offline: flags.offline === true,
          json: flags.json === true,
        },
        io,
        context,
      ),
  },
  install: {
    options: {
      config: CONFIG_OPTION,
      json: BOOLEAN_OPTION,
      offline: BOOLEAN_OPTION,
      "dry-run": BOOLEAN_OPTION,
    },
    run: (flags, io, context) =>
      runInstallCommand(
        {
          configPath: stringFlag(flags.config),
          offline: flags.offline === true,
          dryRun: flags["dry-run"] === true,
          json: flags.json === true,
        },
        io,
        context,
      ),
  },
  init: {
    options: { editors: { type: "string" }, force: BOOLEAN_OPTION },
    run: (flags, io, context) =>
      runInitCommand(
        { editors: parseEditorFamilies(flags.editors), force: flags.force === true },
        io,
        context,
      ),
  },
  editors: {
    options: { json: BOOLEAN_OPTION },
    run: (flags, io, context) => runEditorsCommand({ json: flags.json === true }, io, context),
  },
};

function findCommand(name: string): CommandDefinition {
  if (!Object.hasOwn(COMMANDS, name)) {
    throw new UsageError(`unknown command '${name}'`);
  }
  return COMMANDS[name];
}

function findOption(optionName: string, allowed: OptionTable): OptionSpec | undefined {
  if (optionName.startsWith("--")) {
    const longName = optionName.slice(2);
    return Object.hasOwn(allowed, longName) ? allowed[longName] : undefined;
  }
  const shortName = optionName.slice(1);
  return Object.values(allowed).find((spec) => spec.short === shortName);
}

function isOptionValue(token: string | undefined): boolean {
  return token !== undefined && !token.startsWith("-");
}

function assertValidOption(
  token: string,
  nextToken: string | undefined,
  allowed: OptionTable,
): void {
  const equalsIndex = token.indexOf("=");
  const hasInlineValue = equalsIndex !== -1;
  const optionName = hasInlineValue ? token.slice(0, equalsIndex) : token;
  const spec = findOption(optionName, allowed);
  if (spec === undefined) {
    throw new UsageError(`unknown option '${optionName}'`);
  }
  if (spec.type === "boolean" && hasInlineValue) {
    throw new UsageError(`option '${optionName}' does not take a value`);
  }
  if (spec.type === "string" && !hasInlineValue && !isOptionValue(nextToken)) {
    throw new UsageError(`option '${optionName}' requires a value`);
  }
}

function assertValidOptions(tokens: string[], allowed: OptionTable): void {
  for (const [tokenIndex, token] of tokens.entries()) {
    if (token === "--") return;
    if (!token.startsWith("-") || token === "-") continue;
    assertValidOption(token, tokens[tokenIndex + 1], allowed);
  }
}

function parseTokens(tokens: string[], allowed: OptionTable): ParsedTokens {
  assertValidOptions(tokens, allowed);
  let parsed: ParsedTokens;
  try {
    parsed = parseArgs({ args: tokens, options: allowed, allowPositionals: true, strict: true });
  } catch {
    throw new UsageError("could not parse the arguments");
  }
  if (parsed.positionals.length > 0) {
    throw new UsageError(`unexpected argument '${parsed.positionals[0]}'`);
  }
  return parsed;
}

async function readPackageVersion(): Promise<string> {
  const manifestText = await readFile(new URL("../../package.json", import.meta.url), "utf8");
  const manifest: unknown = JSON.parse(manifestText);
  if (!hasStringFields(manifest, ["version"])) {
    throw new Error("package.json has no string version");
  }
  return manifest.version;
}

function reportUsageError(error: UsageError, io: CliIo): number {
  io.stderr(`extensure: ${error.message}\nRun 'extensure --help' for usage.\n`);
  return 2;
}

// Config (3) and environment (4) errors add the §5 JSON error envelope on stdout under --json.
function reportExpectedError(
  error: ConfigError | EnvironmentError,
  io: CliIo,
  json: boolean,
): number {
  io.stderr(`extensure: ${error.message}\n`);
  if (json) {
    io.stdout(renderJson({ ok: false, error: { code: error.code, message: error.message } }));
  }
  return error instanceof ConfigError ? 3 : 4;
}

function reportInternalError(error: unknown, io: CliIo): number {
  const message = error instanceof Error ? error.message : String(error);
  io.stderr(`extensure: internal error: ${message}\n`);
  return 1;
}

// The single error → exit-code mapping. A usage error never writes to stdout, even with --json.
export function reportError(error: unknown, io: CliIo, json = false): number {
  if (error instanceof UsageError) return reportUsageError(error, io);
  if (error instanceof ConfigError || error instanceof EnvironmentError) {
    return reportExpectedError(error, io, json);
  }
  return reportInternalError(error, io);
}

// Returns true when --help or --version was answered, so nothing else should run.
async function writeHelpOrVersion(values: FlagValues, io: CliIo): Promise<boolean> {
  if (values.help === true) {
    io.stdout(HELP_TEXT);
    return true;
  }
  if (values.version === true) {
    io.stdout(`${await readPackageVersion()}\n`);
    return true;
  }
  return false;
}

async function runMain(
  argv: string[],
  io: CliIo,
  context: RuntimeContext,
  outputState: OutputState,
): Promise<number> {
  const [firstToken, ...remainingTokens] = argv;
  if (firstToken === undefined) {
    io.stdout(HELP_TEXT);
    return 0;
  }
  if (firstToken.startsWith("-")) {
    await writeHelpOrVersion(parseTokens(argv, globalOptions).values, io);
    return 0;
  }
  const command = findCommand(firstToken);
  const { values } = parseTokens(remainingTokens, { ...globalOptions, ...command.options });
  if (await writeHelpOrVersion(values, io)) return 0;
  outputState.json = values.json === true;
  return command.run(values, io, context);
}

export async function runCli(
  argv: string[],
  io: CliIo,
  context: Partial<RuntimeContext>,
): Promise<number> {
  const outputState: OutputState = { json: false };
  try {
    return await runMain(argv, io, createRuntimeContext(context), outputState);
  } catch (error) {
    return reportError(error, io, outputState.json);
  }
}

export async function main(argv: string[], io: CliIo): Promise<number> {
  return runCli(argv, { ...io, stdoutIsTty: io.stdoutIsTty ?? process.stdout.isTTY === true }, {});
}
