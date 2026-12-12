import { EnvironmentError } from "../../config/errors.ts";
import { detectEditors } from "../../core/check.ts";
import type { RuntimeContext } from "../../utils/platform.ts";
import type { CliIo } from "../main.ts";
import { renderEditorsHuman, renderJson } from "../output.ts";

export async function runEditorsCommand(
  options: { json: boolean },
  io: CliIo,
  context: RuntimeContext,
): Promise<number> {
  const installations = await detectEditors({ context });
  if (installations.length === 0) {
    throw new EnvironmentError(
      "no supported editor installation detected (VS Code family, JetBrains)",
    );
  }
  io.stdout(options.json ? renderJson({ installations }) : renderEditorsHuman(installations));
  return 0;
}
