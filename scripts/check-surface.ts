import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

type SurfaceRow = { name: string; cells: string[] };

const modulePattern = /^`src\/[a-z0-9/-]+\.ts`$/;
const separatorPattern = /^\|[\s:|-]+\|$/;

function exitWithSetupError(message: string): never {
  process.stderr.write(`check-surface: ${message}\n`);
  process.exit(2);
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

function stripBackticks(cell: string): string {
  return cell.replace(/^`/, "").replace(/`$/, "");
}

function parseSection(lines: string[], title: string): SurfaceRow[] | undefined {
  const headingIndex = lines.findIndex((line) => line.trim() === `## ${title}`);
  if (headingIndex === -1) return undefined;
  const rows: SurfaceRow[] = [];
  let headerSeen = false;
  for (const line of lines.slice(headingIndex + 1)) {
    if (line.startsWith("## ")) break;
    const trimmed = line.trim();
    if (!trimmed.startsWith("|") || separatorPattern.test(trimmed)) continue;
    if (!headerSeen) {
      headerSeen = true;
      continue;
    }
    const cells = splitTableRow(trimmed);
    rows.push({ name: stripBackticks(cells[0] ?? ""), cells });
  }
  return rows;
}

function parseHelpBlock(helpLines: string[], heading: string): string[] {
  const headingIndex = helpLines.indexOf(heading);
  if (headingIndex === -1) return [];
  const firstTokens: string[] = [];
  for (const line of helpLines.slice(headingIndex + 1)) {
    if (line.trim() === "") break;
    firstTokens.push(line.trim().split(/\s+/)[0] ?? "");
  }
  return firstTokens;
}

function compareNames(
  label: string,
  declared: string[],
  actual: string[],
  actualSource: string,
  failures: string[],
): void {
  const actualSet = new Set(actual);
  const declaredSet = new Set(declared);
  for (const name of declaredSet) {
    if (!actualSet.has(name))
      failures.push(`${label}: '${name}' is declared but missing from ${actualSource}`);
  }
  for (const name of actualSet) {
    if (!declaredSet.has(name))
      failures.push(`${label}: '${name}' is in ${actualSource} but not declared`);
  }
}

let surfacePath = "docs/surface.md";
try {
  const { values } = parseArgs({ options: { surface: { type: "string" } }, strict: true });
  if (values.surface !== undefined) surfacePath = values.surface;
} catch {
  exitWithSetupError("usage: node scripts/check-surface.ts [--surface <file>]");
}

let surfaceText: string;
try {
  surfaceText = (await readFile(surfacePath, "utf8")).replaceAll("\r\n", "\n");
} catch {
  exitWithSetupError(`cannot read ${surfacePath}`);
}
const surfaceLines = surfaceText.split("\n");
const failures: string[] = [];

const valueRows = parseSection(surfaceLines, "Value exports");
const typeRows = parseSection(surfaceLines, "Type exports");
const commandRows = parseSection(surfaceLines, "Commands");
if (valueRows === undefined) failures.push("missing section '## Value exports'");
if (typeRows === undefined) failures.push("missing section '## Type exports'");
if (commandRows === undefined) failures.push("missing section '## Commands'");

const seenExportNames = new Set<string>();
for (const row of [...(valueRows ?? []), ...(typeRows ?? [])]) {
  if (seenExportNames.has(row.name)) failures.push(`export '${row.name}' is declared twice`);
  seenExportNames.add(row.name);
  if (!modulePattern.test(row.cells[1] ?? "")) {
    failures.push(`export '${row.name}': Module cell must be a backticked src/**/*.ts path`);
  }
}

let helpText: string;
try {
  helpText = execFileSync(process.execPath, ["dist/cli/index.js", "--help"], { encoding: "utf8" });
} catch {
  exitWithSetupError("cannot run node dist/cli/index.js --help (run npm run build first)");
}
const helpLines = helpText.replaceAll("\r\n", "\n").split("\n");
const declaredCommands = (commandRows ?? []).map((row) => row.name);
compareNames(
  "command",
  declaredCommands,
  parseHelpBlock(helpLines, "Commands:"),
  "--help",
  failures,
);
for (const row of commandRows ?? []) {
  const declaredFlags = (row.cells[1]?.match(/`[^`]+`/g) ?? []).map(
    (flagCell) => stripBackticks(flagCell).split(" ")[0] ?? "",
  );
  const helpFlags = parseHelpBlock(helpLines, `Options for ${row.name}:`);
  compareNames(`flags of ${row.name}`, declaredFlags, helpFlags, "--help", failures);
}

// Import the library by its own package name, so Node resolves it through package.json
// `exports["."]` exactly as a consumer's `import "@arukin/extensure"` does. The specifier is a
// variable so `npm run typecheck` never needs dist/ to exist.
const packageName = "@arukin/extensure";
let runtimeExportNames: string[] = [];
try {
  const libraryModule: Record<string, unknown> = await import(packageName);
  runtimeExportNames = Object.keys(libraryModule);
} catch {
  exitWithSetupError(
    "cannot import @arukin/extensure through package.json exports (run npm run build first)",
  );
}
compareNames(
  "value export",
  (valueRows ?? []).map((row) => row.name),
  runtimeExportNames,
  "dist/index.js",
  failures,
);

let declarationText = "";
try {
  declarationText = await readFile("dist/index.d.ts", "utf8");
} catch {
  exitWithSetupError("cannot read dist/index.d.ts (run npm run build first)");
}
const typeExportNames = [...declarationText.matchAll(/^export type \{([^}]*)\}/gm)].flatMap(
  (exportMatch) =>
    (exportMatch[1] ?? "")
      .split(",")
      .map(
        (specifier) =>
          specifier
            .trim()
            .split(/\s+as\s+/)
            .pop() ?? "",
      )
      .filter((exportName) => exportName !== ""),
);
compareNames(
  "type export",
  (typeRows ?? []).map((row) => row.name),
  typeExportNames,
  "dist/index.d.ts",
  failures,
);

for (const failure of failures) process.stderr.write(`check-surface: ${failure}\n`);
if (failures.length === 0) {
  process.stdout.write(
    "check-surface: commands, value exports and type exports match (surface frozen at step 9)\n",
  );
}
process.exitCode = failures.length === 0 ? 0 : 1;
