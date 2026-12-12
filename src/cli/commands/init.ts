import { access, writeFile } from "node:fs/promises";
import path from "node:path";

import { EnvironmentError } from "../../config/errors.ts";
import { detectEditors } from "../../core/check.ts";
import { defaultRegistry } from "../../editors/registry.ts";
import type { EditorFamily, EditorInstallation } from "../../editors/types.ts";
import type { RuntimeContext } from "../../utils/platform.ts";
import type { CliIo } from "../main.ts";
import { renderJson } from "../output.ts";

export type InitCommandOptions = { editors?: EditorFamily[]; force: boolean };

const CONFIG_FILE_NAME = "extensure.config.json";
const SCHEMA_REFERENCE = "./node_modules/@arukin/extensure/schema.json";
const FAMILY_ORDER: readonly EditorFamily[] = ["vscode", "jetbrains"];

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function installedIdsFor(
  family: EditorFamily,
  installations: EditorInstallation[],
  context: RuntimeContext,
): Promise<string[]> {
  const adapter = defaultRegistry.get(family);
  if (adapter === undefined) return [];
  const idsByKey = new Map<string, string>();
  for (const installation of installations) {
    if (installation.family !== family) continue;
    for (const extension of await adapter.listInstalled(installation, context)) {
      if (extension.bundled === true) continue;
      // VS Code ids are case-insensitive: the first spelling seen wins.
      const key = family === "vscode" ? extension.id.toLowerCase() : extension.id;
      if (!idsByKey.has(key)) idsByKey.set(key, extension.id);
    }
  }
  return [...idsByKey.values()].toSorted();
}

export async function runInitCommand(
  options: InitCommandOptions,
  io: CliIo,
  context: RuntimeContext,
): Promise<number> {
  const configPath = path.join(context.cwd, CONFIG_FILE_NAME);
  if (!options.force && (await fileExists(configPath))) {
    io.stderr(`extensure: ${CONFIG_FILE_NAME} already exists; pass --force to overwrite\n`);
    return 1;
  }

  const installations = await detectEditors({ context });
  if (installations.length === 0) {
    throw new EnvironmentError(
      "no supported editor installation detected (VS Code family, JetBrains)",
    );
  }
  const requestedFamilies =
    options.editors ??
    FAMILY_ORDER.filter((family) =>
      installations.some((installation) => installation.family === family),
    );
  const editors: Partial<Record<EditorFamily, { required: { id: string }[] }>> = {};
  for (const family of FAMILY_ORDER) {
    if (!requestedFamilies.includes(family)) continue;
    const ids = await installedIdsFor(family, installations, context);
    editors[family] = { required: ids.map((id) => ({ id })) };
  }

  await writeFile(configPath, renderJson({ $schema: SCHEMA_REFERENCE, editors }), "utf8");
  io.stdout(`Wrote ${CONFIG_FILE_NAME}\n`);
  return 0;
}
