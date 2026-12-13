import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

type SurfaceRow = { name: string; cells: string[] };
type Surface = { valueRows: SurfaceRow[]; typeRows: SurfaceRow[]; commandRows: SurfaceRow[] };

const modulePattern = /^`src\/[a-z0-9/-]+\.ts`$/;
const separatorPattern = /^\|[\s:|-]+\|$/;

function exitWithSetupError(message: string): never {
  process.stderr.write(`check-surface: ${message}\n`);
  process.exit(2);
}

function normalizeLineEndings(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

function stripBackticks(cell: string): string {
  return cell.replace(/^`/, "").replace(/`$/, "");
}

// The lines after headingIndex, up to (not including) the first line that endsBlock accepts.
function blockAfter(
  lines: string[],
  headingIndex: number,
  endsBlock: (line: string) => boolean,
): string[] {
  const following = lines.slice(headingIndex + 1);
  const endIndex = following.findIndex(endsBlock);
  return endIndex === -1 ? following : following.slice(0, endIndex);
}

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && !separatorPattern.test(trimmed);
}

function toSurfaceRow(line: string): SurfaceRow {
  const cells = splitTableRow(line);
  return { name: stripBackticks(cells[0] ?? ""), cells };
}

function parseSection(lines: string[], title: string): SurfaceRow[] | undefined {
  const headingIndex = lines.findIndex((line) => line.trim() === `## ${title}`);
  if (headingIndex === -1) return undefined;
  const tableRows = blockAfter(lines, headingIndex, (line) => line.startsWith("## ")).filter(
    isTableRow,
  );
  // The first table row is the header.
  return tableRows.slice(1).map(toSurfaceRow);
}

function parseHelpBlock(helpLines: string[], heading: string): string[] {
  const headingIndex = helpLines.indexOf(heading);
  if (headingIndex === -1) return [];
  return blockAfter(helpLines, headingIndex, (line) => line.trim() === "").map(
    (line) => line.trim().split(/\s+/)[0] ?? "",
  );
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
  const missingNames = [...declaredSet].filter((name) => !actualSet.has(name));
  const undeclaredNames = [...actualSet].filter((name) => !declaredSet.has(name));
  failures.push(
    ...missingNames.map(
      (name) => `${label}: '${name}' is declared but missing from ${actualSource}`,
    ),
    ...undeclaredNames.map((name) => `${label}: '${name}' is in ${actualSource} but not declared`),
  );
}

// A missing section is a failure; it is then checked as if it were empty.
function requireSection(lines: string[], title: string, failures: string[]): SurfaceRow[] {
  const rows = parseSection(lines, title);
  if (rows === undefined) failures.push(`missing section '## ${title}'`);
  return rows ?? [];
}

function readSurfacePathArgument(): string {
  try {
    const { values } = parseArgs({ options: { surface: { type: "string" } }, strict: true });
    return values.surface ?? "docs/surface.md";
  } catch {
    exitWithSetupError("usage: bun scripts/check-surface.ts [--surface <file>]");
  }
}

async function readSurface(surfacePath: string, failures: string[]): Promise<Surface> {
  let surfaceText: string;
  try {
    surfaceText = normalizeLineEndings(await readFile(surfacePath, "utf8"));
  } catch {
    exitWithSetupError(`cannot read ${surfacePath}`);
  }
  const surfaceLines = surfaceText.split("\n");
  return {
    valueRows: requireSection(surfaceLines, "Value exports", failures),
    typeRows: requireSection(surfaceLines, "Type exports", failures),
    commandRows: requireSection(surfaceLines, "Commands", failures),
  };
}

function exportRowFailures(row: SurfaceRow, seenExportNames: Set<string>): string[] {
  const failures: string[] = [];
  if (seenExportNames.has(row.name)) failures.push(`export '${row.name}' is declared twice`);
  seenExportNames.add(row.name);
  if (!modulePattern.test(row.cells[1] ?? "")) {
    failures.push(`export '${row.name}': Module cell must be a backticked src/**/*.ts path`);
  }
  return failures;
}

// Every export is declared once, and its Module cell names a source file.
function checkExportRows(surface: Surface, failures: string[]): void {
  const seenExportNames = new Set<string>();
  for (const row of [...surface.valueRows, ...surface.typeRows]) {
    failures.push(...exportRowFailures(row, seenExportNames));
  }
}

function readHelpLines(): string[] {
  let helpText: string;
  try {
    helpText = execFileSync(process.execPath, ["dist/cli/index.js", "--help"], {
      encoding: "utf8",
    });
  } catch {
    exitWithSetupError("cannot run dist/cli/index.js --help (run bun run build first)");
  }
  return normalizeLineEndings(helpText).split("\n");
}

function declaredFlags(commandRow: SurfaceRow): string[] {
  return (commandRow.cells[1]?.match(/`[^`]+`/g) ?? []).map(
    (flagCell) => stripBackticks(flagCell).split(" ")[0] ?? "",
  );
}

function checkCommands(commandRows: SurfaceRow[], helpLines: string[], failures: string[]): void {
  const declaredCommands = commandRows.map((row) => row.name);
  compareNames(
    "command",
    declaredCommands,
    parseHelpBlock(helpLines, "Commands:"),
    "--help",
    failures,
  );
  for (const row of commandRows) {
    const helpFlags = parseHelpBlock(helpLines, `Options for ${row.name}:`);
    compareNames(`flags of ${row.name}`, declaredFlags(row), helpFlags, "--help", failures);
  }
}

// Import the library by its own package name, so Node resolves it through package.json
// `exports["."]` exactly as a consumer's `import "@arukin/extensure"` does. The specifier is a
// variable so `bun run typecheck` never needs dist/ to exist.
async function readRuntimeExportNames(): Promise<string[]> {
  const packageName = "@arukin/extensure";
  try {
    const libraryModule: Record<string, unknown> = await import(packageName);
    return Object.keys(libraryModule);
  } catch {
    exitWithSetupError(
      "cannot import @arukin/extensure through package.json exports (run bun run build first)",
    );
  }
}

// `export type { A, B as C }` → ["A", "C"]: the exported name is the one after `as`.
function exportedTypeNames(declarationText: string): string[] {
  return [...declarationText.matchAll(/^export type \{([^}]*)\}/gm)].flatMap((exportMatch) =>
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
}

async function readTypeExportNames(): Promise<string[]> {
  try {
    return exportedTypeNames(await readFile("dist/index.d.ts", "utf8"));
  } catch {
    exitWithSetupError("cannot read dist/index.d.ts (run bun run build first)");
  }
}

function namesOf(rows: SurfaceRow[]): string[] {
  return rows.map((row) => row.name);
}

function reportFailures(failures: string[]): number {
  for (const failure of failures) process.stderr.write(`check-surface: ${failure}\n`);
  if (failures.length > 0) return 1;
  process.stdout.write("check-surface: commands, value exports and type exports match\n");
  return 0;
}

async function checkSurface(): Promise<number> {
  const failures: string[] = [];
  const surface = await readSurface(readSurfacePathArgument(), failures);
  checkExportRows(surface, failures);
  checkCommands(surface.commandRows, readHelpLines(), failures);
  const runtimeExportNames = await readRuntimeExportNames();
  compareNames(
    "value export",
    namesOf(surface.valueRows),
    runtimeExportNames,
    "dist/index.js",
    failures,
  );
  const typeExportNames = await readTypeExportNames();
  compareNames(
    "type export",
    namesOf(surface.typeRows),
    typeExportNames,
    "dist/index.d.ts",
    failures,
  );
  return reportFailures(failures);
}

process.exitCode = await checkSurface();
