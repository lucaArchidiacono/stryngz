// Honors a byte order mark because Xcode used to save .strings files as UTF-16. Without one, invalid UTF-8
// throws instead of silently turning into replacement characters. "utf-16" is the WHATWG label for UTF-16LE.
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(3));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(2));
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16", { fatal: true, ignoreBOM: true }).decode(swapByteOrder(bytes.subarray(2)));
  }
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

function swapByteOrder(bytes: Uint8Array): Uint8Array {
  const swapped = new Uint8Array(bytes.length - (bytes.length % 2));
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    swapped[i] = bytes[i + 1];
    swapped[i + 1] = bytes[i];
  }
  return swapped;
}

export function lineAndColumn(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  const end = Math.min(offset, text.length);
  for (let i = 0; i < end; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, column: end - lineStart + 1 };
}

// Engines tend to trim strings like "Name: " or "\nDetails", so the source's outer whitespace wins.
export function matchOuterWhitespace(source: string, translation: string): string {
  const leading = /^\s*/.exec(source)?.[0] ?? "";
  const trailing = source.trim() === "" ? "" : (/\s*$/.exec(source)?.[0] ?? "");
  return leading + translation.trim() + trailing;
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function truncate(text: string, maxLength = 60): string {
  const singleLine = text.replace(/\s+/g, " ");
  return singleLine.length <= maxLength ? singleLine : `${singleLine.slice(0, maxLength - 1)}…`;
}
