import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { runCli } from "../src/cli/main.ts";
import type { CliIo } from "../src/cli/main.ts";
import { loadConfig } from "../src/config/load.ts";
import type { RuntimeContext } from "../src/utils/runtime-context.ts";
import { commandKey, createFakeContext } from "./helpers/fake-context.ts";
import type { FakeCommandTable, FakeRunner } from "./helpers/fake-context.ts";
import { createZip } from "./helpers/zip-writer.ts";

type CliRun = { exitCode: number; stdout: string; stderr: string };

const RULE_ID = "oxc.oxc-vscode";
const OXC_PLUGIN_ID = "com.github.oxc.project.oxcintellijplugin";

let temp = "";

beforeEach(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), "extensure-commands-"));
});

afterEach(async () => {
  await rm(temp, { recursive: true, force: true });
});

async function runInProcess(argv: string[], context: Partial<RuntimeContext>): Promise<CliRun> {
  let stdout = "";
  let stderr = "";
  const io: CliIo = {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  };
  const exitCode = await runCli(argv, io, context);
  return { exitCode, stdout, stderr };
}

async function writeConfig(config: Record<string, unknown>): Promise<void> {
  await writeFile(path.join(temp, "extensure.config.json"), JSON.stringify(config), "utf8");
}

function codeCommands(
  cliPath: string,
  installedLines: string[],
  version = "1.99.0",
): FakeCommandTable {
  return {
    [commandKey(cliPath, ["--version"])]: { exitCode: 0, stdout: `${version}\nabc\nx64\n` },
    [commandKey(cliPath, ["--list-extensions", "--show-versions"])]: {
      exitCode: 0,
      stdout: installedLines.map((line) => `${line}\n`).join(""),
    },
  };
}

function vscodeContext(
  commands: FakeCommandTable,
  overrides: Partial<RuntimeContext> = {},
): RuntimeContext {
  return createFakeContext({ cwd: temp, platform: "linux", env: {}, commands, ...overrides });
}

function installCalls(context: RuntimeContext): string[] {
  return (context.runCommand as FakeRunner).calls.filter((call) =>
    call.includes("--install-extension"),
  );
}

describe("extensure install", () => {
  it("--dry-run spawns no install command, reports skipped and exits 0", async () => {
    await writeConfig({ editors: { vscode: { required: [{ id: RULE_ID }] } } });
    const context = vscodeContext(codeCommands("/usr/bin/code", []));

    const run = await runInProcess(["install", "--json", "--dry-run"], context);

    expect(run.exitCode).toBe(0);
    const report = JSON.parse(run.stdout) as {
      dryRun: boolean;
      outcomes: { status: string; attempts: unknown[] }[];
    };
    expect(report.dryRun).toBe(true);
    expect(report.outcomes).toEqual([
      expect.objectContaining({ status: "skipped", source: "marketplace", attempts: [] }),
    ]);
    expect(installCalls(context)).toEqual([]);
  });

  it("exits 0 when the install succeeds and 1 when every source fails", async () => {
    await writeConfig({
      sources: ["marketplace"],
      editors: { vscode: { required: [{ id: RULE_ID }] } },
    });
    const installKey = commandKey("/usr/bin/code", ["--install-extension", RULE_ID, "--force"]);

    const success = await runInProcess(
      ["install", "--json"],
      vscodeContext({
        ...codeCommands("/usr/bin/code", []),
        [installKey]: { exitCode: 0, stdout: "" },
      }),
    );
    expect(success.exitCode).toBe(0);
    expect(JSON.parse(success.stdout)).toMatchObject({ ok: true });

    const failure = await runInProcess(
      ["install", "--json"],
      vscodeContext({
        ...codeCommands("/usr/bin/code", []),
        [installKey]: { exitCode: 1, stdout: "", stderr: "boom" },
      }),
    );
    expect(failure.exitCode).toBe(1);
    expect(JSON.parse(failure.stdout)).toMatchObject({ ok: false });
    expect(failure.stderr).toBe(`extensure: ${RULE_ID}: marketplace: cli-exit-1\n`);
  });

  it("prints 'installed, restart required' for a JetBrains plugin and exits 0", async () => {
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
    await mkdir(path.join(temp, "plugins-folder"));
    const pluginXml = `<idea-plugin><id>${OXC_PLUGIN_ID}</id><version>0.6.0</version></idea-plugin>`;
    await writeFile(
      path.join(temp, "plugins-folder", "oxc-0.6.0.jar"),
      createZip([{ name: "META-INF/plugin.xml", content: pluginXml }]),
    );
    await writeConfig({
      sources: ["folder"],
      folder: "plugins-folder",
      editors: { jetbrains: { required: [{ id: OXC_PLUGIN_ID }] } },
    });
    const hostPlatform = process.platform === "win32" ? "win32" : "linux";
    const dataRoot = path.join(temp, "data");
    const context = createFakeContext({
      cwd: temp,
      platform: hostPlatform,
      homeDir: temp,
      env: hostPlatform === "win32" ? { APPDATA: dataRoot } : { XDG_DATA_HOME: dataRoot },
      jetbrainsSearchRoots: [ideRoot],
    });

    const run = await runInProcess(["install"], context);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe(
      [
        "Config: extensure.config.json",
        `installed, restart required ${OXC_PLUGIN_ID} — WebStorm 2026.3 via folder`,
        "",
      ].join("\n"),
    );
    expect(run.stderr).toBe("");
  });

  it("never prints registry credentials or query strings in a failure diagnostic", async () => {
    await writeConfig({
      sources: ["registry"],
      registry: { vscode: "http://builder:s3cret@127.0.0.1:9/?token=abc123" },
      editors: { vscode: { required: [{ id: RULE_ID }] } },
    });
    const context = vscodeContext(codeCommands("/usr/bin/code", []), {
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });

    const run = await runInProcess(["install"], context);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("network");
    expect(run.stderr).not.toContain("s3cret");
    expect(run.stderr).not.toContain("token=");
    expect(run.stdout).not.toContain("s3cret");
  });
});

describe("extensure init", () => {
  function twoVscodeInstallations(): RuntimeContext {
    return vscodeContext({
      ...codeCommands("/usr/bin/code", ["b.ext@1.0.0", "A.ext@2.0.0"]),
      ...codeCommands("/snap/bin/codium", ["a.ext@2.0.0", "c.ext@3.0.0"], "1.98.2"),
    });
  }

  it("writes the detected extensions, de-duplicated case-insensitively and sorted", async () => {
    const run = await runInProcess(["init"], twoVscodeInstallations());

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("Wrote extensure.config.json\n");
    const configPath = path.join(temp, "extensure.config.json");
    const written = JSON.parse(await readFile(configPath, "utf8")) as {
      $schema: string;
      editors: { vscode: { required: { id: string; minVersion?: string }[] } };
    };
    expect(written.$schema).toBe("./node_modules/@arukin/extensure/schema.json");
    expect(written.editors.vscode.required).toEqual([
      { id: "A.ext", minVersion: "2.0.0" },
      { id: "b.ext", minVersion: "1.0.0" },
      { id: "c.ext", minVersion: "3.0.0" },
    ]);
    await expect(loadConfig({ configPath })).resolves.toMatchObject({
      config: {
        editors: { vscode: { required: [{ id: "A.ext" }, { id: "b.ext" }, { id: "c.ext" }] } },
      },
    });
  });

  it("writes the lowest installed version as minVersion and omits it when a version is unparsable", async () => {
    const context = vscodeContext({
      ...codeCommands("/usr/bin/code", [
        "a.ext@2.10.0",
        "b.ext@1.0.0",
        "c.ext",
        "d.ext@0.3.0-beta",
      ]),
      ...codeCommands("/snap/bin/codium", [
        "A.ext@2.9.1",
        "b.ext@nightly",
        "c.ext@1.0.0",
        "d.ext@0.3.0-beta",
      ]),
    });

    const run = await runInProcess(["init"], context);

    expect(run.exitCode).toBe(0);
    const written = JSON.parse(
      await readFile(path.join(temp, "extensure.config.json"), "utf8"),
    ) as { editors: { vscode: { required: { id: string; minVersion?: string }[] } } };
    expect(written.editors.vscode.required).toEqual([
      { id: "a.ext", minVersion: "2.9.1" },
      { id: "b.ext" },
      { id: "c.ext" },
      { id: "d.ext", minVersion: "0.3.0-beta" },
    ]);

    const check = await runInProcess(["check", "--json"], context);
    expect(check.exitCode).toBe(0);
  });

  it("refuses to overwrite without --force, overwrites with it, and rejects a bad --editors value", async () => {
    const configPath = path.join(temp, "extensure.config.json");
    await runInProcess(["init"], twoVscodeInstallations());
    const before = await readFile(configPath);

    const refused = await runInProcess(["init"], twoVscodeInstallations());
    expect(refused.exitCode).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toBe(
      "extensure: extensure.config.json already exists; pass --force to overwrite\n",
    );
    expect((await readFile(configPath)).equals(before)).toBe(true);

    const forced = await runInProcess(["init", "--force"], twoVscodeInstallations());
    expect(forced.exitCode).toBe(0);

    const context = twoVscodeInstallations();
    const badValue = await runInProcess(["init", "--editors", "emacs"], context);
    expect(badValue.exitCode).toBe(2);
    expect((context.runCommand as FakeRunner).calls).toEqual([]);
  });
});
