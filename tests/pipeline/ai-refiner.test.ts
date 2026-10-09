import { describe, it, expect, vi, beforeEach } from "vitest";
import { AIRefinerStep } from "../../src/pipeline/steps/ai-refiner.js";
import { createPipelineContext } from "../../src/pipeline/types.js";
import type { TranslationResult } from "../../src/pipeline/types.js";
import type { ResolvedStryngzConfig } from "../../src/config/types.js";

const translate = vi.fn();

vi.mock("../../src/services/ai.js", () => ({
  AIService: class {
    isConfigured() {
      return true;
    }
    translate = translate;
  },
}));

function createConfig(concurrency: number): ResolvedStryngzConfig {
  return {
    sourceLanguage: "de",
    targetLanguages: ["en", "fr"],
    source: { path: "de.json", type: "json" },
    outputs: [{ type: "json", path: "{lang}.json" }],
    include: [],
    exclude: [],
    extractPattern: /tr\("(.+?)"\)/g,
    translations: [{ provider: "deepl", apiKey: "key", formality: "default" }],
    refiner: {
      provider: "google-ai",
      model: "model",
      apiKey: "key",
      systemPrompt: "",
      concurrency,
    },
    glossary: [],
  };
}

function createContext(concurrency: number, keysPerLanguage: number) {
  const context = createPipelineContext(createConfig(concurrency), ".", true);

  for (const language of ["en", "fr"]) {
    const results = new Map<string, TranslationResult>();
    for (let i = 0; i < keysPerLanguage; i++) {
      const key = `Schlüssel ${i}`;
      results.set(key, {
        key,
        sourceValue: key,
        targetLanguage: language,
        translatorResult: `${language} draft ${i}`,
        finalValue: `${language} draft ${i}`,
        status: "translator_only",
      });
    }
    context.translations.set(language, {
      language,
      existing: new Map(),
      missing: new Map(),
      results,
    });
  }

  return context;
}

describe("AIRefinerStep", () => {
  beforeEach(() => {
    translate.mockReset();
  });

  it("should refine every language without exceeding the concurrency", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    translate.mockImplementation(async (source: string, _from: string, to: string) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return { success: true, translation: `${to}: ${source}` };
    });

    const context = createContext(3, 5);
    await new AIRefinerStep().execute(context);

    expect(translate).toHaveBeenCalledTimes(10);
    expect(maxInFlight).toBe(3);
    expect(context.translationsSucceeded).toBe(10);
    expect(context.translations.get("fr")!.results.get("Schlüssel 4")).toMatchObject({
      finalValue: "fr: Schlüssel 4",
      status: "success",
    });
  });

  it("should keep the translator result when the AI fails", async () => {
    translate.mockResolvedValue({ success: false, error: "quota" });

    const context = createContext(4, 2);
    await new AIRefinerStep().execute(context);

    expect(context.translationsSucceeded).toBe(4);
    expect(context.translationsFailed).toBe(0);
    expect(context.translations.get("en")!.results.get("Schlüssel 1")).toMatchObject({
      finalValue: "en draft 1",
      status: "translator_only",
    });
  });

  it("should mark the entry failed when neither the AI nor the translator produced text", async () => {
    translate.mockResolvedValue({ success: false, error: "quota" });

    const context = createContext(2, 1);
    for (const { results } of context.translations.values()) {
      for (const result of results.values()) {
        result.translatorResult = undefined;
      }
    }
    await new AIRefinerStep().execute(context);

    expect(context.translationsFailed).toBe(2);
    expect(context.errors).toHaveLength(2);
    expect(context.errors[0]).toMatchObject({ step: "ai-refine", message: "quota" });
  });
});
