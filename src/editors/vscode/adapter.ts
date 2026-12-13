import path from "node:path";

import type { InstallArtifact } from "../../sources/types.ts";
import type { CommandResult } from "../../utils/exec.ts";
import type { RuntimeContext } from "../../utils/runtime-context.ts";
import { failedOutcome, installedOutcome } from "../outcome.ts";
import type { EditorAdapter, EditorInstallation, InstalledExtension } from "../types.ts";
import { detectVscodeInstallations } from "./detect.ts";

const MISSING_CLI_RESULT: CommandResult = {
  exitCode: -1,
  stdout: "",
  stderr: "spawn-error: no cliPath",
};

function parseExtensionLine(line: string): InstalledExtension {
  const separatorIndex = line.lastIndexOf("@");
  if (separatorIndex === -1) {
    return { id: line, version: "" };
  }
  return { id: line.slice(0, separatorIndex), version: line.slice(separatorIndex + 1) };
}

// `--list-extensions --show-versions` prints one `<id>@<version>` per line.
function parseExtensionList(stdout: string): InstalledExtension[] {
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map(parseExtensionLine);
}

function requireCliPath(installation: EditorInstallation): string {
  if (installation.cliPath === undefined) {
    throw new Error("VS Code installation has no cliPath");
  }
  return installation.cliPath;
}

// A downloaded .vsix is installed by path; a marketplace install is delegated to the CLI by id.
function installTarget(artifact: InstallArtifact): string {
  return artifact.kind === "file" ? path.resolve(artifact.filePath) : artifact.ruleId;
}

async function runInstallExtension(
  installation: EditorInstallation,
  target: string,
  context: RuntimeContext,
): Promise<CommandResult> {
  if (installation.cliPath === undefined) return MISSING_CLI_RESULT;
  return context.runCommand(installation.cliPath, ["--install-extension", target, "--force"]);
}

function installErrorCode(result: CommandResult): string {
  const isSpawnError = result.exitCode === -1 && result.stderr.startsWith("spawn-error:");
  return isSpawnError ? "spawn-error" : `cli-exit-${result.exitCode}`;
}

export const vscodeAdapter: EditorAdapter = {
  family: "vscode",
  detect: detectVscodeInstallations,
  async listInstalled(installation, context) {
    const cliPath = requireCliPath(installation);
    const result = await context.runCommand(cliPath, ["--list-extensions", "--show-versions"]);
    if (result.exitCode !== 0) {
      throw new Error(`${cliPath} --list-extensions exited with code ${result.exitCode}`);
    }
    return parseExtensionList(result.stdout);
  },
  async install(installation, artifact, context) {
    const result = await runInstallExtension(installation, installTarget(artifact), context);
    return result.exitCode === 0
      ? installedOutcome(installation, artifact, false)
      : failedOutcome(installation, artifact, installErrorCode(result));
  },
};
