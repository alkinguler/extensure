import type { EditorFamily } from "../editors/types.ts";
import { fetchBody, readBytes } from "../utils/http.ts";
import type { FetchFailure } from "../utils/http.ts";
import { writeTempFile } from "../utils/temp-file.ts";
import { redactUrl } from "../utils/url.ts";
import { listZipEntries } from "../utils/zip.ts";
import type { Source, SourceFailure, SourceRequest, SourceResolution } from "./types.ts";

type FamilyResolver = (request: SourceRequest) => Promise<SourceResolution>;

const JETBRAINS_DOWNLOAD_ENDPOINT =
  "https://plugins.jetbrains.com/pluginManager?action=download&id=";
const ROOT_PLUGIN_XML = "META-INF/plugin.xml";

function failure(error: string, detail: string): SourceFailure {
  return { found: false, error, detail };
}

function downloadFailure(downloadUrl: string, outcome: FetchFailure): SourceFailure {
  const error = outcome === "network error" ? "network" : `http-${outcome}`;
  return failure(error, `GET ${redactUrl(downloadUrl)} → ${outcome}`);
}

function jetbrainsDownloadUrl(ruleId: string, productCode: string, buildNumber: string): string {
  const build = `${encodeURIComponent(productCode)}-${encodeURIComponent(buildNumber)}`;
  return `${JETBRAINS_DOWNLOAD_ENDPOINT}${encodeURIComponent(ruleId)}&build=${build}`;
}

// true for a plugin jar, false for a plugin zip, undefined when the bytes are not a zip at all.
function hasRootPluginXml(archiveBytes: Buffer): boolean | undefined {
  try {
    return listZipEntries(archiveBytes).some((entry) => entry.name === ROOT_PLUGIN_XML);
  } catch {
    return undefined;
  }
}

async function saveArchive(
  ruleId: string,
  archiveBytes: Buffer,
  isJar: boolean,
  downloadUrl: string,
): Promise<SourceResolution> {
  const fileName = `${ruleId.replace(/[^\w.-]/g, "_")}${isJar ? ".jar" : ".zip"}`;
  const saved = await writeTempFile(fileName, archiveBytes);
  if (!saved.ok) {
    const detail =
      saved.failedStep === "create-directory"
        ? "could not create a temp directory"
        : `could not save ${redactUrl(downloadUrl)}`;
    return failure("not-found", detail);
  }
  return {
    found: true,
    artifact: { source: "marketplace", kind: "file", ruleId, filePath: saved.file.filePath },
    release: saved.file.release,
  };
}

// JetBrains: the public plugin repository download endpoint (§5 "Source contracts").
async function resolveJetBrains(request: SourceRequest): Promise<SourceResolution> {
  const { productCode, buildNumber } = request.installation;
  if (productCode === undefined || buildNumber === undefined) {
    return failure("not-found", "IDE product code or build is unknown");
  }
  const downloadUrl = jetbrainsDownloadUrl(request.ruleId, productCode, buildNumber);
  const fetched = await fetchBody(request.context.fetch, downloadUrl, readBytes);
  if (!fetched.ok) return downloadFailure(downloadUrl, fetched.outcome);
  const isJar = hasRootPluginXml(fetched.body);
  if (isJar === undefined) {
    return failure("not-found", `GET ${redactUrl(downloadUrl)} → body is not a plugin archive`);
  }
  return saveArchive(request.ruleId, fetched.body, isJar, downloadUrl);
}

// VS Code family: the editor's own CLI downloads the extension (`--install-extension <id>`);
// extensure never contacts the Microsoft Marketplace itself.
async function delegateToEditorCli(request: SourceRequest): Promise<SourceResolution> {
  return {
    found: true,
    artifact: { source: "marketplace", kind: "delegated", ruleId: request.ruleId },
    release: async () => {},
  };
}

const FAMILY_RESOLVERS: Readonly<Record<EditorFamily, FamilyResolver>> = {
  vscode: delegateToEditorCli,
  jetbrains: resolveJetBrains,
};

export const marketplaceSource: Source = {
  kind: "marketplace",
  isConfigured: () => true,
  resolve: (request) => FAMILY_RESOLVERS[request.installation.family](request),
};
