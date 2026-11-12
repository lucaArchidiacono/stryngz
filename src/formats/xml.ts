import { formatTag } from "../markup.js";
import { lineAndColumn } from "../utils/text.js";
import { decodeAndroidContent, encodeAndroidContent, isValidResourceName, type ContentSegment } from "./android-text.js";
import { FormatParseError, type Entry, type FormatCodec, type LocalizationDocument, type PreservedBlock } from "./types.js";

export const xmlCodec: FormatCodec = {
  type: "xml",
  parse: parseAndroidXml,
  serialize: serializeAndroidXml,
};

const XML_DECLARATION = '<?xml version="1.0" encoding="utf-8"?>';
const INDENT = "    ";

// Declared automatically when a value uses the prefix but the file does not declare it.
const KNOWN_NAMESPACES: Record<string, string> = {
  tools: "http://schemas.android.com/tools",
  xliff: "urn:oasis:names:tc:xliff:document:1.2",
};

export function parseAndroidXml(content: string): LocalizationDocument {
  return new ResourceReader(content).read();
}

export function serializeAndroidXml(document: LocalizationDocument): string {
  const invalid = document.entries.map((entry) => entry.key).filter((key) => !isValidResourceName(key));
  if (invalid.length > 0) {
    throw new Error(`Not valid Android resource names: ${invalid.map((key) => JSON.stringify(key)).join(", ")}`);
  }

  const lines = [XML_DECLARATION];
  if (document.header?.trim()) lines.push(document.header.trim());
  lines.push(`<resources${formatAttributes(rootAttributesFor(document))}>`);

  const anchored = new Map<string | undefined, string[]>();
  for (const block of document.preserved ?? []) {
    anchored.set(block.after, [...(anchored.get(block.after) ?? []), block.text]);
  }
  const writeBlocks = (anchor: string | undefined) => {
    for (const text of anchored.get(anchor) ?? []) lines.push(`${INDENT}${text}`);
    anchored.delete(anchor);
  };

  writeBlocks(undefined);
  for (const entry of document.entries) {
    if (entry.comment) lines.push(`${INDENT}<!-- ${formatComment(entry.comment)} -->`);
    const attributes: Array<[string, string]> = [["name", entry.key]];
    if (entry.translatable === false) attributes.push(["translatable", "false"]);
    attributes.push(...Object.entries(entry.attributes ?? {}));
    lines.push(`${INDENT}<string${formatAttributes(attributes)}>${encodeAndroidContent(entry.value, entry.markup === true)}</string>`);
    writeBlocks(entry.key);
  }
  for (const texts of anchored.values()) {
    for (const text of texts) lines.push(`${INDENT}${text}`);
  }

  lines.push("</resources>");
  return `${lines.join("\n")}\n`;
}

function formatAttributes(attributes: ReadonlyArray<readonly [string, string]>): string {
  return attributes.map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`).join("");
}

function escapeAttribute(value: string): string {
  return value.replace(/[&<"]/g, (char) => (char === "&" ? "&amp;" : char === "<" ? "&lt;" : "&quot;"));
}

// XML comments may not contain "--".
function formatComment(text: string): string {
  let safe = text;
  while (safe.includes("--")) safe = safe.replace(/--/g, "- -");
  return safe.split("\n").join(`\n${INDENT}`);
}

function rootAttributesFor(document: LocalizationDocument): Array<[string, string]> {
  const attributes = [...(document.rootAttributes ?? [])];
  const used = new Set<string>();
  const collect = (text: string) => {
    for (const [, prefix] of text.matchAll(/<\/?([A-Za-z_][\w.-]*):/g)) used.add(prefix);
    for (const [, prefix] of text.matchAll(/\s([A-Za-z_][\w.-]*):[\w.-]+\s*=/g)) used.add(prefix);
  };
  for (const entry of document.entries) {
    if (entry.markup) collect(entry.value);
    for (const name of Object.keys(entry.attributes ?? {})) collect(` ${name}=`);
  }
  for (const block of document.preserved ?? []) collect(block.text);

  for (const prefix of [...used].sort()) {
    const uri = KNOWN_NAMESPACES[prefix];
    if (uri && !attributes.some(([name]) => name === `xmlns:${prefix}`)) attributes.push([`xmlns:${prefix}`, uri]);
  }
  return attributes;
}

interface StartTag {
  name: string;
  attributes: Array<[string, string]>;
  selfClosing: boolean;
  start: number;
}

interface Comment {
  raw: string;
  text: string;
  start: number;
  end: number;
  detached: boolean;
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const ENTITY = /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([A-Za-z][A-Za-z0-9]*));/y;
const NAME_START = /[A-Za-z_:]/;
const NAME_CHAR = /[\w.:-]/;

class ResourceReader {
  private pos = 0;

  constructor(private readonly src: string) {}

  read(): LocalizationDocument {
    if (this.src.charCodeAt(0) === 0xfeff) this.pos = 1;

    const header: string[] = [];
    for (;;) {
      this.skipWhitespace();
      if (this.startsWith("<?")) this.skipUntil("?>", "processing instruction");
      else if (this.startsWith("<!--")) header.push(this.readComment().raw);
      else if (this.startsWith("<!DOCTYPE")) throw this.error(this.pos, "DOCTYPE declarations are not supported");
      else break;
    }

    if (this.pos >= this.src.length) {
      if (header.length === 0) return { entries: [] };
      throw this.error(this.pos, "Missing <resources> element");
    }

    const root = this.readStartTag();
    if (root.name !== "resources") throw this.error(root.start, `Expected <resources> but found <${root.name}>`);

    const document: LocalizationDocument = { entries: [] };
    if (header.length > 0) document.header = header.join("\n");
    if (root.attributes.length > 0) document.rootAttributes = root.attributes;
    if (!root.selfClosing) this.readResources(document);

    for (;;) {
      this.skipWhitespace();
      if (this.startsWith("<!--")) this.readComment();
      else if (this.startsWith("<?")) this.skipUntil("?>", "processing instruction");
      else break;
    }
    if (this.pos < this.src.length) throw this.error(this.pos, "Unexpected content after </resources>");
    return document;
  }

  private readResources(document: LocalizationDocument): void {
    const preserved: PreservedBlock[] = [];
    let lastKey: string | undefined;

    for (;;) {
      const comments = this.readTrivia();
      if (this.pos >= this.src.length) throw this.error(this.pos, "Missing </resources>");

      if (this.startsWith("</")) {
        const end = this.readEndTag();
        if (end.name !== "resources") throw this.error(end.start, `Expected </resources> but found </${end.name}>`);
        break;
      }
      if (this.src[this.pos] !== "<" || this.startsWith("<![CDATA[")) {
        throw this.error(this.pos, "Unexpected text inside <resources>");
      }

      let firstAttached = comments.length;
      while (firstAttached > 0 && !comments[firstAttached - 1].detached) firstAttached--;
      const attached = comments.slice(firstAttached);

      const start = this.pos;
      const tag = this.readStartTag();
      if (tag.name === "string") {
        const entry = this.readString(tag);
        const note = attached.map((comment) => comment.text).filter(Boolean).join("\n");
        if (note) entry.comment = note;
        document.entries.push(entry);
        lastKey = entry.key;
      } else {
        // <plurals>, <string-array> and other resources are kept verbatim but not translated.
        this.skipElement(tag);
        const text = [...attached.map((comment) => comment.raw), this.src.slice(start, this.pos)].join(`\n${INDENT}`);
        preserved.push(lastKey === undefined ? { text } : { text, after: lastKey });
      }
    }

    if (preserved.length > 0) document.preserved = preserved;
  }

  private readTrivia(): Comment[] {
    const comments: Comment[] = [];
    for (;;) {
      this.skipWhitespace();
      if (!this.startsWith("<!--")) break;
      comments.push(this.readComment());
    }
    comments.forEach((comment, index) => {
      const next = index + 1 < comments.length ? comments[index + 1].start : this.pos;
      comment.detached = (this.src.slice(comment.end, next).match(/\n/g)?.length ?? 0) >= 2;
    });
    return comments;
  }

  private readString(tag: StartTag): Entry {
    const name = tag.attributes.find(([attribute]) => attribute === "name")?.[1];
    if (name === undefined) throw this.error(tag.start, '<string> is missing the "name" attribute');

    const entry: Entry = { key: name, value: "" };
    const attributes: Record<string, string> = {};
    for (const [attribute, value] of tag.attributes) {
      if (attribute === "name") continue;
      if (attribute === "translatable" && value === "false") entry.translatable = false;
      else attributes[attribute] = value;
    }
    if (Object.keys(attributes).length > 0) entry.attributes = attributes;
    if (tag.selfClosing) return entry;

    const decoded = decodeAndroidContent(this.readStringContent(tag));
    entry.value = decoded.value;
    if (decoded.markup) entry.markup = true;
    return entry;
  }

  private readStringContent(tag: StartTag): ContentSegment[] {
    const segments: ContentSegment[] = [];
    const open: string[] = [];

    for (;;) {
      if (this.pos >= this.src.length) throw this.error(tag.start, "Unclosed <string> element");

      if (this.startsWith("<!--")) {
        this.readComment();
      } else if (this.startsWith("<![CDATA[")) {
        segments.push({ kind: "text", text: this.readCData() });
      } else if (this.startsWith("</")) {
        const end = this.readEndTag();
        const expected = open.pop();
        if (expected === undefined) {
          if (end.name !== "string") throw this.error(end.start, `Expected </string> but found </${end.name}>`);
          return segments;
        }
        if (end.name !== expected) throw this.error(end.start, `Expected </${expected}> but found </${end.name}>`);
        segments.push({ kind: "tag", xml: `</${end.name}>` });
      } else if (this.src[this.pos] === "<") {
        const child = this.readStartTag();
        // Attribute values were decoded; the tag becomes part of the value's XML, so escape them again.
        const attributes = child.attributes.map(([name, value]): [string, string] => [name, value.replace(/&/g, "&amp;").replace(/</g, "&lt;")]);
        segments.push({ kind: "tag", xml: formatTag(child.name, attributes, { selfClosing: child.selfClosing }) });
        if (!child.selfClosing) open.push(child.name);
      } else {
        segments.push({ kind: "text", text: this.readText() });
      }
    }
  }

  private skipElement(tag: StartTag): void {
    if (tag.selfClosing) return;
    const open = [tag.name];
    while (open.length > 0) {
      if (this.pos >= this.src.length) throw this.error(tag.start, `Unclosed <${tag.name}> element`);
      if (this.startsWith("<!--")) this.readComment();
      else if (this.startsWith("<![CDATA[")) this.readCData();
      else if (this.startsWith("<?")) this.skipUntil("?>", "processing instruction");
      else if (this.startsWith("</")) {
        const end = this.readEndTag();
        const expected = open.pop();
        if (end.name !== expected) throw this.error(end.start, `Expected </${expected}> but found </${end.name}>`);
      } else if (this.src[this.pos] === "<") {
        const child = this.readStartTag();
        if (!child.selfClosing) open.push(child.name);
      } else {
        const next = this.src.indexOf("<", this.pos);
        this.pos = next === -1 ? this.src.length : next;
      }
    }
  }

  private readStartTag(): StartTag {
    const start = this.pos;
    this.expect("<");
    const name = this.readName("an element name");
    const attributes: Array<[string, string]> = [];

    for (;;) {
      const spaced = this.skipWhitespace() > 0;
      if (this.startsWith("/>")) {
        this.pos += 2;
        return { name, attributes, selfClosing: true, start };
      }
      if (this.startsWith(">")) {
        this.pos += 1;
        return { name, attributes, selfClosing: false, start };
      }
      if (this.pos >= this.src.length) throw this.error(start, `Unclosed <${name}> tag`);
      if (!spaced) throw this.error(this.pos, `Expected ">" or an attribute in <${name}>`);

      const attributeStart = this.pos;
      const attribute = this.readName("an attribute name");
      this.skipWhitespace();
      this.expect("=");
      this.skipWhitespace();
      const quote = this.src[this.pos];
      if (quote !== '"' && quote !== "'") throw this.error(this.pos, `Expected a quoted value for "${attribute}"`);
      const valueStart = this.pos + 1;
      const valueEnd = this.src.indexOf(quote, valueStart);
      if (valueEnd === -1) throw this.error(this.pos, `Unterminated value for "${attribute}"`);
      const raw = this.src.slice(valueStart, valueEnd);
      if (raw.includes("<")) throw this.error(valueStart + raw.indexOf("<"), '"<" is not allowed in attribute values');
      if (attributes.some(([existing]) => existing === attribute)) {
        throw this.error(attributeStart, `Duplicate attribute "${attribute}"`);
      }
      attributes.push([attribute, this.decodeEntities(raw, valueStart)]);
      this.pos = valueEnd + 1;
    }
  }

  private readEndTag(): { name: string; start: number } {
    const start = this.pos;
    this.expect("<");
    this.expect("/");
    const name = this.readName("an element name");
    this.skipWhitespace();
    this.expect(">");
    return { name, start };
  }

  private readName(expected: string): string {
    const start = this.pos;
    if (!NAME_START.test(this.src[this.pos] ?? "")) {
      throw this.error(this.pos, this.pos >= this.src.length ? `Unexpected end of file, expected ${expected}` : `Expected ${expected}`);
    }
    while (this.pos < this.src.length && NAME_CHAR.test(this.src[this.pos])) this.pos++;
    return this.src.slice(start, this.pos);
  }

  private readText(): string {
    const start = this.pos;
    const next = this.src.indexOf("<", this.pos);
    this.pos = next === -1 ? this.src.length : next;
    return this.decodeEntities(this.src.slice(start, this.pos), start);
  }

  private readComment(): Comment {
    const start = this.pos;
    const close = this.src.indexOf("-->", start + 4);
    if (close === -1) throw this.error(start, "Unterminated comment");
    this.pos = close + 3;
    const raw = this.src.slice(start, this.pos);
    const text = raw
      .slice(4, -3)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line, index, lines) => line !== "" || (index > 0 && index < lines.length - 1))
      .join("\n")
      .trim();
    return { raw, text, start, end: this.pos, detached: false };
  }

  private readCData(): string {
    const start = this.pos;
    const close = this.src.indexOf("]]>", start + 9);
    if (close === -1) throw this.error(start, "Unterminated CDATA section");
    this.pos = close + 3;
    return this.src.slice(start + 9, close);
  }

  private skipUntil(terminator: string, what: string): void {
    const close = this.src.indexOf(terminator, this.pos);
    if (close === -1) throw this.error(this.pos, `Unterminated ${what}`);
    this.pos = close + terminator.length;
  }

  private decodeEntities(raw: string, offset: number): string {
    let out = "";
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] !== "&") {
        out += raw[i];
        continue;
      }
      ENTITY.lastIndex = i;
      const match = ENTITY.exec(raw);
      if (!match) throw this.error(offset + i, 'Unescaped "&" (write &amp;)');
      const [whole, hex, decimal, name] = match;
      if (name !== undefined) {
        const char = NAMED_ENTITIES[name];
        if (char === undefined) throw this.error(offset + i, `Unknown entity &${name};`);
        out += char;
      } else {
        const codePoint = parseInt(hex ?? decimal, hex !== undefined ? 16 : 10);
        if (!(codePoint > 0 && codePoint <= 0x10ffff)) throw this.error(offset + i, `Invalid character reference ${whole}`);
        out += String.fromCodePoint(codePoint);
      }
      i += whole.length - 1;
    }
    return out;
  }

  private skipWhitespace(): number {
    const start = this.pos;
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos])) this.pos++;
    return this.pos - start;
  }

  private startsWith(text: string): boolean {
    return this.src.startsWith(text, this.pos);
  }

  private expect(char: string): void {
    if (this.src[this.pos] !== char) {
      const found = this.src[this.pos];
      throw this.error(this.pos, found === undefined ? `Unexpected end of file, expected "${char}"` : `Expected "${char}" but found ${JSON.stringify(found)}`);
    }
    this.pos++;
  }

  private error(offset: number, message: string): FormatParseError {
    const { line, column } = lineAndColumn(this.src, offset);
    return new FormatParseError(message, line, column);
  }
}
