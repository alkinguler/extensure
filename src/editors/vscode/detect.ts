import { access } from "node:fs/promises";

import { pathApiFor, pathListSeparator } from "../../utils/platform.ts";
import type { RuntimeContext } from "../../utils/platform.ts";
import type { EditorInstallation } from "../types.ts";
import { knownCliPaths, VSCODE_VARIANTS } from "./variants.ts";
import type { VscodeVariant } from "./variants.ts";

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function pathCandidates(variant: VscodeVariant, context: RuntimeContext): Promise<string[]> {
  const pathValue = context.env.PATH ?? context.env.Path ?? "";
  const pathApi = pathApiFor(context.platform);
  const fileName = variant.cliName + (context.platform === "win32" ? ".cmd" : "");
  const candidates: string[] = [];
  for (const pathEntry of pathValue.split(pathListSeparator(context.platform))) {
    if (pathEntry === "") continue;
    const candidate = pathApi.join(pathEntry, fileName);
    if (await fileExists(candidate)) {
      candidates.push(candidate);
    }
  }
  return candidates;
}

export async function detectVscodeInstallations(
  context: RuntimeContext,
): Promise<EditorInstallation[]> {
  const installations: EditorInstallation[] = [];
  for (const variant of VSCODE_VARIANTS) {
    const candidates = [
      ...new Set([...(await pathCandidates(variant, context)), ...knownCliPaths(variant, context)]),
    ];
    for (const candidate of candidates) {
      const probe = await context.runCommand(candidate, ["--version"]);
      const firstLine = probe.stdout.split("\n")[0]?.trim() ?? "";
      if (probe.exitCode === 0 && firstLine !== "") {
        installations.push({
          family: "vscode",
          kind: variant.kind,
          name: variant.displayName,
          version: firstLine,
          cliPath: candidate,
        });
        break;
      }
    }
  }
  return installations;
}
