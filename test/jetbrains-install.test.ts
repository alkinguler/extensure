import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { install } from "../src/core/install.ts";
import { jetbrainsAdapter } from "../src/editors/jetbrains/adapter.ts";
import { listPluginsDirectory } from "../src/editors/jetbrains/plugins.ts";
import type { EditorInstallation } from "../src/editors/types.ts";
import type { InstallArtifact } from "../src/sources/types.ts";
import { MAX_EXTRACTED_BYTES } from "../src/utils/zip.ts";
import { createFakeContext } from "./helpers/fake-context.ts";
import { createZip } from "./helpers/zip-writer.ts";
import type { ZipWriterEntry } from "./helpers/zip-writer.ts";

const OXC_PLUGIN_ID = "com.github.oxc.project.oxcintellijplugin";
const MARKETPLACE_URL = `https://plugins.jetbrains.com/pluginManager?action=download&id=${OXC_PLUGIN_ID}&build=WS-263.1234.56`;
const REGISTRY_URL = "https://plugins.example.internal/updatePlugins.xml";
const UPDATE_PLUGINS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<plugins>
  <plugin id="com.github.oxc.project.oxcintellijplugin" url="files/oxc-0.4.0.zip" version="0.4.0"/>
  <plugin id="com.github.oxc.project.oxcintellijplugin" url="files/oxc-0.6.0.zip" version="0.6.0"/>
  <plugin version="1.0.0" id="org.example.other" url="https://mirror.example.internal/other-1.0.0.jar"/>
</plugins>
`;

type RecordingFetch = typeof fetch & { calls: string[] };

let temp = "";

beforeEach(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), "extensure-jbinstall-"));
});

afterEach(async () => {
  await rm(temp, { recursive: true, force: true });
});

function pluginJar(version: string): Buffer {
  const pluginXml = `<idea-plugin><id>${OXC_PLUGIN_ID}</id><version>${version}</version></idea-plugin>`;
  return createZip([{ name: "META-INF/plugin.xml", content: pluginXml, method: "deflate" }]);
}

function pluginZip(version: string, extraEntries: ZipWriterEntry[] = []): Buffer {
  return createZip([
    { name: "oxc-plugin/lib/oxc-plugin.jar", content: pluginJar(version) },
    ...extraEntries,
  ]);
}

function createRecordingFetch(routes: Record<string, () => Response>): RecordingFetch {
  const calls: string[] = [];
  const recordingFetch = async (input: string | URL | Request): Promise<Response> => {
    const requestUrl = typeof input === "string" ? input : input.toString();
    calls.push(requestUrl);
    const route = routes[requestUrl];
    return route === undefined ? new Response("not found", { status: 404 }) : route();
  };
  return Object.assign(recordingFetch as typeof fetch, { calls });
}

function pluginsDirectory(): string {
  return path.join(temp, "config", "plugins");
}

function directInstallation(): EditorInstallation {
  return {
    family: "jetbrains",
    kind: "webstorm",
    name: "WebStorm",
    version: "2026.3",
    pluginsDir: pluginsDirectory(),
    productCode: "WS",
    buildNumber: "263.1234.56",
  };
}

async function writeArtifact(fileName: string, bytes: Buffer): Promise<InstallArtifact> {
  const filePath = path.join(temp, "artifacts", fileName);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, bytes);
  return { source: "folder", kind: "file", ruleId: OXC_PLUGIN_ID, filePath };
}

async function stagingLeftovers(): Promise<string[]> {
  const names = await readdir(pluginsDirectory());
  return names.filter((name) => name.startsWith(".extensure-staging-"));
}

// Engine-level setup: a temp IDE root searched through jetbrainsSearchRoots, never a host IDE.
// The host platform flavour keeps the derived pluginsDir host-native.
async function engineContext(config: Record<string, unknown>, recordingFetch: RecordingFetch) {
  const ideRoot = path.join(temp, "ides");
  await mkdir(path.join(ideRoot, "WebStorm"), { recursive: true });
  await writeFile(
    path.join(ideRoot, "WebStorm", "product-info.json"),
    JSON.stringify({
      name: "WebStorm",
      version: "2026.3",
      buildNumber: "263.1234.56",
      productCode: "WS",
      dataDirectoryName: "WebStorm2026.3",
    }),
  );
  await writeFile(path.join(temp, "extensure.config.json"), JSON.stringify(config), "utf8");
  const hostPlatform = process.platform === "win32" ? "win32" : "linux";
  const dataRoot = path.join(temp, "data");
  const enginePluginsDir =
    hostPlatform === "win32"
      ? path.join(dataRoot, "JetBrains", "WebStorm2026.3", "plugins")
      : path.join(dataRoot, "JetBrains", "WebStorm2026.3");
  const context = createFakeContext({
    cwd: temp,
    platform: hostPlatform,
    homeDir: temp,
    env: hostPlatform === "win32" ? { APPDATA: dataRoot } : { XDG_DATA_HOME: dataRoot },
    jetbrainsSearchRoots: [ideRoot],
    fetch: recordingFetch,
  });
  return { context, enginePluginsDir };
}

describe("JetBrains installs through the engine", () => {
  it("downloads from the public marketplace endpoint and installs with restartRequired", async () => {
    const recordingFetch = createRecordingFetch({
      [MARKETPLACE_URL]: () => new Response(new Uint8Array(pluginZip("0.6.0"))),
    });
    const { context, enginePluginsDir } = await engineContext(
      { sources: ["marketplace"], editors: { jetbrains: { required: [{ id: OXC_PLUGIN_ID }] } } },
      recordingFetch,
    );

    const report = await install({ context });

    expect(recordingFetch.calls).toEqual([MARKETPLACE_URL]);
    expect(existsSync(path.join(enginePluginsDir, "oxc-plugin", "lib", "oxc-plugin.jar"))).toBe(
      true,
    );
    expect(report.outcomes).toHaveLength(1);
    expect(report.outcomes[0]).toMatchObject({
      ruleId: OXC_PLUGIN_ID,
      source: "marketplace",
      status: "installed",
      restartRequired: true,
      attempts: [{ source: "marketplace" }],
    });
    expect(report.ok).toBe(true);
  });

  it("records http-404 from the marketplace and installs the folder's standalone jar", async () => {
    const recordingFetch = createRecordingFetch({});
    await mkdir(path.join(temp, "plugins-folder"), { recursive: true });
    await writeFile(path.join(temp, "plugins-folder", "oxc-0.6.0.jar"), pluginJar("0.6.0"));
    const { context, enginePluginsDir } = await engineContext(
      {
        sources: ["marketplace", "folder"],
        folder: "plugins-folder",
        editors: { jetbrains: { required: [{ id: OXC_PLUGIN_ID }] } },
      },
      recordingFetch,
    );

    const report = await install({ context });

    expect(report.outcomes[0]).toMatchObject({
      source: "folder",
      status: "installed",
      restartRequired: true,
      attempts: [{ source: "marketplace", error: "http-404" }, { source: "folder" }],
    });
    expect(existsSync(path.join(enginePluginsDir, "oxc-0.6.0.jar"))).toBe(true);
    expect(report.ok).toBe(true);
  });

  it("installs the highest version from an updatePlugins.xml registry", async () => {
    const recordingFetch = createRecordingFetch({
      [REGISTRY_URL]: () => new Response(UPDATE_PLUGINS_XML),
      ["https://plugins.example.internal/files/oxc-0.6.0.zip"]: () =>
        new Response(new Uint8Array(pluginZip("0.6.0"))),
    });
    const { context, enginePluginsDir } = await engineContext(
      {
        sources: ["registry"],
        registry: { jetbrains: REGISTRY_URL },
        editors: { jetbrains: { required: [{ id: OXC_PLUGIN_ID }] } },
      },
      recordingFetch,
    );

    const report = await install({ context });

    expect(report.outcomes[0]).toMatchObject({
      source: "registry",
      status: "installed",
      restartRequired: true,
    });
    expect(await listPluginsDirectory(enginePluginsDir)).toEqual([
      {
        id: OXC_PLUGIN_ID,
        version: "0.6.0",
        location: path.join(enginePluginsDir, "oxc-plugin"),
      },
    ]);
  });
});

describe("jetbrainsAdapter.install", () => {
  it("replaces an older copy of the same plugin id", async () => {
    const oldLib = path.join(pluginsDirectory(), "oxc-plugin-old", "lib");
    await mkdir(oldLib, { recursive: true });
    await writeFile(path.join(oldLib, "old.jar"), pluginJar("0.4.0"));
    const artifact = await writeArtifact("oxc-0.6.0.zip", pluginZip("0.6.0"));

    const outcome = await jetbrainsAdapter.install(
      directInstallation(),
      artifact,
      createFakeContext(),
    );

    expect(outcome).toMatchObject({ status: "installed", restartRequired: true });
    expect(existsSync(path.join(pluginsDirectory(), "oxc-plugin-old"))).toBe(false);
    expect(await listPluginsDirectory(pluginsDirectory())).toEqual([
      {
        id: OXC_PLUGIN_ID,
        version: "0.6.0",
        location: path.join(pluginsDirectory(), "oxc-plugin"),
      },
    ]);
    expect(await stagingLeftovers()).toEqual([]);
  });

  it("refuses a zip-slip archive without writing anything", async () => {
    const artifact = await writeArtifact(
      "evil.zip",
      pluginZip("0.6.0", [{ name: "../evil.txt", content: "escaped" }]),
    );

    const outcome = await jetbrainsAdapter.install(
      directInstallation(),
      artifact,
      createFakeContext(),
    );

    expect(outcome).toMatchObject({
      status: "failed",
      restartRequired: false,
      attempts: [{ source: "folder", error: "unsafe-archive" }],
    });
    expect(existsSync(path.join(path.dirname(pluginsDirectory()), "evil.txt"))).toBe(false);
    expect(existsSync(path.join(pluginsDirectory(), "evil.txt"))).toBe(false);
    expect(existsSync(path.join(pluginsDirectory(), "oxc-plugin"))).toBe(false);
    expect(await stagingLeftovers()).toEqual([]);
  });

  it("refuses an archive that declares more than 512 MiB uncompressed", async () => {
    const declaredSize = 0x20000001;
    expect(declaredSize).toBe(MAX_EXTRACTED_BYTES + 1);
    const archive = pluginZip("0.6.0", [{ name: "oxc-plugin/lib/huge.bin", content: "tiny" }]);
    const hugeEntryName = Buffer.from("oxc-plugin/lib/huge.bin");
    // The name follows its 30-byte local header first, then its 46-byte central-directory header.
    const localHeaderOffset = archive.indexOf(hugeEntryName) - 30;
    const centralHeaderOffset = archive.lastIndexOf(hugeEntryName) - 46;
    expect(archive.readUInt32LE(localHeaderOffset)).toBe(0x04034b50);
    expect(archive.readUInt32LE(centralHeaderOffset)).toBe(0x02014b50);
    archive.writeUInt32LE(declaredSize, localHeaderOffset + 22);
    archive.writeUInt32LE(declaredSize, centralHeaderOffset + 24);
    const artifact = await writeArtifact("bomb.zip", archive);

    const outcome = await jetbrainsAdapter.install(
      directInstallation(),
      artifact,
      createFakeContext(),
    );

    expect(outcome).toMatchObject({
      status: "failed",
      attempts: [{ source: "folder", error: "archive-too-large" }],
    });
    expect(existsSync(path.join(pluginsDirectory(), "oxc-plugin"))).toBe(false);
    expect(await stagingLeftovers()).toEqual([]);
  });

  it("reports id-mismatch for an archive whose plugin id differs from the rule", async () => {
    const artifact = await writeArtifact("oxc-0.6.0.zip", pluginZip("0.6.0"));

    const outcome = await jetbrainsAdapter.install(
      directInstallation(),
      { ...artifact, ruleId: "org.example.other" },
      createFakeContext(),
    );

    expect(outcome).toMatchObject({
      status: "failed",
      attempts: [{ source: "folder", error: "id-mismatch" }],
    });
  });
});
