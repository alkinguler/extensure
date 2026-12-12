import type { EditorAdapter, InstalledExtension } from "../types.ts";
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
  async install() {
    throw new Error("VS Code install is implemented in step 12");
  },
};
