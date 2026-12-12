import { pathApiFor } from "../../utils/platform.ts";
import type { RuntimeContext } from "../../utils/platform.ts";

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

export function knownCliPaths(variant: VscodeVariant, context: RuntimeContext): string[] {
  const pathApi = pathApiFor(context.platform);
  if (context.platform === "win32") {
    const windowsRoots = [
      context.env.LOCALAPPDATA === undefined
        ? undefined
        : pathApi.join(context.env.LOCALAPPDATA, "Programs"),
      context.env.ProgramFiles,
    ];
    return windowsRoots
      .filter((rootDirectory): rootDirectory is string => rootDirectory !== undefined)
      .map((rootDirectory) =>
        pathApi.join(rootDirectory, variant.windowsDirectory, "bin", `${variant.cliName}.cmd`),
      );
  }
  if (context.platform === "darwin") {
    return [
      pathApi.join(
        "/Applications",
        `${variant.macAppName}.app`,
        "Contents",
        "Resources",
        "app",
        "bin",
        variant.cliName,
      ),
    ];
  }
  return [pathApi.join("/usr/bin", variant.cliName), pathApi.join("/snap/bin", variant.cliName)];
}
