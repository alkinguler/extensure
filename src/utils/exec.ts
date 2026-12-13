import { spawn } from "node:child_process";
import type { Readable } from "node:stream";

export type CommandResult = { exitCode: number; stdout: string; stderr: string };
export type RunCommand = (
  command: string,
  args: string[],
  options?: { cwd?: string },
) => Promise<CommandResult>;
export type SpawnPlan = { file: string; args: string[]; windowsVerbatimArguments: boolean };

const CMD_UNSAFE_CHARACTERS = /[\s"&|<>^()]/;
const BATCH_FILE_PATTERN = /\.(cmd|bat)$/i;

function quoteForCmd(argument: string): string {
  if (argument !== "" && !CMD_UNSAFE_CHARACTERS.test(argument)) {
    return argument;
  }
  return `"${argument.replaceAll('"', '""')}"`;
}

export function buildSpawnPlan(command: string, args: string[], platform: string): SpawnPlan {
  if (platform === "win32" && BATCH_FILE_PATTERN.test(command)) {
    const commandLine = [command, ...args].map(quoteForCmd).join(" ");
    return {
      file: "cmd.exe",
      args: ["/d", "/s", "/c", `"${commandLine}"`],
      windowsVerbatimArguments: true,
    };
  }
  return { file: command, args, windowsVerbatimArguments: false };
}

// Accumulates everything a child stream prints, as UTF-8 text.
function collectText(stream: Readable): () => string {
  let text = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    text += chunk;
  });
  return () => text;
}

// Never rejects: a process that cannot start resolves with exit code -1 and a spawn-error message.
function spawnAndCollect(plan: SpawnPlan, cwd: string | undefined): Promise<CommandResult> {
  return new Promise<CommandResult>((resolve) => {
    let settled = false;
    const settle = (result: CommandResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const child = spawn(plan.file, plan.args, {
      cwd,
      windowsVerbatimArguments: plan.windowsVerbatimArguments,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = collectText(child.stdout);
    const stderr = collectText(child.stderr);
    child.on("error", (spawnError: NodeJS.ErrnoException) => {
      settle({ exitCode: -1, stdout: "", stderr: `spawn-error: ${spawnError.code ?? "unknown"}` });
    });
    child.on("close", (code: number | null) => {
      settle({ exitCode: code ?? -1, stdout: stdout(), stderr: stderr() });
    });
  });
}

export function createRunCommand(platform: string): RunCommand {
  return (command, args, options) =>
    spawnAndCollect(buildSpawnPlan(command, args, platform), options?.cwd);
}

export const runCommand: RunCommand = createRunCommand(process.platform);
