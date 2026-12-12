import { writeFile } from "node:fs/promises";
import { z } from "zod";
import { configSchema } from "../src/config/schema.ts";

const jsonSchema = z.toJSONSchema(configSchema);
await writeFile(
  new URL("../schema.json", import.meta.url),
  `${JSON.stringify(jsonSchema, null, 2)}\n`,
);
process.stdout.write("generate-schema: wrote schema.json\n");
