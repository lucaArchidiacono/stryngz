import { describe, expect, it } from "vitest";
import {
  filterModels,
  formatContextLength,
  formatPrice,
  parseModelList,
  renderModelTable,
  toModelJson,
  type ModelInfo,
} from "../../src/openrouter/models.js";

const apiModel = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  name: id,
  created: 1_790_000_000,
  context_length: 1_048_576,
  pricing: { prompt: "0.0000001", completion: "0.0000005" },
  supported_parameters: ["response_format", "structured_outputs", "temperature"],
  endpoints: ["/api/v1/chat/completions", "/api/v1/responses"],
  ...overrides,
});

const models = parseModelList({
  data: [
    apiModel("anthropic/claude-haiku-5.5", { name: "Anthropic: Claude Haiku 5.5", reasoning: { mandatory: false, supported_efforts: ["low", "high"] } }),
    apiModel("anthropic/claude-haiku-5.5:batch", { endpoints: ["/api/v1/batches"] }),
    apiModel("openai/gpt-6-luna", { name: "OpenAI: GPT-6 Luna" }),
    apiModel("meta/free-model:free", { pricing: { prompt: "0", completion: "0" } }),
    apiModel("openrouter/auto", { pricing: { prompt: "-1", completion: "-1" }, endpoints: undefined }),
    { id: 42 },
    "garbage",
  ],
});

describe("parseModelList", () => {
  it("converts the API fields and skips malformed entries", () => {
    expect(models).toHaveLength(5);
    expect(models[0]).toEqual({
      id: "anthropic/claude-haiku-5.5",
      name: "Anthropic: Claude Haiku 5.5",
      created: 1_790_000_000,
      contextLength: 1_048_576,
      promptPrice: 0.0000001,
      completionPrice: 0.0000005,
      supportedParameters: ["response_format", "structured_outputs", "temperature"],
      endpoints: ["/api/v1/chat/completions", "/api/v1/responses"],
      reasoning: { mandatory: false, efforts: ["low", "high"] },
    });
  });
});

describe("filterModels", () => {
  const ids = (list: ModelInfo[]) => list.map((model) => model.id);

  it("matches every search word against ID and name", () => {
    expect(ids(filterModels(models, { search: "CLAUDE haiku" }))).toEqual(["anthropic/claude-haiku-5.5", "anthropic/claude-haiku-5.5:batch"]);
    expect(ids(filterModels(models, { search: "luna openai" }))).toEqual(["openai/gpt-6-luna"]);
  });

  it("filters free models and models usable with chat completions", () => {
    expect(ids(filterModels(models, { free: true }))).toEqual(["meta/free-model:free"]);
    // openrouter/auto lists no endpoints and counts as usable.
    expect(ids(filterModels(models, { chatCompletions: true }))).toEqual([
      "anthropic/claude-haiku-5.5",
      "openai/gpt-6-luna",
      "meta/free-model:free",
      "openrouter/auto",
    ]);
  });
});

describe("formatting", () => {
  it("formats prices per million tokens and context lengths", () => {
    expect([undefined, -1, 0, 0.000015, 0.0000000043].map((price) => formatPrice(price))).toEqual(["?", "varies", "free", "$15.00", "$0.0043"]);
    expect([1_048_576, 200_000, 500].map((tokens) => formatContextLength(tokens))).toEqual(["1.05M", "200K", "500"]);
  });

  it("renders an aligned table", () => {
    expect(renderModelTable(models.slice(2, 4)).split("\n")).toEqual([
      "MODEL                 CONTEXT  INPUT/1M  OUTPUT/1M",
      "openai/gpt-6-luna       1.05M     $0.10      $0.50",
      "meta/free-model:free    1.05M      free       free",
    ]);
  });

  it("produces stable JSON", () => {
    expect(toModelJson(models[0])).toEqual({
      id: "anthropic/claude-haiku-5.5",
      name: "Anthropic: Claude Haiku 5.5",
      contextLength: 1_048_576,
      inputPricePerMillion: 0.1,
      outputPricePerMillion: 0.5,
      structuredOutputs: true,
      reasoning: true,
      created: "2026-09-21",
    });
    expect(toModelJson(models[4])).toMatchObject({ inputPricePerMillion: null, reasoning: false });
  });
});
