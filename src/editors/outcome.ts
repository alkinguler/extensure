import type { InstallArtifact } from "../sources/types.ts";
import type { EditorInstallation, InstallOutcome } from "./types.ts";

export function installedOutcome(
  installation: EditorInstallation,
  artifact: InstallArtifact,
  restartRequired: boolean,
): InstallOutcome {
  return {
    ruleId: artifact.ruleId,
    installation,
    source: artifact.source,
    status: "installed",
    restartRequired,
    attempts: [{ source: artifact.source }],
  };
}

export function failedOutcome(
  installation: EditorInstallation,
  artifact: InstallArtifact,
  error: string,
): InstallOutcome {
  return {
    ruleId: artifact.ruleId,
    installation,
    source: artifact.source,
    status: "failed",
    restartRequired: false,
    attempts: [{ source: artifact.source, error }],
  };
}
