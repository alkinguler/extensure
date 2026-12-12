import { readFile } from "node:fs/promises";

import { describe, expect, it } from "bun:test";

import { HELP_TEXT, main, reportError } from "../src/cli/main.ts";
import { ConfigError, EnvironmentError, UsageError } from "../src/config/errors.ts";

type CliRun = { exitCode: number; stdout: string; stderr: string };

async function runCli(argv: string[]): Promise<CliRun> {
  let stdout = "";
  let stderr = "";
  const exitCode = await main(argv, {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  });
  return { exitCode, stdout, stderr };
}

async function readGolden(name: string): Promise<string> {
  const text = await readFile(new URL(`../docs/examples/${name}`, import.meta.url), "utf8");
  return text.replaceAll("\r\n", "\n");
}

async function readPackageVersion(): Promise<string> {
  const text = await readFile(new URL("../package.json", import.meta.url), "utf8");
  const manifest: { version: string } = JSON.parse(text);
  return manifest.version;
}

function capturingIo(): {
  io: { stdout: (text: string) => void; stderr: (text: string) => void };
  stderrText: () => string;
} {
  let stderr = "";
  return {
    io: {
      stdout: () => {},
      stderr: (text) => {
        stderr += text;
      },
    },
    stderrText: () => stderr,
  };
}

describe("help", () => {
  it("HELP_TEXT equals the golden", async () => {
    expect(HELP_TEXT).toBe(await readGolden("01-help.txt"));
  });

  for (const argv of [["--help"], ["-h"], ["check", "--help"]]) {
    it(`${argv.join(" ")} prints the help golden`, async () => {
      const run = await runCli(argv);
      expect(run.exitCode).toBe(0);
      expect(run.stdout).toBe(await readGolden("01-help.txt"));
      expect(run.stderr).toBe("");
    });
  }
});

describe("version", () => {
  for (const argv of [["--version"], ["-v"]]) {
    it(`${argv.join(" ")} prints the package version`, async () => {
      const run = await runCli(argv);
      expect(run.exitCode).toBe(0);
      expect(run.stdout).toBe(`${await readPackageVersion()}\n`);
    });
  }
});

describe("usage errors", () => {
  for (const argv of [["--bogus"], ["check", "--bogus"]]) {
    it(`${argv.join(" ")} exits 2 with the unknown-flag golden`, async () => {
      const run = await runCli(argv);
      expect(run.exitCode).toBe(2);
      expect(run.stderr).toBe(await readGolden("03-unknown-flag.txt"));
      expect(run.stdout).toBe("");
    });
  }

  it("rejects an unknown command", async () => {
    const run = await runCli(["frobnicate"]);
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toBe(
      "extensure: unknown command 'frobnicate'\nRun 'extensure --help' for usage.\n",
    );
  });

  it("rejects a string option with no value", async () => {
    const run = await runCli(["check", "--config"]);
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toBe(
      "extensure: option '--config' requires a value\nRun 'extensure --help' for usage.\n",
    );
  });

  it("rejects an unknown editor family", async () => {
    const run = await runCli(["init", "--editors", "vscode,emacs"]);
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toBe(
      "extensure: invalid value for --editors: 'emacs'\nRun 'extensure --help' for usage.\n",
    );
  });
});

describe("reportError", () => {
  it("maps ConfigError to 3", () => {
    const { io } = capturingIo();
    const error = new ConfigError("config_not_found", "x");
    expect(reportError(error, io)).toBe(3);
    expect(error.code).toBe("config_not_found");
  });

  it("maps EnvironmentError to 4", () => {
    const { io } = capturingIo();
    const error = new EnvironmentError("y");
    expect(reportError(error, io)).toBe(4);
    expect(error.code).toBe("no_editors");
  });

  it("maps UsageError to 2", () => {
    const { io } = capturingIo();
    const error = new UsageError("z");
    expect(reportError(error, io)).toBe(2);
    expect(error.code).toBe("usage_error");
  });

  it("maps an unknown error to 1", () => {
    const { io, stderrText } = capturingIo();
    expect(reportError(new Error("boom"), io)).toBe(1);
    expect(stderrText()).toBe("extensure: internal error: boom\n");
  });
});
