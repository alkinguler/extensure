import { describe, expect, it } from "vitest";

import { createAdapterRegistry, defaultRegistry } from "../src/editors/registry.ts";
import type { EditorAdapter, EditorInstallation } from "../src/editors/types.ts";
import type { InstallArtifact } from "../src/sources/types.ts";
import { createFakeContext, createFakeRunner } from "./helpers/fake-context.ts";

const fakeAdapter: EditorAdapter = {
  family: "vscode",
  detect: async () => [
    {
      family: "vscode",
      kind: "vscode",
      name: "Fake Code",
      version: "1.0.0",
      cliPath: "/fake/code",
    },
  ],
  listInstalled: async (_installation, context) => {
    const result = await context.runCommand("/fake/code", ["--list-extensions"]);
    return result.stdout
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => {
        const [id = "", version = ""] = line.split("@");
        return { id, version };
      });
  },
  install: async (installation, artifact) => ({
    ruleId: artifact.ruleId,
    installation,
    source: artifact.source,
    status: "installed",
    restartRequired: false,
    attempts: [{ source: artifact.source }],
  }),
};

describe("createAdapterRegistry", () => {
  it("looks adapters up by family", () => {
    const registry = createAdapterRegistry([fakeAdapter]);
    expect(registry.get("vscode")).toBe(fakeAdapter);
    expect(registry.get("jetbrains")).toBeUndefined();
    expect(registry.all()).toEqual([fakeAdapter]);
  });

  it("throws on a duplicate family", () => {
    expect(() => createAdapterRegistry([fakeAdapter, fakeAdapter])).toThrow(
      "duplicate editor adapter for family 'vscode'",
    );
  });

  it("starts with an empty default registry", () => {
    expect(defaultRegistry.all()).toEqual([]);
  });

  it("drives the adapter contract through the registry with a fake context", async () => {
    const context = createFakeContext({
      commands: { "/fake/code --list-extensions": { exitCode: 0, stdout: "a.b@1.2.3\n" } },
    });
    const adapter = createAdapterRegistry([fakeAdapter]).get("vscode");
    expect(adapter).toBeDefined();
    if (adapter === undefined) return;

    const installations: EditorInstallation[] = await adapter.detect(context);
    expect(installations).toEqual([
      {
        family: "vscode",
        kind: "vscode",
        name: "Fake Code",
        version: "1.0.0",
        cliPath: "/fake/code",
      },
    ]);
    const installation = installations[0] as EditorInstallation;

    expect(await adapter.listInstalled(installation, context)).toEqual([
      { id: "a.b", version: "1.2.3" },
    ]);

    const artifact: InstallArtifact = {
      source: "folder",
      kind: "file",
      ruleId: "a.b",
      filePath: "/tmp/a.vsix",
    };
    expect(await adapter.install(installation, artifact, context)).toEqual({
      ruleId: "a.b",
      installation,
      source: "folder",
      status: "installed",
      restartRequired: false,
      attempts: [{ source: "folder" }],
    });
  });
});

describe("createFakeRunner", () => {
  it("records calls in order and fails unknown commands like a missing binary", async () => {
    const runner = createFakeRunner({});
    const first = await runner("code", ["--version"]);
    await runner("cursor", ["--list-extensions"]);
    expect(runner.calls).toEqual(["code --version", "cursor --list-extensions"]);
    expect(first).toEqual({ exitCode: -1, stdout: "", stderr: "spawn-error: ENOENT" });
  });

  it("does not see host JetBrains roots by default", () => {
    expect(createFakeContext().jetbrainsSearchRoots).toEqual([]);
  });
});
