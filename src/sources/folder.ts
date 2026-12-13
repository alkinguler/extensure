import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { readPluginFileDescriptor } from "../editors/jetbrains/plugins.ts";
import type { EditorFamily } from "../editors/types.ts";
import { hasStringFields, maxBy } from "../utils/guards.ts";
import { readZipEntry } from "../utils/zip.ts";
import type { Source, SourceRequest, SourceResolution } from "./types.ts";

type FolderCandidate = { filePath: string; id: string; version: string };

type CandidateReader = (filePath: string, archive: Buffer) => FolderCandidate | undefined;

const VSIX_MANIFEST_ENTRY = "extension/package.json";

function readVsixCandidate(filePath: string, archive: Buffer): FolderCandidate | undefined {
  const manifestBytes = readZipEntry(archive, VSIX_MANIFEST_ENTRY);
  if (manifestBytes === undefined) return undefined;
  const manifest: unknown = JSON.parse(manifestBytes.toString("utf8"));
  if (!hasStringFields(manifest, ["publisher", "name", "version"])) return undefined;
  return { filePath, id: `${manifest.publisher}.${manifest.name}`, version: manifest.version };
}

function readJetBrainsCandidate(filePath: string, archive: Buffer): FolderCandidate | undefined {
  const descriptor = readPluginFileDescriptor(filePath, archive);
  return descriptor === null ? undefined : { filePath, ...descriptor };
}

// Which file extensions each editor family installs from, and how each one is read.
const CANDIDATE_READERS: Readonly<Record<EditorFamily, ReadonlyMap<string, CandidateReader>>> = {
  vscode: new Map([[".vsix", readVsixCandidate]]),
  jetbrains: new Map([
    [".zip", readJetBrainsCandidate],
    [".jar", readJetBrainsCandidate],
  ]),
};

async function listFolderFiles(folderPath: string): Promise<string[]> {
  try {
    const dirents = await readdir(folderPath, { withFileTypes: true });
    return dirents.filter((dirent) => dirent.isFile()).map((dirent) => dirent.name);
  } catch {
    return [];
  }
}

async function readCandidate(
  family: EditorFamily,
  folderPath: string,
  fileName: string,
): Promise<FolderCandidate | undefined> {
  const readCandidateFile = CANDIDATE_READERS[family].get(path.extname(fileName).toLowerCase());
  if (readCandidateFile === undefined) return undefined;
  const filePath = path.resolve(folderPath, fileName);
  try {
    return readCandidateFile(filePath, await readFile(filePath));
  } catch {
    // An unreadable file or a corrupt archive is skipped, never thrown out of resolve.
    return undefined;
  }
}

async function readCandidates(
  family: EditorFamily,
  folderPath: string,
): Promise<FolderCandidate[]> {
  const candidates: FolderCandidate[] = [];
  for (const fileName of await listFolderFiles(folderPath)) {
    const candidate = await readCandidate(family, folderPath, fileName);
    if (candidate !== undefined) candidates.push(candidate);
  }
  return candidates;
}

// VS Code ids are case-insensitive; JetBrains plugin ids are not.
function matchesRule(request: SourceRequest, candidateId: string): boolean {
  return request.installation.family === "vscode"
    ? candidateId.toLowerCase() === request.ruleId.toLowerCase()
    : candidateId === request.ruleId;
}

function newestMatchingCandidate(
  candidates: FolderCandidate[],
  request: SourceRequest,
): FolderCandidate | undefined {
  const { versionPolicy } = request;
  const matchingCandidates = candidates.filter(
    (candidate) =>
      matchesRule(request, candidate.id) &&
      versionPolicy.satisfiesMinVersion(candidate.version, request.minVersion),
  );
  return maxBy(matchingCandidates, (left, right) =>
    versionPolicy.compare(left.version, right.version),
  );
}

async function resolveFromFolder(request: SourceRequest): Promise<SourceResolution> {
  const folderPath = request.config.folderPath;
  if (folderPath === undefined) return { found: false, error: "not-found" };
  const candidates = await readCandidates(request.installation.family, folderPath);
  const bestCandidate = newestMatchingCandidate(candidates, request);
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
