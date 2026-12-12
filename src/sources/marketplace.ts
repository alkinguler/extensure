import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { redactUrl } from "../utils/url.ts";
import { listZipEntries } from "../utils/zip.ts";
import type { Source, SourceRequest, SourceResolution } from "./types.ts";

const JETBRAINS_DOWNLOAD_ENDPOINT =
  "https://plugins.jetbrains.com/pluginManager?action=download&id=";
const ROOT_PLUGIN_XML = "META-INF/plugin.xml";

function jetbrainsDownloadUrl(ruleId: string, productCode: string, buildNumber: string): string {
  const build = `${encodeURIComponent(productCode)}-${encodeURIComponent(buildNumber)}`;
  return `${JETBRAINS_DOWNLOAD_ENDPOINT}${encodeURIComponent(ruleId)}&build=${build}`;
}

function hasRootPluginXml(archiveBytes: Buffer): boolean | undefined {
  try {
    return listZipEntries(archiveBytes).some((entry) => entry.name === ROOT_PLUGIN_XML);
  } catch {
    return undefined;
  }
}

async function resolveJetBrains(request: SourceRequest): Promise<SourceResolution> {
  const { productCode, buildNumber } = request.installation;
  if (productCode === undefined || buildNumber === undefined) {
    return { found: false, error: "not-found", detail: "IDE product code or build is unknown" };
  }
  const downloadUrl = jetbrainsDownloadUrl(request.ruleId, productCode, buildNumber);
  let response: Response;
  try {
    response = await request.context.fetch(downloadUrl);
  } catch {
    return {
      found: false,
      error: "network",
      detail: `GET ${redactUrl(downloadUrl)} → network error`,
    };
  }
  if (!response.ok) {
    await response.body?.cancel();
    return {
      found: false,
      error: `http-${response.status}`,
      detail: `GET ${redactUrl(downloadUrl)} → ${response.status}`,
    };
  }
  let archiveBytes: Buffer;
  try {
    archiveBytes = Buffer.from(await response.arrayBuffer());
  } catch {
    return {
      found: false,
      error: "network",
      detail: `GET ${redactUrl(downloadUrl)} → network error`,
    };
  }
  const isJar = hasRootPluginXml(archiveBytes);
  if (isJar === undefined) {
    return {
      found: false,
      error: "not-found",
      detail: `GET ${redactUrl(downloadUrl)} → body is not a plugin archive`,
    };
  }

  let tempDirectory: string;
  try {
    tempDirectory = await mkdtemp(path.join(os.tmpdir(), "extensure-"));
  } catch {
    return { found: false, error: "not-found", detail: "could not create a temp directory" };
  }
  const release = async (): Promise<void> => {
    await rm(tempDirectory, { recursive: true, force: true });
  };
  const fileName = `${request.ruleId.replace(/[^\w.-]/g, "_")}${isJar ? ".jar" : ".zip"}`;
  const filePath = path.join(tempDirectory, fileName);
  try {
    await writeFile(filePath, archiveBytes);
  } catch {
    await release();
    return { found: false, error: "not-found", detail: `could not save ${redactUrl(downloadUrl)}` };
  }
  return {
    found: true,
    artifact: { source: "marketplace", kind: "file", ruleId: request.ruleId, filePath },
    release,
  };
}

// VS Code family: the editor's own CLI downloads the extension (`--install-extension <id>`);
// extensure never contacts the Microsoft Marketplace itself.
// JetBrains: the public plugin repository download endpoint (§5 "Source contracts").
export const marketplaceSource: Source = {
  kind: "marketplace",
  isConfigured: () => true,
  async resolve(request): Promise<SourceResolution> {
    if (request.installation.family === "vscode") {
      return {
        found: true,
        artifact: { source: "marketplace", kind: "delegated", ruleId: request.ruleId },
        release: async () => {},
      };
    }
    return resolveJetBrains(request);
  },
};
