import type { EditorInstallation, InstallOutcome } from "../editors/types.ts";
import type { RuntimeContext } from "../utils/runtime-context.ts";

export type CheckOptions = {
  configPath?: string;
  offline?: boolean;
  context?: Partial<RuntimeContext>;
};

export type RuleResult = {
  ruleId: string;
  installation: EditorInstallation;
  status: "ok" | "missing" | "outdated" | "skipped";
  installedVersion?: string;
  reason?: string;
};

export type CheckReport = {
  configPath: string;
  installations: EditorInstallation[];
  results: RuleResult[];
  ok: boolean;
};

export type InstallOptions = {
  configPath?: string;
  offline?: boolean;
  dryRun?: boolean;
  context?: Partial<RuntimeContext>;
};

export type InstallReport = {
  configPath: string;
  dryRun: boolean;
  installations: EditorInstallation[];
  outcomes: InstallOutcome[];
  ok: boolean;
};
