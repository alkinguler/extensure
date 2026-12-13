import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import type { z } from "zod";

import { ConfigError } from "./errors.ts";
import { configSchema, DEFAULT_SOURCES } from "./schema.ts";
import type { ExtensureConfig } from "./schema.ts";

type LoadConfigOptions = {
  configPath?: string;
  context?: { cwd?: string; env?: Record<string, string | undefined> };
};

type LoadedConfig = { config: ExtensureConfig; configPath: string };

const CONFIG_FILE_NAME = "extensure.config.json";

export function toDisplayPath(cwd: string, absolutePath: string): string {
  return path.relative(cwd, absolutePath).split(path.sep).join("/");
}

export async function loadConfig(options: LoadConfigOptions = {}): Promise<LoadedConfig> {
  const cwd = options.context?.cwd ?? process.cwd();
  const env = options.context?.env ?? process.env;
  const configPath = await resolveConfigPath(cwd, env, options.configPath);
  const displayPath = toDisplayPath(cwd, configPath);
  const raw = parseJsonText(await readFile(configPath, "utf8"), displayPath);
  const config = normalizeConfig(validateConfig(raw, displayPath), configPath);
  return { config, configPath };
}

function parseJsonText(text: string, displayPath: string): unknown {
  try {
    return JSON.parse(text.startsWith("\uFEFF") ? text.slice(1) : text);
  } catch {
    throw new ConfigError("config_invalid_json", `${displayPath} is not valid JSON`);
  }
}

function validateConfig(raw: unknown, displayPath: string): ExtensureConfig {
  const result = configSchema.safeParse(raw);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw new ConfigError("config_schema", `${displayPath}: ${describeIssue(firstIssue)}`);
  }
  return result.data;
}

// Fills the default sources and resolves folder against the config file's directory (§4).
function normalizeConfig(parsed: ExtensureConfig, configPath: string): ExtensureConfig {
  const config: ExtensureConfig = { ...parsed, sources: parsed.sources ?? [...DEFAULT_SOURCES] };
  if (config.folder !== undefined) {
    config.folder = path.resolve(path.dirname(configPath), config.folder);
  }
  return config;
}

// Precedence: --config, then a non-empty EXTENSURE_CONFIG, then a search upward from cwd.
async function resolveConfigPath(
  cwd: string,
  env: Record<string, string | undefined>,
  explicitPath: string | undefined,
): Promise<string> {
  const envPath = env.EXTENSURE_CONFIG === "" ? undefined : env.EXTENSURE_CONFIG;
  const chosenPath = explicitPath ?? envPath;
  return chosenPath === undefined ? searchUpward(cwd) : requireConfigFile(cwd, chosenPath);
}

async function requireConfigFile(cwd: string, chosenPath: string): Promise<string> {
  const absolutePath = path.resolve(cwd, chosenPath);
  if (!(await isFile(absolutePath))) {
    throw new ConfigError("config_not_found", `${toDisplayPath(cwd, absolutePath)} does not exist`);
  }
  return absolutePath;
}

function* selfAndAncestors(directory: string): Generator<string> {
  let current = directory;
  for (;;) {
    yield current;
    const parent = path.dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

async function searchUpward(cwd: string): Promise<string> {
  for (const directory of selfAndAncestors(path.resolve(cwd))) {
    const candidate = path.join(directory, CONFIG_FILE_NAME);
    if (await isFile(candidate)) return candidate;
  }
  throw new ConfigError(
    "config_not_found",
    `no ${CONFIG_FILE_NAME} found (searched upward from ${cwd}; set --config or EXTENSURE_CONFIG)`,
  );
}

async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

function describeIssue(issue: z.core.$ZodIssue | undefined): string {
  if (issue === undefined) {
    return "(root): invalid value";
  }
  const segments: PropertyKey[] = [...issue.path];
  if (issue.code === "unrecognized_keys" && issue.keys[0] !== undefined) {
    segments.push(issue.keys[0]);
  }
  return `${formatJsonPath(segments)}: ${reasonFor(issue)}`;
}

function appendPathSegment(rendered: string, segment: PropertyKey): string {
  if (typeof segment === "number") return `${rendered}[${segment}]`;
  const name = String(segment);
  return rendered === "" ? name : `${rendered}.${name}`;
}

// ["editors", "vscode", "required", 0, "id"] → "editors.vscode.required[0].id".
function formatJsonPath(segments: PropertyKey[]): string {
  return segments.length === 0 ? "(root)" : segments.reduce(appendPathSegment, "");
}

function reasonFor(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case "unrecognized_keys":
      return "unknown key";
    case "invalid_type":
      return `expected ${issue.expected}`;
    case "invalid_value":
      return "invalid value";
    case "invalid_format":
      return `invalid ${issue.format}`;
    case "too_small":
      return "must not be empty";
    case "custom":
      return issue.message;
    default:
      return "invalid value";
  }
}
