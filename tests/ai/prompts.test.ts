import { describe, expect, it } from "vitest";
import { buildSystemPrompt, buildUserPrompt } from "../../src/ai/prompts.js";
import type { ProjectContext } from "../../src/config/schema.js";
import { testContext } from "../helpers.js";

const withoutCode: ProjectContext = testContext({ codeSnippets: { linesAround: 0, maxPerString: 2 } });

describe("buildSystemPrompt", () => {
  it("asks for a review in refine mode and for translations in translate mode", () => {
    const refine = buildSystemPrompt("refine", { sourceLanguage: "en", targetLanguage: "de" }, withoutCode);
    const translate = buildSystemPrompt("translate", { sourceLanguage: "en", targetLanguage: "fr" }, withoutCode);

    expect(refine).toContain("review machine translations of user interface strings from English (en) into German (de)");
    expect(refine).toContain('If an item has a "problem"');
    expect(translate).toContain("You translate user interface strings from English (en) into French (fr)");
    expect(translate).not.toContain("draft");
    for (const prompt of [refine, translate]) {
      expect(prompt).toContain("Keep placeholders and format specifiers exactly as written");
      expect(prompt).toContain('{"translations":[{"id":"1","text":"..."}]}');
      expect(prompt).not.toContain("Project context");
    }
  });

  it("includes the project context for the target language", () => {
    const context: ProjectContext = {
      ...testContext(),
      description: "Budgeting app for young adults in Switzerland.",
      tone: "Friendly and informal.",
      instructions: "Keep button labels under 20 characters.",
      glossary: [
        { term: "Budget", translations: { de: "Budget", fr: "budget" } },
        { term: "Wallet", note: "the wallet tab", translations: { "de-CH": "Portemonnaie", de: "Geldbörse" } },
        { term: "Savings", translations: { fr: "épargne" } },
      ],
      doNotTranslate: ["Stryngz", " ", "Pro"],
      languageNotes: { de: "Address the user with du.", "DE-ch": "Use ss instead of ß." },
    };
    const prompt = buildSystemPrompt("refine", { sourceLanguage: "en", targetLanguage: "de-CH" }, context);
    const projectContext = prompt.slice(prompt.indexOf("Project context"));

    expect(projectContext).toContain("- Product: Budgeting app for young adults in Switzerland.");
    expect(projectContext).toContain("- Tone and style: Friendly and informal.");
    expect(projectContext).toContain('  - "Budget" → "Budget"');
    expect(projectContext).toContain('  - "Wallet" (the wallet tab) → "Portemonnaie"');
    expect(projectContext).not.toContain("Savings");
    expect(projectContext).toContain('- Never translate these terms; keep them exactly as written: "Stryngz", "Pro"');
    expect(projectContext).toContain("Address the user with du.");
    expect(projectContext).toContain("Use ss instead of ß.");
    expect(projectContext).toContain("- Additional instructions: Keep button labels under 20 characters.");
  });

  it("explains code snippets only when they are enabled", () => {
    const rule = "Items may come with the code around the places where the string is used";
    expect(buildSystemPrompt("refine", { sourceLanguage: "en", targetLanguage: "de" }, testContext())).toContain(rule);
    expect(buildSystemPrompt("refine", { sourceLanguage: "en", targetLanguage: "de" }, withoutCode)).not.toContain(rule);
  });
});

describe("buildUserPrompt", () => {
  it("lists one compact JSON item per line", () => {
    const prompt = buildUserPrompt("refine", [
      { id: "1", source: "Save", draft: "Speichern", key: "Save" },
      { id: "2", source: "Delete %@?", draft: "% @ löschen?", key: "confirm.delete", note: "Dialog title", problem: "placeholder mismatch (missing %@)" },
    ]);

    expect(prompt).toBe(
      [
        "Review these 2 machine translations:",
        "[",
        '{"id":"1","source":"Save","draft":"Speichern"},',
        '{"id":"2","key":"confirm.delete","note":"Dialog title","source":"Delete %@?","draft":"% @ löschen?","problem":"placeholder mismatch (missing %@)"}',
        "]",
      ].join("\n"),
    );
  });

  it("adds the code around each string after the items, sharing code between items", () => {
    const prompt = buildUserPrompt("refine", [
      {
        id: "1",
        source: "Total",
        draft: "Gesamt",
        code: [{ file: "src/Summary.tsx", startLine: 7, code: ["<div>", '  <span>{_("Total")}</span>: <b>{total}</b>'], lines: [8] }],
      },
      { id: "2", source: "Save", draft: "Speichern" },
      {
        id: "3",
        source: "Total due",
        draft: "Fällig insgesamt",
        code: [
          { file: "src/Summary.tsx", startLine: 8, code: ['  <span>{_("Total")}</span>: <b>{total}</b>', '  <i>{_("Total due")}</i>'], lines: [9] },
          { file: "docs/help.md", startLine: 3, code: ["```", '_("Total due")', "```"], lines: [4] },
        ],
      },
    ]);

    expect(prompt).toBe(
      [
        "Review these 3 machine translations:",
        "[",
        '{"id":"1","source":"Total","draft":"Gesamt"},',
        '{"id":"2","source":"Save","draft":"Speichern"},',
        '{"id":"3","source":"Total due","draft":"Fällig insgesamt"}',
        "]",
        "",
        'Code where the strings are used. A line marked "[n]>" contains the string of item n:',
        "",
        "src/Summary.tsx",
        "```tsx",
        "     7 | <div>",
        '[1]> 8 |   <span>{_("Total")}</span>: <b>{total}</b>',
        '[3]> 9 |   <i>{_("Total due")}</i>',
        "```",
        "",
        "docs/help.md",
        "````md",
        "     3 | ```",
        '[3]> 4 | _("Total due")',
        "     5 | ```",
        "````",
      ].join("\n"),
    );
  });
});
