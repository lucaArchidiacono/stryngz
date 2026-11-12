export class ResponseFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResponseFormatError";
  }
}

// Models do not always follow the requested format, so <think> blocks, code fences, prose around the JSON,
// bare arrays and id maps are accepted too.
export function parseTranslationResponse(content: string): Map<string, string> {
  const translations = collectTranslations(extractJson(content));
  if (translations.size === 0) throw new ResponseFormatError("The model's reply contains no translations");
  return translations;
}

export function extractJson(content: string): unknown {
  let text = content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced) text = fenced[1].trim();

  const direct = tryParse(text);
  if (direct !== undefined) return direct;

  for (const [open, close] of [["{", "}"], ["[", "]"]] as const) {
    const start = text.indexOf(open);
    const end = text.lastIndexOf(close);
    if (start !== -1 && end > start) {
      const embedded = tryParse(text.slice(start, end + 1));
      if (embedded !== undefined) return embedded;
    }
  }

  throw new ResponseFormatError("The model's reply is not valid JSON");
}

function collectTranslations(json: unknown): Map<string, string> {
  const container = isRecord(json) && "translations" in json ? json.translations : json;
  const translations = new Map<string, string>();

  if (Array.isArray(container)) {
    for (const entry of container) {
      if (!isRecord(entry)) continue;
      const id = entry.id;
      const text = typeof entry.text === "string" ? entry.text : entry.translation;
      if ((typeof id === "string" || typeof id === "number") && typeof text === "string") {
        translations.set(String(id), text);
      }
    }
    return translations;
  }

  if (isRecord(container)) {
    for (const [id, text] of Object.entries(container)) {
      if (typeof text === "string") translations.set(id, text);
    }
    return translations;
  }

  throw new ResponseFormatError('The model\'s reply has no "translations" list');
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
