import path from "node:path";

import { loadConfig } from "../config/load.ts";
import { DEFAULT_SOURCES } from "../config/schema.ts";
import type { ExtensureConfig, SourceKind } from "../config/schema.ts";
import { defaultRegistry } from "../editors/registry.ts";
import type { AdapterRegistry } from "../editors/registry.ts";
import type { EditorInstallation, InstallAttempt, InstallOutcome } from "../editors/types.ts";
import { folderSource } from "../sources/folder.ts";
import { marketplaceSource } from "../sources/marketplace.ts";
import { registrySource } from "../sources/registry.ts";
import type { ResolvedSourceConfig, Source, VersionPolicy } from "../sources/types.ts";
import { createRuntimeContext } from "../utils/platform.ts";
import type { RuntimeContext } from "../utils/platform.ts";
import { runCheck } from "./check.ts";
import type { RuleResult } from "./check.ts";
import { checkMinVersion, compareVersions, parseVersion } from "./version.ts";

export interface InstallOptions {
  configPath?: string;
  offline?: boolean;
  dryRun?: boolean;
  context?: Partial<RuntimeContext>;
}

export interface InstallReport {
  configPath: string;
  dryRun: boolean;
  installations: EditorInstallation[];
  outcomes: InstallOutcome[];
  ok: boolean;
}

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

function buildOutcome(
  result: RuleResult,
  fields: Pick<InstallOutcome, "source" | "status" | "restartRequired" | "attempts">,
): InstallOutcome {
  return {
    ruleId: result.ruleId,
    installation: result.installation,
    source: fields.source,
    status: fields.status,
    restartRequired: fields.restartRequired,
    attempts: fields.attempts,
  };
}

function minVersionFor(config: ExtensureConfig, result: RuleResult): string | undefined {
  const rules = config.editors[result.installation.family]?.required ?? [];
  return rules.find((rule) => rule.id === result.ruleId)?.minVersion;
}

async function installRule(result: RuleResult, plan: InstallPlan): Promise<InstallOutcome> {
  if (result.status === "ok" || result.status === "skipped") {
    return buildOutcome(result, {
      source: null,
      status: result.status === "ok" ? "already-ok" : "skipped",
      restartRequired: false,
      attempts: [],
    });
  }

  const family = result.installation.family;
  const attempts: InstallAttempt[] = [];
  let lastSourceTried: SourceKind | null = null;
  for (const sourceKind of plan.sourceOrder) {
    const source = SOURCES[sourceKind];
    if (plan.offline && NETWORK_SOURCES.has(sourceKind)) {
      attempts.push({ source: sourceKind, error: "offline" });
      continue;
    }
    if (!source.isConfigured(family, plan.sourceConfig)) {
      attempts.push({ source: sourceKind, error: "not-configured" });
      continue;
    }
    if (plan.dryRun) {
      return buildOutcome(result, {
        source: sourceKind,
        status: "skipped",
        restartRequired: false,
        attempts: [],
      });
    }

    lastSourceTried = sourceKind;
    const resolution = await source.resolve({
      ruleId: result.ruleId,
      minVersion: minVersionFor(plan.config, result),
      installation: result.installation,
      config: plan.sourceConfig,
      versionPolicy: plan.versionPolicy,
      context: plan.context,
    });
    if (!resolution.found) {
      attempts.push({ source: sourceKind, error: resolution.error });
      continue;
    }
    const adapter = plan.registry.get(family);
    if (adapter === undefined) {
      await resolution.release();
      attempts.push({ source: sourceKind, error: "not-supported" });
      continue;
    }
    let adapterOutcome: InstallOutcome;
    try {
      adapterOutcome = await adapter.install(
        result.installation,
        resolution.artifact,
        plan.context,
      );
    } finally {
      await resolution.release();
    }
    if (adapterOutcome.status === "installed") {
      return buildOutcome(result, {
        source: sourceKind,
        status: "installed",
        restartRequired: adapterOutcome.restartRequired,
        attempts: [...attempts, { source: sourceKind }],
      });
    }
    attempts.push(...adapterOutcome.attempts);
  }

  return buildOutcome(result, {
    source: plan.dryRun ? null : lastSourceTried,
    status: plan.dryRun ? "skipped" : "failed",
    restartRequired: false,
    attempts,
  });
}

export async function install(options: InstallOptions = {}): Promise<InstallReport> {
  const context = createRuntimeContext(options.context);
  const offline = options.offline ?? false;
  const dryRun = options.dryRun ?? false;
  const checkReport = await runCheck(
    { configPath: options.configPath, offline, context },
    defaultRegistry,
  );
  const { config, configPath: absoluteConfigPath } = await loadConfig({
    configPath: options.configPath,
    context: { cwd: context.cwd, env: context.env },
  });

  const sourceConfig: ResolvedSourceConfig = {
    registry: { ...config.registry },
    ...(config.folder === undefined
      ? {}
      : { folderPath: path.resolve(path.dirname(absoluteConfigPath), config.folder) }),
  };
  const plan: InstallPlan = {
    config,
    sourceOrder: config.sources ?? DEFAULT_SOURCES,
    sourceConfig,
    versionPolicy: buildVersionPolicy(),
    registry: defaultRegistry,
    context,
    offline,
    dryRun,
  };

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
