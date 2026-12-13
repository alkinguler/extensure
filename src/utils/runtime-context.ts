import os from "node:os";

import { runCommand as defaultRunCommand } from "./exec.ts";
import type { RunCommand } from "./exec.ts";
import { toSupportedPlatform } from "./platform.ts";
import type { SupportedPlatform } from "./platform.ts";

export type RuntimeContext = {
  cwd: string;
  env: Record<string, string | undefined>;
  platform: SupportedPlatform;
  homeDir: string;
  runCommand: RunCommand;
  /** Anything callable like the global fetch (Node's, Bun's and Deno's all fit). */
  fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  /** When set, REPLACES the default per-OS JetBrains search roots; EXTENSURE_JETBRAINS_HOMES entries are still appended. */
  jetbrainsSearchRoots?: string[];
};

export function createRuntimeContext(overrides: Partial<RuntimeContext> = {}): RuntimeContext {
  return {
    cwd: overrides.cwd ?? process.cwd(),
    env: overrides.env ?? process.env,
    platform: overrides.platform ?? toSupportedPlatform(process.platform),
    homeDir: overrides.homeDir ?? os.homedir(),
    runCommand: overrides.runCommand ?? defaultRunCommand,
    fetch: overrides.fetch ?? ((input, init) => globalThis.fetch(input, init)),
    ...(overrides.jetbrainsSearchRoots === undefined
      ? {}
      : { jetbrainsSearchRoots: overrides.jetbrainsSearchRoots }),
  };
}
