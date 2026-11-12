import type { ReasoningEffort } from "../config/schema.js";
import { OpenRouterError, type ChatRequest, type ChatUsage, type OpenRouterClient } from "../openrouter/client.js";
import type { ModelInfo } from "../openrouter/models.js";
import { TranslatorError } from "../translation/types.js";
import { parseTranslationResponse, ResponseFormatError } from "./response.js";

export interface AiSettings {
  model: string;
  reasoning?: ReasoningEffort;
  temperature?: number;
}

export interface ModelCapabilities {
  structuredOutputs: boolean;
  jsonMode: boolean;
  temperature: boolean;
  reasoning?: { mandatory: boolean; efforts?: string[] };
}

// Without model metadata, send nothing the model could reject.
export const UNKNOWN_CAPABILITIES: ModelCapabilities = { structuredOutputs: false, jsonMode: false, temperature: false };

export function capabilitiesOf(model: ModelInfo | undefined): ModelCapabilities {
  if (!model) return UNKNOWN_CAPABILITIES;
  const parameters = new Set(model.supportedParameters);
  return {
    structuredOutputs: parameters.has("structured_outputs"),
    jsonMode: parameters.has("response_format"),
    temperature: parameters.has("temperature"),
    reasoning: model.reasoning,
  };
}

export const TRANSLATIONS_JSON_SCHEMA = {
  name: "translations",
  strict: true,
  schema: {
    type: "object",
    properties: {
      translations: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "The id of the input item" },
            text: { type: "string", description: "The final translation" },
          },
          required: ["id", "text"],
          additionalProperties: false,
        },
      },
    },
    required: ["translations"],
    additionalProperties: false,
  },
} as const;

export function buildRequestOptions(
  settings: AiSettings,
  capabilities: ModelCapabilities,
): { options: Pick<ChatRequest, "responseFormat" | "temperature" | "reasoning">; ignored: string[] } {
  const options: Pick<ChatRequest, "responseFormat" | "temperature" | "reasoning"> = {};
  const ignored: string[] = [];

  if (capabilities.structuredOutputs) {
    options.responseFormat = { type: "json_schema", json_schema: TRANSLATIONS_JSON_SCHEMA };
  } else if (capabilities.jsonMode) {
    options.responseFormat = { type: "json_object" };
  }

  if (settings.temperature !== undefined) {
    if (capabilities.temperature) options.temperature = settings.temperature;
    else ignored.push("temperature (not supported by this model)");
  }

  if (settings.reasoning !== undefined) {
    if (!capabilities.reasoning) {
      ignored.push("reasoning (not a reasoning model)");
    } else if (settings.reasoning === "none" && capabilities.reasoning.mandatory) {
      ignored.push('reasoning "none" (reasoning is mandatory for this model)');
    } else {
      options.reasoning = { effort: settings.reasoning, exclude: true };
    }
  }

  return { options, ignored };
}

export interface AiUsage {
  model: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
}

export class AiSession {
  readonly usage: AiUsage;
  private readonly options: Pick<ChatRequest, "responseFormat" | "temperature" | "reasoning">;

  constructor(
    private readonly client: Pick<OpenRouterClient, "chat">,
    readonly settings: AiSettings,
    capabilities: ModelCapabilities,
  ) {
    this.options = buildRequestOptions(settings, capabilities).options;
    this.usage = { model: settings.model, requests: 0, promptTokens: 0, completionTokens: 0, costUsd: 0 };
  }

  async complete(system: string, user: string): Promise<Map<string, string>> {
    for (let attempt = 1; ; attempt++) {
      const response = await this.client.chat({
        model: this.settings.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        ...this.options,
      });
      this.track(response.usage);
      try {
        return parseTranslationResponse(response.content);
      } catch (error) {
        if (attempt >= 2 || !(error instanceof ResponseFormatError)) throw error;
      }
    }
  }

  private track(usage: ChatUsage | undefined): void {
    this.usage.requests++;
    if (!usage) return;
    this.usage.promptTokens += usage.promptTokens;
    this.usage.completionTokens += usage.completionTokens;
    this.usage.costUsd += usage.cost ?? 0;
  }
}

// These would fail every following request too (credentials, credits, unknown model).
const FATAL_STATUSES = new Set([400, 401, 402, 403, 404]);

export function toTranslatorError(error: unknown): TranslatorError {
  if (error instanceof TranslatorError) return error;
  if (error instanceof OpenRouterError) {
    const fatal = error.status !== undefined && FATAL_STATUSES.has(error.status);
    return new TranslatorError(error.message, fatal ? "provider" : "batch");
  }
  return new TranslatorError(error instanceof Error ? error.message : String(error), "batch");
}
