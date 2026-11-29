import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "../../src/config/parse.js";
import { DEFAULT_EXCLUDE } from "../../src/config/schema.js";
import { createConfigTemplate } from "../../src/config/template.js";
import { DEFAULT_EXTRACT_PATTERN } from "../../src/extraction/pattern.js";

const minimal = () => ({
  sourceLanguage: "en",
  targetLanguages: ["de"],
  source: { path: "./en.strings", type: "strings" },
  outputs: [{ type: "strings", path: "./{lang}.strings" }],
  include: ["src/**/*.ts"],
  translations: [{ provider: "deepl" }],
});

function problemsOf(raw: unknown): string[] {
  try {
    parseConfig(raw);
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  throw new Error("Expected the config to be rejected");
}

describe("parseConfig", () => {
  it("applies defaults", () => {
    const config = parseConfig(minimal());
    expect(config.catalogs).toEqual([
      {
        source: { path: "./en.strings", type: "strings" },
        outputs: [{ type: "strings", path: "./{lang}.strings" }],
        include: ["src/**/*.ts"],
        exclude: DEFAULT_EXCLUDE,
        extractPattern: DEFAULT_EXTRACT_PATTERN,
        keyReplacements: [],
      },
    ]);
    expect(config.translations).toEqual([{ provider: "deepl", formality: "default" }]);
    expect(config.context).toEqual({ glossary: [], doNotTranslate: [], languageNotes: {}, codeSnippets: { linesAround: 5, maxPerString: 2 } });
  });

  it("accepts a complete config", () => {
    const config = parseConfig({
      ...minimal(),
      targetLanguages: ["de-CH", "fr", "pt_BR"],
      source: { path: "./res/values/strings.xml", type: "xml" },
      outputs: [{ type: "xml", path: "./res/values-{lang:android}/strings.xml", sourceLanguagePath: "./res/values/strings.xml" }],
      translations: [{ provider: "deepl", formality: "prefer_less" }, { provider: "google-translate" }, { provider: "openrouter", model: "google/gemini-3.8-flash", batchSize: 10 }],
      refiner: { model: "anthropic/claude-haiku-5.5", concurrency: 4, reasoning: "low", temperature: 0.2 },
      context: {
        description: "A budgeting app",
        glossary: [{ term: "Budget", note: "the monthly spending limit", translations: { de: "Budget" } }],
        doNotTranslate: ["Stryngz"],
        languageNotes: { "de-CH": "Use ss instead of ß" },
        codeSnippets: { linesAround: 0 },
      },
    });

    expect(config.translations[2]).toEqual({ provider: "openrouter", model: "google/gemini-3.8-flash", batchSize: 10 });
    expect(config.refiner).toEqual({ model: "anthropic/claude-haiku-5.5", batchSize: 25, concurrency: 4, reasoning: "low", temperature: 0.2 });
    expect(config.context.codeSnippets).toEqual({ linesAround: 0, maxPerString: 2 });
  });

  it("accepts the init templates and the example config", async () => {
    expect(() => parseConfig(JSON.parse(createConfigTemplate()))).not.toThrow();
    expect(() => parseConfig(JSON.parse(createConfigTemplate("android")))).not.toThrow();
    const example = await readFile(new URL("../../stryngz.config.example.json", import.meta.url), "utf-8");
    expect(() => parseConfig(JSON.parse(example))).not.toThrow();
  });

  it("reports every problem with its path", () => {
    const problems = problemsOf({
      targetLanguages: [],
      source: { path: "x" },
      outputs: [{ type: "yaml", path: "out/{language}.json" }],
      include: [],
      translations: [{ provider: "bing" }, { provider: "openrouter" }],
      sourceLang: "en",
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        "sourceLanguage: is required",
        "targetLanguages: must list at least one language",
        "source.type: is required",
        'outputs[0].type: must be one of "strings", "json", "xml"',
        'outputs[0].path: must contain a "{lang}" or "{lang:android}" placeholder',
        "outputs[0].path: unknown placeholder {language}; use {lang} or {lang:android}",
        "include: must contain at least one glob pattern",
        'translations[0].provider: must be one of "deepl", "google-translate", "openrouter"',
        "translations[1].model: is required",
        'unknown option "sourceLang"',
      ]),
    );
  });

  it("rejects invalid, duplicate and source languages as targets", () => {
    expect(problemsOf({ ...minimal(), targetLanguages: ["de", "EN", "de_DE", "de-de", "german"] })).toEqual([
      'targetLanguages[4]: must be a language code such as "de", "pt-BR" or "zh-Hans"',
      'targetLanguages[1]: "EN" is the source language',
      'targetLanguages[3]: "de-de" is listed twice',
    ]);
  });

  it("accepts several catalogs that share the languages, providers and context", () => {
    const { source, outputs, include, ...shared } = minimal();
    const config = parseConfig({
      ...shared,
      catalogs: [
        { source, outputs, include },
        {
          source: { path: "./intents/en.strings", type: "strings" },
          outputs: [{ type: "strings", path: "./intents/{lang}.strings" }],
          include: ["App/**/*.swift"],
          extractPattern: String.raw`Summary\(\s*"([^"]*)"`,
          keyReplacements: [{ pattern: String.raw`\\\(\\\.\$(\w+)\)`, replacement: "${$1}" }],
        },
      ],
    });

    expect(config.catalogs.map((catalog) => catalog.source.path)).toEqual(["./en.strings", "./intents/en.strings"]);
    expect(config.catalogs[0]).toMatchObject({ exclude: DEFAULT_EXCLUDE, extractPattern: DEFAULT_EXTRACT_PATTERN, keyReplacements: [] });
    expect(config).not.toHaveProperty("source");
  });

  it("reports catalog problems with their path, and catalog options left at the top level", () => {
    const { source, outputs, include, ...shared } = minimal();
    expect(
      problemsOf({
        ...shared,
        include,
        catalogs: [
          { source, outputs, include },
          { source, outputs, include: [], keyReplacements: [{ pattern: "(", replacement: "" }] },
        ],
      }),
    ).toEqual([
      "catalogs[1].include: must contain at least one glob pattern",
      "catalogs[1].keyReplacements[0].pattern: is not a valid regular expression",
      'include: set it in each entry of "catalogs"',
    ]);
    expect(problemsOf({ ...shared, catalogs: [{ source, outputs, include }, { source, outputs, include }] })).toEqual([
      "catalogs[1].source.path: is the source of more than one catalog",
      "catalogs[1].outputs[0].path: is used by more than one output",
    ]);
  });

  it("validates the extract pattern", () => {
    expect(problemsOf({ ...minimal(), extractPattern: "tr(" })[0]).toMatch(/^extractPattern: is not a valid regular expression/);
    expect(problemsOf({ ...minimal(), extractPattern: String.raw`tr\("[^"]*"\)` })[0]).toMatch(/^extractPattern: must contain a capture group/);
  });
});

describe("migration hints for 1.x configs", () => {
  it("explains how to move AI providers to OpenRouter", () => {
    expect(problemsOf({ ...minimal(), translations: [{ provider: "deepl", apiKey: "k" }, { provider: "openai", model: "gpt-4o-mini" }] })).toEqual([
      'translations[0].apiKey: API keys are read from environment variables only; set DEEPL_API_KEY and remove "apiKey"',
      'translations[1].provider: "openai" is no longer supported; AI models now run through OpenRouter. Use { "provider": "openrouter", "model": "openai/gpt-4o-mini" }',
    ]);
  });

  it("explains the refiner and glossary changes", () => {
    const refiner = { provider: "google-ai", model: "gemini-2.5-flash", systemPrompt: "Be nice", apiKey: "secret" };
    expect(problemsOf({ ...minimal(), refiner, glossary: [{ term: "Züri", translations: { en: "Zurich" } }] })).toEqual([
      'refiner.provider: "google-ai" is no longer supported; the refiner always runs on OpenRouter. Remove "provider" and set "model": "google/gemini-2.5-flash"',
      'refiner.apiKey: API keys are read from environment variables only; set OPENROUTER_API_KEY and remove "apiKey"',
      'refiner.systemPrompt: use "context.instructions" instead (it is added to the built-in prompt)',
      'glossary: move it to "context.glossary"; the entries keep their format',
    ]);
  });
});
