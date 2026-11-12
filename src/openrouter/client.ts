import { errorMessageFrom, requestJson, type HttpOptions } from "../utils/http.js";
import { parseModelList, type ModelInfo } from "./models.js";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  responseFormat?: Record<string, unknown>;
  temperature?: number;
  reasoning?: Record<string, unknown>;
}

export interface ChatUsage {
  promptTokens: number;
  completionTokens: number;
  // USD
  cost?: number;
}

export interface ChatResponse {
  content: string;
  finishReason?: string;
  usage?: ChatUsage;
}

export class OpenRouterError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "OpenRouterError";
  }
}

export interface OpenRouterClientOptions extends HttpOptions {
  apiKey?: string;
  baseUrl?: string;
}

export interface ModelListQuery {
  sort?: string;
  category?: string;
}

export class OpenRouterClient {
  private readonly baseUrl: string;

  constructor(private readonly options: OpenRouterClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? OPENROUTER_BASE_URL).replace(/\/+$/, "");
  }

  get hasApiKey(): boolean {
    return Boolean(this.options.apiKey);
  }

  // Public endpoint, no API key needed.
  async listModels(query: ModelListQuery = {}): Promise<ModelInfo[]> {
    const url = new URL(`${this.baseUrl}/models`);
    if (query.sort) url.searchParams.set("sort", query.sort);
    if (query.category) url.searchParams.set("category", query.category);

    const response = await requestJson({ url: url.toString() }, { timeoutMs: 30_000, ...this.options });
    if (!response.ok) {
      const message = errorMessageFrom(response.body, `HTTP ${response.status}`);
      throw new OpenRouterError(`Could not list OpenRouter models: ${message}`, response.status);
    }
    return parseModelList(response.body);
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    if (!this.options.apiKey) throw new OpenRouterError("OPENROUTER_API_KEY is not set", 401);

    const body: Record<string, unknown> = { model: request.model, messages: request.messages };
    if (request.responseFormat) body.response_format = request.responseFormat;
    if (request.temperature !== undefined) body.temperature = request.temperature;
    if (request.reasoning) body.reasoning = request.reasoning;

    const response = await requestJson(
      {
        url: `${this.baseUrl}/chat/completions`,
        method: "POST",
        headers: { Authorization: `Bearer ${this.options.apiKey}`, "X-Title": "stryngz" },
        body,
      },
      { timeoutMs: 120_000, ...this.options },
    );

    if (!response.ok) {
      const message = errorMessageFrom(response.body, `HTTP ${response.status}`);
      const hint = response.status === 401 ? ", check OPENROUTER_API_KEY" : "";
      throw new OpenRouterError(`OpenRouter: ${message} (HTTP ${response.status})${hint}`, response.status);
    }
    return parseChatResponse(response.body);
  }
}

// OpenRouter can report errors with HTTP 200, as a top-level "error" or on the choice.
export function parseChatResponse(body: unknown): ChatResponse {
  if (!isRecord(body)) throw new OpenRouterError("OpenRouter returned an unexpected response");

  const topLevelError = describeError(body.error);
  if (topLevelError) throw topLevelError;

  const choice = Array.isArray(body.choices) ? body.choices[0] : undefined;
  if (!isRecord(choice)) throw new OpenRouterError("OpenRouter returned no choices");

  const choiceError = describeError(choice.error);
  if (choiceError) throw choiceError;

  const message = isRecord(choice.message) ? choice.message : {};
  const content = typeof message.content === "string" ? message.content : "";
  const finishReason = typeof choice.finish_reason === "string" ? choice.finish_reason : undefined;

  if (content.trim() === "") {
    if (typeof message.refusal === "string" && message.refusal) {
      throw new OpenRouterError(`The model refused to answer: ${message.refusal}`, 403);
    }
    if (finishReason === "length") {
      throw new OpenRouterError("The model hit its output token limit before answering; try a smaller batchSize or lower reasoning effort");
    }
    throw new OpenRouterError("The model returned an empty response");
  }

  return { content, finishReason, usage: parseUsage(body.usage) };
}

function describeError(error: unknown): OpenRouterError | undefined {
  if (!isRecord(error)) return undefined;
  const status = typeof error.code === "number" ? error.code : undefined;
  const message = typeof error.message === "string" ? error.message : "Unknown error";
  return new OpenRouterError(`OpenRouter: ${message}`, status);
}

function parseUsage(usage: unknown): ChatUsage | undefined {
  if (!isRecord(usage)) return undefined;
  return {
    promptTokens: typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : 0,
    completionTokens: typeof usage.completion_tokens === "number" ? usage.completion_tokens : 0,
    cost: typeof usage.cost === "number" ? usage.cost : undefined,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
