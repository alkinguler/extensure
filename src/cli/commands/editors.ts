import { assertEditorsDetected, detectEditors } from "../../core/check.ts";
import type { RuntimeContext } from "../../utils/runtime-context.ts";
import type { CliIo } from "../main.ts";
import { renderEditorsHuman, renderJson } from "../output.ts";

export async function runEditorsCommand(
  options: { json: boolean },
  io: CliIo,
  context: RuntimeContext,
): Promise<number> {
  const installations = await detectEditors({ context });
  assertEditorsDetected(installations);
  io.stdout(options.json ? renderJson({ installations }) : renderEditorsHuman(installations));
  return 0;
}
