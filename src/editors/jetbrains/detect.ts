import { readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";

import { hasStringFields, isRecord } from "../../utils/guards.ts";
import { pathListSeparator } from "../../utils/platform.ts";
import type { SupportedPlatform } from "../../utils/platform.ts";
import type { RuntimeContext } from "../../utils/runtime-context.ts";
import type { EditorInstallation } from "../types.ts";

type CandidateLayout = "children" | "toolbox" | "snap" | "self";

export type SearchRoot = {
  baseDirectory: string;
  candidateLayout: CandidateLayout;
};

export type DetectedJetBrains = { installation: EditorInstallation; bundledPluginIds: string[] };

type ProductInfo = {
  name: string;
  version: string;
  buildNumber: string;
  productCode: string;
  dataDirectoryName: string;
  bundledPlugins: string[];
};

const PRODUCT_INFO_FILE = "product-info.json";
const PRODUCT_INFO_FIELDS = [
  "name",
  "version",
  "buildNumber",
  "productCode",
  "dataDirectoryName",
] as const;

const KIND_BY_PRODUCT_CODE: Readonly<Record<string, string>> = {
  IU: "intellij",
  IC: "intellij",
  IE: "intellij",
  WS: "webstorm",
  PY: "pycharm",
  PC: "pycharm",
  PS: "phpstorm",
  GO: "goland",
  RM: "rubymine",
  CL: "clion",
  RD: "rider",
  DB: "datagrip",
  RR: "rustrover",
  AI: "android-studio",
};

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

function linuxDataHome(context: RuntimeContext): string {
  return nonEmpty(context.env.XDG_DATA_HOME) ?? path.posix.join(context.homeDir, ".local", "share");
}

function searchRoot(baseDirectory: string, candidateLayout: CandidateLayout): SearchRoot {
  return { baseDirectory, candidateLayout };
}

function windowsRoots(context: RuntimeContext): SearchRoot[] {
  const programFiles = nonEmpty(context.env.ProgramFiles);
  const localAppData = nonEmpty(context.env.LOCALAPPDATA);
  const programFilesRoots =
    programFiles === undefined
      ? []
      : [searchRoot(path.win32.join(programFiles, "JetBrains"), "children")];
  const localAppDataRoots =
    localAppData === undefined
      ? []
      : [
          searchRoot(path.win32.join(localAppData, "Programs"), "children"),
          searchRoot(path.win32.join(localAppData, "JetBrains", "Toolbox", "apps"), "toolbox"),
        ];
  return [...programFilesRoots, ...localAppDataRoots];
}

function macRoots(context: RuntimeContext): SearchRoot[] {
  const toolboxApps = path.posix.join(
    context.homeDir,
    "Library",
    "Application Support",
    "JetBrains",
    "Toolbox",
    "apps",
  );
  return [
    searchRoot("/Applications", "children"),
    searchRoot(path.posix.join(context.homeDir, "Applications"), "children"),
    searchRoot(toolboxApps, "toolbox"),
  ];
}

function linuxRoots(context: RuntimeContext): SearchRoot[] {
  return [
    searchRoot("/opt", "children"),
    searchRoot("/snap", "snap"),
    searchRoot(path.posix.join(linuxDataHome(context), "JetBrains", "Toolbox", "apps"), "toolbox"),
  ];
}

const DEFAULT_ROOTS: Readonly<
  Record<SupportedPlatform, (context: RuntimeContext) => SearchRoot[]>
> = {
  win32: windowsRoots,
  darwin: macRoots,
  linux: linuxRoots,
};

function perOsRoots(context: RuntimeContext): SearchRoot[] {
  if (context.jetbrainsSearchRoots !== undefined) {
    return context.jetbrainsSearchRoots.map((baseDirectory) =>
      searchRoot(baseDirectory, "children"),
    );
  }
  return DEFAULT_ROOTS[context.platform](context);
}

export function jetbrainsSearchRoots(context: RuntimeContext): SearchRoot[] {
  const extraHomes = (context.env.EXTENSURE_JETBRAINS_HOMES ?? "")
    .split(pathListSeparator(context.platform))
    .filter((entry) => entry !== "")
    .map((baseDirectory): SearchRoot => ({ baseDirectory, candidateLayout: "self" }));
  return [...perOsRoots(context), ...extraHomes];
}

type PluginsDirLocator = (
  context: RuntimeContext,
  vendor: string,
  dataDirectoryName: string,
) => string;

const PLUGINS_DIR_LOCATORS: Readonly<Record<SupportedPlatform, PluginsDirLocator>> = {
  win32: (context, vendor, dataDirectoryName) => {
    const appData =
      nonEmpty(context.env.APPDATA) ?? path.win32.join(context.homeDir, "AppData", "Roaming");
    return path.win32.join(appData, vendor, dataDirectoryName, "plugins");
  },
  darwin: (context, vendor, dataDirectoryName) =>
    path.posix.join(
      context.homeDir,
      "Library",
      "Application Support",
      vendor,
      dataDirectoryName,
      "plugins",
    ),
  linux: (context, vendor, dataDirectoryName) =>
    path.posix.join(linuxDataHome(context), vendor, dataDirectoryName),
};

export function jetbrainsPluginsDir(
  context: RuntimeContext,
  productCode: string,
  dataDirectoryName: string,
): string {
  const vendor = productCode === "AI" ? "Google" : "JetBrains";
  return PLUGINS_DIR_LOCATORS[context.platform](context, vendor, dataDirectoryName);
}

async function childDirectories(directory: string): Promise<string[]> {
  try {
    const dirents = await readdir(directory, { withFileTypes: true });
    return dirents
      .filter((dirent) => dirent.isDirectory() || dirent.isSymbolicLink())
      .map((dirent) => path.join(directory, dirent.name))
      .toSorted();
  } catch {
    return [];
  }
}

// Toolbox installs live two levels below each app directory: <app>/ch-<n>/<build>.
async function toolboxInstallDirectories(appDirectories: string[]): Promise<string[]> {
  const installDirectories: string[] = [];
  for (const appDirectory of appDirectories) {
    const channels = (await childDirectories(appDirectory)).filter((channel) =>
      path.basename(channel).startsWith("ch-"),
    );
    for (const channel of channels) {
      installDirectories.push(...(await childDirectories(channel)));
    }
  }
  return installDirectories;
}

type LayoutExpander = (baseDirectory: string, children: string[]) => Promise<string[]>;

// How each kind of search root turns into the directories that may hold one IDE.
const CANDIDATE_LAYOUTS: Readonly<Record<CandidateLayout, LayoutExpander>> = {
  children: async (_baseDirectory, children) => children,
  snap: async (_baseDirectory, children) => children.map((child) => path.join(child, "current")),
  self: async (baseDirectory, children) => [baseDirectory, ...children],
  toolbox: async (_baseDirectory, children) => [
    ...children,
    ...(await toolboxInstallDirectories(children)),
  ],
};

async function candidateDirectories(root: SearchRoot): Promise<string[]> {
  const children = await childDirectories(root.baseDirectory);
  return CANDIDATE_LAYOUTS[root.candidateLayout](root.baseDirectory, children);
}

async function readTextIfPresent(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return undefined;
  }
}

async function findProductInfo(
  candidate: string,
): Promise<{ filePath: string; text: string } | undefined> {
  const directProbes = [
    path.join(candidate, PRODUCT_INFO_FILE),
    path.join(candidate, "Resources", PRODUCT_INFO_FILE),
    path.join(candidate, "Contents", "Resources", PRODUCT_INFO_FILE),
  ];
  const appProbes = (await childDirectories(candidate))
    .filter((child) => child.endsWith(".app"))
    .map((appDirectory) => path.join(appDirectory, "Contents", "Resources", PRODUCT_INFO_FILE));
  for (const filePath of [...directProbes, ...appProbes]) {
    const text = await readTextIfPresent(filePath);
    if (text !== undefined) return { filePath, text };
  }
  return undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function stringItems(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function parseProductInfo(text: string): ProductInfo | undefined {
  const parsed = parseJson(text);
  if (!isRecord(parsed) || !hasStringFields(parsed, PRODUCT_INFO_FIELDS)) return undefined;
  return {
    name: parsed.name,
    version: parsed.version,
    buildNumber: parsed.buildNumber,
    productCode: parsed.productCode,
    dataDirectoryName: parsed.dataDirectoryName,
    bundledPlugins: stringItems(parsed.bundledPlugins),
  };
}

async function canonicalPath(filePath: string): Promise<string> {
  try {
    return await realpath(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

// The product info of a candidate, unless its product-info.json was already read via another root.
async function readUnseenProductInfo(
  candidate: string,
  seenProductInfoPaths: Set<string>,
): Promise<ProductInfo | undefined> {
  const productInfoFile = await findProductInfo(candidate);
  if (productInfoFile === undefined) return undefined;
  const resolvedPath = await canonicalPath(productInfoFile.filePath);
  if (seenProductInfoPaths.has(resolvedPath)) return undefined;
  seenProductInfoPaths.add(resolvedPath);
  return parseProductInfo(productInfoFile.text);
}

function toDetected(
  productInfo: ProductInfo,
  context: RuntimeContext,
): DetectedJetBrains | undefined {
  const kind = KIND_BY_PRODUCT_CODE[productInfo.productCode];
  if (kind === undefined) return undefined;
  const { name, version, productCode, buildNumber, dataDirectoryName } = productInfo;
  return {
    installation: {
      family: "jetbrains",
      kind,
      name,
      version,
      pluginsDir: jetbrainsPluginsDir(context, productCode, dataDirectoryName),
      productCode,
      buildNumber,
    },
    bundledPluginIds: productInfo.bundledPlugins,
  };
}

export async function detectInRoots(
  roots: SearchRoot[],
  context: RuntimeContext,
): Promise<DetectedJetBrains[]> {
  const detected: DetectedJetBrains[] = [];
  const seenProductInfoPaths = new Set<string>();
  for (const root of roots) {
    for (const candidate of await candidateDirectories(root)) {
      const productInfo = await readUnseenProductInfo(candidate, seenProductInfoPaths);
      const detection = productInfo === undefined ? undefined : toDetected(productInfo, context);
      if (detection !== undefined) detected.push(detection);
    }
  }
  return detected;
}
