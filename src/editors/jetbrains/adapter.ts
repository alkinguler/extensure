import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

import type { InstallArtifact } from "../../sources/types.ts";
import { extractZip, ZipError } from "../../utils/zip.ts";
import type { EditorAdapter, EditorInstallation, InstalledExtension } from "../types.ts";
import { detectInRoots, jetbrainsSearchRoots } from "./detect.ts";
import {
  listPluginsDirectory,
  readPluginArchiveDescriptor,
  readPluginDescriptor,
} from "./plugins.ts";

const STAGING_PREFIX = ".extensure-staging-";

function errorCodeFor(installError: unknown): string {
  if (installError instanceof ZipError && installError.code === "zip_unsafe_path") {
    return "unsafe-archive";
  }
  if (installError instanceof ZipError && installError.code === "zip_too_large") {
    return "archive-too-large";
  }
  return "extract-failed";
}

async function removeOlderCopies(pluginsDir: string, pluginId: string): Promise<void> {
  for (const listedPlugin of await listPluginsDirectory(pluginsDir)) {
    if (listedPlugin.id === pluginId) {
      await rm(listedPlugin.location, { recursive: true, force: true });
    }
  }
}

async function installZip(pluginsDir: string, archive: Buffer, pluginId: string): Promise<void> {
  const stagingDirectory = await mkdtemp(path.join(pluginsDir, STAGING_PREFIX));
  try {
    await extractZip(archive, stagingDirectory);
    const topLevelDirectories = (await readdir(stagingDirectory, { withFileTypes: true }))
      .filter((dirent) => dirent.isDirectory())
      .map((dirent) => dirent.name);
    const [pluginFolderName] = topLevelDirectories;
    if (pluginFolderName === undefined || topLevelDirectories.length !== 1) {
      throw new Error("plugin archive must contain exactly one top-level directory");
    }
    await removeOlderCopies(pluginsDir, pluginId);
    await rename(
      path.join(stagingDirectory, pluginFolderName),
      path.join(pluginsDir, pluginFolderName),
    );
  } finally {
    await rm(stagingDirectory, { recursive: true, force: true });
  }
}

// Returns undefined on success, else the attempt error code (§5 "Adapter install attempt errors").
async function installPluginArtifact(
  installation: EditorInstallation,
  artifact: InstallArtifact,
): Promise<string | undefined> {
  const pluginsDir = installation.pluginsDir;
  if (artifact.kind !== "file" || pluginsDir === undefined) return "not-supported";
  try {
    await mkdir(pluginsDir, { recursive: true });
    const archive = await readFile(artifact.filePath);
    const isJar = artifact.filePath.toLowerCase().endsWith(".jar");
    const descriptor = isJar ? readPluginDescriptor(archive) : readPluginArchiveDescriptor(archive);
    if (descriptor === null || descriptor.id !== artifact.ruleId) return "id-mismatch";
    if (isJar) {
      await removeOlderCopies(pluginsDir, descriptor.id);
      await copyFile(artifact.filePath, path.join(pluginsDir, path.basename(artifact.filePath)));
    } else {
      await installZip(pluginsDir, archive, descriptor.id);
    }
    return undefined;
  } catch (installError) {
    return errorCodeFor(installError);
  }
}

const bundledPluginIdsByInstallation = new WeakMap<EditorInstallation, string[]>();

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
    const listedPlugins =
      installation.pluginsDir === undefined
        ? []
        : await listPluginsDirectory(installation.pluginsDir);
    const installed: InstalledExtension[] = listedPlugins.map(({ id, version }) => ({
      id,
      version,
    }));
    for (const bundledId of bundledPluginIdsByInstallation.get(installation) ?? []) {
      installed.push({ id: bundledId, version: "", bundled: true });
    }
    return installed;
  },
  async install(installation, artifact) {
    const base = { ruleId: artifact.ruleId, installation, source: artifact.source };
    const error = await installPluginArtifact(installation, artifact);
    if (error !== undefined) {
      return {
        ...base,
        status: "failed",
        restartRequired: false,
        attempts: [{ source: artifact.source, error }],
      };
    }
    // Restart-required is success (§5): the IDE loads the plugin on its next start.
    return {
      ...base,
      status: "installed",
      restartRequired: true,
      attempts: [{ source: artifact.source }],
    };
  },
};
