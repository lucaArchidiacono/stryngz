import { describe, expect, it } from "vitest";
import { OpenRouterClient, OpenRouterError, parseChatResponse } from "../../src/openrouter/client.js";
import { fakeFetch, jsonResponse, testHttp } from "../helpers.js";

const completion = (content: string) => ({
  id: "gen-1",
  choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }],
  usage: { prompt_tokens: 120, completion_tokens: 30, cost: 0.0012 },
});

describe("OpenRouterClient", () => {
  it("lists models from the public endpoint without credentials", async () => {
    const { fetch, requests } = fakeFetch(() => jsonResponse({ data: [{ id: "a/b", name: "B" }] }));
    const models = await new OpenRouterClient({ apiKey: "secret", ...testHttp(fetch) }).listModels({ sort: "most-popular", category: "translation" });

    expect(models.map((model) => model.id)).toEqual(["a/b"]);
    expect(requests[0]).toMatchObject({ url: "https://openrouter.ai/api/v1/models?sort=most-popular&category=translation", method: "GET" });
    expect(requests[0].headers).not.toHaveProperty("authorization");
  });

  it("sends an authenticated chat completion and returns content and usage", async () => {
    const { fetch, requests } = fakeFetch(() => jsonResponse(completion('{"translations":[]}')));
    const client = new OpenRouterClient({ apiKey: "sk-or-test", ...testHttp(fetch) });

    const response = await client.chat({
      model: "vendor/model",
      messages: [{ role: "user", content: "Hi" }],
      responseFormat: { type: "json_object" },
      temperature: 0,
      reasoning: { effort: "low", exclude: true },
    });

    expect(response).toEqual({
      content: '{"translations":[]}',
      finishReason: "stop",
      usage: { promptTokens: 120, completionTokens: 30, cost: 0.0012 },
    });
    expect(requests[0]).toMatchObject({
      url: "https://openrouter.ai/api/v1/chat/completions",
      method: "POST",
      headers: { authorization: "Bearer sk-or-test", "x-title": "stryngz" },
      body: {
        model: "vendor/model",
        messages: [{ role: "user", content: "Hi" }],
        response_format: { type: "json_object" },
        temperature: 0,
        reasoning: { effort: "low", exclude: true },
      },
    });
  });

  it.each([
    [402, "Insufficient credits", "OpenRouter: Insufficient credits (HTTP 402)"],
    [401, "Missing Authentication header", "OpenRouter: Missing Authentication header (HTTP 401), check OPENROUTER_API_KEY"],
  ])("turns HTTP %i into an OpenRouterError with the API's message", async (status, apiMessage, message) => {
    const { fetch } = fakeFetch(() => jsonResponse({ error: { code: status, message: apiMessage } }, status));
    const error = await new OpenRouterClient({ apiKey: "k", ...testHttp(fetch) }).chat({ model: "m", messages: [] }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(OpenRouterError);
    expect(error).toMatchObject({ status, message });
  });
});

describe("parseChatResponse", () => {
  it("detects errors reported with HTTP 200", () => {
    expect(() => parseChatResponse({ error: { code: 502, message: "Provider disconnected" } })).toThrow("OpenRouter: Provider disconnected");
    expect(() =>
      parseChatResponse({ choices: [{ message: { content: "partial" }, finish_reason: "error", error: { code: 429, message: "Rate limited" } }] }),
    ).toThrow("Rate limited");
  });

  it("explains empty replies", () => {
    expect(() => parseChatResponse(completion(""))).toThrow("empty response");
    expect(() => parseChatResponse({ choices: [{ message: { content: "" }, finish_reason: "length" }] })).toThrow("output token limit");
    expect(() => parseChatResponse({ choices: [{ message: { content: null, refusal: "I can't" } }] })).toThrow("refused");
  });
});
