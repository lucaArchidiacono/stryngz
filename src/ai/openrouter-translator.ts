import type { ProjectContext } from "../config/schema.js";
import type { TranslationRequest, Translator } from "../translation/types.js";
import { buildSystemPrompt, buildUserPrompt, type PromptItem } from "./prompts.js";
import { toTranslatorError, type AiSession } from "./session.js";

export class OpenRouterTranslator implements Translator {
  readonly name: string;
  readonly maxBatchSize: number;
  readonly maxBatchChars = 20_000;

  constructor(
    private readonly session: AiSession,
    private readonly context: ProjectContext,
    batchSize: number,
  ) {
    this.name = `OpenRouter (${session.settings.model})`;
    this.maxBatchSize = batchSize;
  }

  async translate(request: TranslationRequest): Promise<Array<string | undefined>> {
    const items: PromptItem[] = request.items.map((item, index) => ({
      id: String(index + 1),
      source: item.text,
      key: item.key,
      note: item.note,
      code: item.code,
    }));

    const system = buildSystemPrompt("translate", request, this.context);
    try {
      const translations = await this.session.complete(system, buildUserPrompt("translate", items));
      return items.map((item) => translations.get(item.id));
    } catch (error) {
      throw toTranslatorError(error);
    }
  }
}
