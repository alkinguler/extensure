import type { SourceKind } from "../config/schema.ts";
import type { EditorInstallation } from "../editors/types.ts";
import type { RuntimeContext } from "../utils/runtime-context.ts";

export type InstallArtifact =
  | { source: SourceKind; kind: "delegated"; ruleId: string; version?: string }
  | { source: SourceKind; kind: "file"; ruleId: string; filePath: string; version?: string };

export type VersionPolicy = {
  compare: (leftVersion: string, rightVersion: string) => number;
  satisfiesMinVersion: (installedVersion: string, minVersion: string | undefined) => boolean;
};

export type ResolvedSourceConfig = {
  registry: { vscode?: string; jetbrains?: string };
  folderPath?: string; // absolute; the install engine (step 12) resolves config.folder against the config file's directory (§4)
};

export type SourceRequest = {
  ruleId: string;
  minVersion?: string;
  installation: EditorInstallation;
  config: ResolvedSourceConfig;
  versionPolicy: VersionPolicy;
  context: RuntimeContext;
};

export type SourceResolution =
  | { found: true; artifact: InstallArtifact; release: () => Promise<void> }
  // error: machine-readable code from §5 "Source contracts"; detail: stderr diagnostic, always built
  // from redactUrl(...), never from a raw URL.
  | { found: false; error: string; detail?: string };

export type SourceFailure = Extract<SourceResolution, { found: false }>;

export type Source = {
  kind: SourceKind;
  isConfigured: (family: EditorInstallation["family"], config: ResolvedSourceConfig) => boolean;
  resolve: (request: SourceRequest) => Promise<SourceResolution>;
};
