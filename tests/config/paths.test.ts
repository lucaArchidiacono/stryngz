import { describe, expect, it } from "vitest";
import { androidQualifier, formatOutputPath, outputPathTemplate } from "../../src/config/paths.js";

describe("androidQualifier", () => {
  it.each([
    ["de", "de"],
    ["pt_BR", "pt-rBR"],
    ["he", "iw"],
    ["zh-Hans", "b+zh+Hans"],
    ["zh-hant-TW", "b+zh+Hant+TW"],
    ["es-419", "b+es+419"],
  ])("maps %s to %s", (code, qualifier) => {
    expect(androidQualifier(code)).toBe(qualifier);
  });
});

describe("output paths", () => {
  it("replaces both placeholders", () => {
    expect(formatOutputPath("res/values-{lang:android}/strings.xml", "pt-BR")).toBe("res/values-pt-rBR/strings.xml");
    expect(formatOutputPath("locales/{lang}.json", "pt-BR")).toBe("locales/pt-BR.json");
  });

  it("uses sourceLanguagePath for the source language only", () => {
    const output = { path: "res/values-{lang:android}/strings.xml", sourceLanguagePath: "res/values/strings.xml" };
    expect(outputPathTemplate(output, "EN", "en")).toBe("res/values/strings.xml");
    expect(outputPathTemplate(output, "de", "en")).toBe("res/values-de/strings.xml");
  });
});
