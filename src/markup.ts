// <b>, </b>, <br/>, <a href="…">, <xliff:g id="…"> and i18next's numbered <0>.
const TAG = /<(\/?)([A-Za-z_][\w.:-]*|\d+)((?:\s+[A-Za-z_:][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g;
const ATTRIBUTE = /([A-Za-z_:][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export interface Tag {
  raw: string;
  index: number;
  name: string;
  closing: boolean;
  selfClosing: boolean;
  attributes: Array<[string, string]>;
  // Double-quoted attributes and single spaces, for comparing tags.
  canonical: string;
}

export function findTags(text: string): Tag[] {
  const tags: Tag[] = [];
  for (const match of text.matchAll(TAG)) {
    const [raw, slash, name, attributeSource, selfClosingSlash] = match;
    const closing = slash === "/";
    const selfClosing = selfClosingSlash === "/";
    if (closing && (selfClosing || attributeSource.trim() !== "")) continue;
    const attributes = [...attributeSource.matchAll(ATTRIBUTE)].map(
      ([, key, doubleQuoted, singleQuoted]): [string, string] => [key, doubleQuoted ?? singleQuoted],
    );
    tags.push({
      raw,
      index: match.index ?? 0,
      name,
      closing,
      selfClosing,
      attributes,
      canonical: formatTag(name, attributes, { closing, selfClosing }),
    });
  }
  return tags;
}

// Attributes are rewritten with double quotes, so only " is escaped here; values must otherwise be escaped already.
export function formatTag(
  name: string,
  attributes: ReadonlyArray<readonly [string, string]>,
  options: { closing?: boolean; selfClosing?: boolean } = {},
): string {
  const attributeText = attributes.map(([key, value]) => ` ${key}="${value.replace(/"/g, "&quot;")}"`).join("");
  return `<${options.closing ? "/" : ""}${name}${attributeText}${options.selfClosing ? "/" : ""}>`;
}

export type MarkupPiece = { kind: "text"; text: string } | { kind: "tag"; xml: string };

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const ENTITY = /^&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/;

// Lenient on purpose: a & or < that starts no entity or tag (machine translation leaves those) is literal text.
export function splitMarkup(fragment: string): MarkupPiece[] {
  const tags = new Map(findTags(fragment).map((tag) => [tag.index, tag]));
  const pieces: MarkupPiece[] = [];
  let text = "";

  for (let i = 0; i < fragment.length; ) {
    const tag = tags.get(i);
    if (tag) {
      if (text) pieces.push({ kind: "text", text });
      text = "";
      pieces.push({ kind: "tag", xml: tag.canonical });
      i += tag.raw.length;
      continue;
    }
    if (fragment[i] === "&") {
      const entity = ENTITY.exec(fragment.slice(i, i + 12));
      const codePoint = entity && !entity[3] ? parseInt(entity[1] ?? entity[2], entity[1] ? 16 : 10) : 0;
      if (entity && codePoint <= 0x10ffff) {
        text += entity[3] ? XML_ENTITIES[entity[3]] : String.fromCodePoint(codePoint);
        i += entity[0].length;
        continue;
      }
    }
    text += fragment[i];
    i++;
  }

  if (text) pieces.push({ kind: "text", text });
  return pieces;
}

export function escapeMarkupText(text: string): string {
  return text.replace(/[&<>]/g, (char) => (char === "&" ? "&amp;" : char === "<" ? "&lt;" : "&gt;"));
}

export function isWellNested(tags: readonly Tag[]): boolean {
  const open: string[] = [];
  for (const tag of tags) {
    if (tag.selfClosing) continue;
    if (!tag.closing) open.push(tag.name);
    else if (open.pop() !== tag.name) return false;
  }
  return open.length === 0;
}
