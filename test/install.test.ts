import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { install } from "../src/core/install.ts";
import type { RunCommand } from "../src/utils/exec.ts";
import { commandKey, createFakeContext } from "./helpers/fake-context.ts";
import type { FakeCommandTable, FakeRunner } from "./helpers/fake-context.ts";
import { createZip } from "./helpers/zip-writer.ts";

const CLI_PATH = "/usr/bin/code";
const RULE_ID = "oxc.oxc-vscode";
const REGISTRY_BASE = "https://openvsx.example.internal";

type RecordingFetch = typeof fetch & { calls: string[] };

let temp = "";

beforeEach(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), "extensure-install-"));
});

afterEach(async () => {
  await rm(temp, { recursive: true, force: true });
});

function buildVsix(version: string): Buffer {
  const manifest = JSON.stringify({ publisher: "oxc", name: "oxc-vscode", version });
  return createZip([{ name: "extension/package.json", content: manifest }]);
}

async function writeConfig(config: Record<string, unknown>): Promise<void> {
  await writeFile(path.join(temp, "extensure.config.json"), JSON.stringify(config), "utf8");
}

async function writeFolderVsix(version: string): Promise<string> {
  const folderPath = path.join(temp, "vsix");
  await mkdir(folderPath, { recursive: true });
  const vsixPath = path.join(folderPath, `${RULE_ID}-${version}.vsix`);
  await writeFile(vsixPath, buildVsix(version));
  return vsixPath;
}

function createRecordingFetch(routes: Record<string, () => Response> = {}): RecordingFetch {
  const calls: string[] = [];
  const recordingFetch = async (input: string | URL | Request): Promise<Response> => {
    const requestUrl = typeof input === "string" ? input : input.toString();
    calls.push(requestUrl);
    const route = routes[requestUrl];
    return route === undefined ? new Response("not found", { status: 404 }) : route();
  };
  return Object.assign(recordingFetch as typeof fetch, { calls });
}

function baseCommands(installedLines: string[] = []): FakeCommandTable {
  return {
    [commandKey(CLI_PATH, ["--version"])]: { exitCode: 0, stdout: "1.99.0\nabc123\nx64\n" },
    [commandKey(CLI_PATH, ["--list-extensions", "--show-versions"])]: {
      exitCode: 0,
      stdout: installedLines.join("\n"),
    },
  };
}

function idInstallKey(ruleId: string): string {
  return commandKey(CLI_PATH, ["--install-extension", ruleId, "--force"]);
}

function buildContext(commands: FakeCommandTable, recordingFetch: RecordingFetch) {
  return createFakeContext({
    cwd: temp,
    platform: "linux",
    env: {},
    commands,
    fetch: recordingFetch,
  });
}

function installCalls(context: { runCommand: RunCommand }): string[] {
  return (context.runCommand as FakeRunner).calls.filter((call) =>
    call.includes("--install-extension"),
  );
}

describe("install engine — VS Code family", () => {
  it("delegates a marketplace install to the editor CLI with zero fetch calls", async () => {
    await writeConfig({
      sources: ["marketplace"],
      editors: { vscode: { required: [{ id: RULE_ID }] } },
    });
    const recordingFetch = createRecordingFetch();
    const context = buildContext(
      { ...baseCommands(), [idInstallKey(RULE_ID)]: { exitCode: 0, stdout: "" } },
      recordingFetch,
    );

    const report = await install({ context });

    expect((context.runCommand as FakeRunner).calls).toContain(idInstallKey(RULE_ID));
    expect(report.outcomes).toHaveLength(1);
    expect(report.outcomes[0]).toMatchObject({
      ruleId: RULE_ID,
      source: "marketplace",
      status: "installed",
      restartRequired: false,
      attempts: [{ source: "marketplace" }],
    });
    expect(Object.keys(report.outcomes[0] ?? {})).toEqual([
      "ruleId",
      "installation",
      "source",
      "status",
      "restartRequired",
      "attempts",
    ]);
    expect(report).toMatchObject({ configPath: "extensure.config.json", dryRun: false, ok: true });
    expect(recordingFetch.calls).toEqual([]);
  });

  it("falls back through sources in order and installs the folder vsix by absolute path", async () => {
    await writeConfig({
      sources: ["marketplace", "registry", "folder"],
      folder: "vsix",
      editors: { vscode: { required: [{ id: RULE_ID, minVersion: "1.0.0" }] } },
    });
    const vsixPath = await writeFolderVsix("1.2.0");
    const pathInstallKey = commandKey(CLI_PATH, ["--install-extension", vsixPath, "--force"]);
    const recordingFetch = createRecordingFetch();
    const context = buildContext(
      {
        ...baseCommands(),
        [idInstallKey(RULE_ID)]: { exitCode: 1, stdout: "", stderr: "failed" },
        [pathInstallKey]: { exitCode: 0, stdout: "" },
      },
      recordingFetch,
    );

    const report = await install({ context });

    expect(report.outcomes[0]).toMatchObject({
      source: "folder",
      status: "installed",
      attempts: [
        { source: "marketplace", error: "cli-exit-1" },
        { source: "registry", error: "not-configured" },
        { source: "folder" },
      ],
    });
    expect(installCalls(context)).toEqual([idInstallKey(RULE_ID), pathInstallKey]);
    expect(path.isAbsolute(vsixPath)).toBe(true);
    expect(report.ok).toBe(true);
  });

  it("installs a registry download by absolute path and deletes its temp directory", async () => {
    await writeConfig({
      sources: ["registry"],
      registry: { vscode: REGISTRY_BASE },
      editors: { vscode: { required: [{ id: RULE_ID }] } },
    });
    const vsixBytes = buildVsix("1.2.0");
    const recordingFetch = createRecordingFetch({
      [`${REGISTRY_BASE}/api/oxc/oxc-vscode/latest`]: () =>
        Response.json({ version: "1.2.0", files: { download: "/files/oxc.vsix" } }),
      [`${REGISTRY_BASE}/files/oxc.vsix`]: () => new Response(new Uint8Array(vsixBytes)),
    });
    const installedPaths: string[] = [];
    const fakeContext = buildContext(baseCommands(), recordingFetch);
    const fakeRunner = fakeContext.runCommand;
    const context = {
      ...fakeContext,
      runCommand: (async (command, args) => {
        if (args[0] === "--install-extension") {
          installedPaths.push(args[1] ?? "");
          expect(existsSync(args[1] ?? "")).toBe(true);
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        return fakeRunner(command, args);
      }) satisfies RunCommand,
    };

    const report = await install({ context });

    expect(report.outcomes[0]).toMatchObject({ source: "registry", status: "installed" });
    expect(installedPaths).toHaveLength(1);
    const downloadedPath = installedPaths[0] ?? "";
    expect(path.isAbsolute(downloadedPath)).toBe(true);
    expect(downloadedPath.endsWith(".vsix")).toBe(true);
    expect(existsSync(path.dirname(downloadedPath))).toBe(false);
    expect(recordingFetch.calls).toHaveLength(2);
  });

  it("records offline for marketplace and registry and installs from the folder", async () => {
    await writeConfig({
      sources: ["marketplace", "registry", "folder"],
      registry: { vscode: REGISTRY_BASE },
      folder: "vsix",
      editors: { vscode: { required: [{ id: RULE_ID }] } },
    });
    const vsixPath = await writeFolderVsix("1.2.0");
    const pathInstallKey = commandKey(CLI_PATH, ["--install-extension", vsixPath, "--force"]);
    const recordingFetch = createRecordingFetch();
    const context = buildContext(
      { ...baseCommands(), [pathInstallKey]: { exitCode: 0, stdout: "" } },
      recordingFetch,
    );

    const report = await install({ context, offline: true });

    expect(report.outcomes[0]).toMatchObject({
      source: "folder",
      status: "installed",
      attempts: [
        { source: "marketplace", error: "offline" },
        { source: "registry", error: "offline" },
        { source: "folder" },
      ],
    });
    expect(installCalls(context)).toEqual([pathInstallKey]);
    expect(recordingFetch.calls).toEqual([]);
  });

  it("reports would-be installs as skipped in a dry run without spawning or fetching", async () => {
    await writeConfig({
      registry: { vscode: REGISTRY_BASE },
      editors: { vscode: { required: [{ id: RULE_ID }] } },
    });
    const recordingFetch = createRecordingFetch();
    const context = buildContext(baseCommands(), recordingFetch);

    const report = await install({ context, dryRun: true });

    expect(report.dryRun).toBe(true);
    expect(report.ok).toBe(true);
    expect(report.outcomes[0]).toMatchObject({
      ruleId: RULE_ID,
      source: "marketplace",
      status: "skipped",
      restartRequired: false,
      attempts: [],
    });
    expect(installCalls(context)).toEqual([]);
    expect(recordingFetch.calls).toEqual([]);
  });

  it("fails a rule when every source fails and keeps ok and only-excluded rules untouched", async () => {
    await writeConfig({
      sources: ["marketplace", "folder"],
      folder: "empty",
      editors: {
        vscode: {
          required: [
            { id: RULE_ID },
            { id: "esbenp.prettier-vscode" },
            { id: "cursor.only-extension", only: ["cursor"] },
          ],
        },
      },
    });
    await mkdir(path.join(temp, "empty"));
    const recordingFetch = createRecordingFetch();
    const context = buildContext(
      {
        ...baseCommands(["esbenp.prettier-vscode@11.0.0"]),
        [idInstallKey(RULE_ID)]: { exitCode: 1, stdout: "", stderr: "failed" },
      },
      recordingFetch,
    );

    const report = await install({ context });

    expect(report.ok).toBe(false);
    expect(
      report.outcomes.map((outcome) => [outcome.ruleId, outcome.status, outcome.source]),
    ).toEqual([
      [RULE_ID, "failed", "folder"],
      ["esbenp.prettier-vscode", "already-ok", null],
      ["cursor.only-extension", "skipped", null],
    ]);
    expect(report.outcomes[0]?.attempts).toEqual([
      { source: "marketplace", error: "cli-exit-1" },
      { source: "folder", error: "not-found" },
    ]);
    expect(report.outcomes[1]?.attempts).toEqual([]);
    expect(report.outcomes[2]?.attempts).toEqual([]);
  });
});
