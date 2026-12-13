import type { EditorFamily } from "../editors/types.ts";
import { hasStringFields, isDefined, isRecord, maxBy } from "../utils/guards.ts";
import { fetchBody, readBytes } from "../utils/http.ts";
import type { FetchFailure } from "../utils/http.ts";
import { writeTempFile } from "../utils/temp-file.ts";
import { redactUrl, resolveUrl } from "../utils/url.ts";
import type { Source, SourceFailure, SourceRequest, SourceResolution } from "./types.ts";

type Fetched<Body> = { ok: true; body: Body } | { ok: false; failure: SourceFailure };

type DownloadPlan = {
  downloadUrl: string;
  version: string;
  fileExtension: ".vsix" | ".jar" | ".zip";
};

type PlanOutcome = { ok: true; plan: DownloadPlan } | { ok: false; failure: SourceFailure };

type DownloadPlanner = (request: SourceRequest, registryUrl: string) => Promise<PlanOutcome>;

type PluginEntry = { id: string; url: string; version: string };

type OpenVsxMetadata = { version: string; files: { download: string } };

const pluginStartTagPattern = /<plugin\b([^>]*)>/g;
const attributePattern = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const unsafeFileNameCharacters = /[^\w.-]/g;

function failure(error: string, detail: string): SourceFailure {
  return { found: false, error, detail };
}

function planFailure(detail: string): PlanOutcome {
  return { ok: false, failure: failure("not-found", detail) };
}

function httpFailure(requestUrl: string, outcome: FetchFailure): SourceFailure {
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

async function fetchFromRegistry<Body>(
  request: SourceRequest,
  requestUrl: string,
  readBody: (response: Response) => Promise<Body>,
): Promise<Fetched<Body>> {
  const result = await fetchBody(request.context.fetch, requestUrl, readBody);
  return result.ok ? result : { ok: false, failure: httpFailure(requestUrl, result.outcome) };
}

async function readJsonOrUndefined(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function hasOpenVsxFields(value: unknown): value is OpenVsxMetadata {
  return (
    isRecord(value) &&
    hasStringFields(value, ["version"]) &&
    hasStringFields(value.files, ["download"])
  );
}

// Open VSX: <base>/api/<namespace>/<name>/latest for a "<namespace>.<name>" rule id.
function openVsxMetadataUrl(ruleId: string, baseUrl: string): string | undefined {
  const separatorIndex = ruleId.indexOf(".");
  const metadataUrl = anonymousUrl(baseUrl);
  if (separatorIndex <= 0 || metadataUrl === undefined) return undefined;
  const namespace = encodeURIComponent(ruleId.slice(0, separatorIndex));
  const name = encodeURIComponent(ruleId.slice(separatorIndex + 1));
  const basePath = metadataUrl.pathname.replace(/\/+$/, "");
  metadataUrl.pathname = `${basePath}/api/${namespace}/${name}/latest`;
  return metadataUrl.toString();
}

function vscodePlanFrom(
  metadata: unknown,
  metadataHref: string,
  request: SourceRequest,
): PlanOutcome {
  if (!hasOpenVsxFields(metadata)) {
    return planFailure(`GET ${redactUrl(metadataHref)} → unreadable metadata`);
  }
  if (!request.versionPolicy.satisfiesMinVersion(metadata.version, request.minVersion)) {
    return planFailure(
      `GET ${redactUrl(metadataHref)} → version ${metadata.version} does not satisfy ${request.minVersion ?? "any"}`,
    );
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

async function planVscodeDownload(request: SourceRequest, baseUrl: string): Promise<PlanOutcome> {
  const metadataHref = openVsxMetadataUrl(request.ruleId, baseUrl);
  if (metadataHref === undefined) return planFailure(`${redactUrl(baseUrl)}: no metadata URL`);
  const fetched = await fetchFromRegistry(request, metadataHref, readJsonOrUndefined);
  if (!fetched.ok) return fetched;
  return vscodePlanFrom(fetched.body, metadataHref, request);
}

function unescapeXmlAttribute(attributeValue: string): string {
  return attributeValue
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
}

function readAttributes(attributeText: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const attribute of attributeText.matchAll(attributePattern)) {
    const [, attributeName = "", doubleQuoted, singleQuoted] = attribute;
    attributes.set(attributeName, unescapeXmlAttribute(doubleQuoted ?? singleQuoted ?? ""));
  }
  return attributes;
}

function toPluginEntry(attributes: Map<string, string>): PluginEntry | undefined {
  const id = attributes.get("id");
  const url = attributes.get("url");
  const version = attributes.get("version");
  if (id === undefined || url === undefined || version === undefined) return undefined;
  return { id, url, version };
}

// Every <plugin id url version> entry of an updatePlugins.xml document.
function readPluginEntries(xmlText: string): PluginEntry[] {
  return [...xmlText.matchAll(pluginStartTagPattern)]
    .map((startTag) => toPluginEntry(readAttributes(startTag[1] ?? "")))
    .filter(isDefined);
}

// The newest <plugin> entry for the rule's id that satisfies its minVersion.
function newestMatchingEntry(
  pluginEntries: PluginEntry[],
  request: SourceRequest,
): PluginEntry | undefined {
  const { versionPolicy } = request;
  const matchingEntries = pluginEntries.filter(
    (pluginEntry) =>
      pluginEntry.id === request.ruleId &&
      versionPolicy.satisfiesMinVersion(pluginEntry.version, request.minVersion),
  );
  return maxBy(matchingEntries, (left, right) =>
    versionPolicy.compare(left.version, right.version),
  );
}

function jetBrainsPlanFrom(pluginEntry: PluginEntry, repositoryHref: string): PlanOutcome {
  let downloadUrl: string;
  try {
    downloadUrl = resolveUrl(pluginEntry.url, repositoryHref);
  } catch {
    return planFailure(`GET ${redactUrl(repositoryHref)} → unusable plugin url`);
  }
  const downloadPath = new URL(downloadUrl).pathname.toLowerCase();
  return {
    ok: true,
    plan: {
      downloadUrl,
      version: pluginEntry.version,
      fileExtension: downloadPath.endsWith(".jar") ? ".jar" : ".zip",
    },
  };
}

async function planJetBrainsDownload(
  request: SourceRequest,
  registryUrl: string,
): Promise<PlanOutcome> {
  const repositoryUrl = anonymousUrl(registryUrl);
  if (repositoryUrl === undefined) return planFailure(`${redactUrl(registryUrl)}: no metadata URL`);
  const repositoryHref = repositoryUrl.toString();
  const fetched = await fetchFromRegistry(request, repositoryHref, (response) => response.text());
  if (!fetched.ok) return fetched;
  const bestEntry = newestMatchingEntry(readPluginEntries(fetched.body), request);
  if (bestEntry === undefined) {
    return planFailure(`GET ${redactUrl(repositoryHref)} → no matching <plugin>`);
  }
  return jetBrainsPlanFrom(bestEntry, repositoryHref);
}

const DOWNLOAD_PLANNERS: Readonly<Record<EditorFamily, DownloadPlanner>> = {
  vscode: planVscodeDownload,
  jetbrains: planJetBrainsDownload,
};

function safeFileName(ruleId: string, version: string, fileExtension: string): string {
  const fileStem = `${ruleId}-${version}`.replace(unsafeFileNameCharacters, "_");
  return `${fileStem}${fileExtension}`;
}

async function download(request: SourceRequest, plan: DownloadPlan): Promise<SourceResolution> {
  const fetched = await fetchFromRegistry(request, plan.downloadUrl, readBytes);
  if (!fetched.ok) return fetched.failure;
  const fileName = safeFileName(request.ruleId, plan.version, plan.fileExtension);
  const saved = await writeTempFile(fileName, fetched.body);
  if (!saved.ok) {
    const detail =
      saved.failedStep === "create-directory"
        ? `could not create a temp directory for ${redactUrl(plan.downloadUrl)}`
        : `could not save ${redactUrl(plan.downloadUrl)}`;
    return failure("not-found", detail);
  }
  return {
    found: true,
    artifact: {
      source: "registry",
      kind: "file",
      ruleId: request.ruleId,
      filePath: saved.file.filePath,
      version: plan.version,
    },
    release: saved.file.release,
  };
}

async function resolveFromRegistry(request: SourceRequest): Promise<SourceResolution> {
  const family = request.installation.family;
  const registryUrl = request.config.registry[family];
  if (registryUrl === undefined) return { found: false, error: "not-configured" };
  const planOutcome = await DOWNLOAD_PLANNERS[family](request, registryUrl);
  if (!planOutcome.ok) return planOutcome.failure;
  return download(request, planOutcome.plan);
}

export const registrySource: Source = {
  kind: "registry",
  isConfigured: (family, config) => config.registry[family] !== undefined,
  resolve: resolveFromRegistry,
};
