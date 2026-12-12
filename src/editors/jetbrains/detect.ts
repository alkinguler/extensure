import { readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";

import { pathApiFor, pathListSeparator } from "../../utils/platform.ts";
import type { RuntimeContext } from "../../utils/platform.ts";
import type { EditorInstallation } from "../types.ts";

export type SearchRoot = {
  baseDirectory: string;
  candidateLayout: "children" | "toolbox" | "snap" | "self";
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

function perOsRoots(context: RuntimeContext): SearchRoot[] {
  if (context.jetbrainsSearchRoots !== undefined) {
    return context.jetbrainsSearchRoots.map((baseDirectory) => ({
      baseDirectory,
      candidateLayout: "children",
    }));
  }
  if (context.platform === "win32") {
    const programFiles = nonEmpty(context.env.ProgramFiles);
    const localAppData = nonEmpty(context.env.LOCALAPPDATA);
    const roots: SearchRoot[] = [];
    if (programFiles !== undefined) {
      roots.push({
        baseDirectory: path.win32.join(programFiles, "JetBrains"),
        candidateLayout: "children",
      });
    }
    if (localAppData !== undefined) {
      roots.push(
        { baseDirectory: path.win32.join(localAppData, "Programs"), candidateLayout: "children" },
        {
          baseDirectory: path.win32.join(localAppData, "JetBrains", "Toolbox", "apps"),
          candidateLayout: "toolbox",
        },
      );
    }
    return roots;
  }
  if (context.platform === "darwin") {
    return [
      { baseDirectory: "/Applications", candidateLayout: "children" },
      {
        baseDirectory: path.posix.join(context.homeDir, "Applications"),
        candidateLayout: "children",
      },
      {
        baseDirectory: path.posix.join(
          context.homeDir,
          "Library",
          "Application Support",
          "JetBrains",
          "Toolbox",
          "apps",
        ),
        candidateLayout: "toolbox",
      },
    ];
  }
  return [
    { baseDirectory: "/opt", candidateLayout: "children" },
    { baseDirectory: "/snap", candidateLayout: "snap" },
    {
      baseDirectory: path.posix.join(linuxDataHome(context), "JetBrains", "Toolbox", "apps"),
      candidateLayout: "toolbox",
    },
  ];
}

export function jetbrainsSearchRoots(context: RuntimeContext): SearchRoot[] {
  const extraHomes = (context.env.EXTENSURE_JETBRAINS_HOMES ?? "")
    .split(pathListSeparator(context.platform))
    .filter((entry) => entry !== "")
    .map((baseDirectory): SearchRoot => ({ baseDirectory, candidateLayout: "self" }));
  return [...perOsRoots(context), ...extraHomes];
}

export function jetbrainsPluginsDir(
  context: RuntimeContext,
  productCode: string,
  dataDirectoryName: string,
): string {
  const vendor = productCode === "AI" ? "Google" : "JetBrains";
  const pathApi = pathApiFor(context.platform);
  if (context.platform === "win32") {
    const appData =
      nonEmpty(context.env.APPDATA) ?? pathApi.join(context.homeDir, "AppData", "Roaming");
    return pathApi.join(appData, vendor, dataDirectoryName, "plugins");
  }
  if (context.platform === "darwin") {
    return pathApi.join(
      context.homeDir,
      "Library",
      "Application Support",
      vendor,
      dataDirectoryName,
      "plugins",
    );
  }
  return pathApi.join(linuxDataHome(context), vendor, dataDirectoryName);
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

async function candidateDirectories(root: SearchRoot): Promise<string[]> {
  const children = await childDirectories(root.baseDirectory);
  switch (root.candidateLayout) {
    case "children":
      return children;
    case "snap":
      return children.map((child) => path.join(child, "current"));
    case "self":
      return [root.baseDirectory, ...children];
    case "toolbox": {
      const candidates = [...children];
      for (const child of children) {
        const channels = (await childDirectories(child)).filter((channel) =>
          path.basename(channel).startsWith("ch-"),
        );
        for (const channel of channels) {
          candidates.push(...(await childDirectories(channel)));
        }
      }
      return candidates;
    }
  }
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

function parseProductInfo(text: string): ProductInfo | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const record = parsed as Record<string, unknown>;
  const fieldNames = [
    "name",
    "version",
    "buildNumber",
    "productCode",
    "dataDirectoryName",
  ] as const;
  if (!fieldNames.every((fieldName) => typeof record[fieldName] === "string")) return undefined;
  const bundledPlugins = Array.isArray(record.bundledPlugins)
    ? record.bundledPlugins.filter((pluginId): pluginId is string => typeof pluginId === "string")
    : [];
  return {
    name: record.name as string,
    version: record.version as string,
    buildNumber: record.buildNumber as string,
    productCode: record.productCode as string,
    dataDirectoryName: record.dataDirectoryName as string,
    bundledPlugins,
  };
}

async function canonicalPath(filePath: string): Promise<string> {
  try {
    return await realpath(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

export async function detectInRoots(
  roots: SearchRoot[],
  context: RuntimeContext,
): Promise<DetectedJetBrains[]> {
  const detected: DetectedJetBrains[] = [];
  const seenProductInfoPaths = new Set<string>();
  for (const root of roots) {
    for (const candidate of await candidateDirectories(root)) {
      const productInfoFile = await findProductInfo(candidate);
      if (productInfoFile === undefined) continue;
      const resolvedPath = await canonicalPath(productInfoFile.filePath);
      if (seenProductInfoPaths.has(resolvedPath)) continue;
      seenProductInfoPaths.add(resolvedPath);
      const productInfo = parseProductInfo(productInfoFile.text);
      if (productInfo === undefined) continue;
      const kind = KIND_BY_PRODUCT_CODE[productInfo.productCode];
      if (kind === undefined) continue;
      detected.push({
        installation: {
          family: "jetbrains",
          kind,
          name: productInfo.name,
          version: productInfo.version,
          pluginsDir: jetbrainsPluginsDir(
            context,
            productInfo.productCode,
            productInfo.dataDirectoryName,
          ),
          productCode: productInfo.productCode,
          buildNumber: productInfo.buildNumber,
        },
        bundledPluginIds: productInfo.bundledPlugins,
      });
    }
  }
  return detected;
}
