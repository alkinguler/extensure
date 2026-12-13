import path from "node:path";

import { isDefined } from "../../utils/guards.ts";
import type { SupportedPlatform } from "../../utils/platform.ts";
import type { RuntimeContext } from "../../utils/runtime-context.ts";

export type VscodeVariant = {
  kind: string;
  cliName: string;
  displayName: string;
  windowsDirectory: string;
  macAppName: string;
};

export const VSCODE_VARIANTS: readonly VscodeVariant[] = [
  {
    kind: "vscode",
    cliName: "code",
    displayName: "Visual Studio Code",
    windowsDirectory: "Microsoft VS Code",
    macAppName: "Visual Studio Code",
  },
  {
    kind: "vscode-insiders",
    cliName: "code-insiders",
    displayName: "Visual Studio Code - Insiders",
    windowsDirectory: "Microsoft VS Code Insiders",
    macAppName: "Visual Studio Code - Insiders",
  },
  {
    kind: "cursor",
    cliName: "cursor",
    displayName: "Cursor",
    windowsDirectory: "Cursor",
    macAppName: "Cursor",
  },
  {
    kind: "vscodium",
    cliName: "codium",
    displayName: "VSCodium",
    windowsDirectory: "VSCodium",
    macAppName: "VSCodium",
  },
  {
    kind: "windsurf",
    cliName: "windsurf",
    displayName: "Windsurf",
    windowsDirectory: "Windsurf",
    macAppName: "Windsurf",
  },
];

type CliPathLocator = (variant: VscodeVariant, context: RuntimeContext) => string[];

function windowsCliPaths(variant: VscodeVariant, context: RuntimeContext): string[] {
  const localAppData = context.env.LOCALAPPDATA;
  const windowsRoots = [
    localAppData === undefined ? undefined : path.win32.join(localAppData, "Programs"),
    context.env.ProgramFiles,
  ];
  return windowsRoots
    .filter(isDefined)
    .map((rootDirectory) =>
      path.win32.join(rootDirectory, variant.windowsDirectory, "bin", `${variant.cliName}.cmd`),
    );
}

function macCliPaths(variant: VscodeVariant): string[] {
  const appDirectory = path.posix.join("/Applications", `${variant.macAppName}.app`);
  return [path.posix.join(appDirectory, "Contents", "Resources", "app", "bin", variant.cliName)];
}

function linuxCliPaths(variant: VscodeVariant): string[] {
  return [
    path.posix.join("/usr/bin", variant.cliName),
    path.posix.join("/snap/bin", variant.cliName),
  ];
}

// Where each platform's installer puts a variant's CLI, besides the directories on PATH.
const KNOWN_CLI_PATHS: Readonly<Record<SupportedPlatform, CliPathLocator>> = {
  win32: windowsCliPaths,
  darwin: macCliPaths,
  linux: linuxCliPaths,
};

export function knownCliPaths(variant: VscodeVariant, context: RuntimeContext): string[] {
  return KNOWN_CLI_PATHS[context.platform](variant, context);
}
