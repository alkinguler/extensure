import { spawn } from "node:child_process";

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

export function createRunCommand(platform: string): RunCommand {
  return (command, args, options) =>
    new Promise<CommandResult>((resolve) => {
      const plan = buildSpawnPlan(command, args, platform);
      let settled = false;
      let stdout = "";
      let stderr = "";
      const settle = (result: CommandResult): void => {
        if (!settled) {
          settled = true;
          resolve(result);
        }
      };

      const child = spawn(plan.file, plan.args, {
        cwd: options?.cwd,
        windowsVerbatimArguments: plan.windowsVerbatimArguments,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.on("error", (spawnError: NodeJS.ErrnoException) => {
        settle({
          exitCode: -1,
          stdout: "",
          stderr: `spawn-error: ${spawnError.code ?? "unknown"}`,
        });
      });
      child.on("close", (code: number | null) => {
        settle({ exitCode: code ?? -1, stdout, stderr });
      });
    });
}

export const runCommand: RunCommand = createRunCommand(process.platform);
