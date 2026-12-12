import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { jetbrainsAdapter } from "../src/editors/jetbrains/adapter.ts";
import {
  detectInRoots,
  jetbrainsPluginsDir,
  jetbrainsSearchRoots,
} from "../src/editors/jetbrains/detect.ts";
import type { SearchRoot } from "../src/editors/jetbrains/detect.ts";
import { listPluginsDirectory } from "../src/editors/jetbrains/plugins.ts";
import { defaultRegistry } from "../src/editors/registry.ts";
import { createFakeContext } from "./helpers/fake-context.ts";
import { createZip } from "./helpers/zip-writer.ts";

const OXC_PLUGIN_ID = "com.github.oxc.project.oxcintellijplugin";

describe("jetbrainsSearchRoots (pure)", () => {
  it("replaces the per-OS roots with the context override and appends EXTENSURE_JETBRAINS_HOMES", () => {
    const withOverride = createFakeContext({
      platform: "linux",
      jetbrainsSearchRoots: ["/tmp/ides"],
      env: { EXTENSURE_JETBRAINS_HOMES: "/extra" },
    });
    expect(jetbrainsSearchRoots(withOverride)).toEqual([
      { baseDirectory: "/tmp/ides", candidateLayout: "children" },
      { baseDirectory: "/extra", candidateLayout: "self" },
    ]);

    const emptyOverride = createFakeContext({ platform: "linux", jetbrainsSearchRoots: [] });
    expect(jetbrainsSearchRoots(emptyOverride)).toEqual([]);
  });

  it("returns the win32 roots in order, then one self root per EXTENSURE_JETBRAINS_HOMES entry", () => {
    const context = createFakeContext({
      platform: "win32",
      homeDir: "C:\\Users\\dev",
      jetbrainsSearchRoots: undefined,
      env: {
        ProgramFiles: "C:\\Program Files",
        LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local",
        EXTENSURE_JETBRAINS_HOMES: "D:\\ides\\idea;E:\\ws",
      },
    });
    expect(jetbrainsSearchRoots(context)).toEqual([
      { baseDirectory: "C:\\Program Files\\JetBrains", candidateLayout: "children" },
      { baseDirectory: "C:\\Users\\dev\\AppData\\Local\\Programs", candidateLayout: "children" },
      {
        baseDirectory: "C:\\Users\\dev\\AppData\\Local\\JetBrains\\Toolbox\\apps",
        candidateLayout: "toolbox",
      },
      { baseDirectory: "D:\\ides\\idea", candidateLayout: "self" },
      { baseDirectory: "E:\\ws", candidateLayout: "self" },
    ] satisfies SearchRoot[]);
  });

  it("omits a win32 root whose env variable is unset", () => {
    const context = createFakeContext({
      platform: "win32",
      jetbrainsSearchRoots: undefined,
      env: { LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local" },
    });
    expect(jetbrainsSearchRoots(context).map((root) => root.baseDirectory)).toEqual([
      "C:\\Users\\dev\\AppData\\Local\\Programs",
      "C:\\Users\\dev\\AppData\\Local\\JetBrains\\Toolbox\\apps",
    ]);
    const bare = createFakeContext({ platform: "win32", jetbrainsSearchRoots: undefined, env: {} });
    expect(jetbrainsSearchRoots(bare)).toEqual([]);
  });

  it("returns the darwin roots in order", () => {
    const context = createFakeContext({
      platform: "darwin",
      homeDir: "/Users/dev",
      jetbrainsSearchRoots: undefined,
      env: {},
    });
    expect(jetbrainsSearchRoots(context)).toEqual([
      { baseDirectory: "/Applications", candidateLayout: "children" },
      { baseDirectory: "/Users/dev/Applications", candidateLayout: "children" },
      {
        baseDirectory: "/Users/dev/Library/Application Support/JetBrains/Toolbox/apps",
        candidateLayout: "toolbox",
      },
    ]);
  });

  it("returns the linux roots in order, with and without XDG_DATA_HOME", () => {
    const withoutXdg = createFakeContext({
      platform: "linux",
      homeDir: "/home/dev",
      jetbrainsSearchRoots: undefined,
      env: {},
    });
    expect(jetbrainsSearchRoots(withoutXdg)).toEqual([
      { baseDirectory: "/opt", candidateLayout: "children" },
      { baseDirectory: "/snap", candidateLayout: "snap" },
      {
        baseDirectory: "/home/dev/.local/share/JetBrains/Toolbox/apps",
        candidateLayout: "toolbox",
      },
    ]);

    const withXdg = createFakeContext({
      platform: "linux",
      homeDir: "/home/dev",
      jetbrainsSearchRoots: undefined,
      env: { XDG_DATA_HOME: "/data", EXTENSURE_JETBRAINS_HOMES: "/ides/a::/ides/b" },
    });
    expect(jetbrainsSearchRoots(withXdg)).toEqual([
      { baseDirectory: "/opt", candidateLayout: "children" },
      { baseDirectory: "/snap", candidateLayout: "snap" },
      { baseDirectory: "/data/JetBrains/Toolbox/apps", candidateLayout: "toolbox" },
      { baseDirectory: "/ides/a", candidateLayout: "self" },
      { baseDirectory: "/ides/b", candidateLayout: "self" },
    ]);
  });
});

describe("jetbrainsPluginsDir (pure)", () => {
  it("derives the plugins directory per OS, with the Google vendor for Android Studio", () => {
    const windows = createFakeContext({
      platform: "win32",
      homeDir: "C:\\Users\\dev",
      env: { APPDATA: "C:\\Users\\dev\\AppData\\Roaming" },
    });
    expect(jetbrainsPluginsDir(windows, "WS", "WebStorm2026.3")).toBe(
      "C:\\Users\\dev\\AppData\\Roaming\\JetBrains\\WebStorm2026.3\\plugins",
    );

    const mac = createFakeContext({ platform: "darwin", homeDir: "/Users/dev", env: {} });
    expect(jetbrainsPluginsDir(mac, "AI", "AndroidStudio2026.1")).toBe(
      "/Users/dev/Library/Application Support/Google/AndroidStudio2026.1/plugins",
    );

    const linux = createFakeContext({ platform: "linux", homeDir: "/home/dev", env: {} });
    expect(jetbrainsPluginsDir(linux, "IU", "IntelliJIdea2026.3")).toBe(
      "/home/dev/.local/share/JetBrains/IntelliJIdea2026.3",
    );
  });
});

describe("JetBrains detection and plugin listing (filesystem)", () => {
  let temp = "";

  beforeEach(async () => {
    temp = await mkdtemp(path.join(os.tmpdir(), "extensure-jetbrains-"));
  });

  afterEach(async () => {
    await rm(temp, { recursive: true, force: true });
  });

  async function writeText(relativePath: string, content: string | Buffer): Promise<void> {
    const filePath = path.join(temp, ...relativePath.split("/"));
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content);
  }

  async function writeProductInfo(
    relativeDirectory: string,
    productInfo: {
      productCode: string;
      buildNumber: string;
      dataDirectoryName: string;
      bundledPlugins?: string[];
    },
  ): Promise<void> {
    const content = JSON.stringify({
      name: `IDE ${productInfo.productCode}`,
      version: "2026.3",
      ...productInfo,
    });
    await writeText(`${relativeDirectory}/product-info.json`, content);
  }

  function pluginJar(pluginXml: string): Buffer {
    return createZip([{ name: "META-INF/plugin.xml", content: pluginXml, method: "deflate" }]);
  }

  async function writePluginsTree(relativeDirectory: string): Promise<void> {
    await writeText(
      `${relativeDirectory}/oxc-plugin/lib/oxc-plugin.jar`,
      pluginJar(`<idea-plugin><id>${OXC_PLUGIN_ID}</id><version>0.5.0</version></idea-plugin>`),
    );
    await writeText(
      `${relativeDirectory}/single.jar`,
      pluginJar("<idea-plugin><name>Single Name</name><version>1.0</version></idea-plugin>"),
    );
    await writeText(`${relativeDirectory}/not-a-plugin/readme.txt`, "no lib directory here");
  }

  async function writeIdeTrees(): Promise<void> {
    await writeProductInfo("win-standalone/WebStorm 2026.3", {
      productCode: "WS",
      buildNumber: "263.1234.56",
      dataDirectoryName: "WebStorm2026.3",
      bundledPlugins: ["JavaScript"],
    });
    await writeProductInfo("win-toolbox/IDEA-U/ch-0/263.100.1", {
      productCode: "IU",
      buildNumber: "263.100.1",
      dataDirectoryName: "IntelliJIdea2026.3",
    });
    await writeProductInfo("win-programs/Android Studio", {
      productCode: "AI",
      buildNumber: "261.200.3",
      dataDirectoryName: "AndroidStudio2026.1",
    });
    await writeProductInfo("win-programs/Fleet", {
      productCode: "FL",
      buildNumber: "1.0.0",
      dataDirectoryName: "Fleet",
    });
    await writeProductInfo("mac-apps/WebStorm.app/Contents/Resources", {
      productCode: "WS",
      buildNumber: "263.2.3",
      dataDirectoryName: "WebStorm2026.3",
    });
    await writeProductInfo("mac-toolbox/WebStorm/ch-0/263.5.6/WebStorm.app/Contents/Resources", {
      productCode: "WS",
      buildNumber: "263.5.6",
      dataDirectoryName: "WebStorm2026.3",
    });
    await writeProductInfo("linux-opt/goland", {
      productCode: "GO",
      buildNumber: "263.7.8",
      dataDirectoryName: "GoLand2026.3",
    });
    await writeProductInfo("linux-snap/pycharm-professional/current", {
      productCode: "PY",
      buildNumber: "263.9.10",
      dataDirectoryName: "PyCharm2026.3",
    });
    await writeText("broken/product-info.json", "{ this is not json");
  }

  function rootAt(relativeDirectory: string, candidateLayout: SearchRoot["candidateLayout"]) {
    return { baseDirectory: path.join(temp, relativeDirectory), candidateLayout };
  }

  it("detects every layout with its kind and build number and skips unknown or broken entries", async () => {
    await writeIdeTrees();
    const context = createFakeContext({ platform: "linux", homeDir: "/home/dev", env: {} });

    const detected = await detectInRoots(
      [
        rootAt("win-standalone", "children"),
        rootAt("win-toolbox", "toolbox"),
        rootAt("win-programs", "children"),
        rootAt("mac-apps", "children"),
        rootAt("mac-toolbox", "toolbox"),
        rootAt("linux-opt", "children"),
        rootAt("linux-snap", "snap"),
        rootAt("broken", "self"),
      ],
      context,
    );

    expect(
      detected.map(({ installation }) => [
        installation.kind,
        installation.productCode,
        installation.buildNumber,
      ]),
    ).toEqual([
      ["webstorm", "WS", "263.1234.56"],
      ["intellij", "IU", "263.100.1"],
      ["android-studio", "AI", "261.200.3"],
      ["webstorm", "WS", "263.2.3"],
      ["webstorm", "WS", "263.5.6"],
      ["goland", "GO", "263.7.8"],
      ["pycharm", "PY", "263.9.10"],
    ]);
    const androidStudio = detected.find(({ installation }) => installation.productCode === "AI");
    expect(androidStudio?.installation.pluginsDir).toBe(
      "/home/dev/.local/share/Google/AndroidStudio2026.1",
    );
    expect(detected[0]?.bundledPluginIds).toEqual(["JavaScript"]);
    expect(Object.keys(detected[0]?.installation ?? {})).toEqual([
      "family",
      "kind",
      "name",
      "version",
      "pluginsDir",
      "productCode",
      "buildNumber",
    ]);
  });

  it("deduplicates a product-info.json reached through two roots", async () => {
    await writeIdeTrees();
    const context = createFakeContext({ platform: "linux", env: {} });

    const detected = await detectInRoots(
      [rootAt("linux-opt", "children"), rootAt("linux-opt/goland", "self")],
      context,
    );

    expect(detected).toHaveLength(1);
  });

  it("lists lib/*.jar and top-level *.jar plugins and ignores a folder without lib/", async () => {
    await writePluginsTree("plugins");

    const listed = await listPluginsDirectory(path.join(temp, "plugins"));

    expect(listed).toEqual([
      {
        id: OXC_PLUGIN_ID,
        version: "0.5.0",
        location: path.join(temp, "plugins", "oxc-plugin"),
      },
      { id: "Single Name", version: "1.0", location: path.join(temp, "plugins", "single.jar") },
    ]);
    expect(await listPluginsDirectory(path.join(temp, "missing"))).toEqual([]);
  });

  it("reports bundled plugins from product-info.json as installed with bundled: true", async () => {
    await writeIdeTrees();
    const hostPlatform = process.platform === "win32" ? "win32" : "linux";
    const dataRoot = path.join(temp, "data");
    const context = createFakeContext({
      platform: hostPlatform,
      homeDir: temp,
      jetbrainsSearchRoots: [path.join(temp, "win-standalone")],
      env: hostPlatform === "win32" ? { APPDATA: dataRoot } : { XDG_DATA_HOME: dataRoot },
    });
    const pluginsRelative =
      hostPlatform === "win32"
        ? "data/JetBrains/WebStorm2026.3/plugins"
        : "data/JetBrains/WebStorm2026.3";
    await writePluginsTree(pluginsRelative);

    const [webstorm] = await jetbrainsAdapter.detect(context);
    expect(webstorm?.pluginsDir).toBe(path.join(temp, ...pluginsRelative.split("/")));
    if (webstorm === undefined) return;
    const installed = await jetbrainsAdapter.listInstalled(webstorm, context);

    expect(installed).toEqual([
      { id: OXC_PLUGIN_ID, version: "0.5.0" },
      { id: "Single Name", version: "1.0" },
      { id: "JavaScript", version: "", bundled: true },
    ]);
  });

  it("is registered in the default registry and does not install yet", async () => {
    expect(defaultRegistry.get("jetbrains")).toBe(jetbrainsAdapter);
    const installation = {
      family: "jetbrains" as const,
      kind: "webstorm",
      name: "WebStorm",
      version: "2026.3",
    };
    const outcome = await jetbrainsAdapter.install(
      installation,
      { source: "folder", kind: "file", ruleId: OXC_PLUGIN_ID, filePath: "/plugins/oxc.zip" },
      createFakeContext(),
    );
    expect(outcome).toMatchObject({
      status: "failed",
      attempts: [{ source: "folder", error: "not-supported" }],
    });
  });
});
