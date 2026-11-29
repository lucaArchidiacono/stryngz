import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Refiner } from "../../src/ai/refiner.js";
import { AiSession, UNKNOWN_CAPABILITIES } from "../../src/ai/session.js";
import { createProject } from "../../src/config/load.js";
import { parseConfig } from "../../src/config/parse.js";
import type { ChatRequest } from "../../src/openrouter/client.js";
import { TranslationChain } from "../../src/translation/chain.js";
import { runSync } from "../../src/sync/run.js";
import type { SyncReport, TranslationServices } from "../../src/sync/types.js";
import { createSilentLogger } from "../../src/utils/logger.js";
import { createTempProject, FakeTranslator, prefixWithLanguage, promptItems, testContext } from "../helpers.js";

const baseConfig = {
  sourceLanguage: "en",
  targetLanguages: ["de", "fr"],
  source: { path: "./locales/en/Localizable.strings", type: "strings" },
  outputs: [
    { type: "strings", path: "./locales/{lang}/Localizable.strings" },
    { type: "json", path: "./locales/{lang}/messages.json" },
  ],
  include: ["src/**/*.ts"],
  translations: [{ provider: "deepl" }],
};

const APP_CODE = [
  'title = _("Hello");',
  "save = _('Save %@');",
  "multi = _(`Line 1\\nLine 2`);",
  "dynamic = _(`Hi ${name}`);",
].join("\n");

describe("runSync", () => {
  let temp: Awaited<ReturnType<typeof createTempProject>>;
  let translator: FakeTranslator;
  let createServices: ReturnType<typeof vi.fn<() => Promise<TranslationServices>>>;

  const sync = (options: { dryRun?: boolean; languages?: string[] } = {}): Promise<SyncReport> =>
    runSync(
      createProject(parseConfig(baseConfig), temp.path("stryngz.config.json")),
      { dryRun: options.dryRun ?? false, languages: options.languages },
      { logger: createSilentLogger(), createTranslationServices: createServices },
    );

  beforeEach(async () => {
    temp = await createTempProject();
    await temp.write("src/app.ts", APP_CODE);
    translator = new FakeTranslator("DeepL", prefixWithLanguage);
    createServices = vi.fn(async () => ({ chain: new TranslationChain([translator]), aiUsage: () => [] }));
  });

  afterEach(async () => {
    await temp.remove();
  });

  it("creates the source file, translates and writes every output", async () => {
    const report = await sync();

    expect(await temp.read("locales/en/Localizable.strings")).toBe(
      ['"Hello" = "Hello";', String.raw`"Line 1\nLine 2" = "Line 1\nLine 2";`, '"Save %@" = "Save %@";', ""].join("\n"),
    );
    expect(JSON.parse(await temp.read("locales/en/messages.json"))).toEqual({
      Hello: "Hello",
      "Line 1\nLine 2": "Line 1\nLine 2",
      "Save %@": "Save %@",
    });
    expect(await temp.read("locales/de/Localizable.strings")).toBe(
      ['"Hello" = "[de] Hello";', String.raw`"Line 1\nLine 2" = "[de] Line 1\nLine 2";`, '"Save %@" = "[de] Save %@";', ""].join("\n"),
    );
    expect(JSON.parse(await temp.read("locales/fr/messages.json"))).toEqual({
      Hello: "[fr] Hello",
      "Line 1\nLine 2": "[fr] Line 1\nLine 2",
      "Save %@": "[fr] Save %@",
    });

    expect(report.keysInCode).toBe(3);
    expect(report.addedSourceKeys).toEqual(["Hello", "Line 1\nLine 2", "Save %@"]);
    expect(report.languages).toEqual([
      { language: "de", missing: 3, translated: 3, byProvider: { DeepL: 3 }, adjustedByAi: 0, failed: [], refinementSkipped: [] },
      { language: "fr", missing: 3, translated: 3, byProvider: { DeepL: 3 }, adjustedByAi: 0, failed: [], refinementSkipped: [] },
    ]);
    expect(report.files.map((file) => `${file.status} ${file.path}`)).toEqual([
      "created locales/en/Localizable.strings",
      "created locales/en/messages.json",
      "created locales/de/Localizable.strings",
      "created locales/de/messages.json",
      "created locales/fr/Localizable.strings",
      "created locales/fr/messages.json",
    ]);
    expect(report.warnings).toEqual(["src/app.ts:4: skipped template literal with ${…} is not a static key"]);
  });

  it("changes nothing and calls no API on a second run", async () => {
    await sync();
    createServices.mockClear();

    const report = await sync();

    expect(createServices).not.toHaveBeenCalled();
    expect(report.files.every((file) => file.status === "unchanged")).toBe(true);
    expect(report.languages.every((language) => language.missing === 0)).toBe(true);
  });

  it("writes nothing in a dry run", async () => {
    const report = await sync({ dryRun: true });

    expect(report.dryRun).toBe(true);
    expect(report.languages[0].translated).toBe(3);
    expect(report.files.every((file) => file.status === "created")).toBe(true);
    expect(await temp.exists("locales/en/Localizable.strings")).toBe(false);
    expect(await temp.exists("locales/de/messages.json")).toBe(false);
  });

  it("only translates what is missing and keeps existing translations, comments and stale keys", async () => {
    await temp.write(
      "locales/en/Localizable.strings",
      '/* App strings */\n\n/* Greeting */\n"Hello" = "Hello";\n\n"Line 1\\nLine 2" = "Line 1\\nLine 2";\n\n"Save %@" = "Save %@";\n',
    );
    await temp.write(
      "locales/de/Localizable.strings",
      '/* Begrüssung */\n"Hello" = "Grüezi";\n\n"Old" = "Alt";\n\n"Save %@" = "";\n',
    );

    const report = await sync({ languages: ["de"] });

    expect(translator.requests.flatMap((request) => request.items.map((item) => item.text))).toEqual(["Line 1\nLine 2", "Save %@"]);
    expect(await temp.read("locales/de/Localizable.strings")).toBe(
      [
        "/* Begrüssung */",
        '"Hello" = "Grüezi";',
        "",
        String.raw`"Line 1\nLine 2" = "[de] Line 1\nLine 2";`,
        "",
        '"Old" = "Alt";',
        "",
        '"Save %@" = "[de] Save %@";',
        "",
      ].join("\n"),
    );
    expect(JSON.parse(await temp.read("locales/de/messages.json"))).toEqual({
      Hello: "Grüezi",
      "Line 1\nLine 2": "[de] Line 1\nLine 2",
      Old: "Alt",
      "Save %@": "[de] Save %@",
    });
    expect(report.addedSourceKeys).toEqual([]);
    expect(report.files.find((file) => file.path === "locales/en/Localizable.strings")).toBeUndefined();
    expect(await temp.exists("locales/fr/messages.json")).toBe(false);
  });

  it("does not write translations that failed or broke a placeholder", async () => {
    translator = new FakeTranslator("DeepL", (request) =>
      request.items.map((item) => ({ Hello: undefined, "Save %@": "Speichern", "Line 1\nLine 2": "Zeile 1\nZeile 2" })[item.text]),
    );
    createServices.mockImplementation(async () => ({ chain: new TranslationChain([translator]), aiUsage: () => [] }));

    const report = await sync({ languages: ["de"] });

    expect(report.languages[0].failed).toEqual([
      { key: "Hello", reasons: ["DeepL: returned no translation"] },
      { key: "Save %@", reasons: ["DeepL: placeholder mismatch (missing %@)"] },
    ]);
    expect(JSON.parse(await temp.read("locales/de/messages.json"))).toEqual({ "Line 1\nLine 2": "Zeile 1\nZeile 2" });
  });

  it("stops before calling any API or writing anything when a file is malformed", async () => {
    await temp.write("locales/de/Localizable.strings", '"Hello" = "Hallo"\n"Save" = "Sichern";\n');

    await expect(sync()).rejects.toThrow(/Cannot read locales\/de\/Localizable\.strings: Expected ";".*line 2, column 1.*Nothing was written/);
    expect(createServices).not.toHaveBeenCalled();
    expect(await temp.exists("locales/en/Localizable.strings")).toBe(false);
  });

  it("marks every missing string as failed when no provider is available", async () => {
    createServices.mockImplementation(async () => ({ aiUsage: () => [] }));
    const report = await sync({ languages: ["de"] });
    expect(report.languages[0].failed.map((failure) => failure.reasons)).toEqual([
      ["no translation provider is available"],
      ["no translation provider is available"],
      ["no translation provider is available"],
    ]);
    expect(await temp.read("locales/en/Localizable.strings")).toContain('"Hello" = "Hello";');
    expect(await temp.exists("locales/de/messages.json")).toBe(false);
  });

  it("lets the AI refiner improve and repair machine translations", async () => {
    translator = new FakeTranslator("DeepL", (request) =>
      request.items.map((item) => ({ Hello: "Hallo", "Save %@": "% @ speichern", "Line 1\nLine 2": "Zeile 1\nZeile 2" })[item.text]),
    );
    const chat = vi.fn(async (request: ChatRequest) => {
      const items = promptItems<Array<{ id: string; source: string; draft: string }>>(request.messages[1].content);
      const fixes: Record<string, string> = { Hello: "Grüezi", "Save %@": "%@ sichern" };
      return {
        content: JSON.stringify({ translations: items.map((item) => ({ id: item.id, text: fixes[item.source] ?? item.draft })) }),
        usage: { promptTokens: 10, completionTokens: 5, cost: 0.002 },
      };
    });
    const session = new AiSession({ chat }, { model: "vendor/model" }, UNKNOWN_CAPABILITIES);
    const refiner = new Refiner(session, testContext(), { batchSize: 25, concurrency: 2 });
    createServices.mockImplementation(async () => ({
      chain: new TranslationChain([translator]),
      refiner,
      aiUsage: () => [session.usage],
    }));

    const report = await sync({ languages: ["de"] });

    expect(JSON.parse(await temp.read("locales/de/messages.json"))).toEqual({
      Hello: "Grüezi",
      "Line 1\nLine 2": "Zeile 1\nZeile 2",
      "Save %@": "%@ sichern",
    });
    expect(report.languages[0]).toMatchObject({ translated: 3, adjustedByAi: 2, failed: [] });
    expect(report.ai).toEqual([{ model: "vendor/model", requests: 1, promptTokens: 10, completionTokens: 5, costUsd: 0.002 }]);
    const sent = chat.mock.calls[0][0].messages[1].content;
    expect(sent).toContain('"draft":"% @ speichern","problem":"placeholder mismatch (missing %@)"');
    expect(sent).toContain('Code where the strings are used. A line marked "[n]>" contains the string of item n:');
    expect(sent).toContain(
      [
        "src/app.ts",
        "```ts",
        '[1]> 1 | title = _("Hello");',
        "[3]> 2 | save = _('Save %@');",
        "[2]> 3 | multi = _(`Line 1\\nLine 2`);",
        "     4 | dynamic = _(`Hi ${name}`);",
        "```",
      ].join("\n"),
    );
  });
});

describe("runSync with several catalogs", () => {
  let temp: Awaited<ReturnType<typeof createTempProject>>;
  let createServices: ReturnType<typeof vi.fn<() => Promise<TranslationServices>>>;

  const config = {
    sourceLanguage: "en",
    targetLanguages: ["de"],
    catalogs: [
      {
        source: { path: "./app/en.json", type: "json" },
        outputs: [{ type: "json", path: "./app/{lang}.json" }],
        include: ["src/**/*.ts"],
      },
      {
        source: { path: "./intents/en.lproj/Localizable.strings", type: "strings" },
        outputs: [{ type: "strings", path: "./intents/{lang}.lproj/Localizable.strings" }],
        include: ["ios/**/*.swift"],
        extractPattern: String.raw`Summary\(\s*"((?:[^"\\\n]|\\.)*)"`,
        keyReplacements: [{ pattern: String.raw`\\\(\\\.\$(\w+)\)`, replacement: "${$1}" }],
      },
    ],
    translations: [{ provider: "deepl" }],
  };

  const sync = (): Promise<SyncReport> =>
    runSync(
      createProject(parseConfig(config), temp.path("stryngz.config.json")),
      { dryRun: false },
      { logger: createSilentLogger(), createTranslationServices: createServices },
    );

  beforeEach(async () => {
    temp = await createTempProject();
    await temp.write("src/app.ts", '_("Hello");');
    await temp.write("ios/OpenIntent.swift", String.raw`Summary("Open \(\.$target)")`);
    createServices = vi.fn(async () => ({ chain: new TranslationChain([new FakeTranslator("DeepL", prefixWithLanguage)]), aiUsage: () => [] }));
  });

  afterEach(async () => {
    await temp.remove();
  });

  it("writes each catalog's keys to its own files and creates the services once", async () => {
    const report = await sync();

    expect(JSON.parse(await temp.read("app/de.json"))).toEqual({ Hello: "[de] Hello" });
    expect(await temp.read("intents/en.lproj/Localizable.strings")).toBe('"Open ${target}" = "Open ${target}";\n');
    expect(await temp.read("intents/de.lproj/Localizable.strings")).toBe('"Open ${target}" = "[de] Open ${target}";\n');
    expect(createServices).toHaveBeenCalledOnce();
    expect(report.keysInCode).toBe(2);
    expect(report.languages).toEqual([
      { language: "de", missing: 2, translated: 2, byProvider: { DeepL: 2 }, adjustedByAi: 0, failed: [], refinementSkipped: [] },
    ]);
  });

  it("stops before calling any API or writing anything when a later catalog's file is malformed", async () => {
    await temp.write("intents/de.lproj/Localizable.strings", '"Open ${target}" = "Öffnen"\n');

    await expect(sync()).rejects.toThrow(/Cannot read intents\/de\.lproj\/Localizable\.strings/);
    expect(createServices).not.toHaveBeenCalled();
    expect(await temp.exists("app/en.json")).toBe(false);
  });
});
