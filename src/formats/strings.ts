import { lineAndColumn } from "../utils/text.js";
import { escapeStringsLiteral, unescapeStringsLiteral } from "./strings-escape.js";
import { FormatParseError, type Entry, type FormatCodec, type LocalizationDocument } from "./types.js";

// A comment directly above an entry (no blank line in between) is the entry's comment. Comments before the
// first entry that are followed by a blank line are the header; other detached comments are dropped.
export const stringsCodec: FormatCodec = {
  type: "strings",
  parse: parseStrings,
  serialize: serializeStrings,
};

export function parseStrings(content: string): LocalizationDocument {
  return new StringsParser(content).parse();
}

export function serializeStrings(document: LocalizationDocument): string {
  const hasComments = document.entries.some((entry) => entry.comment);
  const blocks = document.entries.map((entry) => {
    const line = `"${escapeStringsLiteral(entry.key)}" = "${escapeStringsLiteral(entry.value)}";`;
    return entry.comment ? `${formatComment(entry.comment)}\n${line}` : line;
  });

  const parts: string[] = [];
  if (document.header?.trim()) parts.push(document.header.trim());
  if (blocks.length > 0) parts.push(blocks.join(hasComments ? "\n\n" : "\n"));
  return parts.length > 0 ? `${parts.join("\n\n")}\n` : "";
}

function formatComment(text: string): string {
  return `/* ${text.replace(/\*\//g, "* /")} */`;
}

function cleanBlockComment(inner: string): string {
  const lines = inner.split(/\r?\n/).map((line) => line.trim().replace(/^\*\s?/, ""));
  while (lines.length > 0 && lines[0] === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

interface Comment {
  raw: string;
  text: string;
  start: number;
  end: number;
  // On the line of the previous entry: "a" = "b"; // note
  trailing: boolean;
  // Followed by a blank line.
  detached: boolean;
}

const UNQUOTED_CHARACTER = /[A-Za-z0-9_$+/:.-]/;

class StringsParser {
  private pos = 0;

  constructor(private readonly src: string) {}

  parse(): LocalizationDocument {
    const entries: Entry[] = [];
    let header: string | undefined;

    for (;;) {
      const comments = this.readTrivia(entries.length > 0);

      let next = 0;
      while (next < comments.length && comments[next].trailing) {
        appendComment(entries[entries.length - 1], comments[next].text);
        next++;
      }
      const leading = comments.slice(next);

      if (this.pos >= this.src.length) {
        if (entries.length === 0 && leading.length > 0) header = joinRaw(leading);
        break;
      }

      let firstAttached = leading.length;
      while (firstAttached > 0 && !leading[firstAttached - 1].detached) firstAttached--;
      const detached = leading.slice(0, firstAttached);
      const attached = leading.slice(firstAttached);

      if (entries.length === 0 && detached.length > 0) header = joinRaw(detached);

      const entry = this.readEntry();
      for (const comment of attached) appendComment(entry, comment.text);
      entries.push(entry);
    }

    return header === undefined ? { entries } : { entries, header };
  }

  private readTrivia(afterEntry: boolean): Comment[] {
    const comments: Comment[] = [];
    let sawNewline = !afterEntry;

    while (this.pos < this.src.length) {
      const char = this.src[this.pos];
      if (char === "\n") {
        sawNewline = true;
        this.pos++;
      } else if (isWhitespace(char)) {
        this.pos++;
      } else if (this.startsComment()) {
        comments.push({ ...this.readComment(), trailing: !sawNewline, detached: false });
      } else {
        break;
      }
    }

    comments.forEach((comment, index) => {
      const gapEnd = index + 1 < comments.length ? comments[index + 1].start : this.pos;
      const gap = this.src.slice(comment.end, gapEnd);
      comment.detached = (gap.match(/\n/g)?.length ?? 0) >= 2;
    });

    return comments;
  }

  private startsComment(): boolean {
    return this.src.startsWith("/*", this.pos) || this.src.startsWith("//", this.pos);
  }

  private readComment(): Omit<Comment, "trailing" | "detached"> {
    const start = this.pos;

    if (this.src.startsWith("//", start)) {
      let end = this.src.indexOf("\n", start);
      if (end === -1) end = this.src.length;
      if (this.src[end - 1] === "\r") end--;
      this.pos = end;
      const raw = this.src.slice(start, end);
      return { raw, text: raw.slice(2).trim(), start, end };
    }

    const close = this.src.indexOf("*/", start + 2);
    if (close === -1) throw this.errorAt(start, "Unterminated comment");
    this.pos = close + 2;
    const raw = this.src.slice(start, this.pos);
    return { raw, text: cleanBlockComment(raw.slice(2, -2)), start, end: this.pos };
  }

  private skipInlineTrivia(): void {
    while (this.pos < this.src.length) {
      if (isWhitespace(this.src[this.pos])) {
        this.pos++;
      } else if (this.startsComment()) {
        this.readComment();
      } else {
        return;
      }
    }
  }

  private readEntry(): Entry {
    const key = this.readString("a key");
    this.skipInlineTrivia();

    // "key"; is short for "key" = "key";
    if (this.src[this.pos] === ";") {
      this.pos++;
      return { key, value: key };
    }

    this.expect("=");
    this.skipInlineTrivia();
    const value = this.readString("a value");
    this.skipInlineTrivia();
    this.expect(";");
    return { key, value };
  }

  private readString(expected: string): string {
    const char = this.src[this.pos];
    if (char === '"') return this.readQuoted();
    if (char !== undefined && UNQUOTED_CHARACTER.test(char)) return this.readUnquoted();
    throw this.errorAt(this.pos, char === undefined ? `Unexpected end of file, expected ${expected}` : `Unexpected ${describe(char)}, expected ${expected}`);
  }

  private readQuoted(): string {
    const start = this.pos;
    let index = start + 1;
    while (index < this.src.length) {
      const char = this.src[index];
      if (char === "\\") {
        index += 2;
      } else if (char === '"') {
        this.pos = index + 1;
        return unescapeStringsLiteral(this.src.slice(start + 1, index));
      } else {
        index++;
      }
    }
    throw this.errorAt(start, "Unterminated string");
  }

  private readUnquoted(): string {
    const start = this.pos;
    while (this.pos < this.src.length && UNQUOTED_CHARACTER.test(this.src[this.pos])) this.pos++;
    return this.src.slice(start, this.pos);
  }

  private expect(token: string): void {
    const char = this.src[this.pos];
    if (char !== token) {
      throw this.errorAt(this.pos, char === undefined ? `Unexpected end of file, expected "${token}"` : `Expected "${token}" but found ${describe(char)}`);
    }
    this.pos++;
  }

  private errorAt(offset: number, message: string): FormatParseError {
    const { line, column } = lineAndColumn(this.src, offset);
    return new FormatParseError(message, line, column);
  }
}

function appendComment(entry: Entry, text: string): void {
  if (text === "") return;
  entry.comment = entry.comment ? `${entry.comment}\n${text}` : text;
}

function joinRaw(comments: Comment[]): string {
  return comments.map((comment) => comment.raw).join("\n\n");
}

function isWhitespace(char: string): boolean {
  return char === " " || char === "\t" || char === "\r" || char === "\n" || char === "﻿" || /\s/.test(char);
}

function describe(char: string): string {
  return char === "\n" ? "line break" : JSON.stringify(char);
}
