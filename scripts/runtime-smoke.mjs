// Runtime smoke: run by Node, Bun or Deno against the built CLI at dist/cli/index.js.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = path.join(repositoryRoot, "dist", "cli", "index.js");
const failures = [];

function detectRuntime() {
  if (typeof globalThis.Deno !== "undefined") {
    return { name: "deno", executable: globalThis.Deno.execPath(), prefixArguments: ["run", "-A"] };
  }
  if (typeof globalThis.Bun !== "undefined") {
    return { name: "bun", executable: process.execPath, prefixArguments: [] };
  }
  return { name: "node", executable: process.execPath, prefixArguments: [] };
}

const runtime = detectRuntime();

function runCli(cliArguments, environment) {
  const result = spawnSync(
    runtime.executable,
    [...runtime.prefixArguments, cliPath, ...cliArguments],
    {
      cwd: repositoryRoot,
      env: environment,
      encoding: "utf8",
    },
  );
  return { exitCode: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function expectThat(condition, message) {
  if (!condition) {
    failures.push(message);
  }
}

const fixtureRoot = mkdtempSync(path.join(tmpdir(), "extensure-smoke-"));
try {
  const ideHome = path.join(fixtureRoot, "ide");
  const fakeHome = path.join(fixtureRoot, "home");
  mkdirSync(ideHome, { recursive: true });
  mkdirSync(fakeHome, { recursive: true });
  writeFileSync(
    path.join(ideHome, "product-info.json"),
    JSON.stringify({
      name: "Smoke RustRover",
      version: "2026.3",
      buildNumber: "263.1.1",
      productCode: "RR",
      dataDirectoryName: "RustRover2026.3",
      bundledPlugins: ["com.example.smoke"],
    }),
  );
  const configPath = path.join(fixtureRoot, "extensure.config.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      sources: ["folder"],
      editors: { jetbrains: { required: [{ id: "com.example.smoke", only: ["rustrover"] }] } },
    }),
  );
  const smokeEnvironment = {
    ...process.env,
    HOME: fakeHome,
    USERPROFILE: fakeHome,
    APPDATA: path.join(fakeHome, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(fakeHome, "AppData", "Local"),
    ProgramFiles: path.join(fakeHome, "Program Files"),
    XDG_DATA_HOME: path.join(fakeHome, ".local", "share"),
    EXTENSURE_JETBRAINS_HOMES: ideHome,
    NO_COLOR: "1",
  };

  const helpRun = runCli(["--help"], smokeEnvironment);
  const helpGolden = readFileSync(
    path.join(repositoryRoot, "docs", "examples", "01-help.txt"),
    "utf8",
  );
  expectThat(helpRun.exitCode === 0, `--help exited ${helpRun.exitCode}`);
  expectThat(
    helpRun.stdout.replaceAll("\r\n", "\n") === helpGolden.replaceAll("\r\n", "\n"),
    "--help output differs from docs/examples/01-help.txt",
  );

  const packageVersion = JSON.parse(
    readFileSync(path.join(repositoryRoot, "package.json"), "utf8"),
  ).version;
  const versionRun = runCli(["--version"], smokeEnvironment);
  expectThat(versionRun.exitCode === 0, `--version exited ${versionRun.exitCode}`);
  expectThat(
    versionRun.stdout === `${packageVersion}\n`,
    `--version printed ${JSON.stringify(versionRun.stdout)}`,
  );

  const usageRun = runCli(["check", "--bogus"], smokeEnvironment);
  expectThat(usageRun.exitCode === 2, `unknown flag exited ${usageRun.exitCode}, expected 2`);
  expectThat(usageRun.stdout === "", "unknown flag wrote to stdout");

  const checkRun = runCli(["check", "--json", "--config", configPath], smokeEnvironment);
  expectThat(
    checkRun.exitCode === 0,
    `check --json exited ${checkRun.exitCode}; stderr: ${checkRun.stderr}`,
  );
  let checkReport;
  try {
    checkReport = JSON.parse(checkRun.stdout);
  } catch {
    failures.push("check --json stdout is not one JSON document");
  }
  if (checkReport !== undefined) {
    expectThat(checkReport.ok === true, "check --json report is not ok");
    const smokeInstallation = checkReport.installations.find(
      (installation) => installation.name === "Smoke RustRover",
    );
    expectThat(smokeInstallation !== undefined, "the fixture IDE was not detected");
  }
} finally {
  rmSync(fixtureRoot, { recursive: true, force: true });
}

if (failures.length > 0) {
  for (const failure of failures) {
    process.stderr.write(`runtime smoke (${runtime.name}): ${failure}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write(`runtime smoke (${runtime.name}): all checks passed\n`);
}
