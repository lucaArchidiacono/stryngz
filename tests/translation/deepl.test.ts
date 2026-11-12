import { describe, expect, it } from "vitest";
import { DeepLTranslator } from "../../src/translation/deepl.js";
import { TranslatorError } from "../../src/translation/types.js";
import { fakeFetch, jsonResponse, testHttp } from "../helpers.js";

const request = (texts: string[], targetLanguage = "de") => ({ items: texts.map((text) => ({ text })), sourceLanguage: "en-US", targetLanguage });

const echo = (body: unknown) => jsonResponse({ translations: (body as { text: string[] }).text.map((text) => ({ text: `DE:${text}` })) });

describe("DeepLTranslator", () => {
  it("sends a batch with formality and project context", async () => {
    const { fetch, requests } = fakeFetch((r) => echo(r.body));
    const translator = new DeepLTranslator({ apiKey: "key", formality: "prefer_less", context: "A budgeting app", ...testHttp(fetch) });

    expect(await translator.translate(request(["Save", "Cancel"]))).toEqual(["DE:Save", "DE:Cancel"]);
    expect(requests[0]).toMatchObject({
      url: "https://api.deepl.com/v2/translate",
      headers: { authorization: "DeepL-Auth-Key key" },
      body: { text: ["Save", "Cancel"], source_lang: "EN", target_lang: "DE", formality: "prefer_less", context: "A budgeting app" },
    });
  });

  it("uses the free API host for free keys", async () => {
    const { fetch, requests } = fakeFetch((r) => echo(r.body));
    await new DeepLTranslator({ apiKey: "abc:fx", ...testHttp(fetch) }).translate(request(["Hi"]));
    expect(requests[0].url).toBe("https://api-free.deepl.com/v2/translate");
  });

  it("translates strings with markup in HTML mode", async () => {
    const { fetch, requests } = fakeFetch((r) => {
      const body = r.body as { text: string[]; tag_handling?: string };
      return jsonResponse({ translations: body.text.map((text) => ({ text: body.tag_handling ? text.replace("save", "sichern") : `DE:${text}` })) });
    });
    const result = await new DeepLTranslator({ apiKey: "key", ...testHttp(fetch) }).translate({
      items: [{ text: "Plain" }, { text: "Don't <b>save</b>", markup: true }],
      sourceLanguage: "en",
      targetLanguage: "de",
    });

    expect(result).toEqual(["DE:Plain", "Don't <b>sichern</b>"]);
    expect(requests.map((r) => (r.body as { tag_handling?: string }).tag_handling)).toEqual([undefined, "html"]);
  });

  it("falls back from a regional variant to the base language", async () => {
    const { fetch, requests } = fakeFetch((r) =>
      (r.body as { target_lang: string }).target_lang === "DE-CH" ? jsonResponse({ message: "Value for 'target_lang' not supported." }, 400) : echo(r.body),
    );
    const translator = new DeepLTranslator({ apiKey: "key", ...testHttp(fetch) });

    expect(await translator.translate(request(["Save"], "de-CH"))).toEqual(["DE:Save"]);
    await translator.translate(request(["Cancel"], "de-CH"));
    expect(requests.map((r) => (r.body as { target_lang: string }).target_lang)).toEqual(["DE-CH", "DE", "DE"]);
  });

  it.each([
    [403, "Wrong key", "provider"],
    [456, "Quota exceeded", "provider"],
    [400, "Value for 'target_lang' not supported.", "language"],
    [400, "Parameter 'text' not specified.", "batch"],
    [500, "Internal error", "batch"],
  ] as const)("maps HTTP %i %j to a %s failure", async (status, message, scope) => {
    const { fetch } = fakeFetch(() => jsonResponse({ message }, status));
    const failure = await new DeepLTranslator({ apiKey: "key", ...testHttp(fetch) }).translate(request(["Save"])).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TranslatorError);
    expect(failure).toMatchObject({ scope });
  });
});
