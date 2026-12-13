import path from "node:path";

export type SupportedPlatform = "win32" | "darwin" | "linux";

export function toSupportedPlatform(platformName: string): SupportedPlatform {
  return platformName === "win32" || platformName === "darwin" ? platformName : "linux";
}

export function pathApiFor(platform: SupportedPlatform): path.PlatformPath {
  return platform === "win32" ? path.win32 : path.posix;
}

export function pathListSeparator(platform: SupportedPlatform): ";" | ":" {
  return platform === "win32" ? ";" : ":";
}
