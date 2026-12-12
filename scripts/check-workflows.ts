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

const requiredReleaseLines = [
  'tags: ["v*"]',
  "id-token: write",
  "contents: read",
  "registry-url: https://registry.npmjs.org",
  "- run: npm ci",
  "- run: npm run build",
  "- run: npm run verify",
  "- run: npm publish --provenance --access public",
];
const FALLOW_UNDER_NODE_ONLY = "fallow runs under Node only (no bun or deno verify/fallow step)";

const requiredCiRunLines = [
  "- run: npm ci",
  "- run: npm run build",
  "- run: npm run verify",
  "- run: node dist/cli/index.js --version",
  "- run: node scripts/check-surface.ts",
  "- run: node scripts/check-docs-examples.ts",
  "- run: node scripts/check-workflows.ts",
  "- run: node scripts/runtime-smoke.mjs",
];

const requiredRuntimeLines = [
  "bun-version: 1.4.5",
  "deno-version: 2.9.9",
  "run: bun scripts/runtime-smoke.mjs",
  "run: deno run -A scripts/runtime-smoke.mjs",
  "runtime: [bun, deno]",
];

const forbiddenFallowFragments = [
  "bun run verify",
  "bun run fallow",
  "deno task",
  "deno run -A npm:fallow",
];

function countLines(lines: string[], wanted: string): number {
  return lines.filter((line) => line === wanted).length;
}

const assertions: WorkflowAssertion[] = [
  {
    file: CI_WORKFLOW,
    description: "runs on pull_request and on pushes to main",
    check: (lines) => lines.includes("pull_request:") && lines.includes("branches: [main]"),
  },
  {
    file: CI_WORKFLOW,
    description: "both matrices cover ubuntu, macOS and Windows",
    check: (lines) => countLines(lines, "os: [ubuntu-latest, macos-latest, windows-latest]") >= 2,
  },
  {
    file: CI_WORKFLOW,
    description: "the verify job covers Node 22, 24 and 26",
    check: (lines) => lines.includes("node: [22, 24, 26]"),
  },
  ...requiredCiRunLines.map((runLine): WorkflowAssertion => ({
    file: CI_WORKFLOW,
    description: `has the step '${runLine}'`,
    check: (lines) => lines.includes(runLine),
  })),
  {
    file: CI_WORKFLOW,
    description: "'- run: npm run build' comes before '- run: npm run verify'",
    check: (lines) => {
      const buildIndex = lines.indexOf("- run: npm run build");
      const verifyIndex = lines.indexOf("- run: npm run verify");
      return buildIndex !== -1 && verifyIndex !== -1 && buildIndex < verifyIndex;
    },
  },
  ...requiredRuntimeLines.map((runtimeLine): WorkflowAssertion => ({
    file: CI_WORKFLOW,
    description: `has the line '${runtimeLine}'`,
    check: (lines) => lines.includes(runtimeLine),
  })),
  {
    file: CI_WORKFLOW,
    description: FALLOW_UNDER_NODE_ONLY,
    check: (lines) =>
      !lines.some((line) => forbiddenFallowFragments.some((fragment) => line.includes(fragment))),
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
  // Step 18: the tag-triggered release workflow.
  ...requiredReleaseLines.map((releaseLine): WorkflowAssertion => ({
    file: RELEASE_WORKFLOW,
    description: `has the line '${releaseLine}'`,
    check: (lines) => lines.includes(releaseLine),
  })),
  {
    file: RELEASE_WORKFLOW,
    description: "'- run: npm run build' comes before '- run: npm run verify'",
    check: (lines) => {
      const buildIndex = lines.indexOf("- run: npm run build");
      const verifyIndex = lines.indexOf("- run: npm run verify");
      return buildIndex !== -1 && verifyIndex !== -1 && buildIndex < verifyIndex;
    },
  },
  {
    file: RELEASE_WORKFLOW,
    description: "exactly one line publishes, and it is the provenance one",
    check: (lines) => {
      const publishLines = lines.filter((line) => line.includes("npm publish"));
      return (
        publishLines.length === 1 &&
        publishLines[0] === "- run: npm publish --provenance --access public"
      );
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

function runAssertions(workflows: Map<string, WorkflowText>): AssertionRun {
  const failures: string[] = [];
  for (const assertion of assertions) {
    const workflow = workflows.get(assertion.file);
    if (workflow === undefined) {
      failures.push(`${assertion.file}: ${assertion.description} (file is missing)`);
      continue;
    }
    if (!assertion.check(workflow.lines, workflow.text)) {
      failures.push(`${assertion.file}: ${assertion.description}`);
    }
  }
  return { failures, exitCode: failures.length === 0 ? 0 : 1 };
}

async function readAllWorkflows(): Promise<Map<string, WorkflowText>> {
  const workflows = new Map<string, WorkflowText>();
  for (const file of new Set(assertions.map((assertion) => assertion.file))) {
    workflows.set(file, await readWorkflow(file));
  }
  return workflows;
}

async function runSelfTest(): Promise<number> {
  const workflows = await readAllWorkflows();
  const ciWorkflow = workflows.get(CI_WORKFLOW);
  const tamperedText = `${ciWorkflow?.text ?? ""}\n- run: bun run verify\n`;
  workflows.set(CI_WORKFLOW, toWorkflowText(tamperedText));
  const tamperedRun = runAssertions(workflows);
  const rejected =
    tamperedRun.exitCode === 1 &&
    tamperedRun.failures.some((failure) => failure.includes(FALLOW_UNDER_NODE_ONLY));
  if (!rejected) {
    process.stderr.write("self-test: bun run verify was not rejected\n");
    return 1;
  }
  process.stdout.write("check-workflows self-test: bun run verify was rejected\n");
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
