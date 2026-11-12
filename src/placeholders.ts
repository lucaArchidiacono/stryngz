import { findTags, isWellNested } from "./markup.js";

// printf placeholders are compared by argument position and type: a translation may reorder "%@ … %d"
// as "%2$d … %1$@" but may not turn %d into %@. Markup tags count as placeholders too.
const PLACEHOLDER_PATTERN = new RegExp(
  [
    String.raw`(?<percent>%%)`,
    String.raw`(?<printf>%(?:(?<position>[1-9]\d*)\$)?(?<spec>[-+#0]*\d*(?:\.\d+)?(?:hh|h|ll|l|q|L|z|j|t)?[@dDiuUxXoOfFeEgGcCsSp]))`,
    String.raw`%\(\w+\)[sdifr]`,
    String.raw`%\{\w+\}`,
    String.raw`\$\{[\w.-]+\}`,
    String.raw`\{\{\s*[\w.-]+\s*\}\}`,
    String.raw`\{[\w.-]+\}`,
  ].join("|"),
  "g",
);

export interface Placeholder {
  token: string;
  // printf placeholders become "argument:spec", e.g. "2:@".
  canonical: string;
}

export function findPlaceholders(text: string): Placeholder[] {
  const found: Array<Placeholder & { index: number }> = [];
  let sequentialArgument = 0;

  for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
    const token = match[0];
    const groups = match.groups ?? {};
    const index = match.index ?? 0;
    if (groups.printf !== undefined) {
      const argument = groups.position !== undefined ? Number(groups.position) : ++sequentialArgument;
      found.push({ token, canonical: `${argument}:${groups.spec}`, index });
    } else {
      found.push({ token, canonical: token, index });
    }
  }
  for (const tag of findTags(text)) {
    found.push({ token: tag.raw, canonical: tag.canonical, index: tag.index });
  }

  return found.sort((a, b) => a.index - b.index).map(({ token, canonical }) => ({ token, canonical }));
}

export type PlaceholderCheck =
  | { ok: true }
  | { ok: false; missing: string[]; unexpected: string[]; misnested?: true };

export function checkPlaceholders(source: string, translation: string): PlaceholderCheck {
  const expected = countByCanonical(findPlaceholders(source));
  const actual = countByCanonical(findPlaceholders(translation));

  const missing: string[] = [];
  const unexpected: string[] = [];

  for (const [canonical, { count, token }] of expected) {
    const found = actual.get(canonical)?.count ?? 0;
    for (let i = found; i < count; i++) missing.push(token);
  }
  for (const [canonical, { count, token }] of actual) {
    const allowed = expected.get(canonical)?.count ?? 0;
    for (let i = allowed; i < count; i++) unexpected.push(token);
  }

  if (missing.length > 0 || unexpected.length > 0) return { ok: false, missing, unexpected };

  // Same tags, but a translation could still close them in the wrong order.
  if (isWellNested(findTags(source)) && !isWellNested(findTags(translation))) {
    return { ok: false, missing: [], unexpected: [], misnested: true };
  }
  return { ok: true };
}

export function describePlaceholderCheck(check: PlaceholderCheck): string {
  if (check.ok) return "placeholders match";
  if (check.misnested) return "markup tags are not properly nested";
  const parts: string[] = [];
  if (check.missing.length > 0) parts.push(`missing ${check.missing.join(", ")}`);
  if (check.unexpected.length > 0) parts.push(`unexpected ${check.unexpected.join(", ")}`);
  return `placeholder mismatch (${parts.join("; ")})`;
}

function countByCanonical(placeholders: Placeholder[]): Map<string, { count: number; token: string }> {
  const counts = new Map<string, { count: number; token: string }>();
  for (const { canonical, token } of placeholders) {
    const current = counts.get(canonical);
    if (current) current.count++;
    else counts.set(canonical, { count: 1, token });
  }
  return counts;
}
