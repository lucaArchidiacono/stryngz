import type { ProjectContext } from "../config/schema.js";
import type { CodeSnippet } from "../extraction/snippet.js";
import { checkPlaceholders, describePlaceholderCheck } from "../placeholders.js";
import { chunkByBudget, mapWithConcurrency } from "../utils/concurrency.js";
import { matchOuterWhitespace } from "../utils/text.js";
import { buildSystemPrompt, buildUserPrompt, type PromptItem } from "./prompts.js";
import { toTranslatorError, type AiSession, type AiUsage } from "./session.js";

export interface RefineItem {
  id: string;
  key: string;
  source: string;
  draft: string;
  note?: string;
  problem?: string;
  code?: readonly CodeSnippet[];
}

export interface RefineGroup {
  language: string;
  items: RefineItem[];
}

export type RefineOutcome = { ok: true; text: string } | { ok: false; reason: string };

export interface RefinerOptions {
  batchSize: number;
  concurrency: number;
  onProgress?(completedBatches: number, totalBatches: number): void;
}

export class Refiner {
  constructor(
    private readonly session: AiSession,
    private readonly context: ProjectContext,
    private readonly options: RefinerOptions,
  ) {}

  get model(): string {
    return this.session.settings.model;
  }

  get usage(): AiUsage {
    return this.session.usage;
  }

  async refine(groups: readonly RefineGroup[], sourceLanguage: string): Promise<Map<string, Map<string, RefineOutcome>>> {
    const results = new Map(groups.map((group) => [group.language, new Map<string, RefineOutcome>()]));
    const batches = groups.flatMap((group) =>
      chunkByBudget(group.items, this.options.batchSize, Number.POSITIVE_INFINITY, () => 0).map((items) => ({
        language: group.language,
        items,
      })),
    );

    let stopReason: string | undefined;
    let completed = 0;

    await mapWithConcurrency(batches, this.options.concurrency, async ({ language, items }) => {
      const outcomes = results.get(language)!;
      try {
        if (stopReason) {
          for (const item of items) outcomes.set(item.id, { ok: false, reason: `skipped after an earlier error: ${stopReason}` });
          return;
        }
        const replies = await this.requestBatch(language, sourceLanguage, items);
        items.forEach((item, index) => outcomes.set(item.id, this.evaluate(item, replies.get(String(index + 1)))));
      } catch (error) {
        const failure = toTranslatorError(error);
        if (failure.scope === "provider") stopReason ??= failure.message;
        for (const item of items) outcomes.set(item.id, { ok: false, reason: failure.message });
      } finally {
        this.options.onProgress?.(++completed, batches.length);
      }
    });

    return results;
  }

  private async requestBatch(language: string, sourceLanguage: string, items: readonly RefineItem[]): Promise<Map<string, string>> {
    const promptItems: PromptItem[] = items.map((item, index) => ({
      id: String(index + 1),
      source: item.source,
      draft: item.draft,
      problem: item.problem,
      key: item.key,
      note: item.note,
      code: item.code,
    }));
    const system = buildSystemPrompt("refine", { sourceLanguage, targetLanguage: language }, this.context);
    return this.session.complete(system, buildUserPrompt("refine", promptItems));
  }

  private evaluate(item: RefineItem, reply: string | undefined): RefineOutcome {
    if (reply === undefined || reply.trim() === "") return { ok: false, reason: "missing from the AI reply" };
    const text = matchOuterWhitespace(item.source, reply);
    const check = checkPlaceholders(item.source, text);
    if (!check.ok) return { ok: false, reason: `AI reply rejected: ${describePlaceholderCheck(check)}` };
    return { ok: true, text };
  }
}
