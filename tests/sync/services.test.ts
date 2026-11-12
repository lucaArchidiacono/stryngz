import { describe, expect, it, vi } from "vitest";
import { parseConfig } from "../../src/config/parse.js";
import { createTranslationServices } from "../../src/sync/services.js";
import type { Logger } from "../../src/utils/logger.js";
import { fakeFetch, jsonResponse, testHttp } from "../helpers.js";

const config = (overrides: Record<string, unknown> = {}) =>
  parseConfig({
    sourceLanguage: "en",
    targetLanguages: ["de"],
    source: { path: "en.json", type: "json" },
    outputs: [{ type: "json", path: "{lang}.json" }],
    include: ["src/**"],
    translations: [{ provider: "deepl" }, { provider: "google-translate" }, { provider: "openrouter", model: "vendor/translator" }],
    refiner: { model: "vendor/refiner", temperature: 0.2 },
    context: { description: "A budgeting app" },
    ...overrides,
  });

function createLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), success: vi.fn(), start: vi.fn(), box: vi.fn() } as unknown as Logger & {
    warn: ReturnType<typeof vi.fn>;
  };
}

const modelList = {
  data: [
    { id: "vendor/translator", name: "T", supported_parameters: ["structured_outputs"], endpoints: ["/api/v1/chat/completions"] },
    { id: "vendor/refiner", name: "R", supported_parameters: ["response_format"], endpoints: ["/api/v1/chat/completions"] },
    { id: "vendor/refiner:batch", name: "R batch", supported_parameters: [], endpoints: ["/api/v1/batches"] },
    { id: "vendor/refiner-pro", name: "R Pro", supported_parameters: [], endpoints: ["/api/v1/chat/completions"] },
  ],
};

const allKeys = { DEEPL_API_KEY: "d", GOOGLE_TRANSLATE_API_KEY: "g", OPENROUTER_API_KEY: "o" };

describe("createTranslationServices", () => {
  it("builds the chain in config order and the refiner", async () => {
    const { fetch, requests } = fakeFetch(() => jsonResponse(modelList));
    const logger = createLogger();
    const services = await createTranslationServices({ config: config(), env: allKeys, logger, http: testHttp(fetch) });

    expect(services.chain?.names).toEqual(["DeepL", "Google Translate", "OpenRouter (vendor/translator)"]);
    expect(services.refiner?.model).toBe("vendor/refiner");
    expect(requests.map((request) => request.url)).toEqual(["https://openrouter.ai/api/v1/models"]);
    expect(logger.warn).toHaveBeenCalledWith("refiner (vendor/refiner): ignoring temperature (not supported by this model)");
  });

  it("skips providers without an API key", async () => {
    const logger = createLogger();
    const services = await createTranslationServices({ config: config(), env: { GOOGLE_TRANSLATE_API_KEY: " g " }, logger });

    expect(services.chain?.names).toEqual(["Google Translate"]);
    expect(services.refiner).toBeUndefined();
    expect(logger.warn.mock.calls.map(([message]) => message)).toEqual([
      "DEEPL_API_KEY is not set; skipping DeepL",
      "OPENROUTER_API_KEY is not set; skipping OpenRouter (vendor/translator)",
      "OPENROUTER_API_KEY is not set; skipping AI refinement",
    ]);

    const none = await createTranslationServices({ config: config({ refiner: undefined }), env: {}, logger });
    expect(none.chain).toBeUndefined();
    expect(logger.warn).toHaveBeenLastCalledWith(expect.stringContaining("No translation provider is available"));
  });

  it("rejects an unknown model before translating anything, with suggestions", async () => {
    const { fetch } = fakeFetch(() => jsonResponse(modelList));
    const promise = createTranslationServices({
      config: config({ refiner: { model: "vendor/refiner-plus" } }),
      env: allKeys,
      logger: createLogger(),
      http: testHttp(fetch),
    });
    await expect(promise).rejects.toThrow(
      'OpenRouter has no model "vendor/refiner-plus". Similar models: vendor/refiner, vendor/refiner-pro, vendor/translator. Run "stryngz models --search <name>" to look up model IDs.',
    );
  });

  it("continues without model checks when the model list is unavailable", async () => {
    const { fetch } = fakeFetch(() => jsonResponse({ error: { message: "down" } }, 500));
    const logger = createLogger();
    const services = await createTranslationServices({ config: config(), env: allKeys, logger, http: testHttp(fetch) });
    expect(services.refiner).toBeDefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("Could not load the OpenRouter model list"));
  });

  it("passes the project description to DeepL as context", async () => {
    const { fetch, requests } = fakeFetch((request) =>
      request.url.endsWith("/v2/translate") ? jsonResponse({ translations: [{ text: "Speichern" }] }) : jsonResponse(modelList),
    );
    const services = await createTranslationServices({ config: config({ refiner: undefined }), env: { DEEPL_API_KEY: "d" }, logger: createLogger(), http: testHttp(fetch) });

    await services.chain!.translate([{ id: "Save", text: "Save" }], "en", "de");
    expect(requests.at(-1)?.body).toMatchObject({ context: "A budgeting app", target_lang: "DE" });
  });
});
