import { readFile } from "node:fs/promises";
import path from "node:path";

type WorkflowAssertion = {
  file: string;
  description: string;
  check: (lines: string[], text: string) => boolean;
};
type WorkflowText = { lines: string[]; text: string } | undefined;
type AssertionRun = { failures: string[]; exitCode: number };

const CI_WORKFLOW = ".github/workflows/ci.yml";
const RELEASE_WORKFLOW = ".github/workflows/release.yml";

const BUN_INSTALL = "- run: bun install --frozen-lockfile";
const BUN_BUILD = "- run: bun run build";
const BUN_VERIFY = "- run: bun run verify";
const NPM_PUBLISH = "- run: npm publish --provenance --access public";

const requiredReleaseLines = [
  'tags: ["v*"]',
  "id-token: write",
  "contents: read",
  "bun-version: 1.4.5",
  "node-version-file: .nvmrc",
  "registry-url: https://registry.npmjs.org",
  BUN_INSTALL,
  BUN_BUILD,
  BUN_VERIFY,
  NPM_PUBLISH,
];
const BUN_ONLY_IN_CI = "ci installs and runs scripts with bun only (no npm ci, install or run)";

const requiredCiRunLines = [
  BUN_INSTALL,
  BUN_BUILD,
  BUN_VERIFY,
  "- run: bun dist/cli/index.js --version",
  "- run: bun scripts/check-surface.ts",
  "- run: bun scripts/check-docs-examples.ts",
  "- run: bun scripts/check-workflows.ts",
  "- run: bun scripts/runtime-smoke.mjs",
];

const requiredRuntimeLines = [
  "bun-version: 1.4.5",
  "deno-version: 2.9.9",
  "node: [22, 24, 26]",
  "- run: node scripts/runtime-smoke.mjs",
  "- run: deno run -A scripts/runtime-smoke.mjs",
];

const forbiddenNpmFragments = ["npm ci", "npm install", "npm i ", "npm run", "cache: npm"];

function countLines(lines: string[], wanted: string): number {
  return lines.filter((line) => line === wanted).length;
}

function comesBefore(lines: string[], earlier: string, later: string): boolean {
  const earlierIndex = lines.indexOf(earlier);
  const laterIndex = lines.indexOf(later);
  return earlierIndex !== -1 && laterIndex !== -1 && earlierIndex < laterIndex;
}

const assertions: WorkflowAssertion[] = [
  {
    file: CI_WORKFLOW,
    description: "runs on pull_request and on pushes to main",
    check: (lines) => lines.includes("pull_request:") && lines.includes("branches: [main]"),
  },
  {
    file: CI_WORKFLOW,
    description: "the bun, node and deno matrices all cover ubuntu, macOS and Windows",
    check: (lines) => countLines(lines, "os: [ubuntu-latest, macos-latest, windows-latest]") >= 3,
  },
  ...requiredCiRunLines.map((runLine): WorkflowAssertion => ({
    file: CI_WORKFLOW,
    description: `has the step '${runLine}'`,
    check: (lines) => lines.includes(runLine),
  })),
  {
    file: CI_WORKFLOW,
    description: `'${BUN_BUILD}' comes before '${BUN_VERIFY}'`,
    check: (lines) => comesBefore(lines, BUN_BUILD, BUN_VERIFY),
  },
  ...requiredRuntimeLines.map((runtimeLine): WorkflowAssertion => ({
    file: CI_WORKFLOW,
    description: `has the line '${runtimeLine}'`,
    check: (lines) => lines.includes(runtimeLine),
  })),
  {
    file: CI_WORKFLOW,
    description: BUN_ONLY_IN_CI,
    check: (lines) =>
      !lines.some((line) => forbiddenNpmFragments.some((fragment) => line.includes(fragment))),
  },
  {
    file: CI_WORKFLOW,
    description: "permissions are contents: read and no secret is referenced",
    check: (lines, text) => lines.includes("contents: read") && !text.includes("secrets."),
  },
  {
    file: CI_WORKFLOW,
    description: "a changelog job requires a CHANGELOG.md entry when docs/surface.md changes",
    check: (lines, text) =>
      lines.includes("changelog:") &&
      text.includes("grep -qx 'docs/surface.md'") &&
      text.includes("grep -qx 'CHANGELOG.md'"),
  },
  // The tag-triggered release: bun builds and verifies, npm publishes with provenance.
  ...requiredReleaseLines.map((releaseLine): WorkflowAssertion => ({
    file: RELEASE_WORKFLOW,
    description: `has the line '${releaseLine}'`,
    check: (lines) => lines.includes(releaseLine),
  })),
  {
    file: RELEASE_WORKFLOW,
    description: `'${BUN_BUILD}' comes before '${BUN_VERIFY}', which comes before publishing`,
    check: (lines) =>
      comesBefore(lines, BUN_BUILD, BUN_VERIFY) && comesBefore(lines, BUN_VERIFY, NPM_PUBLISH),
  },
  {
    file: RELEASE_WORKFLOW,
    description: "exactly one line publishes, and it is the provenance one",
    check: (lines) => {
      const publishLines = lines.filter((line) => line.includes("npm publish"));
      return publishLines.length === 1 && publishLines[0] === NPM_PUBLISH;
    },
  },
  {
    file: RELEASE_WORKFLOW,
    description: "publishes through trusted publishing only (no NPM_TOKEN, no secrets.)",
    check: (_lines, text) => !text.includes("NPM_TOKEN") && !text.includes("secrets."),
  },
];

function toWorkflowText(text: string): WorkflowText {
  const normalized = text.replaceAll("\r\n", "\n");
  return { lines: normalized.split("\n").map((line) => line.trim()), text: normalized };
}

async function readWorkflow(file: string): Promise<WorkflowText> {
  try {
    return toWorkflowText(await readFile(path.join(process.cwd(), file), "utf8"));
  } catch {
    return undefined;
  }
}

function assertionFailure(
  assertion: WorkflowAssertion,
  workflows: Map<string, WorkflowText>,
): string | undefined {
  const workflow = workflows.get(assertion.file);
  if (workflow === undefined)
    return `${assertion.file}: ${assertion.description} (file is missing)`;
  return assertion.check(workflow.lines, workflow.text)
    ? undefined
    : `${assertion.file}: ${assertion.description}`;
}

function runAssertions(workflows: Map<string, WorkflowText>): AssertionRun {
  const failures = assertions
    .map((assertion) => assertionFailure(assertion, workflows))
    .filter((failure): failure is string => failure !== undefined);
  return { failures, exitCode: failures.length === 0 ? 0 : 1 };
}

async function readAllWorkflows(): Promise<Map<string, WorkflowText>> {
  const workflows = new Map<string, WorkflowText>();
  for (const file of new Set(assertions.map((assertion) => assertion.file))) {
    workflows.set(file, await readWorkflow(file));
  }
  return workflows;
}

function rejectsNpmInCi(run: AssertionRun): boolean {
  return run.exitCode === 1 && run.failures.some((failure) => failure.includes(BUN_ONLY_IN_CI));
}

async function runSelfTest(): Promise<number> {
  const workflows = await readAllWorkflows();
  const ciWorkflow = workflows.get(CI_WORKFLOW);
  const tamperedText = `${ciWorkflow?.text ?? ""}\n- run: npm ci\n`;
  workflows.set(CI_WORKFLOW, toWorkflowText(tamperedText));
  if (!rejectsNpmInCi(runAssertions(workflows))) {
    process.stderr.write("self-test: an npm ci step was not rejected\n");
    return 1;
  }
  process.stdout.write("check-workflows self-test: an npm ci step was rejected\n");
  return 0;
}

async function runCheck(): Promise<number> {
  const run = runAssertions(await readAllWorkflows());
  if (run.failures.length > 0) {
    process.stderr.write(`${run.failures.join("\n")}\n`);
    return run.exitCode;
  }
  process.stdout.write(`workflows: ${assertions.length} assertions passed\n`);
  return run.exitCode;
}

process.exitCode = process.argv.includes("--self-test") ? await runSelfTest() : await runCheck();
