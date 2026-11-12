import { describe, expect, it } from "vitest";
import { GOOGLE_TRANSLATE_URL, GoogleTranslator } from "../../src/translation/google-translate.js";
import { TranslatorError } from "../../src/translation/types.js";
import { fakeFetch, jsonResponse, testHttp } from "../helpers.js";

const request = (texts: string[], targetLanguage = "de") => ({ items: texts.map((text) => ({ text })), sourceLanguage: "en-US", targetLanguage });

const echo = (body: unknown) => jsonResponse({ data: { translations: (body as { q: string[] }).q.map((text) => ({ translatedText: `G:${text}` })) } });

describe("GoogleTranslator", () => {
  it("sends a batch as JSON with the key in a header", async () => {
    const { fetch, requests } = fakeFetch((r) => echo(r.body));
    const translator = new GoogleTranslator({ apiKey: "secret", ...testHttp(fetch) });

    expect(await translator.translate(request(["Save", "Cancel"]))).toEqual(["G:Save", "G:Cancel"]);
    expect(requests[0]).toMatchObject({
      url: GOOGLE_TRANSLATE_URL,
      headers: { "x-goog-api-key": "secret" },
      body: { q: ["Save", "Cancel"], source: "en", target: "de", format: "text" },
    });
  });

  it("translates strings with markup in HTML mode and decodes the HTML it returns", async () => {
    const { fetch, requests } = fakeFetch((r) => {
      const body = r.body as { q: string[]; format: string };
      return jsonResponse({ data: { translations: body.q.map(() => ({ translatedText: body.format === "html" ? "Vergiss nicht zu <b>sichern</b>&#39;" : "Hallo" })) } });
    });
    const result = await new GoogleTranslator({ apiKey: "k", ...testHttp(fetch) }).translate({
      items: [{ text: "Hello" }, { text: "Don't forget to <b>save</b>", markup: true }],
      sourceLanguage: "en",
      targetLanguage: "de",
    });

    expect(result).toEqual(["Hallo", "Vergiss nicht zu <b>sichern</b>'"]);
    expect(requests.map((r) => (r.body as { format: string }).format)).toEqual(["text", "html"]);
  });

  it("falls back from a regional variant to the base language", async () => {
    const { fetch, requests } = fakeFetch((r) =>
      (r.body as { target: string }).target === "pt-PT" ? jsonResponse({ error: { code: 400, message: "Bad language pair: en|pt-PT" } }, 400) : echo(r.body),
    );
    expect(await new GoogleTranslator({ apiKey: "k", ...testHttp(fetch) }).translate(request(["Hi"], "pt-PT"))).toEqual(["G:Hi"]);
    expect(requests.map((r) => (r.body as { target: string }).target)).toEqual(["pt-PT", "pt"]);
  });

  it.each([
    [400, "API key not valid. Please pass a valid API key.", "provider"],
    [403, "Cloud Translation API has not been used in project 123 before or it is disabled.", "provider"],
    [400, "Bad language pair: en|xx", "language"],
    [400, "Text too long", "batch"],
  ] as const)("maps HTTP %i %j to a %s failure", async (status, message, scope) => {
    const { fetch } = fakeFetch(() => jsonResponse({ error: { code: status, message } }, status));
    const failure = await new GoogleTranslator({ apiKey: "k", ...testHttp(fetch) }).translate(request(["Hi"])).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TranslatorError);
    expect(failure).toMatchObject({ scope });
  });
});
