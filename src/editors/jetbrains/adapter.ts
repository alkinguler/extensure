import type { EditorAdapter, EditorInstallation, InstalledExtension } from "../types.ts";
import { detectInRoots, jetbrainsSearchRoots } from "./detect.ts";
import { listPluginsDirectory } from "./plugins.ts";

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
  // Step 14 implements JetBrains installs.
  async install(installation, artifact) {
    return {
      ruleId: artifact.ruleId,
      installation,
      source: artifact.source,
      status: "failed",
      restartRequired: false,
      attempts: [{ source: artifact.source, error: "not-supported" }],
    };
  },
};
