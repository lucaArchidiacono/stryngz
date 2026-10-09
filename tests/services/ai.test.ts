import { describe, it, expect, vi, beforeEach } from "vitest";
import { AIService } from "../../src/services/ai.js";
import type { ResolvedRefinerConfig } from "../../src/config/types.js";

const generateText = vi.fn();

vi.mock("ai", () => ({
  generateText: (options: unknown) => generateText(options),
}));

vi.mock("@ai-sdk/google", () => ({
  createGoogleGenerativeAI: () => (model: string) => model,
}));

const config: ResolvedRefinerConfig = {
  provider: "google-ai",
  model: "model",
  apiKey: "key",
  systemPrompt: "Translate.",
  concurrency: 1,
};

describe("AIService", () => {
  beforeEach(() => {
    generateText.mockReset();
    generateText.mockResolvedValue({ text: "translation" });
  });

  it("should send the system prompt unchanged without a glossary", async () => {
    await new AIService(config).translate("Velo", "de", "en");

    expect(generateText.mock.calls[0][0].system).toBe("Translate.");
  });

  it("should append the target language's glossary terms to the system prompt", async () => {
    const service = new AIService(config, [
      { term: "Velo", translations: { en: "bike", fr: "vélo" } },
      { term: "Startseite", note: "the Home tab", translations: { en: "Home" } },
      { term: "Trinkgeld", translations: { fr: "pourboire" } },
    ]);

    await service.translate("Velo", "de", "en");

    const { system } = generateText.mock.calls[0][0];
    expect(system).toMatch(/^Translate\.\n\nGlossary: /);
    expect(system).toContain("\n- Velo: bike\n- Startseite (the Home tab): Home");
    expect(system).not.toContain("vélo");
    expect(system).not.toContain("Trinkgeld");
  });

  it("should leave the system prompt unchanged when no term covers the target language", async () => {
    const service = new AIService(config, [
      { term: "Trinkgeld", translations: { fr: "pourboire" } },
    ]);

    await service.translate("Trinkgeld", "de", "en");

    expect(generateText.mock.calls[0][0].system).toBe("Translate.");
  });
});
