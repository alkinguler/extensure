import { loadConfig } from "../config/load.ts";
import { DEFAULT_SOURCES } from "../config/schema.ts";
import type { ExtensureConfig, SourceKind } from "../config/schema.ts";
import { defaultRegistry } from "../editors/registry.ts";
import type { AdapterRegistry } from "../editors/registry.ts";
import type { InstallAttempt, InstallOutcome } from "../editors/types.ts";
import { folderSource } from "../sources/folder.ts";
import { marketplaceSource } from "../sources/marketplace.ts";
import { registrySource } from "../sources/registry.ts";
import type { ResolvedSourceConfig, Source, VersionPolicy } from "../sources/types.ts";
import { createRuntimeContext } from "../utils/runtime-context.ts";
import type { RuntimeContext } from "../utils/runtime-context.ts";
import { needsNoAction, runCheck } from "./check.ts";
import type { InstallOptions, InstallReport, RuleResult } from "./types.ts";
import { checkMinVersion, compareVersions, parseVersion } from "./version.ts";

type InstallPlan = {
  config: ExtensureConfig;
  sourceOrder: readonly SourceKind[];
  sourceConfig: ResolvedSourceConfig;
  versionPolicy: VersionPolicy;
  registry: AdapterRegistry;
  context: RuntimeContext;
  offline: boolean;
  dryRun: boolean;
};

type SourceRun =
  | { installed: true; restartRequired: boolean }
  | { installed: false; attempts: InstallAttempt[] };

const SOURCES: Record<SourceKind, Source> = {
  marketplace: marketplaceSource,
  registry: registrySource,
  folder: folderSource,
};

const NETWORK_SOURCES: ReadonlySet<SourceKind> = new Set(["marketplace", "registry"]);

function buildVersionPolicy(): VersionPolicy {
  return {
    compare: (leftVersion, rightVersion) =>
      compareVersions(parseVersion(leftVersion) ?? [], parseVersion(rightVersion) ?? []),
    satisfiesMinVersion: (installedVersion, minVersion) =>
      minVersion === undefined || checkMinVersion(installedVersion, minVersion) === "ok",
  };
}

type OutcomeFields = Pick<InstallOutcome, "source" | "status" | "attempts"> & {
  restartRequired?: boolean;
};

function buildOutcome(result: RuleResult, fields: OutcomeFields): InstallOutcome {
  return {
    ruleId: result.ruleId,
    installation: result.installation,
    source: fields.source,
    status: fields.status,
    restartRequired: fields.restartRequired ?? false,
    attempts: fields.attempts,
  };
}

function minVersionFor(config: ExtensureConfig, result: RuleResult): string | undefined {
  const rules = config.editors[result.installation.family]?.required ?? [];
  return rules.find((rule) => rule.id === result.ruleId)?.minVersion;
}

// Why a source cannot be tried for this installation, or undefined when it can.
function unavailableReason(
  sourceKind: SourceKind,
  result: RuleResult,
  plan: InstallPlan,
): string | undefined {
  if (plan.offline && NETWORK_SOURCES.has(sourceKind)) return "offline";
  const configured = SOURCES[sourceKind].isConfigured(
    result.installation.family,
    plan.sourceConfig,
  );
  return configured ? undefined : "not-configured";
}

async function installFromSource(
  sourceKind: SourceKind,
  result: RuleResult,
  plan: InstallPlan,
): Promise<SourceRun> {
  const resolution = await SOURCES[sourceKind].resolve({
    ruleId: result.ruleId,
    minVersion: minVersionFor(plan.config, result),
    installation: result.installation,
    config: plan.sourceConfig,
    versionPolicy: plan.versionPolicy,
    context: plan.context,
  });
  if (!resolution.found) {
    return { installed: false, attempts: [{ source: sourceKind, error: resolution.error }] };
  }
  const adapter = plan.registry.get(result.installation.family);
  if (adapter === undefined) {
    await resolution.release();
    return { installed: false, attempts: [{ source: sourceKind, error: "not-supported" }] };
  }
  let adapterOutcome: InstallOutcome;
  try {
    adapterOutcome = await adapter.install(result.installation, resolution.artifact, plan.context);
  } finally {
    await resolution.release();
  }
  return adapterOutcome.status === "installed"
    ? { installed: true, restartRequired: adapterOutcome.restartRequired }
    : { installed: false, attempts: adapterOutcome.attempts };
}

// Sources are tried in config order; the first that installs wins, every failure is recorded.
async function installFromSources(result: RuleResult, plan: InstallPlan): Promise<InstallOutcome> {
  const attempts: InstallAttempt[] = [];
  let lastSourceTried: SourceKind | null = null;
  for (const sourceKind of plan.sourceOrder) {
    const reason = unavailableReason(sourceKind, result, plan);
    if (reason !== undefined) {
      attempts.push({ source: sourceKind, error: reason });
      continue;
    }
    lastSourceTried = sourceKind;
    const sourceRun = await installFromSource(sourceKind, result, plan);
    if (sourceRun.installed) {
      return buildOutcome(result, {
        source: sourceKind,
        status: "installed",
        restartRequired: sourceRun.restartRequired,
        attempts: [...attempts, { source: sourceKind }],
      });
    }
    attempts.push(...sourceRun.attempts);
  }
  return buildOutcome(result, { source: lastSourceTried, status: "failed", attempts });
}

// A dry run names the source that would be tried first and touches nothing.
function dryRunOutcome(result: RuleResult, plan: InstallPlan): InstallOutcome {
  const unavailable: InstallAttempt[] = [];
  for (const sourceKind of plan.sourceOrder) {
    const reason = unavailableReason(sourceKind, result, plan);
    if (reason === undefined) {
      return buildOutcome(result, { source: sourceKind, status: "skipped", attempts: [] });
    }
    unavailable.push({ source: sourceKind, error: reason });
  }
  return buildOutcome(result, { source: null, status: "skipped", attempts: unavailable });
}

function noActionOutcome(result: RuleResult): InstallOutcome {
  const status = result.status === "ok" ? "already-ok" : "skipped";
  return buildOutcome(result, { source: null, status, attempts: [] });
}

async function installRule(result: RuleResult, plan: InstallPlan): Promise<InstallOutcome> {
  if (needsNoAction(result)) return noActionOutcome(result);
  return plan.dryRun ? dryRunOutcome(result, plan) : installFromSources(result, plan);
}

function buildInstallPlan(
  config: ExtensureConfig,
  context: RuntimeContext,
  modes: { offline: boolean; dryRun: boolean },
): InstallPlan {
  return {
    config,
    sourceOrder: config.sources ?? DEFAULT_SOURCES,
    // loadConfig has already resolved config.folder against the config file's directory.
    sourceConfig: {
      registry: { ...config.registry },
      ...(config.folder === undefined ? {} : { folderPath: config.folder }),
    },
    versionPolicy: buildVersionPolicy(),
    registry: defaultRegistry,
    context,
    ...modes,
  };
}

export async function install(options: InstallOptions = {}): Promise<InstallReport> {
  const context = createRuntimeContext(options.context);
  const offline = options.offline ?? false;
  const dryRun = options.dryRun ?? false;
  const checkReport = await runCheck(
    { configPath: options.configPath, offline, context },
    defaultRegistry,
  );
  const { config } = await loadConfig({
    configPath: options.configPath,
    context: { cwd: context.cwd, env: context.env },
  });
  const plan = buildInstallPlan(config, context, { offline, dryRun });

  const outcomes: InstallOutcome[] = [];
  for (const result of checkReport.results) {
    outcomes.push(await installRule(result, plan));
  }
  return {
    configPath: checkReport.configPath,
    dryRun,
    installations: checkReport.installations,
    outcomes,
    ok: outcomes.every((outcome) => outcome.status !== "failed"),
  };
}
