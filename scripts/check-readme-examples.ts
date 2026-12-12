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

function readFencedBlock(lines: string[], startIndex: number): FencedBlock | undefined {
  let openingIndex = startIndex;
  while (openingIndex < lines.length && !lines[openingIndex].startsWith("```")) {
    openingIndex += 1;
  }
  if (openingIndex >= lines.length) return undefined;
  const language = lines[openingIndex].slice(3).trim();
  let closingIndex = openingIndex + 1;
  while (closingIndex < lines.length && lines[closingIndex] !== "```") {
    closingIndex += 1;
  }
  if (closingIndex >= lines.length) return undefined;
  const contentLines = lines.slice(openingIndex + 1, closingIndex);
  return { language, content: `${contentLines.join("\n")}\n`, endIndex: closingIndex };
}

async function checkExamples(rootDirectory: string): Promise<CheckResult> {
  const failures: string[] = [];
  const readmeText = await readFile(path.join(rootDirectory, "README.md"), "utf8");
  const readmeLines = normalizeLineEndings(readmeText).split("\n");
  const pairs: ExamplePair[] = [];

  for (const [lineIndex, line] of readmeLines.entries()) {
    const markerMatch = markerPattern.exec(line);
    if (markerMatch === null) continue;
    const goldenPath = markerMatch[1];
    const invocationBlock = readFencedBlock(readmeLines, lineIndex + 1);
    const outputBlock =
      invocationBlock === undefined
        ? undefined
        : readFencedBlock(readmeLines, invocationBlock.endIndex + 1);
    if (invocationBlock?.language !== "sh" || outputBlock?.language !== "text") {
      failures.push(`${goldenPath}: marker must be followed by a sh block and then a text block`);
      continue;
    }
    if (invocationBlock.content.trimEnd().includes("\n")) {
      failures.push(`${goldenPath}: the invocation block must be exactly one line`);
    }
    pairs.push({
      goldenPath,
      invocation: invocationBlock.content.trimEnd(),
      expectedOutput: outputBlock.content,
    });
  }

  if (pairs.length !== expectedExampleCount) {
    failures.push(`README.md: expected ${expectedExampleCount} examples, found ${pairs.length}`);
  }

  const goldenNames = (await readdir(path.join(rootDirectory, "docs/examples"))).filter((name) =>
    name.endsWith(".txt"),
  );
  const referencedPaths = new Set(pairs.map((pair) => pair.goldenPath));
  for (const goldenName of goldenNames) {
    if (!referencedPaths.has(`docs/examples/${goldenName}`)) {
      failures.push(`docs/examples/${goldenName}: no README example references this golden`);
    }
  }

  for (const pair of pairs) {
    let goldenText: string;
    try {
      goldenText = normalizeLineEndings(
        await readFile(path.join(rootDirectory, pair.goldenPath), "utf8"),
      );
    } catch {
      failures.push(`${pair.goldenPath}: golden file is missing`);
      continue;
    }
    if (goldenText !== pair.expectedOutput) {
      failures.push(
        `${pair.goldenPath}: README block for '${pair.invocation}' differs from the golden`,
      );
    }
  }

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

async function runSelfTest(): Promise<number> {
  const readmeText = await readFile("README.md", "utf8");
  const goldenNames = (await readdir("docs/examples")).filter((name) => name.endsWith(".txt"));
  const scratchDirectory = await mkdtemp(path.join(os.tmpdir(), "extensure-readme-self-test-"));
  const problems: string[] = [];
  try {
    const orphanDirectory = path.join(scratchDirectory, "orphan");
    await copyContract(orphanDirectory, readmeText, goldenNames);
    await writeFile(path.join(orphanDirectory, "docs/examples/99-orphan.txt"), "orphan\n");
    const orphanResult = await checkExamples(orphanDirectory);
    if (
      orphanResult.exitCode !== 1 ||
      !orphanResult.failures.some((failure) => failure.includes("99-orphan.txt"))
    ) {
      problems.push("an unreferenced golden (99-orphan.txt) was not rejected");
    }

    const missingDirectory = path.join(scratchDirectory, "missing");
    const firstGoldenName = goldenNames[0] ?? "01-help.txt";
    await copyContract(
      missingDirectory,
      readmeText.replace(`docs/examples/${firstGoldenName}`, "docs/examples/98-missing.txt"),
      goldenNames,
    );
    const missingResult = await checkExamples(missingDirectory);
    if (
      missingResult.exitCode !== 1 ||
      !missingResult.failures.some((failure) => failure.includes("98-missing.txt"))
    ) {
      problems.push("a marker naming a missing golden (98-missing.txt) was not rejected");
    }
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
