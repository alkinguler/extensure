import type { CheckReport, RuleResult } from "../core/check.ts";
import type { EditorInstallation } from "../editors/types.ts";
import { redactUrl } from "../utils/url.ts";

export type RenderOptions = { color: boolean };

const ANSI_GREEN = "\u001b[32m";
const ANSI_YELLOW = "\u001b[33m";
const ANSI_RED = "\u001b[31m";
const ANSI_RESET = "\u001b[39m";

const STATUS_COLORS: Readonly<Record<string, string>> = {
  ok: ANSI_GREEN,
  installed: ANSI_GREEN,
  "already-ok": ANSI_GREEN,
  outdated: ANSI_YELLOW,
  missing: ANSI_RED,
  failed: ANSI_RED,
};

const STATUS_COLUMN_WIDTH = 9;

export function renderJson(document: unknown): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

export function useColor(
  io: { stdoutIsTty?: boolean },
  env: Record<string, string | undefined>,
): boolean {
  return io.stdoutIsTty === true && !env.NO_COLOR;
}

function renderStatus(status: string, options: RenderOptions): string {
  const padding = " ".repeat(Math.max(1, STATUS_COLUMN_WIDTH - status.length));
  const colorCode = STATUS_COLORS[status];
  const word =
    options.color && colorCode !== undefined ? `${colorCode}${status}${ANSI_RESET}` : status;
  return `${word}${padding}`;
}

function renderResultLine(result: RuleResult, options: RenderOptions): string {
  const { installation } = result;
  const installedPart =
    result.installedVersion === undefined ? "" : ` (installed ${result.installedVersion})`;
  const reasonPart = result.reason === undefined ? "" : ` [${result.reason}]`;
  return `${renderStatus(result.status, options)}${result.ruleId} — ${installation.name} ${installation.version}${installedPart}${reasonPart}`;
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

export function renderEditorsHuman(installations: EditorInstallation[]): string {
  const lines = installations.map((installation) =>
    [
      installation.family,
      installation.kind,
      `${installation.name} ${installation.version}`,
      installation.cliPath ?? installation.pluginsDir ?? "",
    ].join("  "),
  );
  return `${lines.join("\n")}\n`;
}

// The only way a URL reaches stderr: userinfo, query string and fragment are always removed.
export function renderDiagnosticUrl(url: string): string {
  return redactUrl(url);
}
