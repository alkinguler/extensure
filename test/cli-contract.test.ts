import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { runCli } from "../src/cli/main.ts";
import type { CliIo } from "../src/cli/main.ts";
import type { RuntimeContext } from "../src/utils/runtime-context.ts";
import { createFakeContext } from "./helpers/fake-context.ts";
import type { FakeCommandTable } from "./helpers/fake-context.ts";

type CliRun = { exitCode: number; stdout: string; stderr: string };

const cliPath = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));
const homeBasicDirectory = fileURLToPath(new URL("./fixtures/home-basic", import.meta.url));

let temp = "";

beforeEach(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), "extensure-cli-"));
});

afterEach(async () => {
  await rm(temp, { recursive: true, force: true });
});

async function runInProcess(
  argv: string[],
  context: Partial<RuntimeContext>,
  stdoutIsTty = false,
): Promise<CliRun> {
  let stdout = "";
  let stderr = "";
  const io: CliIo = {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    stdoutIsTty,
  };
  const exitCode = await runCli(argv, io, context);
  return { exitCode, stdout, stderr };
}

function runBuiltCli(argv: string[], cwd: string): Promise<CliRun> {
  return new Promise((resolveRun) => {
    execFile(process.execPath, [cliPath, ...argv], { cwd }, (error, stdout, stderr) => {
      const exitCode = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
      resolveRun({ exitCode, stdout, stderr });
    });
  });
}

function vscodeCommands(installedLines: string[]): FakeCommandTable {
  return {
    "/usr/bin/code --version": { exitCode: 0, stdout: "1.99.0\n0123abcd\nx64\n" },
    "/usr/bin/code --list-extensions --show-versions": {
      exitCode: 0,
      stdout: installedLines.map((line) => `${line}\n`).join(""),
    },
  };
}

async function vscodeContext(
  ruleIds: string[],
  installedLines: string[],
  env: Record<string, string | undefined> = {},
): Promise<RuntimeContext> {
  const config = { editors: { vscode: { required: ruleIds.map((id) => ({ id })) } } };
  await writeFile(path.join(temp, "extensure.config.json"), JSON.stringify(config), "utf8");
  return createFakeContext({
    cwd: temp,
    platform: "linux",
    env,
    commands: vscodeCommands(installedLines),
  });
}

function noEditorContext(): RuntimeContext {
  return createFakeContext({
    cwd: homeBasicDirectory,
    platform: "linux",
    homeDir: temp,
    env: {},
    commands: {},
  });
}

function expectSingleJsonDocument(stdout: string): unknown {
  expect(stdout.endsWith("}\n")).toBe(true);
  expect(stdout.endsWith("\n\n")).toBe(false);
  return JSON.parse(stdout);
}

describe("CLI exit-code contract (§5)", () => {
  it("exits 0 when every rule is satisfied", async () => {
    const context = await vscodeContext(["oxc.oxc-vscode"], ["oxc.oxc-vscode@1.2.0"]);

    const run = await runInProcess(["check", "--json"], context);

    expect(run.exitCode).toBe(0);
    expect(expectSingleJsonDocument(run.stdout)).toMatchObject({ ok: true });
    expect(run.stderr).toBe("");
  });

  it("exits 1 when a rule is missing", async () => {
    const context = await vscodeContext(
      ["oxc.oxc-vscode", "esbenp.prettier-vscode"],
      ["oxc.oxc-vscode@1.2.0"],
    );

    const run = await runInProcess(["check", "--json"], context);

    expect(run.exitCode).toBe(1);
    const report = expectSingleJsonDocument(run.stdout) as {
      ok: boolean;
      results: { ruleId: string; status: string }[];
    };
    expect(report.ok).toBe(false);
    expect(
      report.results.find((result) => result.ruleId === "esbenp.prettier-vscode"),
    ).toMatchObject({ status: "missing" });
  });

  it("exits 2 on a usage error and writes nothing to stdout", async () => {
    const run = await runBuiltCli(["check", "--bogus"], temp);

    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr.startsWith("extensure: unknown option '--bogus'")).toBe(true);

    const jsonRun = await runBuiltCli(["check", "--json", "--bogus"], temp);
    expect(jsonRun.exitCode).toBe(2);
    expect(jsonRun.stdout).toBe("");
  });

  it("exits 3 with a config_not_found JSON envelope", async () => {
    const run = await runBuiltCli(["check", "--json", "--config", "does-not-exist.json"], temp);

    expect(run.exitCode).toBe(3);
    const envelope = expectSingleJsonDocument(run.stdout) as {
      ok: boolean;
      error: { code: string; message: string };
    };
    expect(envelope.ok).toBe(false);
    expect(envelope.error.code).toBe("config_not_found");
    expect(envelope.error.message.startsWith("extensure: ")).toBe(false);
    expect(run.stderr.startsWith("extensure: ")).toBe(true);
  });

  it("exits 4 with a no_editors JSON envelope for check and editors", async () => {
    const checkRun = await runInProcess(["check", "--json"], noEditorContext());

    expect(checkRun.exitCode).toBe(4);
    const envelope = expectSingleJsonDocument(checkRun.stdout) as { error: { code: string } };
    expect(envelope.error.code).toBe("no_editors");

    const editorsRun = await runInProcess(["editors", "--json"], noEditorContext());
    expect(editorsRun.exitCode).toBe(4);
    expect(
      (expectSingleJsonDocument(editorsRun.stdout) as { error: { code: string } }).error.code,
    ).toBe("no_editors");

    const humanRun = await runInProcess(["editors"], noEditorContext());
    expect(humanRun.exitCode).toBe(4);
    expect(humanRun.stdout).toBe("");
  });
});

describe("CLI output contract", () => {
  it("prints { installations } for editors --json and exits 0", async () => {
    const context = await vscodeContext([], []);

    const run = await runInProcess(["editors", "--json"], context);

    expect(run.exitCode).toBe(0);
    expect(expectSingleJsonDocument(run.stdout)).toEqual({
      installations: [
        {
          family: "vscode",
          kind: "vscode",
          name: "Visual Studio Code",
          version: "1.99.0",
          cliPath: "/usr/bin/code",
        },
      ],
    });

    const human = await runInProcess(["editors"], context);
    expect(human.stdout).toBe("vscode  vscode  Visual Studio Code 1.99.0  /usr/bin/code\n");
  });

  it("colors human output only on a TTY with NO_COLOR unset", async () => {
    const ruleIds = ["oxc.oxc-vscode", "esbenp.prettier-vscode"];
    const installed = ["oxc.oxc-vscode@1.2.0"];

    const colored = await runInProcess(["check"], await vscodeContext(ruleIds, installed), true);
    expect(colored.stdout).toContain("\u001b[");
    expect(colored.stdout.split("\n")[0]).toBe("Config: extensure.config.json");

    const noColor = await runInProcess(
      ["check"],
      await vscodeContext(ruleIds, installed, { NO_COLOR: "1" }),
      true,
    );
    expect(noColor.stdout).not.toContain("\u001b");

    const notTty = await runInProcess(["check"], await vscodeContext(ruleIds, installed), false);
    expect(notTty.stdout).not.toContain("\u001b");
    expect(notTty.stdout).toBe(
      [
        "Config: extensure.config.json",
        "ok       oxc.oxc-vscode — Visual Studio Code 1.99.0 (installed 1.2.0)",
        "missing  esbenp.prettier-vscode — Visual Studio Code 1.99.0 [not-installed]",
        "1 ok, 1 missing, 0 outdated, 0 skipped",
        "",
      ].join("\n"),
    );
  });

  it("writes stdout byte-identical to golden 02 for check --json on home-basic", async () => {
    const commandsText = await readFile(path.join(homeBasicDirectory, "commands.json"), "utf8");
    const context = createFakeContext({
      cwd: homeBasicDirectory,
      platform: "linux",
      env: {},
      commands: JSON.parse(commandsText) as FakeCommandTable,
    });
    const golden = (
      await readFile(new URL("../docs/examples/02-check-json.txt", import.meta.url), "utf8")
    ).replaceAll("\r\n", "\n");

    const run = await runInProcess(["check", "--json"], context);

    expect(run.stdout).toBe(golden);
    expect(run.exitCode).toBe((JSON.parse(golden) as { ok: boolean }).ok ? 0 : 1);
  });
});
