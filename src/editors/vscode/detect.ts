import { access } from "node:fs/promises";

import { pathApiFor, pathListSeparator } from "../../utils/platform.ts";
import type { RuntimeContext } from "../../utils/runtime-context.ts";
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
    if (await fileExists(candidate)) candidates.push(candidate);
  }
  return candidates;
}

// The CLIs on PATH first, then the installer locations, each path once.
async function cliCandidates(variant: VscodeVariant, context: RuntimeContext): Promise<string[]> {
  const onPath = await pathCandidates(variant, context);
  return [...new Set([...onPath, ...knownCliPaths(variant, context)])];
}

// The first line `<cli> --version` prints, or undefined when the CLI fails or prints nothing.
async function probeCliVersion(
  cliPath: string,
  context: RuntimeContext,
): Promise<string | undefined> {
  const probe = await context.runCommand(cliPath, ["--version"]);
  const firstLine = probe.stdout.split("\n")[0]?.trim() ?? "";
  return probe.exitCode === 0 && firstLine !== "" ? firstLine : undefined;
}

// A variant is installed when one of its candidate CLIs answers --version; the first one wins.
async function detectVariant(
  variant: VscodeVariant,
  context: RuntimeContext,
): Promise<EditorInstallation | undefined> {
  for (const cliPath of await cliCandidates(variant, context)) {
    const version = await probeCliVersion(cliPath, context);
    if (version !== undefined) {
      return { family: "vscode", kind: variant.kind, name: variant.displayName, version, cliPath };
    }
  }
  return undefined;
}

export async function detectVscodeInstallations(
  context: RuntimeContext,
): Promise<EditorInstallation[]> {
  const installations: EditorInstallation[] = [];
  for (const variant of VSCODE_VARIANTS) {
    const installation = await detectVariant(variant, context);
    if (installation !== undefined) installations.push(installation);
  }
  return installations;
}
