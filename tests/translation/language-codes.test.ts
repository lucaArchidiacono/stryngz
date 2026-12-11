import { describe, expect, it } from "vitest";
import { deepLTargetCandidates, googleLanguageCandidates, languageName, toDeepLSourceLanguage } from "../../src/translation/language-codes.js";
import { LanguageResolver } from "../../src/translation/language-resolver.js";
import { TranslatorError } from "../../src/translation/types.js";

describe("DeepL language codes", () => {
  it.each([
    ["de", ["DE"]],
    ["de_ch", ["DE-CH", "DE"]],
    ["en", ["EN-US"]],
    ["en-AU", ["EN-GB"]],
    ["pt", ["PT-PT"]],
    ["pt-BR", ["PT-BR"]],
    ["zh-TW", ["ZH-HANT"]],
    ["es-MX", ["ES-419", "ES"]],
    ["no", ["NB"]],
    ["sh", ["BS", "HR"]],
  ])("maps target %s to %j", (code, expected) => {
    expect(deepLTargetCandidates(code)).toEqual(expected);
  });

  it("uses base languages as source", () => {
    expect(["en-US", "pt_BR", "zh-Hans"].map(toDeepLSourceLanguage)).toEqual(["EN", "PT", "ZH"]);
  });
});

describe("Google Translate language codes", () => {
  it.each([
    ["de-CH", ["de"]],
    ["zh-Hans", ["zh-CN"]],
    ["zh-Hant", ["zh-TW"]],
    ["pt-PT", ["pt-PT", "pt"]],
    ["nb", ["no"]],
    ["sh", ["bs", "hr"]],
  ])("maps %s to %j", (code, expected) => {
    expect(googleLanguageCandidates(code)).toEqual(expected);
  });
});

describe("languageName", () => {
  it("names sh Serbo-Croatian, not Serbian", () => {
    expect(languageName("sh")).toBe("Serbo-Croatian");
  });
});

describe("LanguageResolver", () => {
  it("falls back to the next candidate when a language is rejected, and remembers the result", async () => {
    const resolver = new LanguageResolver(() => ["DE-CH", "DE"]);
    const attempts: string[] = [];
    const attempt = async (code: string) => {
      attempts.push(code);
      if (code === "DE-CH") throw new TranslatorError("unsupported", "language");
      return code;
    };

    expect(await resolver.run("de-CH", attempt)).toBe("DE");
    expect(await resolver.run("de-CH", attempt)).toBe("DE");
    expect(attempts).toEqual(["DE-CH", "DE", "DE"]);
  });

  it("does not fall back on other errors", async () => {
    const resolver = new LanguageResolver(() => ["DE-CH", "DE"]);
    await expect(resolver.run("de-CH", async () => Promise.reject(new TranslatorError("quota", "provider")))).rejects.toThrow("quota");
  });
});
