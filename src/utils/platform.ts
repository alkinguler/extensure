import os from "node:os";
import path from "node:path";

import { runCommand as defaultRunCommand } from "./exec.ts";
import type { RunCommand } from "./exec.ts";

export type SupportedPlatform = "win32" | "darwin" | "linux";

export interface RuntimeContext {
  cwd: string;
  env: Record<string, string | undefined>;
  platform: SupportedPlatform;
  homeDir: string;
  runCommand: RunCommand;
  fetch: typeof fetch;
  /** When set, REPLACES the default per-OS JetBrains search roots; EXTENSURE_JETBRAINS_HOMES entries are still appended. */
  jetbrainsSearchRoots?: string[];
}

export function toSupportedPlatform(platformName: string): SupportedPlatform {
  return platformName === "win32" || platformName === "darwin" ? platformName : "linux";
}

export function createRuntimeContext(overrides: Partial<RuntimeContext> = {}): RuntimeContext {
  return {
    cwd: overrides.cwd ?? process.cwd(),
    env: overrides.env ?? process.env,
    platform: overrides.platform ?? toSupportedPlatform(process.platform),
    homeDir: overrides.homeDir ?? os.homedir(),
    runCommand: overrides.runCommand ?? defaultRunCommand,
    fetch: overrides.fetch ?? ((...fetchArguments) => globalThis.fetch(...fetchArguments)),
    ...(overrides.jetbrainsSearchRoots === undefined
      ? {}
      : { jetbrainsSearchRoots: overrides.jetbrainsSearchRoots }),
  };
}

export function pathApiFor(platform: SupportedPlatform): path.PlatformPath {
  return platform === "win32" ? path.win32 : path.posix;
}

export function pathListSeparator(platform: SupportedPlatform): ";" | ":" {
  return platform === "win32" ? ";" : ":";
}
