import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

type FencedBlock = { language: string; content: string; endIndex: number };
type ExamplePair = { goldenPath: string; invocation: string; expectedOutput: string };
type CheckResult = { failures: string[]; exampleCount: number; exitCode: number };

const markerPattern = /^<!-- example: (docs\/examples\/\d{2}-[a-z0-9-]+\.txt) -->$/;
const expectedExampleCount = 3;

function normalizeLineEndings(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

// The index of the first line at or after startIndex that isWanted accepts, or -1.
function indexFrom(
  lines: string[],
  startIndex: number,
  isWanted: (line: string) => boolean,
): number {
  return lines.findIndex((line, lineIndex) => lineIndex >= startIndex && isWanted(line));
}

function readFencedBlock(lines: string[], startIndex: number): FencedBlock | undefined {
  const openingIndex = indexFrom(lines, startIndex, (line) => line.startsWith("```"));
  if (openingIndex === -1) return undefined;
  const closingIndex = indexFrom(lines, openingIndex + 1, (line) => line === "```");
  if (closingIndex === -1) return undefined;
  const contentLines = lines.slice(openingIndex + 1, closingIndex);
  return {
    language: lines[openingIndex].slice(3).trim(),
    content: `${contentLines.join("\n")}\n`,
    endIndex: closingIndex,
  };
}

function isLanguage(block: FencedBlock | undefined, language: string): block is FencedBlock {
  return block !== undefined && block.language === language;
}

// A marker must be followed by a sh block (the invocation) and then a text block (the output).
function readExampleBlocks(
  readmeLines: string[],
  markerIndex: number,
): [FencedBlock, FencedBlock] | undefined {
  const invocationBlock = readFencedBlock(readmeLines, markerIndex + 1);
  if (!isLanguage(invocationBlock, "sh")) return undefined;
  const outputBlock = readFencedBlock(readmeLines, invocationBlock.endIndex + 1);
  return isLanguage(outputBlock, "text") ? [invocationBlock, outputBlock] : undefined;
}

function readExamplePair(
  readmeLines: string[],
  markerIndex: number,
  goldenPath: string,
  failures: string[],
): ExamplePair | undefined {
  const blocks = readExampleBlocks(readmeLines, markerIndex);
  if (blocks === undefined) {
    failures.push(`${goldenPath}: marker must be followed by a sh block and then a text block`);
    return undefined;
  }
  const [invocationBlock, outputBlock] = blocks;
  const invocation = invocationBlock.content.trimEnd();
  if (invocation.includes("\n")) {
    failures.push(`${goldenPath}: the invocation block must be exactly one line`);
  }
  return { goldenPath, invocation, expectedOutput: outputBlock.content };
}

function readExamplePairs(readmeLines: string[], failures: string[]): ExamplePair[] {
  const pairs: ExamplePair[] = [];
  for (const [lineIndex, line] of readmeLines.entries()) {
    const markerMatch = markerPattern.exec(line);
    if (markerMatch === null) continue;
    const pair = readExamplePair(readmeLines, lineIndex, markerMatch[1], failures);
    if (pair !== undefined) pairs.push(pair);
  }
  return pairs;
}

async function orphanGoldenFailures(
  rootDirectory: string,
  pairs: ExamplePair[],
): Promise<string[]> {
  const goldenNames = (await readdir(path.join(rootDirectory, "docs/examples"))).filter((name) =>
    name.endsWith(".txt"),
  );
  const referencedPaths = new Set(pairs.map((pair) => pair.goldenPath));
  return goldenNames
    .filter((goldenName) => !referencedPaths.has(`docs/examples/${goldenName}`))
    .map((goldenName) => `docs/examples/${goldenName}: no README example references this golden`);
}

async function goldenMismatch(
  rootDirectory: string,
  pair: ExamplePair,
): Promise<string | undefined> {
  let goldenText: string;
  try {
    goldenText = normalizeLineEndings(
      await readFile(path.join(rootDirectory, pair.goldenPath), "utf8"),
    );
  } catch {
    return `${pair.goldenPath}: golden file is missing`;
  }
  return goldenText === pair.expectedOutput
    ? undefined
    : `${pair.goldenPath}: README block for '${pair.invocation}' differs from the golden`;
}

async function goldenMismatches(rootDirectory: string, pairs: ExamplePair[]): Promise<string[]> {
  const mismatches: string[] = [];
  for (const pair of pairs) {
    const mismatch = await goldenMismatch(rootDirectory, pair);
    if (mismatch !== undefined) mismatches.push(mismatch);
  }
  return mismatches;
}

async function checkExamples(rootDirectory: string): Promise<CheckResult> {
  const failures: string[] = [];
  const readmeText = await readFile(path.join(rootDirectory, "README.md"), "utf8");
  const pairs = readExamplePairs(normalizeLineEndings(readmeText).split("\n"), failures);
  if (pairs.length !== expectedExampleCount) {
    failures.push(`README.md: expected ${expectedExampleCount} examples, found ${pairs.length}`);
  }
  failures.push(...(await orphanGoldenFailures(rootDirectory, pairs)));
  failures.push(...(await goldenMismatches(rootDirectory, pairs)));
  return { failures, exampleCount: pairs.length, exitCode: failures.length === 0 ? 0 : 1 };
}

async function copyContract(
  destinationDirectory: string,
  readmeText: string,
  goldenNames: string[],
): Promise<void> {
  await mkdir(path.join(destinationDirectory, "docs/examples"), { recursive: true });
  await writeFile(path.join(destinationDirectory, "README.md"), readmeText);
  for (const goldenName of goldenNames) {
    const goldenText = await readFile(path.join("docs/examples", goldenName), "utf8");
    await writeFile(path.join(destinationDirectory, "docs/examples", goldenName), goldenText);
  }
}

function wasRejected(result: CheckResult, goldenName: string): boolean {
  return result.exitCode === 1 && result.failures.some((failure) => failure.includes(goldenName));
}

async function selfTestProblems(
  scratchDirectory: string,
  readmeText: string,
  goldenNames: string[],
): Promise<string[]> {
  const problems: string[] = [];
  const orphanDirectory = path.join(scratchDirectory, "orphan");
  await copyContract(orphanDirectory, readmeText, goldenNames);
  await writeFile(path.join(orphanDirectory, "docs/examples/99-orphan.txt"), "orphan\n");
  if (!wasRejected(await checkExamples(orphanDirectory), "99-orphan.txt")) {
    problems.push("an unreferenced golden (99-orphan.txt) was not rejected");
  }

  const missingDirectory = path.join(scratchDirectory, "missing");
  const firstGoldenName = goldenNames[0] ?? "01-help.txt";
  await copyContract(
    missingDirectory,
    readmeText.replace(`docs/examples/${firstGoldenName}`, "docs/examples/98-missing.txt"),
    goldenNames,
  );
  if (!wasRejected(await checkExamples(missingDirectory), "98-missing.txt")) {
    problems.push("a marker naming a missing golden (98-missing.txt) was not rejected");
  }
  return problems;
}

async function runSelfTest(): Promise<number> {
  const readmeText = await readFile("README.md", "utf8");
  const goldenNames = (await readdir("docs/examples")).filter((name) => name.endsWith(".txt"));
  const scratchDirectory = await mkdtemp(path.join(os.tmpdir(), "extensure-readme-self-test-"));
  let problems: string[];
  try {
    problems = await selfTestProblems(scratchDirectory, readmeText, goldenNames);
  } finally {
    await rm(scratchDirectory, { recursive: true, force: true });
  }

  for (const problem of problems) process.stderr.write(`self-test: ${problem}\n`);
  if (problems.length === 0) {
    process.stdout.write(
      "check-readme-examples: self-test passed (unreferenced and missing goldens are rejected)\n",
    );
  }
  return problems.length === 0 ? 0 : 1;
}

if (process.argv.includes("--self-test")) {
  process.exitCode = await runSelfTest();
} else {
  const result = await checkExamples(process.cwd());
  for (const failure of result.failures) {
    process.stderr.write(`check-readme-examples: ${failure}\n`);
  }
  if (result.exitCode === 0) {
    process.stdout.write(`check-readme-examples: ${result.exampleCount} examples match\n`);
  }
  process.exitCode = result.exitCode;
}
