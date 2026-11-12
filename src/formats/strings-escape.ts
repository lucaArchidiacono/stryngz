const SIMPLE_ESCAPES: Record<string, string> = {
  n: "\n",
  t: "\t",
  r: "\r",
  '"': '"',
  "'": "'",
  "\\": "\\",
  a: "\x07",
  b: "\b",
  f: "\f",
  v: "\v",
};

export function unescapeStringsLiteral(raw: string): string {
  let out = "";
  let i = 0;

  while (i < raw.length) {
    const char = raw[i];
    if (char !== "\\") {
      out += char;
      i++;
      continue;
    }

    const next = raw[i + 1];
    if (next === undefined) {
      out += "\\";
      i++;
      continue;
    }

    const simple = SIMPLE_ESCAPES[next];
    if (simple !== undefined) {
      out += simple;
      i += 2;
      continue;
    }

    if (next === "U" || next === "u") {
      const hex = /^[0-9a-fA-F]{1,4}/.exec(raw.slice(i + 2, i + 6));
      if (hex) {
        out += String.fromCharCode(parseInt(hex[0], 16));
        i += 2 + hex[0].length;
      } else {
        out += next;
        i += 2;
      }
      continue;
    }

    const octal = /^[0-7]{1,3}/.exec(raw.slice(i + 1, i + 4));
    if (octal) {
      out += String.fromCharCode(parseInt(octal[0], 8));
      i += 1 + octal[0].length;
      continue;
    }

    // Unknown escapes stand for the character itself, as in Apple's parser.
    out += next;
    i += 2;
  }

  return out;
}

export function escapeStringsLiteral(value: string): string {
  let out = "";
  for (const char of value) {
    switch (char) {
      case "\\":
        out += "\\\\";
        break;
      case '"':
        out += '\\"';
        break;
      case "\n":
        out += "\\n";
        break;
      case "\r":
        out += "\\r";
        break;
      case "\t":
        out += "\\t";
        break;
      default: {
        const code = char.charCodeAt(0);
        out += code < 0x20 || code === 0x7f ? `\\U${code.toString(16).toUpperCase().padStart(4, "0")}` : char;
      }
    }
  }
  return out;
}
