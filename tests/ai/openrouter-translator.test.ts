import { describe, expect, it, vi } from "vitest";
import { OpenRouterTranslator } from "../../src/ai/openrouter-translator.js";
import { AiSession, UNKNOWN_CAPABILITIES } from "../../src/ai/session.js";
import type { ChatRequest } from "../../src/openrouter/client.js";
import { testContext } from "../helpers.js";

describe("OpenRouterTranslator", () => {
  it("translates a batch in item order, with keys, notes and the project context in the prompt", async () => {
    const chat = vi.fn(async (_: ChatRequest) => ({ content: '{"translations":[{"id":"2","text":"Stryngz öffnen"},{"id":"1","text":"Speichern"}]}' }));
    const session = new AiSession({ chat }, { model: "vendor/model" }, UNKNOWN_CAPABILITIES);
    const translator = new OpenRouterTranslator(session, testContext({ doNotTranslate: ["Stryngz"] }), 40);

    const result = await translator.translate({
      items: [{ text: "Save", key: "Save" }, { text: "Open Stryngz", key: "menu.open", note: "Menu item" }, { text: "Quit" }],
      sourceLanguage: "en",
      targetLanguage: "de",
    });

    expect(result).toEqual(["Speichern", "Stryngz öffnen", undefined]);
    const [system, user] = chat.mock.calls[0][0].messages;
    expect(system.content).toContain("You translate user interface strings from English (en) into German (de)");
    expect(system.content).toContain('"Stryngz"');
    expect(user.content).toContain('{"id":"1","source":"Save"}');
    expect(user.content).toContain('{"id":"2","key":"menu.open","note":"Menu item","source":"Open Stryngz"}');
  });
});
