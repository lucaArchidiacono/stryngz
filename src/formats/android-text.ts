import { escapeMarkupText as escapeXmlText, splitMarkup } from "../markup.js";

export type ContentSegment = { kind: "text"; text: string } | { kind: "tag"; xml: string };

const RESOURCE_NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/;

export function isValidResourceName(name: string): boolean {
  return RESOURCE_NAME.test(name);
}

// aapt2 rules: unquoted whitespace collapses to one space and is trimmed at both ends, text in "…" keeps
// its whitespace, and \n \t \' \" \\ \@ \? \uXXXX are escapes. The XML reader resolves entities and CDATA first.
export function decodeAndroidContent(segments: readonly ContentSegment[]): { value: string; markup: boolean } {
  const markup = segments.some((segment) => segment.kind === "tag");
  const pieces: string[] = [];
  const collapsible: boolean[] = [];
  const emit = (text: string, isCollapsedSpace = false) => {
    pieces.push(markup && !isCollapsedSpace ? escapeXmlText(text) : text);
    collapsible.push(isCollapsedSpace);
  };

  let quoted = false;
  let afterSpace = false;

  for (const segment of segments) {
    if (segment.kind === "tag") {
      pieces.push(segment.xml);
      collapsible.push(false);
      afterSpace = false;
      continue;
    }

    const text = segment.text;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];

      if (!quoted && isAsciiWhitespace(char)) {
        if (!afterSpace) emit(" ", true);
        afterSpace = true;
        continue;
      }
      afterSpace = false;

      if (char === "\\") {
        const next = text[i + 1];
        if (next === undefined) continue;
        i++;
        if (next === "n") emit("\n");
        else if (next === "t") emit("\t");
        else if (next === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 1, i + 5))) {
          emit(String.fromCharCode(parseInt(text.slice(i + 1, i + 5), 16)));
          i += 4;
        } else {
          emit(next);
        }
        continue;
      }

      if (char === '"') {
        quoted = !quoted;
        continue;
      }

      emit(char);
    }
  }

  let start = 0;
  let end = pieces.length;
  while (start < end && collapsible[start]) start++;
  while (end > start && collapsible[end - 1]) end--;
  return { value: pieces.slice(start, end).join(""), markup };
}

export function encodeAndroidContent(value: string, markup: boolean): string {
  const pieces = markup ? splitMarkup(value) : [{ kind: "text" as const, text: value }];

  let out = "";
  let visible = "";
  for (const piece of pieces) {
    if (piece.kind === "tag") {
      out += piece.xml;
      visible += "x";
      continue;
    }
    for (const char of piece.text) {
      out += escapeChar(char, out === "");
      visible += char;
    }
  }

  // Only literal spaces collapse; all other whitespace is written as an escape.
  return /^ | $| {2}/.test(visible) ? `"${out}"` : out;
}

function escapeChar(char: string, atStart: boolean): string {
  switch (char) {
    case "\\":
      return "\\\\";
    case '"':
      return '\\"';
    // aapt2 rejects unescaped apostrophes.
    case "'":
      return "\\'";
    case "\n":
      return "\\n";
    case "\t":
      return "\\t";
    case "&":
      return "&amp;";
    case "<":
      return "&lt;";
    case ">":
      return "&gt;";
    // A leading @ or ? would be read as a resource reference.
    case "@":
    case "?":
      return atStart ? `\\${char}` : char;
  }
  const code = char.codePointAt(0) ?? 0;
  return code < 0x20 || code === 0x7f ? `\\u${code.toString(16).padStart(4, "0")}` : char;
}

function isAsciiWhitespace(char: string): boolean {
  return char === " " || char === "\n" || char === "\t" || char === "\r" || char === "\f" || char === "\v";
}
