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

  const text = await readFile(configPath, "utf8");
  let raw: unknown;
  try {
    raw = JSON.parse(text.startsWith("﻿") ? text.slice(1) : text);
  } catch {
    throw new ConfigError("config_invalid_json", `${displayPath} is not valid JSON`);
  }

  const result = configSchema.safeParse(raw);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw new ConfigError("config_schema", `${displayPath}: ${describeIssue(firstIssue)}`);
  }

  const parsed = result.data;
  const config: ExtensureConfig = {
    ...parsed,
    sources: parsed.sources ?? [...DEFAULT_SOURCES],
  };
  if (config.folder !== undefined) {
    config.folder = path.resolve(path.dirname(configPath), config.folder);
  }
  return { config, configPath };
}

async function resolveConfigPath(
  cwd: string,
  env: Record<string, string | undefined>,
  explicitPath: string | undefined,
): Promise<string> {
  const envPath = env.EXTENSURE_CONFIG;
  const chosenPath = explicitPath ?? (envPath === "" ? undefined : envPath);
  if (chosenPath !== undefined) {
    const absolutePath = path.resolve(cwd, chosenPath);
    if (!(await isFile(absolutePath))) {
      throw new ConfigError(
        "config_not_found",
        `${toDisplayPath(cwd, absolutePath)} does not exist`,
      );
    }
    return absolutePath;
  }

  let directory = path.resolve(cwd);
  for (;;) {
    const candidate = path.join(directory, CONFIG_FILE_NAME);
    if (await isFile(candidate)) {
      return candidate;
    }
    const parentDirectory = path.dirname(directory);
    if (parentDirectory === directory) {
      break;
    }
    directory = parentDirectory;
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

function formatJsonPath(segments: PropertyKey[]): string {
  if (segments.length === 0) {
    return "(root)";
  }
  let rendered = "";
  for (const segment of segments) {
    if (typeof segment === "number") {
      rendered += `[${segment}]`;
    } else {
      const name = String(segment);
      rendered += rendered === "" ? name : `.${name}`;
    }
  }
  return rendered;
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
