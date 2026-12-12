import type { SourceKind } from "../config/schema.ts";

export type InstallArtifact = {
  source: SourceKind;
  kind: "delegated" | "file";
  ruleId: string;
  filePath?: string;
  version?: string;
};
