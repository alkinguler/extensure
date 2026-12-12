import path from "node:path";

import type { EditorAdapter, InstalledExtension, InstallOutcome } from "../types.ts";
import { detectVscodeInstallations } from "./detect.ts";

function parseExtensionLine(line: string): InstalledExtension {
  const separatorIndex = line.lastIndexOf("@");
  if (separatorIndex === -1) {
    return { id: line, version: "" };
  }
  return { id: line.slice(0, separatorIndex), version: line.slice(separatorIndex + 1) };
}

export const vscodeAdapter: EditorAdapter = {
  family: "vscode",
  detect: detectVscodeInstallations,
  async listInstalled(installation, context) {
    if (installation.cliPath === undefined) {
      throw new Error("VS Code installation has no cliPath");
    }
    const result = await context.runCommand(installation.cliPath, [
      "--list-extensions",
      "--show-versions",
    ]);
    if (result.exitCode !== 0) {
      throw new Error(
        `${installation.cliPath} --list-extensions exited with code ${result.exitCode}`,
      );
    }
    return result.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "")
      .map(parseExtensionLine);
  },
  async install(installation, artifact, context): Promise<InstallOutcome> {
    const target = artifact.kind === "file" ? path.resolve(artifact.filePath) : artifact.ruleId;
    const result =
      installation.cliPath === undefined
        ? { exitCode: -1, stdout: "", stderr: "spawn-error: no cliPath" }
        : await context.runCommand(installation.cliPath, [
            "--install-extension",
            target,
            "--force",
          ]);
    const base = { ruleId: artifact.ruleId, installation, source: artifact.source };
    if (result.exitCode === 0) {
      return {
        ...base,
        status: "installed",
        restartRequired: false,
        attempts: [{ source: artifact.source }],
      };
    }
    const error =
      result.exitCode === -1 && result.stderr.startsWith("spawn-error:")
        ? "spawn-error"
        : `cli-exit-${result.exitCode}`;
    return {
      ...base,
      status: "failed",
      restartRequired: false,
      attempts: [{ source: artifact.source, error }],
    };
  },
};
