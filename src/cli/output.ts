import type { CheckReport, InstallReport, RuleResult } from "../core/types.ts";
import type { EditorInstallation, InstallOutcome } from "../editors/types.ts";
import { redactUrl } from "../utils/url.ts";

export type RenderOptions = { color: boolean };

const ANSI_GREEN = "\u001b[32m";
const ANSI_YELLOW = "\u001b[33m";
const ANSI_RED = "\u001b[31m";
const ANSI_RESET = "\u001b[39m";

type RenderedStatus = RuleResult["status"] | InstallOutcome["status"];

const STATUS_COLORS: Readonly<Partial<Record<RenderedStatus, string>>> = {
  ok: ANSI_GREEN,
  installed: ANSI_GREEN,
  "already-ok": ANSI_GREEN,
  outdated: ANSI_YELLOW,
  missing: ANSI_RED,
  failed: ANSI_RED,
};

const STATUS_COLUMN_WIDTH = 9;
const INSTALL_STATUS_COLUMN_WIDTH = 11;
const RESTART_REQUIRED_TEXT = "installed, restart required";
const urlPattern = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi;

export function renderJson(document: unknown): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

export function useColor(
  io: { stdoutIsTty?: boolean },
  env: Record<string, string | undefined>,
): boolean {
  return io.stdoutIsTty === true && !env.NO_COLOR;
}

function renderStatus(
  status: RenderedStatus,
  options: RenderOptions,
  columnWidth = STATUS_COLUMN_WIDTH,
  label: string = status,
): string {
  const padding = " ".repeat(Math.max(1, columnWidth - label.length));
  const colorCode = STATUS_COLORS[status];
  const word =
    options.color && colorCode !== undefined ? `${colorCode}${label}${ANSI_RESET}` : label;
  return `${word}${padding}`;
}

function describeInstallation(installation: EditorInstallation): string {
  return `${installation.name} ${installation.version}`;
}

// " <prefix><value><suffix>" when the value is present, else nothing.
function optionalPart(value: string | null | undefined, prefix: string, suffix = ""): string {
  return value === undefined || value === null ? "" : ` ${prefix}${value}${suffix}`;
}

function renderResultLine(result: RuleResult, options: RenderOptions): string {
  const installedPart = optionalPart(result.installedVersion, "(installed ", ")");
  const reasonPart = optionalPart(result.reason, "[", "]");
  return `${renderStatus(result.status, options)}${result.ruleId} — ${describeInstallation(result.installation)}${installedPart}${reasonPart}`;
}

export function renderCheckHuman(report: CheckReport, options: RenderOptions): string {
  const countOf = (status: RuleResult["status"]): number =>
    report.results.filter((result) => result.status === status).length;
  const lines = [
    `Config: ${report.configPath}`,
    ...report.results.map((result) => renderResultLine(result, options)),
    `${countOf("ok")} ok, ${countOf("missing")} missing, ${countOf("outdated")} outdated, ${countOf("skipped")} skipped`,
  ];
  return `${lines.join("\n")}\n`;
}

function renderOutcomeLine(outcome: InstallOutcome, options: RenderOptions): string {
  const label =
    outcome.status === "installed" && outcome.restartRequired
      ? RESTART_REQUIRED_TEXT
      : outcome.status;
  const statusPart = renderStatus(outcome.status, options, INSTALL_STATUS_COLUMN_WIDTH, label);
  const viaPart = optionalPart(outcome.source, "via ");
  return `${statusPart}${outcome.ruleId} — ${describeInstallation(outcome.installation)}${viaPart}`;
}

export function renderInstallHuman(report: InstallReport, options: RenderOptions): string {
  const lines = [
    `Config: ${report.configPath}`,
    ...report.outcomes.map((outcome) => renderOutcomeLine(outcome, options)),
  ];
  if (report.dryRun) lines.push("Dry run: nothing was downloaded or installed.");
  return `${lines.join("\n")}\n`;
}

// One stderr line per failed attempt; any URL in it is redacted.
export function renderInstallDiagnostics(report: InstallReport): string {
  return report.outcomes
    .flatMap((outcome) =>
      outcome.attempts
        .filter((attempt) => attempt.error !== undefined)
        .map((attempt) => `extensure: ${outcome.ruleId}: ${attempt.source}: ${attempt.error}`),
    )
    .map((line) => `${line.replace(urlPattern, (url) => renderDiagnosticUrl(url))}\n`)
    .join("");
}

export function renderEditorsHuman(installations: EditorInstallation[]): string {
  const lines = installations.map((installation) =>
    [
      installation.family,
      installation.kind,
      describeInstallation(installation),
      installation.cliPath ?? installation.pluginsDir ?? "",
    ].join("  "),
  );
  return `${lines.join("\n")}\n`;
}

// The only way a URL reaches stderr: userinfo, query string and fragment are always removed.
export function renderDiagnosticUrl(url: string): string {
  return redactUrl(url);
}
