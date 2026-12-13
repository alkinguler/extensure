import { EnvironmentError } from "../config/errors.ts";
import { loadConfig, toDisplayPath } from "../config/load.ts";
import type { ExtensureConfig } from "../config/schema.ts";
import { defaultRegistry } from "../editors/registry.ts";
import type { AdapterRegistry } from "../editors/registry.ts";
import type {
  EditorAdapter,
  EditorFamily,
  EditorInstallation,
  InstalledExtension,
} from "../editors/types.ts";
import { createRuntimeContext } from "../utils/runtime-context.ts";
import type { RuntimeContext } from "../utils/runtime-context.ts";
import type { CheckOptions, CheckReport, RuleResult } from "./types.ts";
import { checkMinVersion } from "./version.ts";
import type { MinVersionVerdict } from "./version.ts";

type Rule = { id: string; minVersion?: string; only?: readonly string[] };

type VersionFinding = Pick<RuleResult, "status" | "installedVersion" | "reason">;

export const FAMILY_ORDER: readonly EditorFamily[] = ["vscode", "jetbrains"];

const OUTDATED_REASONS: Readonly<Record<Exclude<MinVersionVerdict, "ok">, string>> = {
  unparsable: "unparsable-version",
  below: "below-min-version",
};

// VS Code extension ids are case-insensitive; JetBrains plugin ids are not.
export function lookupKey(family: EditorFamily, extensionId: string): string {
  return family === "vscode" ? extensionId.toLowerCase() : extensionId;
}

// A rule needs no action when it is satisfied or does not apply to the installation.
export function needsNoAction(result: RuleResult): boolean {
  return result.status === "ok" || result.status === "skipped";
}

export function assertEditorsDetected(installations: EditorInstallation[]): void {
  if (installations.length === 0) {
    throw new EnvironmentError(
      "no supported editor installation detected (VS Code family, JetBrains)",
    );
  }
}

function rulesFor(config: ExtensureConfig, family: EditorFamily): Rule[] {
  return config.editors[family]?.required ?? [];
}

function isExcludedByOnly(rule: Rule, installation: EditorInstallation): boolean {
  return rule.only !== undefined && !rule.only.includes(installation.kind);
}

function evaluateVersion(rule: Rule, extension: InstalledExtension): VersionFinding {
  const versionPart = extension.version === "" ? {} : { installedVersion: extension.version };
  // A bundled plugin ships with the IDE, so its version is never checked.
  const verdict: MinVersionVerdict =
    extension.bundled === true || rule.minVersion === undefined
      ? "ok"
      : checkMinVersion(extension.version, rule.minVersion);
  return verdict === "ok"
    ? { status: "ok", ...versionPart }
    : { status: "outdated", ...versionPart, reason: OUTDATED_REASONS[verdict] };
}

function evaluateRule(
  rule: Rule,
  installation: EditorInstallation,
  installedById: Map<string, InstalledExtension>,
): RuleResult {
  const base = { ruleId: rule.id, installation };
  if (isExcludedByOnly(rule, installation)) {
    return { ...base, status: "skipped", reason: "excluded-by-only" };
  }
  const extension = installedById.get(lookupKey(installation.family, rule.id));
  if (extension === undefined) {
    return { ...base, status: "missing", reason: "not-installed" };
  }
  return { ...base, ...evaluateVersion(rule, extension) };
}

async function detectFamilies(
  families: readonly EditorFamily[],
  registry: AdapterRegistry,
  context: RuntimeContext,
): Promise<EditorInstallation[]> {
  const installations: EditorInstallation[] = [];
  for (const family of families) {
    const adapter = registry.get(family);
    if (adapter !== undefined) installations.push(...(await adapter.detect(context)));
  }
  return installations;
}

async function installedIndex(
  adapter: EditorAdapter,
  installation: EditorInstallation,
  context: RuntimeContext,
): Promise<Map<string, InstalledExtension>> {
  const installed = await adapter.listInstalled(installation, context);
  return new Map(
    installed.map((extension) => [lookupKey(installation.family, extension.id), extension]),
  );
}

async function checkInstallations(
  installations: EditorInstallation[],
  config: ExtensureConfig,
  registry: AdapterRegistry,
  context: RuntimeContext,
): Promise<RuleResult[]> {
  const results: RuleResult[] = [];
  for (const installation of installations) {
    const adapter = registry.get(installation.family);
    if (adapter === undefined) continue;
    const installedById = await installedIndex(adapter, installation, context);
    for (const rule of rulesFor(config, installation.family)) {
      results.push(evaluateRule(rule, installation, installedById));
    }
  }
  return results;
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
  const configuredFamilies = FAMILY_ORDER.filter((family) => config.editors[family] !== undefined);
  const installations = await detectFamilies(configuredFamilies, registry, context);
  assertEditorsDetected(installations);
  const results = await checkInstallations(installations, config, registry, context);
  return {
    configPath: toDisplayPath(context.cwd, configPath),
    installations,
    results,
    ok: results.every(needsNoAction),
  };
}

export async function check(options: CheckOptions = {}): Promise<CheckReport> {
  return runCheck(options, defaultRegistry);
}

export async function detectEditors(
  options: { context?: Partial<RuntimeContext> } = {},
): Promise<EditorInstallation[]> {
  const context = createRuntimeContext(options.context);
  return detectFamilies(FAMILY_ORDER, defaultRegistry, context);
}
