import type { SourceKind } from "../config/schema.ts";
import type { InstallArtifact } from "../sources/types.ts";
import type { RuntimeContext } from "../utils/runtime-context.ts";

export type EditorFamily = "vscode" | "jetbrains";

export type EditorInstallation = {
  family: EditorFamily;
  kind: string;
  name: string;
  version: string;
  cliPath?: string;
  pluginsDir?: string;
  productCode?: string;
  buildNumber?: string;
};

export type InstalledExtension = { id: string; version: string; bundled?: boolean };

export type InstallAttempt = { source: SourceKind; error?: string };

export type InstallOutcome = {
  ruleId: string;
  installation: EditorInstallation;
  source: SourceKind | null;
  status: "installed" | "failed" | "skipped" | "already-ok";
  restartRequired: boolean;
  attempts: InstallAttempt[];
};

export type EditorAdapter = {
  readonly family: EditorFamily;
  detect(context: RuntimeContext): Promise<EditorInstallation[]>;
  listInstalled(
    installation: EditorInstallation,
    context: RuntimeContext,
  ): Promise<InstalledExtension[]>;
  install(
    installation: EditorInstallation,
    artifact: InstallArtifact,
    context: RuntimeContext,
  ): Promise<InstallOutcome>;
};
