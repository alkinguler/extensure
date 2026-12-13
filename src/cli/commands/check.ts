import { check } from "../../core/check.ts";
import type { RuntimeContext } from "../../utils/runtime-context.ts";
import type { CliIo } from "../main.ts";
import { renderCheckHuman, renderJson, useColor } from "../output.ts";

export type CheckCommandOptions = { configPath?: string; offline: boolean; json: boolean };

export async function runCheckCommand(
  options: CheckCommandOptions,
  io: CliIo,
  context: RuntimeContext,
): Promise<number> {
  const report = await check({ configPath: options.configPath, offline: options.offline, context });
  io.stdout(
    options.json
      ? renderJson(report)
      : renderCheckHuman(report, { color: useColor(io, context.env) }),
  );
  return report.ok ? 0 : 1;
}
