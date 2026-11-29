import { decodeStringLiteral, hasSwiftInterpolation, hasTemplateInterpolation } from "./literal.js";

export interface KeyReplacement {
  pattern: string;
  replacement: string;
}

export interface FoundKey {
  key: string;
  line: number;
  column: number;
}

export interface SkippedMatch {
  text: string;
  line: number;
  reason: string;
}

export interface Extraction {
  keys: FoundKey[];
  skipped: SkippedMatch[];
}

// The key comes from a named group "key" if the pattern has one, otherwise from the first capture group that matched.
// Replacements see the key as written in the code, so they can turn the code's interpolation into a placeholder.
export function extractKeys(content: string, pattern: string | RegExp, replacements: readonly KeyReplacement[] = []): Extraction {
  const source = typeof pattern === "string" ? pattern : pattern.source;
  const flags = typeof pattern === "string" ? "" : pattern.flags;
  const regex = new RegExp(source, mergeFlags(flags, "gd"));
  const rewrites = replacements.map((rule) => ({ search: new RegExp(rule.pattern, "g"), replacement: rule.replacement }));
  const positionAt = createPositionLookup(content);

  const keys: FoundKey[] = [];
  const skipped: SkippedMatch[] = [];

  for (const match of content.matchAll(regex)) {
    const group = keyGroup(match);
    if (!group) continue;

    const { line, column } = positionAt(group.start);
    const raw = rewrites.reduce((text, { search, replacement }) => text.replace(search, replacement), group.value);
    if (content[group.start - 1] === "`" && hasTemplateInterpolation(raw)) {
      skipped.push({ text: raw, line, reason: "template literal with ${…} is not a static key" });
      continue;
    }
    if (hasSwiftInterpolation(raw)) {
      skipped.push({ text: raw, line, reason: "string interpolation \\(…) is not a static key" });
      continue;
    }

    const key = decodeStringLiteral(raw);
    if (key.trim() === "") continue;
    keys.push({ key, line, column });
  }

  return { keys, skipped };
}

function keyGroup(match: RegExpMatchArray): { value: string; start: number } | undefined {
  const indices = match.indices;
  if (!indices) return undefined;

  const named = match.groups?.key;
  const namedRange = indices.groups?.key;
  if (named !== undefined && namedRange) return { value: named, start: namedRange[0] };

  for (let i = 1; i < match.length; i++) {
    const range = indices[i];
    if (match[i] !== undefined && range) return { value: match[i], start: range[0] };
  }
  return undefined;
}

function mergeFlags(existing: string, required: string): string {
  return [...new Set([...existing, ...required])].join("");
}

function createPositionLookup(text: string): (offset: number) => { line: number; column: number } {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  return (offset) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return { line: low + 1, column: offset - lineStarts[low] + 1 };
  };
}
