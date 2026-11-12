import { escapeMarkupText, findTags, splitMarkup } from "../markup.js";
import type { TranslationRequest } from "./types.js";

export async function translateByMode(
  request: TranslationRequest,
  send: (texts: string[], html: boolean) => Promise<Array<string | undefined>>,
): Promise<Array<string | undefined>> {
  const sent = request.items.map((item) => prepareForEngine(item.text, item.markup === true));
  const results = new Array<string | undefined>(request.items.length).fill(undefined);

  for (const html of [false, true]) {
    const indices = sent.flatMap((entry, index) => (entry.html === html ? [index] : []));
    if (indices.length === 0) continue;
    const outputs = await send(indices.map((index) => sent[index].text), html);
    indices.forEach((itemIndex, position) => {
      const output = outputs[position];
      results[itemIndex] = output === undefined ? undefined : restoreFromEngine(output, sent[itemIndex], request.items[itemIndex].markup === true);
    });
  }
  return results;
}

// Engines mangle tags like <b> in plain-text mode but keep them in HTML mode, so texts with markup are sent as HTML.
export interface EngineText {
  text: string;
  html: boolean;
}

export function prepareForEngine(text: string, isFragment: boolean): EngineText {
  if (isFragment) return { text, html: true };
  if (findTags(text).length === 0) return { text, html: false };
  const pieces = splitMarkupRaw(text);
  return { text: pieces.map((piece) => (piece.kind === "tag" ? piece.xml : escapeMarkupText(piece.text))).join(""), html: true };
}

export function restoreFromEngine(output: string, sent: EngineText, isFragment: boolean): string {
  if (!sent.html) return output;
  const fragment = normalizeHtmlEntities(output);
  if (isFragment) return fragment;
  return splitMarkup(fragment)
    .map((piece) => (piece.kind === "tag" ? piece.xml : piece.text))
    .join("");
}

const HTML_ENTITIES: Record<string, string> = {
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bdquo: "„",
  sbquo: "‚",
};

// &amp;, &lt; and &gt; stay escaped so the result is still a valid fragment.
export function normalizeHtmlEntities(fragment: string): string {
  return fragment.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[A-Za-z]+);/g, (match, body: string) => {
    let char: string | undefined;
    if (body.startsWith("#")) {
      const codePoint = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      char = codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : undefined;
    } else {
      char = HTML_ENTITIES[body];
    }
    if (char === undefined) return match;
    return char === "&" || char === "<" || char === ">" ? escapeMarkupText(char) : char;
  });
}

function splitMarkupRaw(text: string): Array<{ kind: "text"; text: string } | { kind: "tag"; xml: string }> {
  const pieces: Array<{ kind: "text"; text: string } | { kind: "tag"; xml: string }> = [];
  let position = 0;
  for (const tag of findTags(text)) {
    if (tag.index > position) pieces.push({ kind: "text", text: text.slice(position, tag.index) });
    pieces.push({ kind: "tag", xml: tag.raw });
    position = tag.index + tag.raw.length;
  }
  if (position < text.length) pieces.push({ kind: "text", text: text.slice(position) });
  return pieces;
}
