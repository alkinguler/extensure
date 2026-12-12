import { readFile } from "node:fs/promises";
import os from "node:os";
import { parseArgs } from "node:util";

import { ConfigError, EnvironmentError, UsageError } from "../config/errors.ts";
import type { EditorFamily } from "../editors/types.ts";
import { runCommand } from "../utils/exec.ts";
import { toSupportedPlatform } from "../utils/platform.ts";
import type { RuntimeContext } from "../utils/platform.ts";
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
type CommandName = "check" | "install" | "init" | "editors";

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

const commandOptions: Record<CommandName, OptionTable> = {
  check: {
    config: { type: "string" },
    json: { type: "boolean" },
    offline: { type: "boolean" },
  },
  install: {
    config: { type: "string" },
    json: { type: "boolean" },
    offline: { type: "boolean" },
    "dry-run": { type: "boolean" },
  },
  init: {
    editors: { type: "string" },
    force: { type: "boolean" },
  },
  editors: {
    json: { type: "boolean" },
  },
};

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

function isCommandName(name: string): name is CommandName {
  return Object.hasOwn(commandOptions, name);
}

function findOption(optionName: string, allowed: OptionTable): OptionSpec | undefined {
  if (optionName.startsWith("--")) {
    const longName = optionName.slice(2);
    return Object.hasOwn(allowed, longName) ? allowed[longName] : undefined;
  }
  const shortName = optionName.slice(1);
  return Object.values(allowed).find((spec) => spec.short === shortName);
}

function assertValidOptions(tokens: string[], allowed: OptionTable): void {
  for (const [tokenIndex, token] of tokens.entries()) {
    if (token === "--") return;
    if (!token.startsWith("-") || token === "-") continue;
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
    if (spec.type === "string" && !hasInlineValue) {
      const nextToken = tokens[tokenIndex + 1];
      if (nextToken === undefined || nextToken.startsWith("-")) {
        throw new UsageError(`option '${optionName}' requires a value`);
      }
    }
  }
}

type ParsedTokens = { values: Record<string, string | boolean | undefined>; positionals: string[] };

function parseTokens(tokens: string[], allowed: OptionTable): ParsedTokens {
  assertValidOptions(tokens, allowed);
  try {
    const parsed = parseArgs({
      args: tokens,
      options: allowed,
      allowPositionals: true,
      strict: true,
    });
    return { values: parsed.values, positionals: parsed.positionals };
  } catch {
    throw new UsageError("could not parse the arguments");
  }
}

function hasStringVersion(value: unknown): value is { version: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "version" in value &&
    typeof value.version === "string"
  );
}

async function readPackageVersion(): Promise<string> {
  const manifestText = await readFile(new URL("../../package.json", import.meta.url), "utf8");
  const manifest: unknown = JSON.parse(manifestText);
  if (!hasStringVersion(manifest)) {
    throw new Error("package.json has no string version");
  }
  return manifest.version;
}

// The single error → exit-code mapping. A usage error never writes to stdout, even with --json;
// config (3) and environment (4) errors add the §5 JSON error envelope on stdout under --json.
export function reportError(error: unknown, io: CliIo, json = false): number {
  if (error instanceof UsageError) {
    io.stderr(`extensure: ${error.message}\nRun 'extensure --help' for usage.\n`);
    return 2;
  }
  if (error instanceof ConfigError || error instanceof EnvironmentError) {
    io.stderr(`extensure: ${error.message}\n`);
    if (json) {
      io.stdout(renderJson({ ok: false, error: { code: error.code, message: error.message } }));
    }
    return error instanceof ConfigError ? 3 : 4;
  }
  const message = error instanceof Error ? error.message : String(error);
  io.stderr(`extensure: internal error: ${message}\n`);
  return 1;
}

async function writeHelpOrVersion(values: ParsedTokens["values"], io: CliIo): Promise<boolean> {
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
  if (argv.length === 0) {
    io.stdout(HELP_TEXT);
    return 0;
  }
  const [firstToken, ...remainingTokens] = argv;
  if (firstToken.startsWith("-")) {
    const { values, positionals } = parseTokens(argv, globalOptions);
    if (positionals.length > 0) {
      throw new UsageError(`unexpected argument '${positionals[0]}'`);
    }
    await writeHelpOrVersion(values, io);
    return 0;
  }
  if (!isCommandName(firstToken)) {
    throw new UsageError(`unknown command '${firstToken}'`);
  }
  const command = firstToken;
  const { values, positionals } = parseTokens(remainingTokens, {
    ...globalOptions,
    ...commandOptions[command],
  });
  if (positionals.length > 0) {
    throw new UsageError(`unexpected argument '${positionals[0]}'`);
  }
  if (await writeHelpOrVersion(values, io)) return 0;
  // Flag values are validated before any detection or file access, so a bad value is always exit 2.
  const editorFamilies = parseEditorFamilies(command === "init" ? values.editors : undefined);
  const json = values.json === true;
  outputState.json = json;
  const configPath = typeof values.config === "string" ? values.config : undefined;
  const offline = values.offline === true;
  if (command === "check") {
    return runCheckCommand({ configPath, offline, json }, io, context);
  }
  if (command === "install") {
    const dryRun = values["dry-run"] === true;
    return runInstallCommand({ configPath, offline, dryRun, json }, io, context);
  }
  if (command === "init") {
    return runInitCommand({ editors: editorFamilies, force: values.force === true }, io, context);
  }
  return runEditorsCommand({ json }, io, context);
}

function completeContext(context: Partial<RuntimeContext>): RuntimeContext {
  return {
    cwd: context.cwd ?? process.cwd(),
    env: context.env ?? process.env,
    platform: context.platform ?? toSupportedPlatform(process.platform),
    homeDir: context.homeDir ?? os.homedir(),
    runCommand: context.runCommand ?? runCommand,
    fetch: context.fetch ?? ((...fetchArguments) => globalThis.fetch(...fetchArguments)),
    ...(context.jetbrainsSearchRoots === undefined
      ? {}
      : { jetbrainsSearchRoots: context.jetbrainsSearchRoots }),
  };
}

export async function runCli(
  argv: string[],
  io: CliIo,
  context: Partial<RuntimeContext>,
): Promise<number> {
  const outputState: OutputState = { json: false };
  try {
    return await runMain(argv, io, completeContext(context), outputState);
  } catch (error) {
    return reportError(error, io, outputState.json);
  }
}

export async function main(argv: string[], io: CliIo): Promise<number> {
  return runCli(argv, { ...io, stdoutIsTty: io.stdoutIsTty ?? process.stdout.isTTY === true }, {});
}
