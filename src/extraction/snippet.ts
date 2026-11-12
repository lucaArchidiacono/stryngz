export interface CodeSnippet {
  file: string;
  startLine: number;
  code: string[];
  lines: number[];
}

export interface SnippetOptions {
  linesAround: number;
  maxLineLength?: number;
}

export interface SnippetMatch {
  line: number;
  column: number;
}

const DEFAULT_MAX_LINE_LENGTH = 160;

// Matches whose windows touch or overlap share one snippet.
export function buildSnippets(
  file: string,
  fileLines: readonly string[],
  matches: readonly SnippetMatch[],
  options: SnippetOptions,
): CodeSnippet[] {
  const radius = Math.max(0, options.linesAround);
  const maxLineLength = options.maxLineLength ?? DEFAULT_MAX_LINE_LENGTH;
  const lastLine = fileLines.length;
  // Stop merging at twice the normal window, so a string repeated every few lines does not pull in the whole file.
  const maxWindow = 2 * (2 * radius + 1);
  const groups: Array<{ start: number; end: number; matches: SnippetMatch[] }> = [];

  for (const match of [...matches].sort((a, b) => a.line - b.line || a.column - b.column)) {
    if (match.line < 1 || match.line > lastLine) continue;
    const current = groups.at(-1);
    if (current && match.line - radius <= current.end + 1 && match.line + radius - current.start < maxWindow) {
      current.matches.push(match);
      current.end = Math.min(lastLine, Math.max(current.end, match.line + radius));
    } else {
      groups.push({ start: Math.max(1, match.line - radius), end: Math.min(lastLine, match.line + radius), matches: [match] });
    }
  }

  const isBlank = (line: number) => (fileLines[line - 1] ?? "").trim() === "";
  return groups.map((group) => {
    const matchLines = [...new Set(group.matches.map((match) => match.line))];
    while (group.start < Math.min(...matchLines) && isBlank(group.start)) group.start++;
    while (group.end > Math.max(...matchLines) && isBlank(group.end)) group.end--;

    const columns = new Map(group.matches.map((match) => [match.line, match.column]));
    const code = fileLines.slice(group.start - 1, group.end).map((line, index) => {
      const cleaned = line.replace(/\r$/, "").replace(/\s+$/, "");
      const column = columns.get(group.start + index);
      return shorten(cleaned, maxLineLength, column === undefined ? undefined : column - 1);
    });
    return { file, startLine: group.start, code, lines: matchLines };
  });
}

export interface LabeledSnippet {
  label: string;
  snippet: CodeSnippet;
}

export interface RenderedCode {
  file: string;
  text: string;
}

// Overlapping snippets of one file are merged, so code shared by several strings appears once:
//
//        3 | val user = viewModel.user
//   [1]> 4 | title.text = getString(R.string.welcome, user.name)
// [2,3]> 5 | hint.text = getString(R.string.hint) + getString(R.string.more)
export function renderSnippets(snippets: readonly LabeledSnippet[]): RenderedCode[] {
  const byFile = new Map<string, LabeledSnippet[]>();
  for (const entry of snippets) byFile.set(entry.snippet.file, [...(byFile.get(entry.snippet.file) ?? []), entry]);

  const rendered: RenderedCode[] = [];
  for (const [file, entries] of byFile) {
    const sorted = [...entries].sort((a, b) => a.snippet.startLine - b.snippet.startLine);
    let region: LabeledSnippet[] = [];
    let regionEnd = -1;
    for (const entry of sorted) {
      const end = entry.snippet.startLine + entry.snippet.code.length - 1;
      if (region.length > 0 && entry.snippet.startLine > regionEnd + 1) {
        rendered.push({ file, text: renderRegion(region) });
        region = [];
      }
      region.push(entry);
      regionEnd = region.length === 1 ? end : Math.max(regionEnd, end);
    }
    if (region.length > 0) rendered.push({ file, text: renderRegion(region) });
  }
  return rendered;
}

function renderRegion(entries: readonly LabeledSnippet[]): string {
  const code = new Map<number, { text: string; matched: boolean }>();
  const labels = new Map<number, string[]>();

  for (const { label, snippet } of entries) {
    snippet.code.forEach((text, index) => {
      const line = snippet.startLine + index;
      const matched = snippet.lines.includes(line);
      const existing = code.get(line);
      if (!existing || (matched && !existing.matched)) code.set(line, { text, matched });
      if (matched && !(labels.get(line) ?? []).includes(label)) labels.set(line, [...(labels.get(line) ?? []), label]);
    });
  }

  const numbers = [...code.keys()].sort((a, b) => a - b);
  const indent = Math.min(
    ...numbers.map((line) => code.get(line)!.text).filter((text) => text.trim() !== "").map((text) => /^[ \t]*/.exec(text)?.[0].length ?? 0),
  );
  const strip = Number.isFinite(indent) ? indent : 0;
  const markers = new Map(numbers.map((line) => [line, labels.has(line) ? `[${labels.get(line)!.join(",")}]>` : ""]));
  const markerWidth = Math.max(...[...markers.values()].map((marker) => marker.length));
  const numberWidth = String(numbers.at(-1) ?? 0).length;

  return numbers
    .map((line) => {
      const text = code.get(line)!.text;
      return `${markers.get(line)!.padStart(markerWidth)} ${String(line).padStart(numberWidth)} | ${text.slice(Math.min(strip, text.length))}`.trimEnd();
    })
    .join("\n");
}

function shorten(line: string, max: number, focus?: number): string {
  if (line.length <= max) return line;
  const center = focus === undefined ? 0 : Math.max(0, focus);
  const start = Math.min(Math.max(0, center - Math.floor(max / 3)), line.length - max);
  const prefix = start > 0 ? "…" : "";
  const suffix = start + max < line.length ? "…" : "";
  return `${prefix}${line.slice(start, start + max)}${suffix}`;
}
