import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkMinVersion, compareVersions, parseVersion } from "../src/core/version.ts";
import type { EditorInstallation } from "../src/editors/types.ts";
import { registrySource } from "../src/sources/registry.ts";
import type { SourceRequest, VersionPolicy } from "../src/sources/types.ts";
import { redactUrl, resolveUrl } from "../src/utils/url.ts";
import { createFakeContext } from "./helpers/fake-context.ts";
import { createZip } from "./helpers/zip-writer.ts";

type ServedRoute = { status: number; body: string | Buffer; contentType?: string };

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

const OPEN_VSX_METADATA = JSON.stringify({
  namespace: "oxc",
  name: "oxc-vscode",
  version: "1.2.0",
  files: { download: "/files/oxc.oxc-vscode-1.2.0.vsix" },
});

const UPDATE_PLUGINS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<plugins>
  <plugin id="com.github.oxc.project.oxcintellijplugin" url="files/oxc-0.4.0.zip" version="0.4.0"/>
  <plugin id="com.github.oxc.project.oxcintellijplugin" url="files/oxc-0.6.0.zip" version="0.6.0"/>
  <plugin version="1.0.0" id="org.example.other" url="https://mirror.example.internal/other-1.0.0.jar"/>
</plugins>
`;

const vsixBytes = createZip([
  {
    name: "extension/package.json",
    content: JSON.stringify({ publisher: "oxc", name: "oxc-vscode", version: "1.2.0" }),
  },
]);
const pluginZipBytes = createZip([{ name: "oxc-plugin/lib/oxc-plugin.jar", content: "jar" }]);

let server: Server;
let baseUrl = "";
let routes = new Map<string, ServedRoute>();
let requestedPaths: string[] = [];

beforeEach(async () => {
  routes = new Map();
  requestedPaths = [];
  server = createServer((incoming, outgoing) => {
    const requestPath = new URL(incoming.url ?? "/", "http://127.0.0.1").pathname;
    requestedPaths.push(requestPath);
    const route = routes.get(requestPath) ?? { status: 404, body: "not found" };
    outgoing.writeHead(route.status, {
      "content-type": route.contentType ?? "application/octet-stream",
    });
    outgoing.end(route.body);
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
});

function buildRequest(overrides: Partial<SourceRequest>): SourceRequest {
  return {
    ruleId: "oxc.oxc-vscode",
    installation: vscodeInstallation,
    config: { registry: { vscode: baseUrl } },
    versionPolicy,
    context: createFakeContext({ fetch: (...fetchArguments) => fetch(...fetchArguments) }),
    ...overrides,
  };
}

function serveOpenVsx(): void {
  routes.set("/api/oxc/oxc-vscode/latest", {
    status: 200,
    body: OPEN_VSX_METADATA,
    contentType: "application/json",
  });
  routes.set("/files/oxc.oxc-vscode-1.2.0.vsix", { status: 200, body: vsixBytes });
}

describe("registrySource — VS Code (Open VSX)", () => {
  it("downloads the vsix into a fresh temp directory that release() deletes", async () => {
    serveOpenVsx();

    const resolution = await registrySource.resolve(buildRequest({ minVersion: "1.0.0" }));

    expect(resolution.found).toBe(true);
    if (!resolution.found || resolution.artifact.kind !== "file") return;
    const { filePath } = resolution.artifact;
    expect(resolution.artifact).toMatchObject({
      source: "registry",
      ruleId: "oxc.oxc-vscode",
      version: "1.2.0",
    });
    expect(path.isAbsolute(filePath)).toBe(true);
    expect(path.basename(filePath)).toBe("oxc.oxc-vscode-1.2.0.vsix");
    expect(path.basename(path.dirname(filePath))).toMatch(/^extensure-/);
    expect((await readFile(filePath)).equals(vsixBytes)).toBe(true);

    await resolution.release();
    expect(existsSync(path.dirname(filePath))).toBe(false);
  });

  it("returns not-found without requesting the download when minVersion is not met", async () => {
    serveOpenVsx();

    const resolution = await registrySource.resolve(buildRequest({ minVersion: "2.0.0" }));

    expect(resolution).toMatchObject({ found: false, error: "not-found" });
    expect(requestedPaths).toEqual(["/api/oxc/oxc-vscode/latest"]);
    expect(requestedPaths.some((requestPath) => requestPath.startsWith("/files/"))).toBe(false);
  });

  it("maps a 404 metadata answer to not-found and a 503 to http-503", async () => {
    const notFound = await registrySource.resolve(buildRequest({}));
    expect(notFound).toMatchObject({ found: false, error: "not-found" });

    routes.set("/api/oxc/oxc-vscode/latest", { status: 503, body: "busy" });
    const unavailable = await registrySource.resolve(buildRequest({}));
    expect(unavailable).toMatchObject({ found: false, error: "http-503" });
  });

  it("maps a refused connection to network", async () => {
    server.closeAllConnections();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    server = createServer();

    const resolution = await registrySource.resolve(buildRequest({}));

    expect(resolution).toMatchObject({ found: false, error: "network" });
  });

  it("never puts userinfo or a query string into the diagnostic", async () => {
    routes.set("/api/oxc/oxc-vscode/latest", { status: 503, body: "busy" });
    const credentialedBase =
      baseUrl.replace("http://", "http://builder:s3cret@") + "/?token=abc123";

    const resolution = await registrySource.resolve(
      buildRequest({ config: { registry: { vscode: credentialedBase } } }),
    );

    expect(resolution.found).toBe(false);
    if (resolution.found) return;
    expect(resolution.error).toBe("http-503");
    expect(resolution.detail).toContain("127.0.0.1");
    expect(resolution.detail).not.toContain("s3cret");
    expect(resolution.detail).not.toContain("builder@");
    expect(resolution.detail).not.toContain("token=");
  });
});

describe("registrySource — JetBrains (updatePlugins.xml)", () => {
  function jetbrainsRequest(ruleId: string): SourceRequest {
    return buildRequest({
      ruleId,
      installation: jetbrainsInstallation,
      config: { registry: { jetbrains: `${baseUrl}/updatePlugins.xml` } },
    });
  }

  it("downloads the highest version of the requested plugin id", async () => {
    routes.set("/updatePlugins.xml", {
      status: 200,
      body: UPDATE_PLUGINS_XML,
      contentType: "application/xml",
    });
    routes.set("/files/oxc-0.6.0.zip", { status: 200, body: pluginZipBytes });

    const resolution = await registrySource.resolve(jetbrainsRequest(OXC_PLUGIN_ID));

    expect(resolution.found).toBe(true);
    if (!resolution.found || resolution.artifact.kind !== "file") return;
    expect(resolution.artifact.version).toBe("0.6.0");
    expect(path.extname(resolution.artifact.filePath)).toBe(".zip");
    expect((await readFile(resolution.artifact.filePath)).equals(pluginZipBytes)).toBe(true);
    expect(requestedPaths).toEqual(["/updatePlugins.xml", "/files/oxc-0.6.0.zip"]);
    await resolution.release();
    expect(existsSync(path.dirname(resolution.artifact.filePath))).toBe(false);
  });

  it("returns not-found for a plugin id absent from the XML", async () => {
    routes.set("/updatePlugins.xml", { status: 200, body: UPDATE_PLUGINS_XML });

    const resolution = await registrySource.resolve(jetbrainsRequest("org.example.absent"));

    expect(resolution).toMatchObject({ found: false, error: "not-found" });
  });
});

describe("registrySource configuration and url helpers", () => {
  it("is configured only for a family with a registry URL", () => {
    expect(
      registrySource.isConfigured("vscode", { registry: { vscode: "https://a.example" } }),
    ).toBe(true);
    expect(
      registrySource.isConfigured("jetbrains", { registry: { vscode: "https://a.example" } }),
    ).toBe(false);
  });

  it("redacts an unparsable URL and resolves relative references", () => {
    expect(redactUrl("not a url")).toBe("<invalid url>");
    expect(redactUrl("https://user:pass@mirror.example/path?key=1#part")).toBe(
      "https://mirror.example/path",
    );
    expect(resolveUrl("files/a.zip", "https://mirror.example/repo/updatePlugins.xml")).toBe(
      "https://mirror.example/repo/files/a.zip",
    );
  });
});
