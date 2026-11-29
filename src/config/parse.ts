import type { z } from "zod";
import { configSchemaFor, type Config } from "./schema.js";

export class ConfigError extends Error {
  constructor(
    readonly problems: string[],
    readonly file?: string,
  ) {
    super(`${file ? `Invalid config ${file}` : "Invalid config"}:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

export function parseConfig(raw: unknown, file?: string): Config {
  const legacy = findLegacyProblems(raw);
  if (legacy.length > 0) throw new ConfigError(legacy, file);

  const result = configSchemaFor(raw).safeParse(raw);
  if (!result.success) throw new ConfigError(result.error.issues.map(formatIssue), file);
  return result.data;
}

type Issue = z.ZodError["issues"][number];

function formatIssue(issue: Issue): string {
  let message = issue.message;
  if (issue.code === "invalid_type" && message.endsWith("received undefined")) {
    message = "is required";
  } else if (issue.code === "unrecognized_keys") {
    message = `unknown option${issue.keys.length > 1 ? "s" : ""} ${issue.keys.map((key) => `"${key}"`).join(", ")}`;
  }
  const path = formatPath(issue.path);
  return path ? `${path}: ${message}` : message;
}

export function formatPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const part of path) {
    if (typeof part === "number") out += `[${part}]`;
    else out += out === "" ? String(part) : `.${String(part)}`;
  }
  return out;
}

const REMOVED_AI_PROVIDERS: Record<string, string> = {
  openai: "openai",
  anthropic: "anthropic",
  "google-ai": "google",
  mistral: "mistralai",
};

const API_KEY_VARIABLES: Record<string, string> = {
  deepl: "DEEPL_API_KEY",
  "google-translate": "GOOGLE_TRANSLATE_API_KEY",
};

function findLegacyProblems(raw: unknown): string[] {
  if (!isRecord(raw)) return [];
  const problems: string[] = [];

  if (Array.isArray(raw.translations)) {
    raw.translations.forEach((entry, index) => {
      if (!isRecord(entry)) return;
      const at = `translations[${index}]`;
      const vendor = REMOVED_AI_PROVIDERS[String(entry.provider)];
      if (vendor) {
        problems.push(
          `${at}.provider: "${entry.provider}" is no longer supported; AI models now run through OpenRouter. ` +
            `Use { "provider": "openrouter", "model": "${suggestModelId(vendor, entry.model)}" }`,
        );
      }
      if ("apiKey" in entry) {
        const variable = API_KEY_VARIABLES[String(entry.provider)] ?? "OPENROUTER_API_KEY";
        problems.push(`${at}.apiKey: API keys are read from environment variables only; set ${variable} and remove "apiKey"`);
      }
      if ("systemPrompt" in entry) {
        problems.push(`${at}.systemPrompt: use "context.instructions" instead (it is added to the built-in prompt)`);
      }
    });
  }

  if (isRecord(raw.refiner)) {
    const provider = raw.refiner.provider;
    if (typeof provider === "string" && provider !== "openrouter") {
      const vendor = REMOVED_AI_PROVIDERS[provider];
      const model = vendor ? suggestModelId(vendor, raw.refiner.model) : "<openrouter-model-id>";
      problems.push(
        `refiner.provider: "${provider}" is no longer supported; the refiner always runs on OpenRouter. ` +
          `Remove "provider" and set "model": "${model}"`,
      );
    }
    if ("apiKey" in raw.refiner) {
      problems.push('refiner.apiKey: API keys are read from environment variables only; set OPENROUTER_API_KEY and remove "apiKey"');
    }
    if ("systemPrompt" in raw.refiner) {
      problems.push('refiner.systemPrompt: use "context.instructions" instead (it is added to the built-in prompt)');
    }
  }

  if ("glossary" in raw) {
    problems.push('glossary: move it to "context.glossary"; the entries keep their format');
  }

  return problems;
}

function suggestModelId(vendor: string, model: unknown): string {
  if (typeof model !== "string" || model.trim() === "") return `${vendor}/<model>`;
  return model.includes("/") ? model : `${vendor}/${model}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
