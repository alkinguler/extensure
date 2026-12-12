import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { defaultRegistry } from "../src/editors/registry.ts";
import type { EditorInstallation } from "../src/editors/types.ts";
import { vscodeAdapter } from "../src/editors/vscode/adapter.ts";
import { detectVscodeInstallations } from "../src/editors/vscode/detect.ts";
import { pathApiFor, toSupportedPlatform } from "../src/utils/platform.ts";
import { createFakeContext } from "./helpers/fake-context.ts";
import type { FakeRunner } from "./helpers/fake-context.ts";

let temp = "";

beforeEach(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), "extensure-vscode-"));
});

afterEach(async () => {
  await rm(temp, { recursive: true, force: true });
});

const codeInstallation: EditorInstallation = {
  family: "vscode",
  kind: "vscode",
  name: "Visual Studio Code",
  version: "1.99.0",
  cliPath: "/usr/bin/code",
};

describe("detectVscodeInstallations", () => {
  it("probes the known Linux paths and stops at the first hit", async () => {
    const context = createFakeContext({
      platform: "linux",
      env: {},
      commands: {
        "/usr/bin/code --version": { exitCode: 0, stdout: "1.99.0\n0123abcd\nx64\n" },
        "/snap/bin/codium --version": { exitCode: 0, stdout: "1.98.2\n" },
      },
    });
    const installations = await detectVscodeInstallations(context);
    expect(installations).toEqual([
      codeInstallation,
      {
        family: "vscode",
        kind: "vscodium",
        name: "VSCodium",
        version: "1.98.2",
        cliPath: "/snap/bin/codium",
      },
    ]);
    expect(Object.keys(installations[0] ?? {})).toEqual([
      "family",
      "kind",
      "name",
      "version",
      "cliPath",
    ]);
    expect((context.runCommand as FakeRunner).calls).not.toContain("/snap/bin/code --version");
  });

  it("probes the LOCALAPPDATA then ProgramFiles .cmd paths on Windows", async () => {
    const programFilesCli = "C:\\Program Files\\Microsoft VS Code\\bin\\code.cmd";
    const context = createFakeContext({
      platform: "win32",
      env: { LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local", ProgramFiles: "C:\\Program Files" },
      commands: { [`${programFilesCli} --version`]: { exitCode: 0, stdout: "1.99.0\n" } },
    });
    const installations = await detectVscodeInstallations(context);
    expect(installations).toEqual([{ ...codeInstallation, cliPath: programFilesCli }]);
    expect((context.runCommand as FakeRunner).calls[0]).toBe(
      "C:\\Users\\dev\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd --version",
    );
  });

  it("probes the app bundle CLI on macOS", async () => {
    const context = createFakeContext({
      platform: "darwin",
      commands: {
        "/Applications/Cursor.app/Contents/Resources/app/bin/cursor --version": {
          exitCode: 0,
          stdout: "0.48.0\n",
        },
      },
    });
    const installations = await detectVscodeInstallations(context);
    expect(installations).toHaveLength(1);
    expect(installations[0]?.kind).toBe("cursor");
    expect(installations[0]?.name).toBe("Cursor");
  });

  it("finds a CLI on PATH before the known paths", async () => {
    const platform = toSupportedPlatform(process.platform);
    const fileName = platform === "win32" ? "code.cmd" : "code";
    await writeFile(path.join(temp, fileName), "");
    const cliPath = pathApiFor(platform).join(temp, fileName);
    const context = createFakeContext({
      platform,
      env: { PATH: temp },
      commands: { [`${cliPath} --version`]: { exitCode: 0, stdout: "1.99.0\n" } },
    });
    const installations = await detectVscodeInstallations(context);
    expect(installations).toEqual([{ ...codeInstallation, cliPath }]);
    expect((context.runCommand as FakeRunner).calls[0]).toBe(`${cliPath} --version`);
  });

  it("reports nothing when no probe succeeds", async () => {
    const failing = createFakeContext({
      platform: "linux",
      env: {},
      commands: { "/usr/bin/code --version": { exitCode: 1, stdout: "1.99.0\n" } },
    });
    expect(await detectVscodeInstallations(failing)).toEqual([]);
    const unscripted = createFakeContext({ platform: "linux", env: {} });
    expect(await detectVscodeInstallations(unscripted)).toEqual([]);
  });
});

describe("vscodeAdapter.listInstalled", () => {
  it("parses one extension per non-empty line, split at the last @", async () => {
    const context = createFakeContext({
      commands: {
        "/usr/bin/code --list-extensions --show-versions": {
          exitCode: 0,
          stdout: "oxc.oxc-vscode@0.9.0\nEsbenP.Prettier-VSCode@11.0.0\n\n",
        },
      },
    });
    expect(await vscodeAdapter.listInstalled(codeInstallation, context)).toEqual([
      { id: "oxc.oxc-vscode", version: "0.9.0" },
      { id: "EsbenP.Prettier-VSCode", version: "11.0.0" },
    ]);
  });

  it("rejects with the exit code when the CLI fails", async () => {
    const context = createFakeContext({
      commands: {
        "/usr/bin/code --list-extensions --show-versions": { exitCode: 2, stdout: "" },
      },
    });
    await expect(vscodeAdapter.listInstalled(codeInstallation, context)).rejects.toThrow(
      "exited with code 2",
    );
  });

  it("is the default registry's vscode adapter", () => {
    expect(defaultRegistry.get("vscode")).toBe(vscodeAdapter);
  });
});
