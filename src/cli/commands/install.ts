import { install } from "../../core/install.ts";
import type { RuntimeContext } from "../../utils/runtime-context.ts";
import type { CliIo } from "../main.ts";
import { renderInstallDiagnostics, renderInstallHuman, renderJson, useColor } from "../output.ts";

export type InstallCommandOptions = {
  configPath?: string;
  offline: boolean;
  dryRun: boolean;
  json: boolean;
};

export async function runInstallCommand(
  options: InstallCommandOptions,
  io: CliIo,
  context: RuntimeContext,
): Promise<number> {
  const report = await install({
    configPath: options.configPath,
    offline: options.offline,
    dryRun: options.dryRun,
    context,
  });
  const diagnostics = renderInstallDiagnostics(report);
  if (diagnostics !== "") io.stderr(diagnostics);
  io.stdout(
    options.json
      ? renderJson(report)
      : renderInstallHuman(report, { color: useColor(io, context.env) }),
  );
  return report.ok ? 0 : 1;
}
