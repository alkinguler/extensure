import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { checkMinVersion, compareVersions, parseVersion } from "../src/core/version.ts";
import { readPluginDescriptor } from "../src/editors/jetbrains/plugins.ts";
import type { EditorInstallation } from "../src/editors/types.ts";
import { folderSource } from "../src/sources/folder.ts";
import type { SourceRequest, VersionPolicy } from "../src/sources/types.ts";
import { createFakeContext } from "./helpers/fake-context.ts";
import { createZip } from "./helpers/zip-writer.ts";

const versionPolicy: VersionPolicy = {
  compare: (leftVersion, rightVersion) =>
    compareVersions(parseVersion(leftVersion) ?? [], parseVersion(rightVersion) ?? []),
  satisfiesMinVersion: (installedVersion, minVersion) =>
    minVersion === undefined || checkMinVersion(installedVersion, minVersion) === "ok",
};

const vscodeInstallation: EditorInstallation = {
  family: "vscode",
  kind: "vscode",
  name: "Visual Studio Code",
  version: "1.99.0",
  cliPath: "/usr/bin/code",
};

const jetbrainsInstallation: EditorInstallation = {
  family: "jetbrains",
  kind: "IU",
  name: "IntelliJ IDEA Ultimate",
  version: "2026.1",
  pluginsDir: "/home/dev/.local/share/JetBrains/IntelliJIdea2026.1",
};

const OXC_PLUGIN_ID = "com.github.oxc.project.oxcintellijplugin";

let temp = "";

beforeEach(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), "extensure-folder-"));
});

afterEach(async () => {
  await rm(temp, { recursive: true, force: true });
});

function buildRequest(overrides: Partial<SourceRequest>): SourceRequest {
  return {
    ruleId: "oxc.oxc-vscode",
    installation: vscodeInstallation,
    config: { registry: {}, folderPath: temp },
    versionPolicy,
    context: createFakeContext(),
    ...overrides,
  };
}

function buildVsix(version: string): Buffer {
  const manifest = JSON.stringify({ publisher: "Oxc", name: "oxc-vscode", version });
  return createZip([{ name: "extension/package.json", content: manifest, method: "deflate" }]);
}

function buildPluginJar(pluginXml: string): Buffer {
  return createZip([{ name: "META-INF/plugin.xml", content: pluginXml, method: "deflate" }]);
}

async function writeVsixVersions(versions: string[]): Promise<void> {
  for (const version of versions) {
    await writeFile(path.join(temp, `oxc.oxc-vscode-${version}.vsix`), buildVsix(version));
  }
}

describe("folderSource", () => {
  it("picks the highest satisfying vsix by numeric order and a case-insensitive id", async () => {
    await writeVsixVersions(["0.9.0", "1.2.0", "1.10.0"]);

    const resolution = await folderSource.resolve(buildRequest({ minVersion: "1.0.0" }));

    expect(resolution.found).toBe(true);
    if (!resolution.found) return;
    expect(resolution.artifact).toEqual({
      source: "folder",
      kind: "file",
      ruleId: "oxc.oxc-vscode",
      filePath: path.join(temp, "oxc.oxc-vscode-1.10.0.vsix"),
      version: "1.10.0",
    });
    expect(
      resolution.artifact.kind === "file" && path.isAbsolute(resolution.artifact.filePath),
    ).toBe(true);
    await expect(resolution.release()).resolves.toBeUndefined();
  });

  it("returns not-found when no archive satisfies minVersion", async () => {
    await writeVsixVersions(["0.9.0", "1.2.0", "1.10.0"]);

    const resolution = await folderSource.resolve(buildRequest({ minVersion: "2.0.0" }));

    expect(resolution).toEqual({ found: false, error: "not-found" });
  });

  it("reads a JetBrains plugin zip's nested jar in memory and falls back to <name>", async () => {
    const nestedJar = buildPluginJar(
      `<idea-plugin><id>${OXC_PLUGIN_ID}</id><name>Oxc</name><version>0.5.0</version></idea-plugin>`,
    );
    await writeFile(
      path.join(temp, "plugin-a.zip"),
      createZip([
        { name: "oxc-plugin/lib/oxc-plugin.jar", content: nestedJar },
        { name: "oxc-plugin/lib/readme.txt", content: "not a jar" },
      ]),
    );
    const nameOnlyJar = buildPluginJar(
      "<idea-plugin><name>Only Name</name><version>1.0.0</version></idea-plugin>",
    );
    await writeFile(path.join(temp, "other.jar"), nameOnlyJar);

    const resolution = await folderSource.resolve(
      buildRequest({ ruleId: OXC_PLUGIN_ID, installation: jetbrainsInstallation }),
    );

    expect(resolution.found).toBe(true);
    if (!resolution.found) return;
    expect(resolution.artifact).toEqual({
      source: "folder",
      kind: "file",
      ruleId: OXC_PLUGIN_ID,
      filePath: path.join(temp, "plugin-a.zip"),
      version: "0.5.0",
    });
    expect(readPluginDescriptor(nameOnlyJar)).toEqual({ id: "Only Name", version: "1.0.0" });

    const caseMismatch = await folderSource.resolve(
      buildRequest({ ruleId: OXC_PLUGIN_ID.toUpperCase(), installation: jetbrainsInstallation }),
    );
    expect(caseMismatch).toEqual({ found: false, error: "not-found" });
  });

  it("skips a non-zip archive next to a valid one without throwing", async () => {
    await writeFile(path.join(temp, "broken.vsix"), "this is not a zip archive");
    await writeVsixVersions(["1.2.0"]);

    const resolution = await folderSource.resolve(buildRequest({ minVersion: "1.0.0" }));

    expect(resolution.found).toBe(true);
    if (!resolution.found) return;
    expect(resolution.artifact).toMatchObject({
      filePath: path.join(temp, "oxc.oxc-vscode-1.2.0.vsix"),
      version: "1.2.0",
    });
  });

  it("is configured only when folderPath is set", () => {
    expect(folderSource.isConfigured("vscode", { registry: {} })).toBe(false);
    expect(folderSource.isConfigured("vscode", { registry: {}, folderPath: temp })).toBe(true);
  });

  it("returns not-found for a missing folder", async () => {
    const resolution = await folderSource.resolve(
      buildRequest({ config: { registry: {}, folderPath: path.join(temp, "missing") } }),
    );

    expect(resolution).toEqual({ found: false, error: "not-found" });
  });
});
