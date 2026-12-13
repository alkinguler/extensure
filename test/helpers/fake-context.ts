import type { CommandResult, RunCommand } from "../../src/utils/exec.ts";
import type { RuntimeContext } from "../../src/utils/runtime-context.ts";

export type FakeCommandTable = Record<
  string,
  { exitCode: number; stdout: string; stderr?: string }
>;
export type FakeRunner = RunCommand & { calls: string[] };

export function commandKey(command: string, args: string[]): string {
  return [command, ...args].join(" ");
}

export function createFakeRunner(table: FakeCommandTable): FakeRunner {
  const calls: string[] = [];
  const fakeRunner = async (command: string, args: string[]): Promise<CommandResult> => {
    const key = commandKey(command, args);
    calls.push(key);
    const entry = table[key];
    if (entry === undefined) return { exitCode: -1, stdout: "", stderr: "spawn-error: ENOENT" };
    return { exitCode: entry.exitCode, stdout: entry.stdout, stderr: entry.stderr ?? "" };
  };
  return Object.assign(fakeRunner, { calls });
}

export function createFakeContext(
  overrides: Partial<RuntimeContext> & { commands?: FakeCommandTable } = {},
): RuntimeContext {
  const { commands = {}, ...contextOverrides } = overrides;
  return {
    cwd: "/work",
    env: {},
    platform: "linux",
    homeDir: "/home/dev",
    runCommand: createFakeRunner(commands),
    fetch: async () => {
      throw new Error("network is not available in unit tests");
    },
    // No default per-OS JetBrains roots: a real IDE on the host (/opt, /snap, /Applications,
    // %ProgramFiles%) is never seen; tests that need IDEs pass temp roots.
    jetbrainsSearchRoots: [],
    ...contextOverrides,
  };
}
