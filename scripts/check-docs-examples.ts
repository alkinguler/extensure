import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createFakeContext } from "../test/helpers/fake-context.ts";
import type { FakeCommandTable } from "../test/helpers/fake-context.ts";

type SpawnResult = { exitCode: number; stdout: string; stderr: string };
type ExampleRunner = (goldenName: string, goldenText: string) => Promise<string[]>;
type ListingResult = { stderrLines: string[]; exitCode: number };
type CapturingIo = { stdout: (text: string) => void; stderr: (text: string) => void };
type BuiltCliModule = {
  runCli: (argv: string[], io: CapturingIo, context: object) => Promise<number>;
};

const rootDirectory = fileURLToPath(new URL("..", import.meta.url));
const examplesDirectory = path.join(rootDirectory, "docs", "examples");
const builtCliPath = path.join(rootDirectory, "dist", "cli", "index.js");
const homeBasicDirectory = path.join(rootDirectory, "test", "fixtures", "home-basic");

function normalizeLineEndings(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

function describeLine(line: string | undefined): string {
  return JSON.stringify(line ?? "<end of output>");
}

function firstDifference(label: string, expected: string, actual: string): string {
  const expectedLines = expected.split("\n");
  const actualLines = actual.split("\n");
  const lineCount = Math.max(expectedLines.length, actualLines.length);
  for (let lineIndex = 0; lineIndex < lineCount; lineIndex++) {
    if (expectedLines[lineIndex] !== actualLines[lineIndex]) {
      return `${label}: line ${lineIndex + 1} differs\n  expected: ${describeLine(expectedLines[lineIndex])}\n  actual:   ${describeLine(actualLines[lineIndex])}`;
    }
  }
  return `${label}: output differs`;
}

function readmeInvocation(readmeLines: string[], goldenName: string): string {
  const markerIndex = readmeLines.indexOf(`<!-- example: docs/examples/${goldenName} -->`);
  if (markerIndex === -1) throw new Error(`README.md has no example marker for ${goldenName}`);
  const openingIndex = readmeLines.findIndex(
    (line, lineIndex) => lineIndex > markerIndex && line.startsWith("```sh"),
  );
  const invocation = readmeLines[openingIndex + 1];
  if (openingIndex === -1 || invocation === undefined) {
    throw new Error(`README.md has no sh invocation block for ${goldenName}`);
  }
  return invocation;
}

async function readmeArguments(goldenName: string): Promise<string[]> {
  const readmeLines = normalizeLineEndings(
    await readFile(path.join(rootDirectory, "README.md"), "utf8"),
  ).split("\n");
  const invocation = readmeInvocation(readmeLines, goldenName);
  const [programName, ...cliArguments] = invocation.trim().split(/\s+/);
  if (programName !== "extensure") {
    throw new Error(`README.md invocation for ${goldenName} does not start with 'extensure'`);
  }
  return cliArguments;
}

function spawnBuiltCli(cliArguments: string[]): Promise<SpawnResult> {
  return new Promise((resolveSpawn) => {
    execFile(
      process.execPath,
      [builtCliPath, ...cliArguments],
      { cwd: rootDirectory },
      (error, stdout, stderr) => {
        const exitCode = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
        resolveSpawn({ exitCode, stdout, stderr });
      },
    );
  });
}

const runHelpExample: ExampleRunner = async (goldenName, goldenText) => {
  const result = await spawnBuiltCli(await readmeArguments(goldenName));
  const failures: string[] = [];
  if (result.exitCode !== 0)
    failures.push(`${goldenName}: exit code ${result.exitCode}, expected 0`);
  if (result.stdout !== goldenText) {
    failures.push(firstDifference(`${goldenName} (stdout)`, goldenText, result.stdout));
  }
  return failures;
};

const runUnknownFlagExample: ExampleRunner = async (goldenName, goldenText) => {
  const result = await spawnBuiltCli(await readmeArguments(goldenName));
  const failures: string[] = [];
  if (result.exitCode !== 2)
    failures.push(`${goldenName}: exit code ${result.exitCode}, expected 2`);
  if (result.stdout !== "") failures.push(`${goldenName}: stdout must be empty`);
  if (result.stderr !== goldenText) {
    failures.push(firstDifference(`${goldenName} (stderr)`, goldenText, result.stderr));
  }
  return failures;
};

const runCheckJsonExample: ExampleRunner = async (goldenName, goldenText) => {
  // A computed specifier, so `bun run typecheck` never needs dist/ to exist.
  const builtMain = (await import(
    new URL("../dist/cli/main.js", import.meta.url).href
  )) as BuiltCliModule;
  const commandsText = await readFile(path.join(homeBasicDirectory, "commands.json"), "utf8");
  let stdout = "";
  await builtMain.runCli(
    ["check", "--json"],
    {
      stdout: (text) => {
        stdout += text;
      },
      stderr: () => {},
    },
    createFakeContext({
      cwd: homeBasicDirectory,
      platform: "linux",
      env: {},
      commands: JSON.parse(commandsText) as FakeCommandTable,
    }),
  );
  return stdout === goldenText
    ? []
    : [firstDifference(`${goldenName} (stdout)`, goldenText, stdout)];
};

const exampleRunners: Record<string, ExampleRunner> = {
  "01-help.txt": runHelpExample,
  "02-check-json.txt": runCheckJsonExample,
  "03-unknown-flag.txt": runUnknownFlagExample,
};

function checkListing(goldenNames: string[]): ListingResult {
  if (goldenNames.length === 0) {
    return { stderrLines: ["docs examples: no goldens found"], exitCode: 1 };
  }
  const stderrLines = goldenNames
    .filter((goldenName) => !Object.hasOwn(exampleRunners, goldenName))
    .map((goldenName) => `docs examples: docs/examples/${goldenName} has no registered runner`);
  return { stderrLines, exitCode: stderrLines.length === 0 ? 0 : 1 };
}

async function listGoldens(): Promise<string[]> {
  return (await readdir(examplesDirectory)).filter((name) => name.endsWith(".txt")).toSorted();
}

function wasRejected(listing: ListingResult, expectedLine: (line: string) => boolean): boolean {
  return listing.exitCode === 1 && listing.stderrLines.some(expectedLine);
}

async function runSelfTest(): Promise<number> {
  const problems: string[] = [];
  const unregistered = checkListing([...(await listGoldens()), "99-unregistered.txt"]);
  if (!wasRejected(unregistered, (line) => line.includes("99-unregistered.txt"))) {
    problems.push("self-test: an unregistered golden (99-unregistered.txt) passed unexpectedly");
  }
  const empty = checkListing([]);
  if (!wasRejected(empty, (line) => line === "docs examples: no goldens found")) {
    problems.push("self-test: an empty listing passed unexpectedly");
  }
  if (problems.length > 0) {
    process.stderr.write(`${problems.join("\n")}\n`);
    return 1;
  }
  process.stdout.write("check-docs-examples self-test: both bad listings were rejected\n");
  return 0;
}

async function runExamples(goldenNames: string[]): Promise<string[]> {
  const failures: string[] = [];
  for (const goldenName of goldenNames) {
    const runner = exampleRunners[goldenName];
    if (runner === undefined) continue;
    const goldenText = normalizeLineEndings(
      await readFile(path.join(examplesDirectory, goldenName), "utf8"),
    );
    failures.push(...(await runner(goldenName, goldenText)));
  }
  return failures;
}

async function runGoldens(): Promise<number> {
  const goldenNames = await listGoldens();
  const listing = checkListing(goldenNames);
  if (listing.exitCode !== 0) {
    process.stderr.write(`${listing.stderrLines.join("\n")}\n`);
    return listing.exitCode;
  }
  const failures = await runExamples(goldenNames);
  if (failures.length > 0) {
    process.stderr.write(`${failures.join("\n")}\n`);
    return 1;
  }
  process.stdout.write(`docs examples: ${goldenNames.length} reproduced\n`);
  return 0;
}

process.exitCode = process.argv.includes("--self-test") ? await runSelfTest() : await runGoldens();
