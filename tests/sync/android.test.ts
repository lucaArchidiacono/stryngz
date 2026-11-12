import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProject } from "../../src/config/load.js";
import { parseConfig } from "../../src/config/parse.js";
import { runSync } from "../../src/sync/run.js";
import type { TranslationServices } from "../../src/sync/types.js";
import { TranslationChain } from "../../src/translation/chain.js";
import { createSilentLogger } from "../../src/utils/logger.js";
import { createTempProject, FakeTranslator, prefixWithLanguage } from "../helpers.js";

const SOURCE_XML = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools">
    <!-- Home screen title -->
    <string name="welcome">Welcome, %1$s!</string>
    <string name="app_name" translatable="false">Stryngz</string>
    <string name="styled">Don\\'t miss <b>%1$s</b></string>
    <plurals name="songs">
        <item quantity="one">%d song</item>
        <item quantity="other">%d songs</item>
    </plurals>
</resources>
`;

const config = {
  sourceLanguage: "en",
  targetLanguages: ["de", "pt-BR"],
  source: { path: "app/src/main/res/values/strings.xml", type: "xml" },
  outputs: [
    {
      type: "xml",
      path: "app/src/main/res/values-{lang:android}/strings.xml",
      sourceLanguagePath: "app/src/main/res/values/strings.xml",
    },
    { type: "json", path: "web/{lang}.json" },
  ],
  include: ["app/src/main/**/*.{kt,xml}"],
  exclude: ["**/res/values*/**"],
  extractPattern: String.raw`R\.string\.([A-Za-z0-9_]+)|@string/([A-Za-z0-9_]+)`,
  translations: [{ provider: "deepl" }],
};

describe("syncing an Android project", () => {
  let temp: Awaited<ReturnType<typeof createTempProject>>;
  let createServices: ReturnType<typeof vi.fn<() => Promise<TranslationServices>>>;
  let translator: FakeTranslator;

  const sync = (overrides: Record<string, unknown> = {}) =>
    runSync(
      createProject(parseConfig({ ...config, ...overrides }), temp.path("stryngz.config.json")),
      { dryRun: false },
      { logger: createSilentLogger(), createTranslationServices: createServices },
    );

  beforeEach(async () => {
    temp = await createTempProject();
    await temp.write("app/src/main/res/values/strings.xml", SOURCE_XML);
    await temp.write(
      "app/src/main/java/MainActivity.kt",
      "title = getString(R.string.welcome, name)\nbanner = getText(R.string.styled)\nlabel = getString(R.string.app_name)\n",
    );
    await temp.write("app/src/main/res/layout/main.xml", '<Button android:text="@string/save_button" />\n');
    translator = new FakeTranslator("DeepL", prefixWithLanguage);
    createServices = vi.fn(async () => ({ chain: new TranslationChain([translator]), aiUsage: () => [] }));
  });

  afterEach(async () => {
    await temp.remove();
  });

  it("writes values-* resources, skips values-en and keeps the source's layout", async () => {
    const report = await sync();

    // New key appended to the hand-organized source; the plurals stay where they were.
    expect(await temp.read("app/src/main/res/values/strings.xml")).toBe(
      [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<resources xmlns:tools="http://schemas.android.com/tools">',
        "    <!-- Home screen title -->",
        '    <string name="welcome">Welcome, %1$s!</string>',
        '    <string name="app_name" translatable="false">Stryngz</string>',
        String.raw`    <string name="styled">Don\'t miss <b>%1$s</b></string>`,
        '    <plurals name="songs">',
        '        <item quantity="one">%d song</item>',
        '        <item quantity="other">%d songs</item>',
        "    </plurals>",
        '    <string name="save_button">save_button</string>',
        "</resources>",
        "",
      ].join("\n"),
    );

    expect(await temp.read("app/src/main/res/values-pt-rBR/strings.xml")).toBe(
      [
        '<?xml version="1.0" encoding="utf-8"?>',
        "<resources>",
        '    <string name="save_button">[pt-BR] save_button</string>',
        String.raw`    <string name="styled">[pt-BR] Don\'t miss <b>%1$s</b></string>`,
        "    <!-- Home screen title -->",
        '    <string name="welcome">[pt-BR] Welcome, %1$s!</string>',
        "</resources>",
        "",
      ].join("\n"),
    );

    expect(JSON.parse(await temp.read("web/en.json"))).toEqual({
      app_name: "Stryngz",
      save_button: "save_button",
      styled: "Don't miss <b>%1$s</b>",
      welcome: "Welcome, %1$s!",
    });
    expect(Object.keys(JSON.parse(await temp.read("web/de.json")))).toEqual(["save_button", "styled", "welcome"]);
    expect(await temp.exists("app/src/main/res/values-en/strings.xml")).toBe(false);

    expect(report.languages.map((language) => [language.language, language.translated])).toEqual([
      ["de", 3],
      ["pt-BR", 3],
    ]);
    expect(translator.requests[0].items.map((item) => item.text)).toEqual(["Welcome, %1$s!", "Don't miss <b>%1$s</b>", "save_button"]);
  });

  it("sends the Kotlin and layout code around each string to the translators", async () => {
    await sync();
    const items = translator.requests[0].items;
    expect(items.find((item) => item.key === "welcome")?.code).toEqual([
      {
        file: "app/src/main/java/MainActivity.kt",
        startLine: 1,
        code: ["title = getString(R.string.welcome, name)", "banner = getText(R.string.styled)", "label = getString(R.string.app_name)"],
        lines: [1],
      },
    ]);
    expect(items.find((item) => item.key === "save_button")?.code).toEqual([
      { file: "app/src/main/res/layout/main.xml", startLine: 1, code: ['<Button android:text="@string/save_button" />'], lines: [1] },
    ]);
  });

  it("is stable on the next run", async () => {
    await sync();
    createServices.mockClear();
    const report = await sync();
    expect(createServices).not.toHaveBeenCalled();
    expect(report.files.every((file) => file.status === "unchanged")).toBe(true);
  });

  it("refuses keys that cannot be Android resource names before translating", async () => {
    await temp.write("app/src/main/java/Other.kt", 'val x = _("Hello World")\n');
    const pattern = String.raw`R\.string\.([A-Za-z0-9_]+)|(?<![\w$])_\("([^"]*)"\)`;

    await expect(sync({ extractPattern: pattern })).rejects.toThrow(
      /Android string resources need keys that are valid resource names .* These keys are not: "Hello World"/,
    );
    expect(createServices).not.toHaveBeenCalled();
  });
});
