import type { CodeSnippet } from "../extraction/snippet.js";
import { checkPlaceholders, describePlaceholderCheck } from "../placeholders.js";
import { chunkByBudget } from "../utils/concurrency.js";
import { matchOuterWhitespace } from "../utils/text.js";
import { TranslatorError, type Translator } from "./types.js";

export interface ChainItem {
  id: string;
  text: string;
  key?: string;
  note?: string;
  code?: readonly CodeSnippet[];
  markup?: boolean;
}

export type ChainResult =
  | { status: "translated"; text: string; provider: string }
  // Every provider broke a placeholder; text is the first such draft, for the AI to repair.
  | { status: "needs-fix"; text: string; provider: string; problem: string; reasons: string[] }
  | { status: "failed"; reasons: string[] };

export interface ChainEvents {
  onBatch?(provider: string, language: string, size: number): void;
  onProviderDisabled?(provider: string, reason: string, language?: string): void;
}

export class TranslationChain {
  private readonly disabled = new Map<string, string>();
  private readonly disabledForLanguage = new Map<string, string>();

  constructor(
    readonly translators: readonly Translator[],
    private readonly events: ChainEvents = {},
  ) {}

  get names(): string[] {
    return this.translators.map((translator) => translator.name);
  }

  async translate(items: readonly ChainItem[], sourceLanguage: string, targetLanguage: string): Promise<Map<string, ChainResult>> {
    const results = new Map<string, ChainResult>();
    const reasons = new Map<string, string[]>();
    const drafts = new Map<string, { text: string; provider: string; problem: string }>();
    const addReason = (id: string, reason: string) => reasons.set(id, [...(reasons.get(id) ?? []), reason]);

    let pending = [...items];
    for (const translator of this.translators) {
      if (pending.length === 0) break;
      const unresolved: ChainItem[] = [];

      for (const batch of chunkByBudget(pending, translator.maxBatchSize, translator.maxBatchChars, (item) => item.text.length)) {
        const blocked = this.blockedReason(translator.name, targetLanguage);
        if (blocked) {
          for (const item of batch) addReason(item.id, `${translator.name}: ${blocked}`);
          unresolved.push(...batch);
          continue;
        }

        let outputs: Array<string | undefined>;
        try {
          this.events.onBatch?.(translator.name, targetLanguage, batch.length);
          outputs = await translator.translate({
            items: batch.map(({ text, key, note, code, markup }) => ({ text, key, note, code, markup })),
            sourceLanguage,
            targetLanguage,
          });
        } catch (error) {
          const failure = error instanceof TranslatorError ? error : new TranslatorError(messageOf(error), "batch");
          this.disable(translator.name, targetLanguage, failure);
          for (const item of batch) addReason(item.id, `${translator.name}: ${failure.message}`);
          unresolved.push(...batch);
          continue;
        }

        batch.forEach((item, index) => {
          const output = outputs[index];
          if (output === undefined || output.trim() === "") {
            addReason(item.id, `${translator.name}: returned no translation`);
            unresolved.push(item);
            return;
          }

          const text = matchOuterWhitespace(item.text, output);
          const check = checkPlaceholders(item.text, text);
          if (!check.ok) {
            const problem = describePlaceholderCheck(check);
            addReason(item.id, `${translator.name}: ${problem}`);
            if (!drafts.has(item.id)) drafts.set(item.id, { text, provider: translator.name, problem });
            unresolved.push(item);
            return;
          }

          results.set(item.id, { status: "translated", text, provider: translator.name });
        });
      }

      pending = unresolved;
    }

    for (const item of pending) {
      const itemReasons = reasons.get(item.id) ?? ["no translation provider is available"];
      const draft = drafts.get(item.id);
      results.set(item.id, draft ? { status: "needs-fix", ...draft, reasons: itemReasons } : { status: "failed", reasons: itemReasons });
    }
    return results;
  }

  private blockedReason(provider: string, language: string): string | undefined {
    return this.disabled.get(provider) ?? this.disabledForLanguage.get(`${provider}\u0000${language}`);
  }

  private disable(provider: string, language: string, failure: TranslatorError): void {
    if (failure.scope === "provider" && !this.disabled.has(provider)) {
      this.disabled.set(provider, failure.message);
      this.events.onProviderDisabled?.(provider, failure.message);
    } else if (failure.scope === "language" && !this.disabledForLanguage.has(`${provider}\u0000${language}`)) {
      this.disabledForLanguage.set(`${provider}\u0000${language}`, failure.message);
      this.events.onProviderDisabled?.(provider, failure.message, language);
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
