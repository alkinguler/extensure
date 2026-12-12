import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { readPluginArchiveDescriptor, readPluginDescriptor } from "../editors/jetbrains/plugins.ts";
import { readZipEntry } from "../utils/zip.ts";
import type { Source, SourceRequest, SourceResolution } from "./types.ts";

type FolderCandidate = { filePath: string; id: string; version: string };

const VSIX_MANIFEST_ENTRY = "extension/package.json";

function hasStringFields(
  value: unknown,
): value is { publisher: string; name: string; version: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "publisher" in value &&
    typeof value.publisher === "string" &&
    "name" in value &&
    typeof value.name === "string" &&
    "version" in value &&
    typeof value.version === "string"
  );
}

function readVsixCandidate(filePath: string, archive: Buffer): FolderCandidate | undefined {
  const manifestBytes = readZipEntry(archive, VSIX_MANIFEST_ENTRY);
  if (manifestBytes === undefined) return undefined;
  const manifest: unknown = JSON.parse(manifestBytes.toString("utf8"));
  if (!hasStringFields(manifest)) return undefined;
  return { filePath, id: `${manifest.publisher}.${manifest.name}`, version: manifest.version };
}

function readJetBrainsCandidate(
  filePath: string,
  archive: Buffer,
  fileExtension: string,
): FolderCandidate | undefined {
  const descriptor =
    fileExtension === ".zip" ? readPluginArchiveDescriptor(archive) : readPluginDescriptor(archive);
  return descriptor === null ? undefined : { filePath, ...descriptor };
}

async function listFolderFiles(folderPath: string): Promise<string[]> {
  try {
    const dirents = await readdir(folderPath, { withFileTypes: true });
    return dirents.filter((dirent) => dirent.isFile()).map((dirent) => dirent.name);
  } catch {
    return [];
  }
}

async function readCandidate(
  request: SourceRequest,
  folderPath: string,
  fileName: string,
): Promise<FolderCandidate | undefined> {
  const fileExtension = path.extname(fileName).toLowerCase();
  const family = request.installation.family;
  const isVscodeArchive = family === "vscode" && fileExtension === ".vsix";
  const isJetBrainsArchive =
    family === "jetbrains" && (fileExtension === ".zip" || fileExtension === ".jar");
  if (!isVscodeArchive && !isJetBrainsArchive) return undefined;
  const filePath = path.resolve(folderPath, fileName);
  try {
    const archive = await readFile(filePath);
    return isVscodeArchive
      ? readVsixCandidate(filePath, archive)
      : readJetBrainsCandidate(filePath, archive, fileExtension);
  } catch {
    // An unreadable file or a corrupt archive is skipped, never thrown out of resolve.
    return undefined;
  }
}

function matchesRule(request: SourceRequest, candidateId: string): boolean {
  return request.installation.family === "vscode"
    ? candidateId.toLowerCase() === request.ruleId.toLowerCase()
    : candidateId === request.ruleId;
}

async function resolveFromFolder(request: SourceRequest): Promise<SourceResolution> {
  const folderPath = request.config.folderPath;
  if (folderPath === undefined) return { found: false, error: "not-found" };
  const { versionPolicy } = request;
  let bestCandidate: FolderCandidate | undefined;
  for (const fileName of await listFolderFiles(folderPath)) {
    const candidate = await readCandidate(request, folderPath, fileName);
    if (candidate === undefined || !matchesRule(request, candidate.id)) continue;
    if (!versionPolicy.satisfiesMinVersion(candidate.version, request.minVersion)) continue;
    if (
      bestCandidate === undefined ||
      versionPolicy.compare(candidate.version, bestCandidate.version) > 0
    ) {
      bestCandidate = candidate;
    }
  }
  if (bestCandidate === undefined) return { found: false, error: "not-found" };
  return {
    found: true,
    artifact: {
      source: "folder",
      kind: "file",
      ruleId: request.ruleId,
      filePath: bestCandidate.filePath,
      version: bestCandidate.version,
    },
    release: async () => {},
  };
}

export const folderSource: Source = {
  kind: "folder",
  isConfigured: (_family, config) => config.folderPath !== undefined,
  resolve: resolveFromFolder,
};
