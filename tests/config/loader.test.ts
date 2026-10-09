import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { loadConfig } from "../../src/config/loader.js";
import { logger } from "../../src/utils/logger.js";

const baseConfig = {
  sourceLanguage: "de",
  targetLanguages: ["en", "fr"],
  source: { path: "./de.json", type: "json" },
  outputs: [{ type: "json", path: "./{lang}.json" }],
  include: ["./src/**/*.ts"],
  translations: [{ provider: "deepl" }],
};

describe("loadConfig glossary", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "stryngz-config-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function load(glossary?: unknown) {
    const path = join(dir, "stryngz.config.json");
    writeFileSync(path, JSON.stringify({ ...baseConfig, glossary }));
    return loadConfig(path);
  }

  it("should default to an empty glossary", async () => {
    const { config } = await load();

    expect(config.glossary).toEqual([]);
  });

  it("should keep valid glossary entries", async () => {
    const glossary = [
      { term: "Velo", translations: { en: "bike", fr: "vélo" } },
      { term: "Startseite", note: "the Home tab", translations: { en: "Home" } },
    ];

    const { config } = await load(glossary);

    expect(config.glossary).toEqual(glossary);
  });

  it("should reject an entry without a term", async () => {
    await expect(load([{ term: " ", translations: { en: "bike" } }])).rejects.toThrow(
      "glossary[0] must have a 'term'",
    );
  });

  it("should reject translations that are not strings", async () => {
    await expect(load([{ term: "Velo", translations: { en: ["bike"] } }])).rejects.toThrow(
      "glossary[0].translations must map language codes to strings",
    );
  });

  it("should warn about a translation into a language that is not a target", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

    await load([{ term: "Velo", translations: { en: "bike", it: "bicicletta" } }]);

    expect(warn).toHaveBeenCalledWith(
      "glossary[0] ('Velo') translates into 'it', which is not a target language",
    );
  });
});
