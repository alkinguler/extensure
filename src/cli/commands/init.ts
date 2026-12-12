import { access, writeFile } from "node:fs/promises";
import path from "node:path";

import { EnvironmentError } from "../../config/errors.ts";
import { detectEditors } from "../../core/check.ts";
import { compareVersions, parseVersion } from "../../core/version.ts";
import { defaultRegistry } from "../../editors/registry.ts";
import type { EditorFamily, EditorInstallation } from "../../editors/types.ts";
import type { RuntimeContext } from "../../utils/platform.ts";
import type { CliIo } from "../main.ts";
import { renderJson } from "../output.ts";

export type InitCommandOptions = { editors?: EditorFamily[]; force: boolean };

type InitRule = { id: string; minVersion?: string };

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

function compareRuleIds(left: InitRule, right: InitRule): number {
  if (left.id < right.id) return -1;
  return left.id > right.id ? 1 : 0;
}

// The lowest installed version becomes minVersion, so every installation on this machine
// already satisfies the rule. An id with any unparsable version gets no minVersion: check
// reports an unparsable version as outdated, and init must not write a failing config.
async function installedRulesFor(
  family: EditorFamily,
  installations: EditorInstallation[],
  context: RuntimeContext,
): Promise<InitRule[]> {
  const adapter = defaultRegistry.get(family);
  if (adapter === undefined) return [];
  const rulesByKey = new Map<string, InitRule>();
  const unversionedKeys = new Set<string>();
  for (const installation of installations) {
    if (installation.family !== family) continue;
    for (const extension of await adapter.listInstalled(installation, context)) {
      if (extension.bundled === true) continue;
      // VS Code ids are case-insensitive: the first spelling seen wins.
      const key = family === "vscode" ? extension.id.toLowerCase() : extension.id;
      const rule = rulesByKey.get(key) ?? { id: extension.id };
      rulesByKey.set(key, rule);
      const installedVersion = parseVersion(extension.version);
      if (installedVersion === undefined) {
        unversionedKeys.add(key);
        continue;
      }
      const lowestSoFar = rule.minVersion === undefined ? undefined : parseVersion(rule.minVersion);
      if (lowestSoFar === undefined || compareVersions(installedVersion, lowestSoFar) < 0) {
        rule.minVersion = extension.version;
      }
    }
  }
  for (const key of unversionedKeys) {
    const rule = rulesByKey.get(key);
    if (rule !== undefined) delete rule.minVersion;
  }
  return [...rulesByKey.values()].toSorted(compareRuleIds);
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
  const editors: Partial<Record<EditorFamily, { required: InitRule[] }>> = {};
  for (const family of FAMILY_ORDER) {
    if (!requestedFamilies.includes(family)) continue;
    editors[family] = { required: await installedRulesFor(family, installations, context) };
  }

  await writeFile(configPath, renderJson({ $schema: SCHEMA_REFERENCE, editors }), "utf8");
  io.stdout(`Wrote ${CONFIG_FILE_NAME}\n`);
  return 0;
}
