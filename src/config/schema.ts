import { z } from "zod";

const vscodeKinds = ["vscode", "vscode-insiders", "cursor", "vscodium", "windsurf"] as const;
const jetbrainsKinds = [
  "intellij",
  "webstorm",
  "pycharm",
  "phpstorm",
  "goland",
  "rubymine",
  "clion",
  "rider",
  "datagrip",
  "rustrover",
  "android-studio",
] as const;

export const DEFAULT_SOURCES = ["marketplace", "registry", "folder"] as const;

const sourceKind = z.enum(DEFAULT_SOURCES);

const vscodeRule = z.strictObject({
  id: z.string().min(1),
  minVersion: z.string().min(1).optional(),
  only: z.array(z.enum(vscodeKinds)).optional(),
});

const jetbrainsRule = z.strictObject({
  id: z.string().min(1),
  minVersion: z.string().min(1).optional(),
  only: z.array(z.enum(jetbrainsKinds)).optional(),
});

export const configSchema = z.strictObject({
  $schema: z.string().optional(),
  sources: z
    .array(sourceKind)
    .refine((sourceList) => new Set(sourceList).size === sourceList.length, {
      error: "duplicate source",
    })
    .optional(),
  registry: z
    .strictObject({ vscode: z.url().optional(), jetbrains: z.url().optional() })
    .optional(),
  folder: z.string().min(1).optional(),
  editors: z.strictObject({
    vscode: z.strictObject({ required: z.array(vscodeRule) }).optional(),
    jetbrains: z.strictObject({ required: z.array(jetbrainsRule) }).optional(),
  }),
});

export type ExtensureConfig = z.infer<typeof configSchema>;
export type SourceKind = z.infer<typeof sourceKind>;

export function defineConfig(config: ExtensureConfig): ExtensureConfig {
  return config;
}
