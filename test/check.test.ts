import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { EnvironmentError } from "../src/config/errors.ts";
import { check, runCheck } from "../src/core/check.ts";
import { checkMinVersion, compareVersions, parseVersion } from "../src/core/version.ts";
import { createAdapterRegistry } from "../src/editors/registry.ts";
import type { EditorAdapter, EditorInstallation } from "../src/editors/types.ts";
import { createFakeContext } from "./helpers/fake-context.ts";
import type { FakeCommandTable } from "./helpers/fake-context.ts";

let temp = "";

beforeEach(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), "extensure-check-"));
});

afterEach(async () => {
  await rm(temp, { recursive: true, force: true });
});

const fakeInstallation: EditorInstallation = {
  family: "vscode",
  kind: "vscode",
  name: "Fake Code",
  version: "1.0.0",
  cliPath: "/fake/code",
};

function fakeVscodeAdapter(
  installations: EditorInstallation[],
  extensionLines: string[],
): EditorAdapter {
  return {
    family: "vscode",
    detect: async () => installations,
    listInstalled: async () =>
      extensionLines.map((line) => {
        const separatorIndex = line.lastIndexOf("@");
        return { id: line.slice(0, separatorIndex), version: line.slice(separatorIndex + 1) };
      }),
    install: async () => {
      throw new Error("not used");
    },
  };
}

async function writeConfig(config: unknown): Promise<void> {
  await writeFile(path.join(temp, "extensure.config.json"), JSON.stringify(config), "utf8");
}

describe("version policy", () => {
  it.each([
    ["1.2.3", [1, 2, 3]],
    ["2.0.0-beta.1", [2, 0, 0]],
    ["1.0.0+build.5", [1, 0, 0]],
    ["v1.2", undefined],
    ["", undefined],
    ["1..2", undefined],
    ["latest", undefined],
  ])("parseVersion(%j)", (versionText, expected) => {
    expect(parseVersion(versionText)).toEqual(expected);
  });

  it("compares segment by segment with missing segments as 0", () => {
    expect(compareVersions([1, 2], [1, 2, 0])).toBe(0);
    expect(compareVersions([1, 10, 0], [1, 9, 9])).toBe(1);
  });

  it("checks a minimum version", () => {
    expect(checkMinVersion("0.9.0", "1.0.0")).toBe("below");
    expect(checkMinVersion("1.0", "1.0.0")).toBe("ok");
    expect(checkMinVersion("latest", "1.0.0")).toBe("unparsable");
  });
});

describe("runCheck verdicts", () => {
  it("applies the verdict order to every rule", async () => {
    await writeConfig({
      editors: {
        vscode: {
          required: [
            { id: "a.ok" },
            { id: "b.new", minVersion: "1.0.0" },
            { id: "c.old", minVersion: "2.0.0" },
            { id: "d.weird", minVersion: "1.0.0" },
            { id: "e.absent" },
            { id: "f.cursor-only", only: ["cursor"] },
            { id: "oxc.oxc-vscode" },
          ],
        },
      },
    });
    const registry = createAdapterRegistry([
      fakeVscodeAdapter(
        [fakeInstallation],
        [
          "a.ok@0.1.0",
          "b.new@1.2.0",
          "c.old@1.9.9",
          "d.weird@latest",
          "f.cursor-only@1.0.0",
          "OXC.Oxc-VSCode@3.0.0",
        ],
      ),
    ]);
    const report = await runCheck({ context: createFakeContext({ cwd: temp, env: {} }) }, registry);
    expect(report.results.map((result) => [result.status, result.reason])).toEqual([
      ["ok", undefined],
      ["ok", undefined],
      ["outdated", "below-min-version"],
      ["outdated", "unparsable-version"],
      ["missing", "not-installed"],
      ["skipped", "excluded-by-only"],
      ["ok", undefined],
    ]);
    expect(report.ok).toBe(false);
    expect("installedVersion" in (report.results[5] ?? {})).toBe(false);
    expect(report.results[6]?.installedVersion).toBe("3.0.0");
  });
});

describe("runCheck families and errors", () => {
  it("never detects a family absent from the config", async () => {
    await writeConfig({ editors: { vscode: { required: [] } } });
    const jetbrainsAdapter: EditorAdapter = {
      family: "jetbrains",
      detect: async () => {
        throw new Error("jetbrains must not be detected");
      },
      listInstalled: async () => [],
      install: async () => {
        throw new Error("not used");
      },
    };
    const registry = createAdapterRegistry([
      fakeVscodeAdapter([fakeInstallation], []),
      jetbrainsAdapter,
    ]);
    const report = await runCheck({ context: createFakeContext({ cwd: temp, env: {} }) }, registry);
    expect(report.installations).toEqual([fakeInstallation]);
  });

  it("rejects with no_editors when nothing is detected", async () => {
    await writeConfig({ editors: { vscode: { required: [] } } });
    const registry = createAdapterRegistry([fakeVscodeAdapter([], [])]);
    const outcome = await runCheck(
      { context: createFakeContext({ cwd: temp, env: {} }) },
      registry,
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(outcome).toBeInstanceOf(EnvironmentError);
    expect((outcome as EnvironmentError).code).toBe("no_editors");
    expect((outcome as EnvironmentError).message).toBe(
      "no supported editor installation detected (VS Code family, JetBrains)",
    );
  });
});

describe("golden 02 at library level", () => {
  it("serialises the home-basic report byte for byte", async () => {
    const fixtureDir = path.resolve(
      fileURLToPath(new URL("./fixtures/home-basic/", import.meta.url)),
    );
    const commands: FakeCommandTable = JSON.parse(
      await readFile(path.join(fixtureDir, "commands.json"), "utf8"),
    );
    const report = await check({
      context: createFakeContext({ cwd: fixtureDir, platform: "linux", env: {}, commands }),
    });
    const golden = await readFile(
      new URL("../docs/examples/02-check-json.txt", import.meta.url),
      "utf8",
    );
    expect(`${JSON.stringify(report, null, 2)}\n`).toBe(golden.replaceAll("\r\n", "\n"));
  });
});
