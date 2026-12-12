import { readdir, readFile } from "node:fs/promises";

type FencedBlock = { language: string; content: string; endIndex: number };
type ExamplePair = { goldenPath: string; invocation: string; expectedOutput: string };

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

const failures: string[] = [];
const readmeLines = normalizeLineEndings(await readFile("README.md", "utf8")).split("\n");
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

const goldenNames = (await readdir("docs/examples")).filter((name) => name.endsWith(".txt"));
const referencedPaths = new Set(pairs.map((pair) => pair.goldenPath));
for (const goldenName of goldenNames) {
  if (!referencedPaths.has(`docs/examples/${goldenName}`)) {
    failures.push(`docs/examples/${goldenName}: no README example references this golden`);
  }
}

for (const pair of pairs) {
  let goldenText: string;
  try {
    goldenText = normalizeLineEndings(await readFile(pair.goldenPath, "utf8"));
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

for (const failure of failures) process.stderr.write(`check-readme-examples: ${failure}\n`);
if (failures.length === 0) {
  process.stdout.write(`check-readme-examples: ${pairs.length} examples match\n`);
}
process.exitCode = failures.length === 0 ? 0 : 1;
