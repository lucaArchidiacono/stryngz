import { FormatParseError, type Entry, type FormatCodec, type LocalizationDocument } from "./types.js";

export const jsonCodec: FormatCodec = {
  type: "json",
  parse: parseJson,
  serialize: serializeJson,
};

// Anything but a flat object of strings is rejected instead of dropped, so a rewrite can never lose data.
export function parseJson(content: string): LocalizationDocument {
  if (content.trim() === "") return { entries: [] };

  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new FormatParseError(`Invalid JSON: ${detail}`);
  }

  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new FormatParseError(`Expected a JSON object at the top level, found ${describeValue(data)}`);
  }

  const entries: Entry[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== "string") {
      throw new FormatParseError(
        `Value of "${key}" must be a string, found ${describeValue(value)}. Only flat { "key": "value" } files are supported`,
      );
    }
    entries.push({ key, value });
  }
  return { entries };
}

// Written by hand so that a key such as "__proto__" is treated like any other key.
export function serializeJson(document: LocalizationDocument): string {
  if (document.entries.length === 0) return "{}\n";
  const lines = document.entries.map((entry) => `  ${JSON.stringify(entry.key)}: ${JSON.stringify(entry.value)}`);
  return `{\n${lines.join(",\n")}\n}\n`;
}

function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "object") return "an object";
  return `a ${typeof value}`;
}
