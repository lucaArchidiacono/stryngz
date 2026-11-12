import { describe, expect, it, vi } from "vitest";
import { Refiner, type RefineItem } from "../../src/ai/refiner.js";
import { AiSession, UNKNOWN_CAPABILITIES } from "../../src/ai/session.js";
import { OpenRouterError, type ChatRequest } from "../../src/openrouter/client.js";
import { promptItems, testContext } from "../helpers.js";

const item = (key: string, draft: string): RefineItem => ({ id: key, key, source: key, draft });

const itemsOf = (request: ChatRequest) => promptItems<Array<{ id: string; source: string; draft: string }>>(request.messages[1].content);

const reply = (translations: Array<{ id: string; text: string }>) => ({
  content: JSON.stringify({ translations }),
  usage: { promptTokens: 1, completionTokens: 1, cost: 0.01 },
});

function createRefiner(chat: (request: ChatRequest) => Promise<ReturnType<typeof reply>>, options = { batchSize: 25, concurrency: 8 }) {
  const session = new AiSession({ chat }, { model: "vendor/model" }, UNKNOWN_CAPABILITIES);
  return new Refiner(session, testContext({ description: "A budgeting app" }), options);
}

describe("Refiner", () => {
  it("returns the reviewed text for every item, per language", async () => {
    const chat = vi.fn(async (request: ChatRequest) =>
      reply(itemsOf(request).map(({ id, draft }) => ({ id, text: draft.replace("Speichern", "Sichern") }))),
    );

    const results = await createRefiner(chat).refine(
      [
        { language: "de", items: [item("Save", "Speichern"), item("Cancel", "Abbrechen")] },
        { language: "fr", items: [item("Save", "Enregistrer")] },
      ],
      "en",
    );

    expect(Object.fromEntries(results.get("de")!)).toEqual({
      Save: { ok: true, text: "Sichern" },
      Cancel: { ok: true, text: "Abbrechen" },
    });
    expect(Object.fromEntries(results.get("fr")!)).toEqual({ Save: { ok: true, text: "Enregistrer" } });
    expect(chat.mock.calls[0][0].messages[0].content).toContain("into German (de)");
    expect(chat.mock.calls[0][0].messages[0].content).toContain("Product: A budgeting app");
  });

  it("splits large groups into batches and limits concurrent requests", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const chat = vi.fn(async (request: ChatRequest) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return reply(itemsOf(request).map(({ id, draft }) => ({ id, text: draft })));
    });
    const items = Array.from({ length: 10 }, (_, i) => item(`Key ${i}`, `Draft ${i}`));

    const results = await createRefiner(chat, { batchSize: 2, concurrency: 3 }).refine([{ language: "de", items }], "en");

    expect(chat).toHaveBeenCalledTimes(5);
    expect(maxInFlight).toBe(3);
    expect(results.get("de")!.get("Key 9")).toEqual({ ok: true, text: "Draft 9" });
  });

  it("rejects replies that break placeholders or are missing", async () => {
    const chat = vi.fn(async () => reply([{ id: "1", text: "Hallo {Name}" }]));
    const results = await createRefiner(chat).refine([{ language: "de", items: [item("Hello {name}", "Hallo {name}"), item("Bye", "Tschüss")] }], "en");

    expect(Object.fromEntries(results.get("de")!)).toEqual({
      "Hello {name}": { ok: false, reason: "AI reply rejected: placeholder mismatch (missing {name}; unexpected {Name})" },
      Bye: { ok: false, reason: "missing from the AI reply" },
    });
  });

  it("keeps going after a temporary error but stops after one that would repeat", async () => {
    const errors: Record<string, OpenRouterError> = {
      A: new OpenRouterError("overloaded", 503),
      C: new OpenRouterError("OpenRouter: Insufficient credits (HTTP 402)", 402),
    };
    const chat = vi.fn(async (request: ChatRequest) => {
      const [{ id, source, draft }] = itemsOf(request);
      if (errors[source]) throw errors[source];
      return reply([{ id, text: draft.toUpperCase() }]);
    });
    const items = ["A", "B", "C", "D"].map((key) => item(key, key.toLowerCase()));

    const results = await createRefiner(chat, { batchSize: 1, concurrency: 1 }).refine([{ language: "de", items }], "en");

    expect(Object.fromEntries(results.get("de")!)).toEqual({
      A: { ok: false, reason: "overloaded" },
      B: { ok: true, text: "B" },
      C: { ok: false, reason: "OpenRouter: Insufficient credits (HTTP 402)" },
      D: { ok: false, reason: "skipped after an earlier error: OpenRouter: Insufficient credits (HTTP 402)" },
    });
    expect(chat).toHaveBeenCalledTimes(3);
  });
});
