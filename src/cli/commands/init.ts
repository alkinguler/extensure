import { access, writeFile } from "node:fs/promises";
import path from "node:path";

import { assertEditorsDetected, detectEditors, FAMILY_ORDER, lookupKey } from "../../core/check.ts";
import { compareVersions, parseVersion } from "../../core/version.ts";
import { defaultRegistry } from "../../editors/registry.ts";
import type {
  EditorAdapter,
  EditorFamily,
  EditorInstallation,
  InstalledExtension,
} from "../../editors/types.ts";
import type { RuntimeContext } from "../../utils/runtime-context.ts";
import type { CliIo } from "../main.ts";
import { renderJson } from "../output.ts";

export type InitCommandOptions = { editors?: EditorFamily[]; force: boolean };

type InitRule = { id: string; minVersion?: string };

type RuleCollection = { byKey: Map<string, InitRule>; unversionedKeys: Set<string> };

type EditorsSection = Partial<Record<EditorFamily, { required: InitRule[] }>>;

const CONFIG_FILE_NAME = "extensure.config.json";
const SCHEMA_REFERENCE = "./node_modules/@arukin/extensure/schema.json";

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

async function listUserExtensions(
  adapter: EditorAdapter,
  family: EditorFamily,
  installations: EditorInstallation[],
  context: RuntimeContext,
): Promise<InstalledExtension[]> {
  const extensions: InstalledExtension[] = [];
  for (const installation of installations) {
    if (installation.family !== family) continue;
    const listed = await adapter.listInstalled(installation, context);
    extensions.push(...listed.filter((extension) => extension.bundled !== true));
  }
  return extensions;
}

function isLowerThan(installedVersion: number[], minVersion: string | undefined): boolean {
  const lowestSoFar = minVersion === undefined ? undefined : parseVersion(minVersion);
  return lowestSoFar === undefined || compareVersions(installedVersion, lowestSoFar) < 0;
}

// Every installed copy of one extension folds into a single rule.
function recordExtension(
  rules: RuleCollection,
  family: EditorFamily,
  extension: InstalledExtension,
): void {
  // VS Code ids are case-insensitive: the first spelling seen wins.
  const key = lookupKey(family, extension.id);
  const rule = rules.byKey.get(key) ?? { id: extension.id };
  rules.byKey.set(key, rule);
  const installedVersion = parseVersion(extension.version);
  if (installedVersion === undefined) {
    rules.unversionedKeys.add(key);
  } else if (isLowerThan(installedVersion, rule.minVersion)) {
    rule.minVersion = extension.version;
  }
}

// An id with any unparsable version gets no minVersion: check reports an unparsable version as
// outdated, and init must not write a failing config.
function finishRules(rules: RuleCollection): InitRule[] {
  for (const key of rules.unversionedKeys) {
    const rule = rules.byKey.get(key);
    if (rule !== undefined) delete rule.minVersion;
  }
  return [...rules.byKey.values()].toSorted(compareRuleIds);
}

// The lowest installed version becomes minVersion, so every installation on this machine
// already satisfies the rule.
async function installedRulesFor(
  family: EditorFamily,
  installations: EditorInstallation[],
  context: RuntimeContext,
): Promise<InitRule[]> {
  const adapter = defaultRegistry.get(family);
  if (adapter === undefined) return [];
  const rules: RuleCollection = { byKey: new Map(), unversionedKeys: new Set() };
  for (const extension of await listUserExtensions(adapter, family, installations, context)) {
    recordExtension(rules, family, extension);
  }
  return finishRules(rules);
}

// Without --editors, every family that has a detected installation.
function familiesToWrite(
  options: InitCommandOptions,
  installations: EditorInstallation[],
): EditorFamily[] {
  const requested =
    options.editors ??
    FAMILY_ORDER.filter((family) =>
      installations.some((installation) => installation.family === family),
    );
  return FAMILY_ORDER.filter((family) => requested.includes(family));
}

async function buildEditorsSection(
  families: EditorFamily[],
  installations: EditorInstallation[],
  context: RuntimeContext,
): Promise<EditorsSection> {
  const editors: EditorsSection = {};
  for (const family of families) {
    editors[family] = { required: await installedRulesFor(family, installations, context) };
  }
  return editors;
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
  assertEditorsDetected(installations);
  const families = familiesToWrite(options, installations);
  const editors = await buildEditorsSection(families, installations, context);
  await writeFile(configPath, renderJson({ $schema: SCHEMA_REFERENCE, editors }), "utf8");
  io.stdout(`Wrote ${CONFIG_FILE_NAME}\n`);
  return 0;
}
