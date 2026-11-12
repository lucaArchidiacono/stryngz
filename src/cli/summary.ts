import type { LanguageReport, SyncReport } from "../sync/types.js";
import { plural, truncate } from "../utils/text.js";

export function formatSummary(report: SyncReport): string {
  const lines = [report.dryRun ? "Stryngz sync finished (dry run)" : "Stryngz sync finished", ""];

  const added = report.addedSourceKeys.length;
  lines.push(`Keys in code: ${report.keysInCode}${added > 0 ? ` (${added} new)` : ""}`);
  for (const language of report.languages) lines.push(formatLanguage(language));

  const changed = report.files.filter((file) => file.status !== "unchanged").length;
  const unchanged = report.files.length - changed;
  lines.push(`Files: ${changed} ${report.dryRun ? "would change" : "changed"}, ${unchanged} unchanged`);

  const requests = report.ai.reduce((sum, usage) => sum + usage.requests, 0);
  if (requests > 0) {
    const cost = report.ai.reduce((sum, usage) => sum + usage.costUsd, 0);
    lines.push(`AI: ${plural(requests, "request")}, ${formatUsd(cost)}`);
  }

  if (report.dryRun) lines.push("", "No files were written.");
  return lines.join("\n");
}

function formatLanguage(language: LanguageReport): string {
  if (language.missing === 0) return `${language.language}: up to date`;

  const providers = Object.entries(language.byProvider)
    .map(([provider, count]) => `${provider} ${count}`)
    .join(", ");
  const parts = [`${language.translated}/${language.missing} translated${providers ? ` (${providers})` : ""}`];
  if (language.adjustedByAi > 0) parts.push(`${language.adjustedByAi} improved by AI`);
  if (language.failed.length > 0) parts.push(`${language.failed.length} failed`);
  return `${language.language}: ${parts.join(", ")}`;
}

// Strings with the same problem are listed together, so a bad API key is reported once instead of for every string.
export function formatProblems(report: SyncReport, limit = 20): string[] {
  const groups = new Map<string, { outcome: string; reasons: readonly string[]; strings: string[] }>();
  const add = (outcome: string, reasons: readonly string[], language: string, key: string) => {
    const id = [outcome, ...reasons].join("\n");
    const group = groups.get(id) ?? { outcome, reasons, strings: [] };
    group.strings.push(`${language} "${truncate(key, 50)}"`);
    groups.set(id, group);
  };
  for (const language of report.languages) {
    for (const failure of language.failed) add("not translated", failure.reasons, language.language, failure.key);
    for (const skipped of language.refinementSkipped) add("kept the machine translation", [skipped.reason], language.language, skipped.key);
  }

  const problems = [...groups.values()].map(({ outcome, reasons, strings }) => {
    const subject = `${listStrings(strings)} ${outcome}`;
    return reasons.length === 1 ? [`${subject}: ${reasons[0]}`] : [`${subject}:`, ...reasons.map((reason) => `  ${reason}`)];
  });
  const shown = problems.slice(0, limit).flat();
  return problems.length > limit ? [...shown, `… and ${problems.length - limit} more`] : shown;
}

function listStrings(strings: readonly string[]): string {
  if (strings.length > 3) return `${strings.slice(0, 3).join(", ")} and ${strings.length - 3} more`;
  return strings.length === 1 ? strings[0] : `${strings.slice(0, -1).join(", ")} and ${strings.at(-1)}`;
}

function formatUsd(amount: number): string {
  if (amount === 0) return "$0";
  return amount < 0.01 ? `$${amount.toFixed(4)}` : `$${amount.toFixed(2)}`;
}
