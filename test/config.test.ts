import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { ConfigError } from "../src/config/errors.ts";
import { loadConfig, toDisplayPath } from "../src/config/load.ts";
import { defineConfig } from "../src/config/schema.ts";
import type { ExtensureConfig } from "../src/config/schema.ts";

let root = "";

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "extensure-config-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writeJson(relativePath: string, value: unknown): Promise<string> {
  const filePath = path.join(root, relativePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(value), "utf8");
  return filePath;
}

async function writeText(relativePath: string, text: string): Promise<string> {
  const filePath = path.join(root, relativePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, text, "utf8");
  return filePath;
}

async function expectConfigError(promise: Promise<unknown>): Promise<ConfigError> {
  const outcome = await promise.then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(outcome).toBeInstanceOf(ConfigError);
  return outcome as ConfigError;
}

describe("loadConfig precedence", () => {
  it("prefers --config, then EXTENSURE_CONFIG, then the upward search", async () => {
    await writeJson("extensure.config.json", { folder: "from-search", editors: {} });
    const envPath = await writeJson("env.json", { folder: "from-env", editors: {} });
    await writeJson("flag.json", { folder: "from-flag", editors: {} });
    const cwd = path.join(root, "nested", "deeper");
    await mkdir(cwd, { recursive: true });

    const fromFlag = await loadConfig({
      configPath: "../../flag.json",
      context: { cwd, env: { EXTENSURE_CONFIG: envPath } },
    });
    expect(fromFlag.config.folder).toBe(path.join(root, "from-flag"));

    const fromEnv = await loadConfig({ context: { cwd, env: { EXTENSURE_CONFIG: envPath } } });
    expect(fromEnv.config.folder).toBe(path.join(root, "from-env"));

    const fromSearch = await loadConfig({ context: { cwd, env: {} } });
    expect(fromSearch.config.folder).toBe(path.join(root, "from-search"));
    expect(toDisplayPath(cwd, fromSearch.configPath)).toBe("../../extensure.config.json");
  });

  it("ignores an empty EXTENSURE_CONFIG", async () => {
    await writeJson("extensure.config.json", { folder: "from-search", editors: {} });
    const result = await loadConfig({ context: { cwd: root, env: { EXTENSURE_CONFIG: "" } } });
    expect(result.config.folder).toBe(path.join(root, "from-search"));
  });
});

describe("loadConfig errors", () => {
  it("rejects invalid JSON with config_invalid_json", async () => {
    await writeText("bad.json", "{ not json");
    const error = await expectConfigError(
      loadConfig({ configPath: "bad.json", context: { cwd: root, env: {} } }),
    );
    expect(error.code).toBe("config_invalid_json");
    expect(error.message).toBe("bad.json is not valid JSON");
  });

  it("accepts a leading byte order mark", async () => {
    await writeText("bom.json", '﻿{ "editors": {} }');
    const result = await loadConfig({ configPath: "bom.json", context: { cwd: root, env: {} } });
    expect(result.config.editors).toEqual({});
  });

  it("names the JSON path of a schema violation", async () => {
    await writeJson("team.json", {
      editors: { vscode: { required: [{ id: "a.b", only: ["vscode", "emacs"] }] } },
    });
    const error = await expectConfigError(
      loadConfig({ configPath: "team.json", context: { cwd: root, env: {} } }),
    );
    expect(error.code).toBe("config_schema");
    expect(error.message.startsWith("team.json: ")).toBe(true);
    expect(error.message).toContain("editors.vscode.required[0].only[1]");
  });

  it("reports unknown keys and duplicate sources", async () => {
    await writeJson("unknown.json", { editors: {}, colour: "red" });
    const unknownError = await expectConfigError(
      loadConfig({ configPath: "unknown.json", context: { cwd: root, env: {} } }),
    );
    expect(unknownError.code).toBe("config_schema");
    expect(unknownError.message).toContain("colour: unknown key");

    await writeJson("duplicate.json", { sources: ["folder", "folder"], editors: {} });
    const duplicateError = await expectConfigError(
      loadConfig({ configPath: "duplicate.json", context: { cwd: root, env: {} } }),
    );
    expect(duplicateError.code).toBe("config_schema");
    expect(duplicateError.message).toContain("sources: duplicate source");
  });

  it("rejects with config_not_found when nothing is found", async () => {
    const searchError = await expectConfigError(loadConfig({ context: { cwd: root, env: {} } }));
    expect(searchError.code).toBe("config_not_found");
    expect(
      searchError.message.startsWith("no extensure.config.json found (searched upward from "),
    ).toBe(true);

    const explicitError = await expectConfigError(
      loadConfig({ configPath: "missing.json", context: { cwd: root, env: {} } }),
    );
    expect(explicitError.code).toBe("config_not_found");
    expect(explicitError.message).toBe("missing.json does not exist");
  });
});

describe("config defaults", () => {
  it("applies the default source order", async () => {
    await writeJson("extensure.config.json", { editors: {} });
    const result = await loadConfig({ context: { cwd: root, env: {} } });
    expect(result.config.sources).toEqual(["marketplace", "registry", "folder"]);
  });

  it("defineConfig returns the same reference", () => {
    const value: ExtensureConfig = { editors: {} };
    expect(defineConfig(value)).toBe(value);
  });
});
