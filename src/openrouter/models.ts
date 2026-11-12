export interface ModelInfo {
  id: string;
  name: string;
  // Unix seconds
  created?: number;
  contextLength?: number;
  // USD per token; negative when the price varies (routers such as openrouter/auto).
  promptPrice?: number;
  completionPrice?: number;
  supportedParameters: string[];
  endpoints?: string[];
  reasoning?: { mandatory: boolean; efforts?: string[] };
}

export const CHAT_COMPLETIONS_ENDPOINT = "/api/v1/chat/completions";

// ":batch" variants are only served by the asynchronous Batch API.
export function servesChatCompletions(model: ModelInfo): boolean {
  return !model.endpoints || model.endpoints.length === 0 || model.endpoints.includes(CHAT_COMPLETIONS_ENDPOINT);
}

export const MODEL_SORT_ORDERS = [
  "newest",
  "most-popular",
  "top-weekly",
  "pricing-low-to-high",
  "pricing-high-to-low",
  "context-high-to-low",
  "throughput-high-to-low",
  "latency-low-to-high",
  "intelligence-high-to-low",
] as const;

export function parseModelList(body: unknown): ModelInfo[] {
  if (!isRecord(body) || !Array.isArray(body.data)) {
    throw new Error('Unexpected response from OpenRouter: missing "data" array');
  }

  const models: ModelInfo[] = [];
  for (const item of body.data) {
    if (!isRecord(item) || typeof item.id !== "string") continue;
    const pricing = isRecord(item.pricing) ? item.pricing : {};
    const topProvider = isRecord(item.top_provider) ? item.top_provider : {};
    const reasoning = isRecord(item.reasoning) ? item.reasoning : undefined;

    models.push({
      id: item.id,
      name: typeof item.name === "string" ? item.name : item.id,
      created: typeof item.created === "number" ? item.created : undefined,
      contextLength: asNumber(item.context_length) ?? asNumber(topProvider.context_length),
      promptPrice: asNumber(pricing.prompt),
      completionPrice: asNumber(pricing.completion),
      supportedParameters: stringArray(item.supported_parameters),
      endpoints: Array.isArray(item.endpoints) ? stringArray(item.endpoints) : undefined,
      reasoning: reasoning
        ? {
            mandatory: reasoning.mandatory === true,
            efforts: Array.isArray(reasoning.supported_efforts) ? stringArray(reasoning.supported_efforts) : undefined,
          }
        : undefined,
    });
  }
  return models;
}

export interface ModelFilter {
  search?: string;
  free?: boolean;
  chatCompletions?: boolean;
}

export function filterModels(models: readonly ModelInfo[], filter: ModelFilter): ModelInfo[] {
  const terms = (filter.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter((model) => {
    if (filter.chatCompletions && !servesChatCompletions(model)) return false;
    if (filter.free && !(model.promptPrice === 0 && model.completionPrice === 0)) return false;
    const haystack = `${model.id} ${model.name}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export function findModel(models: readonly ModelInfo[], id: string): ModelInfo | undefined {
  return models.find((model) => model.id === id);
}

export function suggestModels(models: readonly ModelInfo[], id: string, limit = 5): ModelInfo[] {
  const tokens = id
    .toLowerCase()
    .split(/[/:\s._-]+/)
    .filter((token) => token.length >= 2);
  if (tokens.length === 0) return [];

  return models
    .map((model) => ({ model, score: tokens.filter((token) => model.id.toLowerCase().includes(token)).length }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.model.id.localeCompare(b.model.id))
    .slice(0, limit)
    .map(({ model }) => model);
}

export function supportsStructuredOutputs(model: ModelInfo): boolean {
  return model.supportedParameters.includes("structured_outputs");
}

export function formatPrice(perToken: number | undefined): string {
  if (perToken === undefined) return "?";
  if (perToken < 0) return "varies";
  if (perToken === 0) return "free";
  const perMillion = perToken * 1_000_000;
  return perMillion >= 0.01 ? `$${perMillion.toFixed(2)}` : `$${perMillion.toPrecision(2)}`;
}

export function formatContextLength(tokens: number | undefined): string {
  if (tokens === undefined || tokens <= 0) return "?";
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toPrecision(3))}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
}

export function renderModelTable(models: readonly ModelInfo[]): string {
  const header = ["MODEL", "CONTEXT", "INPUT/1M", "OUTPUT/1M"];
  const rows = models.map((model) => [
    model.id,
    formatContextLength(model.contextLength),
    formatPrice(model.promptPrice),
    formatPrice(model.completionPrice),
  ]);
  const widths = header.map((title, column) => Math.max(title.length, ...rows.map((row) => row[column].length)));
  const formatRow = (cells: string[]) =>
    cells
      .map((cell, column) => (column === 0 ? cell.padEnd(widths[column]) : cell.padStart(widths[column])))
      .join("  ")
      .trimEnd();
  return [formatRow(header), ...rows.map(formatRow)].join("\n");
}

export function toModelJson(model: ModelInfo) {
  return {
    id: model.id,
    name: model.name,
    contextLength: model.contextLength ?? null,
    inputPricePerMillion: perMillion(model.promptPrice),
    outputPricePerMillion: perMillion(model.completionPrice),
    structuredOutputs: supportsStructuredOutputs(model),
    reasoning: model.reasoning !== undefined,
    created: model.created ? new Date(model.created * 1000).toISOString().slice(0, 10) : null,
  };
}

function perMillion(perToken: number | undefined): number | null {
  if (perToken === undefined || perToken < 0) return null;
  return Number((perToken * 1_000_000).toPrecision(6));
}

function asNumber(value: unknown): number | undefined {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? number : undefined;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
