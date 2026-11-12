import { describe, expect, it, vi } from "vitest";
import { ResponseFormatError } from "../../src/ai/response.js";
import {
  AiSession,
  buildRequestOptions,
  capabilitiesOf,
  toTranslatorError,
  TRANSLATIONS_JSON_SCHEMA,
  UNKNOWN_CAPABILITIES,
  type ModelCapabilities,
} from "../../src/ai/session.js";
import { OpenRouterError, type ChatRequest, type ChatResponse } from "../../src/openrouter/client.js";
import type { ModelInfo } from "../../src/openrouter/models.js";

const full: ModelCapabilities = { structuredOutputs: true, jsonMode: true, temperature: true, reasoning: { mandatory: false } };

describe("capabilitiesOf", () => {
  it("reads the supported parameters and assumes nothing for an unknown model", () => {
    const model: ModelInfo = {
      id: "vendor/model",
      name: "Model",
      supportedParameters: ["structured_outputs", "response_format", "temperature"],
      reasoning: { mandatory: true },
    };
    expect(capabilitiesOf(model)).toEqual({ structuredOutputs: true, jsonMode: true, temperature: true, reasoning: { mandatory: true } });
    expect(capabilitiesOf(undefined)).toEqual(UNKNOWN_CAPABILITIES);
  });
});

describe("buildRequestOptions", () => {
  it("uses the strictest response format the model supports", () => {
    expect(buildRequestOptions({ model: "m" }, full).options).toEqual({ responseFormat: { type: "json_schema", json_schema: TRANSLATIONS_JSON_SCHEMA } });
    expect(buildRequestOptions({ model: "m" }, { ...full, structuredOutputs: false }).options).toEqual({ responseFormat: { type: "json_object" } });
    expect(buildRequestOptions({ model: "m" }, UNKNOWN_CAPABILITIES).options).toEqual({});
  });

  it("sends temperature and reasoning only to models that accept them", () => {
    expect(buildRequestOptions({ model: "m", temperature: 0.2, reasoning: "low" }, full).options).toMatchObject({
      temperature: 0.2,
      reasoning: { effort: "low", exclude: true },
    });
    expect(buildRequestOptions({ model: "m", temperature: 0.2, reasoning: "low" }, UNKNOWN_CAPABILITIES)).toEqual({
      options: {},
      ignored: ["temperature (not supported by this model)", "reasoning (not a reasoning model)"],
    });

    const mandatory = buildRequestOptions({ model: "m", reasoning: "none" }, { ...full, reasoning: { mandatory: true } });
    expect(mandatory.options.reasoning).toBeUndefined();
    expect(mandatory.ignored).toEqual(['reasoning "none" (reasoning is mandatory for this model)']);
  });
});

describe("AiSession", () => {
  const reply = (content: string): ChatResponse => ({ content, usage: { promptTokens: 100, completionTokens: 20, cost: 0.25 } });
  const valid = '{"translations":[{"id":"1","text":"Speichern"}]}';

  it("sends the prompts with the model's options, parses the reply and tracks usage", async () => {
    const chat = vi.fn(async (_: ChatRequest) => reply(valid));
    const session = new AiSession({ chat }, { model: "vendor/model", temperature: 0.3 }, full);

    expect(Object.fromEntries(await session.complete("system", "user"))).toEqual({ "1": "Speichern" });
    await session.complete("system", "user");

    expect(chat).toHaveBeenCalledWith({
      model: "vendor/model",
      messages: [
        { role: "system", content: "system" },
        { role: "user", content: "user" },
      ],
      responseFormat: { type: "json_schema", json_schema: TRANSLATIONS_JSON_SCHEMA },
      temperature: 0.3,
    });
    expect(session.usage).toEqual({ model: "vendor/model", requests: 2, promptTokens: 200, completionTokens: 40, costUsd: 0.5 });
  });

  it("asks once more when the reply is not usable JSON, then gives up", async () => {
    const chat = vi
      .fn<(request: ChatRequest) => Promise<ChatResponse>>()
      .mockResolvedValueOnce(reply("Sorry, I cannot do JSON"))
      .mockResolvedValueOnce(reply(valid))
      .mockResolvedValue(reply("still not JSON"));
    const session = new AiSession({ chat }, { model: "m" }, full);

    expect(Object.fromEntries(await session.complete("s", "u"))).toEqual({ "1": "Speichern" });
    await expect(session.complete("s", "u")).rejects.toThrow(ResponseFormatError);
    expect(chat).toHaveBeenCalledTimes(4);
  });

  it("does not repeat requests that failed", async () => {
    const chat = vi.fn(async () => {
      throw new OpenRouterError("no credits", 402);
    });
    await expect(new AiSession({ chat }, { model: "m" }, full).complete("s", "u")).rejects.toThrow("no credits");
    expect(chat).toHaveBeenCalledOnce();
  });
});

describe("toTranslatorError", () => {
  it("disables the provider only for errors that would repeat", () => {
    expect(toTranslatorError(new OpenRouterError("no credits", 402)).scope).toBe("provider");
    expect(toTranslatorError(new OpenRouterError("rate limited", 429)).scope).toBe("batch");
    expect(toTranslatorError(new OpenRouterError("empty response")).scope).toBe("batch");
    expect(toTranslatorError(new ResponseFormatError("bad json"))).toMatchObject({ scope: "batch", message: "bad json" });
  });
});
