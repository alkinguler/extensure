import type { EditorInstallation, InstallOutcome } from "../editors/types.ts";
import type { RuntimeContext } from "../utils/platform.ts";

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

export async function install(_options: InstallOptions = {}): Promise<InstallReport> {
  throw new Error("install() is implemented in step 12");
}
