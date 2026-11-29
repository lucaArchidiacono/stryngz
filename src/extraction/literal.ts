const SIMPLE_ESCAPES: Record<string, string> = {
  n: "\n",
  t: "\t",
  r: "\r",
  b: "\b",
  f: "\f",
  v: "\v",
  "0": "\0",
};

// JavaScript, TypeScript, Swift, Kotlin and Java share these escapes, so one decoder serves all of them.
export function decodeStringLiteral(raw: string): string {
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
      break;
    }

    const simple = SIMPLE_ESCAPES[next];
    if (simple !== undefined && !(next === "0" && /[0-9]/.test(raw[i + 2] ?? ""))) {
      out += simple;
      i += 2;
      continue;
    }

    if (next === "x") {
      const hex = /^[0-9a-fA-F]{2}/.exec(raw.slice(i + 2, i + 4));
      if (hex) {
        out += String.fromCharCode(parseInt(hex[0], 16));
        i += 4;
        continue;
      }
    }

    if (next === "u") {
      const braced = /^\{([0-9a-fA-F]{1,6})\}/.exec(raw.slice(i + 2, i + 10));
      if (braced) {
        const codePoint = parseInt(braced[1], 16);
        if (codePoint <= 0x10ffff) {
          out += String.fromCodePoint(codePoint);
          i += 2 + braced[0].length;
          continue;
        }
      }
      const hex = /^[0-9a-fA-F]{4}/.exec(raw.slice(i + 2, i + 6));
      if (hex) {
        out += String.fromCharCode(parseInt(hex[0], 16));
        i += 6;
        continue;
      }
    }

    // A backslash before a line break continues the literal on the next line.
    if (next === "\n") {
      i += 2;
      continue;
    }
    if (next === "\r") {
      i += raw[i + 2] === "\n" ? 3 : 2;
      continue;
    }

    out += next;
    i += 2;
  }

  return out;
}

// Swift's \(…): no other supported language has a valid \( escape, so it always means interpolation.
export function hasSwiftInterpolation(raw: string): boolean {
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== "\\") continue;
    if (raw[i + 1] === "(") return true;
    i++;
  }
  return false;
}

export function hasTemplateInterpolation(raw: string): boolean {
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "\\") {
      i++;
    } else if (raw[i] === "$" && raw[i + 1] === "{") {
      return true;
    }
  }
  return false;
}
