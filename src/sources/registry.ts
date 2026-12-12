import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { redactUrl, resolveUrl } from "../utils/url.ts";
import type { InstallArtifact, Source, SourceRequest, SourceResolution } from "./types.ts";

type SourceFailure = Extract<SourceResolution, { found: false }>;

type FetchOutcome = { ok: true; response: Response } | { ok: false; failure: SourceFailure };

type DownloadPlan = {
  downloadUrl: string;
  version: string;
  fileExtension: ".vsix" | ".jar" | ".zip";
};

type PlanOutcome = { ok: true; plan: DownloadPlan } | { ok: false; failure: SourceFailure };

type PluginEntry = { id: string; url: string; version: string };

const pluginStartTagPattern = /<plugin\b([^>]*)>/g;
const attributePattern = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const unsafeFileNameCharacters = /[^\w.-]/g;

function failure(error: string, detail: string): SourceFailure {
  return { found: false, error, detail };
}

function httpFailure(requestUrl: string, outcome: string | number): SourceFailure {
  const error =
    outcome === "network error" ? "network" : outcome === 404 ? "not-found" : `http-${outcome}`;
  return failure(error, `GET ${redactUrl(requestUrl)} → ${outcome}`);
}

// Registry access is anonymous (§8): userinfo in a configured URL is never sent.
function anonymousUrl(rawUrl: string): URL | undefined {
  try {
    const parsedUrl = new URL(rawUrl);
    parsedUrl.username = "";
    parsedUrl.password = "";
    return parsedUrl;
  } catch {
    return undefined;
  }
}

async function fetchOk(request: SourceRequest, requestUrl: string): Promise<FetchOutcome> {
  let response: Response;
  try {
    response = await request.context.fetch(requestUrl);
  } catch {
    return { ok: false, failure: httpFailure(requestUrl, "network error") };
  }
  if (!response.ok) {
    await response.body?.cancel();
    return { ok: false, failure: httpFailure(requestUrl, response.status) };
  }
  return { ok: true, response };
}

function hasOpenVsxFields(
  value: unknown,
): value is { version: string; files: { download: string } } {
  return (
    typeof value === "object" &&
    value !== null &&
    "version" in value &&
    typeof value.version === "string" &&
    "files" in value &&
    typeof value.files === "object" &&
    value.files !== null &&
    "download" in value.files &&
    typeof value.files.download === "string"
  );
}

async function planVscodeDownload(request: SourceRequest, baseUrl: string): Promise<PlanOutcome> {
  const separatorIndex = request.ruleId.indexOf(".");
  const metadataUrl = anonymousUrl(baseUrl);
  if (separatorIndex <= 0 || metadataUrl === undefined) {
    return { ok: false, failure: failure("not-found", `${redactUrl(baseUrl)}: no metadata URL`) };
  }
  const namespace = request.ruleId.slice(0, separatorIndex);
  const name = request.ruleId.slice(separatorIndex + 1);
  const basePath = metadataUrl.pathname.replace(/\/+$/, "");
  metadataUrl.pathname = `${basePath}/api/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/latest`;
  const metadataHref = metadataUrl.toString();

  const fetchOutcome = await fetchOk(request, metadataHref);
  if (!fetchOutcome.ok) return fetchOutcome;
  let metadata: unknown;
  try {
    metadata = await fetchOutcome.response.json();
  } catch {
    metadata = undefined;
  }
  if (!hasOpenVsxFields(metadata)) {
    return {
      ok: false,
      failure: failure("not-found", `GET ${redactUrl(metadataHref)} → unreadable metadata`),
    };
  }
  if (!request.versionPolicy.satisfiesMinVersion(metadata.version, request.minVersion)) {
    return {
      ok: false,
      failure: failure(
        "not-found",
        `GET ${redactUrl(metadataHref)} → version ${metadata.version} does not satisfy ${request.minVersion ?? "any"}`,
      ),
    };
  }
  return {
    ok: true,
    plan: {
      downloadUrl: resolveUrl(metadata.files.download, metadataHref),
      version: metadata.version,
      fileExtension: ".vsix",
    },
  };
}

function unescapeXmlAttribute(attributeValue: string): string {
  return attributeValue
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
}

function readPluginEntries(xmlText: string): PluginEntry[] {
  const pluginEntries: PluginEntry[] = [];
  for (const startTag of xmlText.matchAll(pluginStartTagPattern)) {
    const attributes = new Map<string, string>();
    for (const attribute of (startTag[1] ?? "").matchAll(attributePattern)) {
      const [, attributeName = "", doubleQuoted, singleQuoted] = attribute;
      attributes.set(attributeName, unescapeXmlAttribute(doubleQuoted ?? singleQuoted ?? ""));
    }
    const id = attributes.get("id");
    const url = attributes.get("url");
    const version = attributes.get("version");
    if (id !== undefined && url !== undefined && version !== undefined) {
      pluginEntries.push({ id, url, version });
    }
  }
  return pluginEntries;
}

async function planJetBrainsDownload(
  request: SourceRequest,
  registryUrl: string,
): Promise<PlanOutcome> {
  const repositoryUrl = anonymousUrl(registryUrl);
  if (repositoryUrl === undefined) {
    return {
      ok: false,
      failure: failure("not-found", `${redactUrl(registryUrl)}: no metadata URL`),
    };
  }
  const repositoryHref = repositoryUrl.toString();
  const fetchOutcome = await fetchOk(request, repositoryHref);
  if (!fetchOutcome.ok) return fetchOutcome;
  let xmlText: string;
  try {
    xmlText = await fetchOutcome.response.text();
  } catch {
    return { ok: false, failure: httpFailure(repositoryHref, "network error") };
  }

  const { versionPolicy } = request;
  let bestEntry: PluginEntry | undefined;
  for (const pluginEntry of readPluginEntries(xmlText)) {
    if (pluginEntry.id !== request.ruleId) continue;
    if (!versionPolicy.satisfiesMinVersion(pluginEntry.version, request.minVersion)) continue;
    if (
      bestEntry === undefined ||
      versionPolicy.compare(pluginEntry.version, bestEntry.version) > 0
    ) {
      bestEntry = pluginEntry;
    }
  }
  if (bestEntry === undefined) {
    return {
      ok: false,
      failure: failure("not-found", `GET ${redactUrl(repositoryHref)} → no matching <plugin>`),
    };
  }
  let downloadUrl: string;
  try {
    downloadUrl = resolveUrl(bestEntry.url, repositoryHref);
  } catch {
    return {
      ok: false,
      failure: failure("not-found", `GET ${redactUrl(repositoryHref)} → unusable plugin url`),
    };
  }
  const downloadPath = new URL(downloadUrl).pathname.toLowerCase();
  return {
    ok: true,
    plan: {
      downloadUrl,
      version: bestEntry.version,
      fileExtension: downloadPath.endsWith(".jar") ? ".jar" : ".zip",
    },
  };
}

function safeFileName(ruleId: string, version: string, fileExtension: string): string {
  const fileStem = `${ruleId}-${version}`.replace(unsafeFileNameCharacters, "_");
  return `${fileStem}${fileExtension}`;
}

async function download(request: SourceRequest, plan: DownloadPlan): Promise<SourceResolution> {
  const fetchOutcome = await fetchOk(request, plan.downloadUrl);
  if (!fetchOutcome.ok) return fetchOutcome.failure;
  let archiveBytes: Buffer;
  try {
    archiveBytes = Buffer.from(await fetchOutcome.response.arrayBuffer());
  } catch {
    return httpFailure(plan.downloadUrl, "network error");
  }

  let tempDirectory: string;
  try {
    tempDirectory = await mkdtemp(path.join(os.tmpdir(), "extensure-"));
  } catch {
    return failure(
      "not-found",
      `could not create a temp directory for ${redactUrl(plan.downloadUrl)}`,
    );
  }
  const release = async (): Promise<void> => {
    await rm(tempDirectory, { recursive: true, force: true });
  };
  const filePath = path.join(
    tempDirectory,
    safeFileName(request.ruleId, plan.version, plan.fileExtension),
  );
  try {
    await writeFile(filePath, archiveBytes);
  } catch {
    await release();
    return failure("not-found", `could not save ${redactUrl(plan.downloadUrl)}`);
  }
  const artifact: InstallArtifact = {
    source: "registry",
    kind: "file",
    ruleId: request.ruleId,
    filePath,
    version: plan.version,
  };
  return { found: true, artifact, release };
}

async function resolveFromRegistry(request: SourceRequest): Promise<SourceResolution> {
  const family = request.installation.family;
  const registryUrl = request.config.registry[family];
  if (registryUrl === undefined) return { found: false, error: "not-configured" };
  const planOutcome =
    family === "vscode"
      ? await planVscodeDownload(request, registryUrl)
      : await planJetBrainsDownload(request, registryUrl);
  if (!planOutcome.ok) return planOutcome.failure;
  return download(request, planOutcome.plan);
}

export const registrySource: Source = {
  kind: "registry",
  isConfigured: (family, config) => config.registry[family] !== undefined,
  resolve: resolveFromRegistry,
};
