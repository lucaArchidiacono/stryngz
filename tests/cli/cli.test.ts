import { describe, expect, it } from "vitest";
import { selectLanguages } from "../../src/cli/commands/sync.js";
import { formatProblems, formatSummary } from "../../src/cli/summary.js";
import type { LanguageReport, SyncReport } from "../../src/sync/types.js";

const report = (overrides: Partial<SyncReport> = {}): SyncReport => ({
  dryRun: false,
  scannedFiles: 12,
  keysInCode: 40,
  addedSourceKeys: ["New"],
  languages: [
    {
      language: "de",
      missing: 3,
      translated: 2,
      byProvider: { DeepL: 1, "Google Translate": 1 },
      adjustedByAi: 1,
      failed: [{ key: "Hello {name}", reasons: ["DeepL: HTTP 500", "Google Translate: placeholder mismatch (missing {name})"] }],
      refinementSkipped: [{ key: "Save", reason: "missing from the AI reply" }],
    },
    { language: "fr", missing: 0, translated: 0, byProvider: {}, adjustedByAi: 0, failed: [], refinementSkipped: [] },
  ],
  files: [
    { path: "de.json", status: "updated" },
    { path: "fr.json", status: "unchanged" },
  ],
  ai: [{ model: "vendor/model", requests: 2, promptTokens: 100, completionTokens: 20, costUsd: 0.0042 }],
  warnings: [],
  ...overrides,
});

describe("formatSummary", () => {
  it("summarizes keys, languages, files and AI usage", () => {
    expect(formatSummary(report())).toBe(
      [
        "Stryngz sync finished",
        "",
        "Keys in code: 40 (1 new)",
        "de: 2/3 translated (DeepL 1, Google Translate 1), 1 improved by AI, 1 failed",
        "fr: up to date",
        "Files: 1 changed, 1 unchanged",
        "AI: 2 requests, $0.0042",
      ].join("\n"),
    );
  });

  it("marks dry runs", () => {
    const summary = formatSummary(report({ dryRun: true, ai: [] }));
    expect(summary).toContain("Stryngz sync finished (dry run)");
    expect(summary).toContain("Files: 1 would change, 1 unchanged");
    expect(summary).toContain("No files were written.");
    expect(summary).not.toContain("AI:");
  });
});

describe("formatProblems", () => {
  it("lists every reason on its own line, up to a limit", () => {
    const failure = ['de "Hello {name}" not translated:', "  DeepL: HTTP 500", "  Google Translate: placeholder mismatch (missing {name})"];
    expect(formatProblems(report())).toEqual([...failure, 'de "Save" kept the machine translation: missing from the AI reply']);
    expect(formatProblems(report(), 1)).toEqual([...failure, "… and 1 more"]);
  });

  it("lists strings with the same problem together, across languages", () => {
    const language = (code: string, failed: string[], skipped: string[]): LanguageReport => ({
      language: code,
      missing: failed.length + skipped.length,
      translated: skipped.length,
      byProvider: {},
      adjustedByAi: 0,
      failed: failed.map((key) => ({ key, reasons: ["DeepL: authentication failed", "Google Translate: request denied"] })),
      refinementSkipped: skipped.map((key) => ({ key, reason: "OpenRouter: HTTP 401" })),
    });

    expect(formatProblems(report({ languages: [language("de", ["A", "B", "C"], ["D"]), language("fr", ["A", "B"], ["D"])] }))).toEqual([
      'de "A", de "B", de "C" and 2 more not translated:',
      "  DeepL: authentication failed",
      "  Google Translate: request denied",
      'de "D" and fr "D" kept the machine translation: OpenRouter: HTTP 401',
    ]);
  });
});

describe("selectLanguages", () => {
  const configured = ["de", "fr", "pt-BR"];

  it("normalizes space or comma separated codes, and selects all languages without a filter", () => {
    expect(selectLanguages(configured, ["DE,pt_br", "de"])).toEqual(["de", "pt-BR"]);
    expect(selectLanguages(configured, undefined)).toBeUndefined();
  });

  it("rejects languages that are not configured", () => {
    expect(() => selectLanguages(configured, ["de", "it"])).toThrow("Not in targetLanguages: it (configured: de, fr, pt-BR)");
  });
});
