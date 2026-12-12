import { EnvironmentError } from "../config/errors.ts";
import { loadConfig, toDisplayPath } from "../config/load.ts";
import type { ExtensureConfig } from "../config/schema.ts";
import { defaultRegistry } from "../editors/registry.ts";
import type { AdapterRegistry } from "../editors/registry.ts";
import type { EditorFamily, EditorInstallation, InstalledExtension } from "../editors/types.ts";
import { createRuntimeContext } from "../utils/platform.ts";
import type { RuntimeContext } from "../utils/platform.ts";
import { checkMinVersion } from "./version.ts";

export interface CheckOptions {
  configPath?: string;
  offline?: boolean;
  context?: Partial<RuntimeContext>;
}

export interface RuleResult {
  ruleId: string;
  installation: EditorInstallation;
  status: "ok" | "missing" | "outdated" | "skipped";
  installedVersion?: string;
  reason?: string;
}

export interface CheckReport {
  configPath: string;
  installations: EditorInstallation[];
  results: RuleResult[];
  ok: boolean;
}

type Rule = { id: string; minVersion?: string; only?: readonly string[] };

const FAMILY_ORDER: readonly EditorFamily[] = ["vscode", "jetbrains"];

function rulesFor(config: ExtensureConfig, family: EditorFamily): Rule[] {
  return config.editors[family]?.required ?? [];
}

function lookupKey(family: EditorFamily, extensionId: string): string {
  return family === "vscode" ? extensionId.toLowerCase() : extensionId;
}

function evaluateRule(
  rule: Rule,
  installation: EditorInstallation,
  installedById: Map<string, InstalledExtension>,
): RuleResult {
  const base = { ruleId: rule.id, installation };
  if (rule.only !== undefined && !rule.only.includes(installation.kind)) {
    return { ...base, status: "skipped", reason: "excluded-by-only" };
  }
  const extension = installedById.get(lookupKey(installation.family, rule.id));
  if (extension === undefined) {
    return { ...base, status: "missing", reason: "not-installed" };
  }
  const versionPart = extension.version === "" ? {} : { installedVersion: extension.version };
  if (extension.bundled === true || rule.minVersion === undefined) {
    return { ...base, status: "ok", ...versionPart };
  }
  const verdict = checkMinVersion(extension.version, rule.minVersion);
  if (verdict === "unparsable") {
    return { ...base, status: "outdated", ...versionPart, reason: "unparsable-version" };
  }
  if (verdict === "below") {
    return { ...base, status: "outdated", ...versionPart, reason: "below-min-version" };
  }
  return { ...base, status: "ok", ...versionPart };
}

export async function runCheck(
  options: CheckOptions,
  registry: AdapterRegistry,
): Promise<CheckReport> {
  const context = createRuntimeContext(options.context);
  const { config, configPath } = await loadConfig({
    configPath: options.configPath,
    context: { cwd: context.cwd, env: context.env },
  });

  const familyAdapters = FAMILY_ORDER.filter((family) => config.editors[family] !== undefined)
    .map((family) => registry.get(family))
    .filter((adapter) => adapter !== undefined);

  const installations: EditorInstallation[] = [];
  for (const adapter of familyAdapters) {
    installations.push(...(await adapter.detect(context)));
  }
  if (installations.length === 0) {
    throw new EnvironmentError(
      "no supported editor installation detected (VS Code family, JetBrains)",
    );
  }

  const results: RuleResult[] = [];
  for (const installation of installations) {
    const adapter = registry.get(installation.family);
    if (adapter === undefined) continue;
    const installedById = new Map<string, InstalledExtension>();
    for (const extension of await adapter.listInstalled(installation, context)) {
      installedById.set(lookupKey(installation.family, extension.id), extension);
    }
    for (const rule of rulesFor(config, installation.family)) {
      results.push(evaluateRule(rule, installation, installedById));
    }
  }

  return {
    configPath: toDisplayPath(context.cwd, configPath),
    installations,
    results,
    ok: results.every((result) => result.status === "ok" || result.status === "skipped"),
  };
}

export async function check(options: CheckOptions = {}): Promise<CheckReport> {
  return runCheck(options, defaultRegistry);
}

export async function detectEditors(
  options: { context?: Partial<RuntimeContext> } = {},
): Promise<EditorInstallation[]> {
  const context = createRuntimeContext(options.context);
  const installations: EditorInstallation[] = [];
  for (const family of FAMILY_ORDER) {
    const adapter = defaultRegistry.get(family);
    if (adapter !== undefined) {
      installations.push(...(await adapter.detect(context)));
    }
  }
  return installations;
}
