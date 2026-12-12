export type MinVersionVerdict = "ok" | "below" | "unparsable";

export function parseVersion(versionText: string): number[] | undefined {
  const withoutSuffix = versionText.trim().split(/[-+]/)[0] ?? "";
  if (withoutSuffix === "") return undefined;
  const segments = withoutSuffix.split(".");
  if (segments.some((segment) => !/^\d+$/.test(segment))) return undefined;
  return segments.map(Number);
}

export function compareVersions(left: number[], right: number[]): -1 | 0 | 1 {
  const segmentCount = Math.max(left.length, right.length);
  for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex += 1) {
    const leftSegment = left[segmentIndex] ?? 0;
    const rightSegment = right[segmentIndex] ?? 0;
    if (leftSegment < rightSegment) return -1;
    if (leftSegment > rightSegment) return 1;
  }
  return 0;
}

export function checkMinVersion(installedVersion: string, minVersion: string): MinVersionVerdict {
  const installed = parseVersion(installedVersion);
  const minimum = parseVersion(minVersion);
  if (installed === undefined || minimum === undefined) return "unparsable";
  return compareVersions(installed, minimum) < 0 ? "below" : "ok";
}
