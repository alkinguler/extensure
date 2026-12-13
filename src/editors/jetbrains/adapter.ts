import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

import type { InstallArtifact } from "../../sources/types.ts";
import { extractZip, ZipError } from "../../utils/zip.ts";
import type { ZipErrorCode } from "../../utils/zip.ts";
import { failedOutcome, installedOutcome } from "../outcome.ts";
import type { EditorAdapter, EditorInstallation, InstalledExtension } from "../types.ts";
import { detectInRoots, jetbrainsSearchRoots } from "./detect.ts";
import { isJarName, listPluginsDirectory, readPluginFileDescriptor } from "./plugins.ts";

type PluginPackage = { pluginsDir: string; filePath: string; archive: Buffer; pluginId: string };

type PackageInstaller = (pluginPackage: PluginPackage) => Promise<void>;

const STAGING_PREFIX = ".extensure-staging-";

// Attempt error codes (§5 "Adapter install attempt errors") for the zip failures that have one.
const ERROR_CODE_BY_ZIP_ERROR: Readonly<Partial<Record<ZipErrorCode, string>>> = {
  zip_unsafe_path: "unsafe-archive",
  zip_too_large: "archive-too-large",
};

function errorCodeFor(installError: unknown): string {
  const zipErrorCode =
    installError instanceof ZipError ? ERROR_CODE_BY_ZIP_ERROR[installError.code] : undefined;
  return zipErrorCode ?? "extract-failed";
}

async function removeOlderCopies(pluginsDir: string, pluginId: string): Promise<void> {
  for (const listedPlugin of await listPluginsDirectory(pluginsDir)) {
    if (listedPlugin.id === pluginId) {
      await rm(listedPlugin.location, { recursive: true, force: true });
    }
  }
}

async function singleTopLevelDirectory(directory: string): Promise<string> {
  const topLevelDirectories = (await readdir(directory, { withFileTypes: true }))
    .filter((dirent) => dirent.isDirectory())
    .map((dirent) => dirent.name);
  const [onlyDirectory] = topLevelDirectories;
  if (onlyDirectory === undefined || topLevelDirectories.length !== 1) {
    throw new Error("plugin archive must contain exactly one top-level directory");
  }
  return onlyDirectory;
}

// A jar is the whole plugin: it is copied into the plugins directory as is.
async function installJar(pluginPackage: PluginPackage): Promise<void> {
  const { pluginsDir, filePath, pluginId } = pluginPackage;
  await removeOlderCopies(pluginsDir, pluginId);
  await copyFile(filePath, path.join(pluginsDir, path.basename(filePath)));
}

// A zip holds one plugin directory: it is extracted to a staging directory, then moved into place.
async function installZip(pluginPackage: PluginPackage): Promise<void> {
  const { pluginsDir, archive, pluginId } = pluginPackage;
  const stagingDirectory = await mkdtemp(path.join(pluginsDir, STAGING_PREFIX));
  try {
    await extractZip(archive, stagingDirectory);
    const pluginFolderName = await singleTopLevelDirectory(stagingDirectory);
    await removeOlderCopies(pluginsDir, pluginId);
    await rename(
      path.join(stagingDirectory, pluginFolderName),
      path.join(pluginsDir, pluginFolderName),
    );
  } finally {
    await rm(stagingDirectory, { recursive: true, force: true });
  }
}

function installerFor(filePath: string): PackageInstaller {
  return isJarName(filePath) ? installJar : installZip;
}

// Returns undefined on success, else the attempt error code.
async function installPluginFile(
  pluginsDir: string,
  filePath: string,
  ruleId: string,
): Promise<string | undefined> {
  await mkdir(pluginsDir, { recursive: true });
  const archive = await readFile(filePath);
  const descriptor = readPluginFileDescriptor(filePath, archive);
  if (descriptor === null || descriptor.id !== ruleId) return "id-mismatch";
  await installerFor(filePath)({ pluginsDir, filePath, archive, pluginId: descriptor.id });
  return undefined;
}

async function installPluginArtifact(
  installation: EditorInstallation,
  artifact: InstallArtifact,
): Promise<string | undefined> {
  const pluginsDir = installation.pluginsDir;
  if (artifact.kind !== "file" || pluginsDir === undefined) return "not-supported";
  try {
    return await installPluginFile(pluginsDir, artifact.filePath, artifact.ruleId);
  } catch (installError) {
    return errorCodeFor(installError);
  }
}

const bundledPluginIdsByInstallation = new WeakMap<EditorInstallation, string[]>();

async function listUserPlugins(installation: EditorInstallation): Promise<InstalledExtension[]> {
  if (installation.pluginsDir === undefined) return [];
  const listedPlugins = await listPluginsDirectory(installation.pluginsDir);
  return listedPlugins.map(({ id, version }) => ({ id, version }));
}

function listBundledPlugins(installation: EditorInstallation): InstalledExtension[] {
  const bundledIds = bundledPluginIdsByInstallation.get(installation) ?? [];
  return bundledIds.map((bundledId) => ({ id: bundledId, version: "", bundled: true }));
}

export const jetbrainsAdapter: EditorAdapter = {
  family: "jetbrains",
  async detect(context) {
    const detected = await detectInRoots(jetbrainsSearchRoots(context), context);
    for (const { installation, bundledPluginIds } of detected) {
      bundledPluginIdsByInstallation.set(installation, bundledPluginIds);
    }
    return detected.map(({ installation }) => installation);
  },
  async listInstalled(installation) {
    return [...(await listUserPlugins(installation)), ...listBundledPlugins(installation)];
  },
  async install(installation, artifact) {
    const error = await installPluginArtifact(installation, artifact);
    // Restart-required is success (§5): the IDE loads the plugin on its next start.
    return error === undefined
      ? installedOutcome(installation, artifact, true)
      : failedOutcome(installation, artifact, error);
  },
};
