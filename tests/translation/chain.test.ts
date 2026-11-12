import { describe, expect, it, vi } from "vitest";
import { TranslationChain, type ChainItem } from "../../src/translation/chain.js";
import { TranslatorError, type TranslationRequest } from "../../src/translation/types.js";
import { FakeTranslator, prefixWithLanguage } from "../helpers.js";

const items = (...texts: string[]): ChainItem[] => texts.map((text) => ({ id: text, text, key: text }));

describe("TranslationChain", () => {
  it("uses the first provider when it succeeds", async () => {
    const deepl = new FakeTranslator("DeepL", prefixWithLanguage);
    const google = new FakeTranslator("Google", prefixWithLanguage);
    const results = await new TranslationChain([deepl, google]).translate(items("Save", "Cancel"), "en", "de");

    expect(Object.fromEntries(results)).toEqual({
      Save: { status: "translated", text: "[de] Save", provider: "DeepL" },
      Cancel: { status: "translated", text: "[de] Cancel", provider: "DeepL" },
    });
    expect(google.requests).toHaveLength(0);
  });

  it("falls back per string when a provider returns nothing for it", async () => {
    const deepl = new FakeTranslator("DeepL", (request) => request.items.map((item) => (item.text === "Cancel" ? undefined : "x")));
    const google = new FakeTranslator("Google", prefixWithLanguage);
    const results = await new TranslationChain([deepl, google]).translate(items("Save", "Cancel"), "en", "de");

    expect(results.get("Save")).toMatchObject({ provider: "DeepL" });
    expect(results.get("Cancel")).toMatchObject({ provider: "Google", text: "[de] Cancel" });
    expect(google.requests[0].items.map((item) => item.text)).toEqual(["Cancel"]);
  });

  it("keeps using a provider after a failed batch", async () => {
    let call = 0;
    const deepl = new FakeTranslator("DeepL", (request) => {
      if (call++ === 0) throw new TranslatorError("timeout", "batch");
      return prefixWithLanguage(request);
    }, 1);
    const google = new FakeTranslator("Google", prefixWithLanguage);
    const results = await new TranslationChain([deepl, google]).translate(items("A", "B"), "en", "de");

    expect(results.get("A")).toMatchObject({ provider: "Google" });
    expect(results.get("B")).toMatchObject({ provider: "DeepL" });
  });

  it("stops using a provider for the whole run after a provider failure", async () => {
    const onProviderDisabled = vi.fn();
    const deepl = new FakeTranslator("DeepL", () => {
      throw new TranslatorError("quota exceeded", "provider");
    }, 1);
    const google = new FakeTranslator("Google", prefixWithLanguage);
    const chain = new TranslationChain([deepl, google], { onProviderDisabled });

    await chain.translate(items("A", "B"), "en", "de");
    const french = await chain.translate(items("C"), "en", "fr");

    expect(deepl.requests).toHaveLength(1);
    expect(french.get("C")).toMatchObject({ provider: "Google" });
    expect(onProviderDisabled).toHaveBeenCalledOnce();
  });

  it("stops using a provider only for a language it rejected", async () => {
    const deepl = new FakeTranslator("DeepL", (request: TranslationRequest) => {
      if (request.targetLanguage === "xx") throw new TranslatorError("unsupported", "language");
      return prefixWithLanguage(request);
    }, 1);
    const google = new FakeTranslator("Google", prefixWithLanguage);
    const chain = new TranslationChain([deepl, google]);

    await chain.translate(items("A", "B"), "en", "xx");
    const german = await chain.translate(items("C"), "en", "de");

    expect(german.get("C")).toMatchObject({ provider: "DeepL" });
    expect(deepl.requests.map((request) => request.targetLanguage)).toEqual(["xx", "de"]);
  });

  it("rejects translations that break placeholders and tries the next provider", async () => {
    const deepl = new FakeTranslator("DeepL", () => ["Hallo % @"]);
    const google = new FakeTranslator("Google", () => ["Hallo %@"]);
    const results = await new TranslationChain([deepl, google]).translate(items("Hello %@"), "en", "de");
    expect(results.get("Hello %@")).toEqual({ status: "translated", text: "Hallo %@", provider: "Google" });
  });

  it("keeps the first broken draft for AI repair when no provider gets the placeholders right", async () => {
    const deepl = new FakeTranslator("DeepL", () => ["Hallo {Name}"]);
    const google = new FakeTranslator("Google", () => ["Hallo Name"]);
    const result = await new TranslationChain([deepl, google]).translate(items("Hello {name}"), "en", "de");

    expect(result.get("Hello {name}")).toEqual({
      status: "needs-fix",
      text: "Hallo {Name}",
      provider: "DeepL",
      problem: "placeholder mismatch (missing {name}; unexpected {Name})",
      reasons: ["DeepL: placeholder mismatch (missing {name}; unexpected {Name})", "Google: placeholder mismatch (missing {name})"],
    });
  });

  it("reports why a string could not be translated", async () => {
    const deepl = new FakeTranslator("DeepL", () => {
      throw new TranslatorError("HTTP 500", "batch");
    });
    const google = new FakeTranslator("Google", () => [""]);
    const results = await new TranslationChain([deepl, google]).translate(items("Save"), "en", "de");
    expect(results.get("Save")).toEqual({ status: "failed", reasons: ["DeepL: HTTP 500", "Google: returned no translation"] });
  });

  it("splits requests according to the provider's batch limits", async () => {
    const deepl = new FakeTranslator("DeepL", prefixWithLanguage, 2);
    await new TranslationChain([deepl]).translate(items("a", "b", "c", "d", "e"), "en", "de");
    expect(deepl.requests.map((request) => request.items.length)).toEqual([2, 2, 1]);
  });
});
