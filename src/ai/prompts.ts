import type { ProjectContext } from "../config/schema.js";
import { renderSnippets, type CodeSnippet } from "../extraction/snippet.js";
import { languageName } from "../translation/language-codes.js";
import { canonicalLanguage } from "../utils/language.js";

export type PromptMode = "translate" | "refine";

export interface PromptItem {
  id: string;
  source: string;
  draft?: string;
  problem?: string;
  key?: string;
  note?: string;
  code?: readonly CodeSnippet[];
}

export interface PromptLanguages {
  sourceLanguage: string;
  targetLanguage: string;
}

function describeLanguage(code: string): string {
  const name = languageName(code);
  return name === code ? code : `${name} (${code})`;
}

// Every entry for the language goes into the prompt, not only terms found in the strings, so compounds and
// inflected forms stay covered.
function glossaryFor(glossary: ProjectContext["glossary"], language: string): Array<{ term: string; note?: string; translation: string }> {
  const lookup = lookupOrder(language);
  return glossary.flatMap(({ term, note, translations }) => {
    const byLanguage = new Map(Object.entries(translations).map(([code, value]) => [canonicalLanguage(code), value.trim()]));
    const translation = lookup.map((code) => byLanguage.get(code)).find(Boolean);
    return translation ? [{ term, note: note?.trim(), translation }] : [];
  });
}

function languageNotesFor(notes: ProjectContext["languageNotes"], language: string): string[] {
  const byLanguage = new Map(Object.entries(notes).map(([code, value]) => [canonicalLanguage(code), value.trim()]));
  return [...lookupOrder(language)]
    .reverse()
    .map((code) => byLanguage.get(code))
    .filter((note): note is string => Boolean(note));
}

function lookupOrder(language: string): string[] {
  const exact = canonicalLanguage(language);
  const base = exact.split("-")[0];
  return base === exact ? [exact] : [exact, base];
}

export function buildSystemPrompt(mode: PromptMode, languages: PromptLanguages, context: ProjectContext): string {
  const source = describeLanguage(languages.sourceLanguage);
  const target = describeLanguage(languages.targetLanguage);

  const lines =
    mode === "refine"
      ? [
          `You are an expert software localizer. You review machine translations of user interface strings from ${source} into ${target} and correct them.`,
          "",
          "Rules:",
          '- Each item has the source text ("source") and a machine translation ("draft"). Fix mistranslations, wrong terminology, literal or unnatural phrasing, grammar, punctuation and capitalization. If the draft is already correct and natural, return it unchanged.',
          '- If an item has a "problem", the draft is known to be wrong in that way. Fix it.',
        ]
      : [
          `You are an expert software localizer. You translate user interface strings from ${source} into ${target}.`,
          "",
          "Rules:",
          '- Each item has the source text ("source"). Translate it.',
        ];

  lines.push(
    "- Keep the meaning of the source. Do not add, drop or explain anything.",
    "- Keep placeholders and format specifiers exactly as written in the source, for example %@, %d, %1$@, %.2f, {name} and {{count}}. Never translate, rename, add or remove them. Reorder them only when the grammar requires it, and then use positional forms such as %1$@ for printf-style placeholders.",
    "- Keep markup tags (for example <b>, </b> or <xliff:g id=\"count\">), XML entities such as &amp;, line breaks, and leading or trailing whitespace exactly as in the source.",
    "- Keep the capitalization style and trailing punctuation of the source unless the conventions of the target language or the place where the string is used require otherwise.",
    "- The strings are part of an app's user interface: buttons, labels, titles and messages. Prefer concise wording and the terms people expect in software in the target language.",
    '- An item may have a "key" (its identifier in the code) and a "note" from the developers. Use them to understand where the string appears.',
  );
  if (codeSnippetsEnabled(context)) {
    lines.push(
      '- Items may come with the code around the places where the string is used. It is listed after the items; a line marked "[n]>" contains the string of item n. Use it to understand how the text is shown, for example as a button, a title, a label next to a value, or part of a sentence, and choose the wording, grammatical form, length, capitalization and punctuation that fit there. Strings shown on the same screen should read consistently. Do not repeat punctuation or spacing that the code already adds around the string.',
    );
  }

  const contextLines = renderContext(context, languages.targetLanguage);
  if (contextLines.length > 0) {
    lines.push("", "Project context (glossary and language notes take precedence over everything else):", ...contextLines);
  }

  lines.push(
    "",
    'Reply with a single JSON object and nothing else, in the form {"translations":[{"id":"1","text":"..."}]}, with exactly one entry for every item id.',
  );
  return lines.join("\n");
}

function renderContext(context: ProjectContext, targetLanguage: string): string[] {
  const lines: string[] = [];
  if (context.description?.trim()) lines.push(`- Product: ${context.description.trim()}`);
  if (context.tone?.trim()) lines.push(`- Tone and style: ${context.tone.trim()}`);

  const glossary = glossaryFor(context.glossary, targetLanguage);
  if (glossary.length > 0) {
    lines.push(
      "- Glossary. Translate each term with exactly the given target term, the same in every string, inflected as the grammar needs and capitalized at the start of a string:",
    );
    for (const { term, note, translation } of glossary) lines.push(`  - "${term}"${note ? ` (${note})` : ""} → "${translation}"`);
  }

  const keep = context.doNotTranslate.map((term) => term.trim()).filter(Boolean);
  if (keep.length > 0) {
    lines.push(`- Never translate these terms; keep them exactly as written: ${keep.map((term) => `"${term}"`).join(", ")}`);
  }

  for (const note of languageNotesFor(context.languageNotes, targetLanguage)) {
    lines.push(`- Notes for ${describeLanguage(targetLanguage)}: ${note}`);
  }

  if (context.instructions?.trim()) lines.push(`- Additional instructions: ${context.instructions.trim()}`);
  return lines;
}

export function buildUserPrompt(mode: PromptMode, items: readonly PromptItem[]): string {
  const intro =
    mode === "refine"
      ? `Review these ${items.length} machine translations:`
      : `Translate these ${items.length} strings:`;
  const lines = items.map((item) => JSON.stringify(compactItem(item)));
  const prompt = `${intro}\n[\n${lines.join(",\n")}\n]`;

  const labeled = items.flatMap((item) => (item.code ?? []).map((snippet) => ({ label: item.id, snippet })));
  if (labeled.length === 0) return prompt;
  const blocks = renderSnippets(labeled).map(({ file, text }) => `${file}\n${fence(text, extensionOf(file))}`);
  return `${prompt}\n\nCode where the strings are used. A line marked "[n]>" contains the string of item n:\n\n${blocks.join("\n\n")}`;
}

export function codeSnippetsEnabled(context: ProjectContext): boolean {
  return context.codeSnippets.linesAround > 0 && context.codeSnippets.maxPerString > 0;
}

// Longer than any backtick run in the code, so the code cannot end the block early.
function fence(code: string, language: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((match) => match[0].length));
  const marker = "`".repeat(Math.max(3, longest + 1));
  return `${marker}${language}\n${code}\n${marker}`;
}

function extensionOf(file: string): string {
  return /\.([A-Za-z0-9]+)$/.exec(file)?.[1]?.toLowerCase() ?? "";
}

function compactItem(item: PromptItem): Record<string, string> {
  const compact: Record<string, string> = { id: item.id };
  if (item.key !== undefined && item.key !== item.source) compact.key = item.key;
  if (item.note) compact.note = item.note;
  compact.source = item.source;
  if (item.draft !== undefined) compact.draft = item.draft;
  if (item.problem) compact.problem = item.problem;
  return compact;
}
