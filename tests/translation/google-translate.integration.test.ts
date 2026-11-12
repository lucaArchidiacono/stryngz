import { describe, expect, it } from "vitest";
import { GoogleTranslator } from "../../src/translation/google-translate.js";

// Calls the real API: GOOGLE_TRANSLATE_API_KEY=… bun run test:run tests/translation/google-translate.integration.test.ts
const apiKey = process.env.GOOGLE_TRANSLATE_API_KEY ?? "";

describe.skipIf(!apiKey)("GoogleTranslator against the real API", () => {
  it("translates plain and styled strings", async () => {
    const result = await new GoogleTranslator({ apiKey }).translate({
      items: [{ text: "Save %@" }, { text: "Don't forget to <b>save</b>", markup: true }],
      sourceLanguage: "en",
      targetLanguage: "de",
    });
    expect(result[0]).toContain("%@");
    expect(result[1]).toMatch(/<b>.+<\/b>/);
  });
});
