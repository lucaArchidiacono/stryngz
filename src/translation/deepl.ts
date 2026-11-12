import { errorMessageFrom, requestJson, type HttpOptions } from "../utils/http.js";
import { deepLTargetCandidates, toDeepLSourceLanguage } from "./language-codes.js";
import { LanguageResolver } from "./language-resolver.js";
import { translateByMode } from "./markup-mode.js";
import { TranslatorError, type TranslationRequest, type Translator } from "./types.js";

export type DeepLFormality = "default" | "more" | "less" | "prefer_more" | "prefer_less";

export interface DeepLOptions extends HttpOptions {
  apiKey: string;
  formality?: DeepLFormality;
  // Background for the translation; DeepL neither translates nor bills it.
  context?: string;
  baseUrl?: string;
}

export class DeepLTranslator implements Translator {
  readonly name = "DeepL";
  readonly maxBatchSize = 50;
  // The request limit is 128 KiB of UTF-8; this leaves room for multi-byte text and JSON overhead.
  readonly maxBatchChars = 30_000;

  private readonly languages = new LanguageResolver(deepLTargetCandidates);

  constructor(private readonly options: DeepLOptions) {}

  private get baseUrl(): string {
    if (this.options.baseUrl) return this.options.baseUrl.replace(/\/+$/, "");
    return this.options.apiKey.endsWith(":fx") ? "https://api-free.deepl.com" : "https://api.deepl.com";
  }

  async translate(request: TranslationRequest): Promise<Array<string | undefined>> {
    return this.languages.run(request.targetLanguage, (targetCode) =>
      translateByMode(request, (texts, html) => this.send(texts, request.sourceLanguage, targetCode, html)),
    );
  }

  private async send(texts: string[], sourceLanguage: string, targetCode: string, html: boolean): Promise<Array<string | undefined>> {
    const body: Record<string, unknown> = {
      text: texts,
      source_lang: toDeepLSourceLanguage(sourceLanguage),
      target_lang: targetCode,
      preserve_formatting: true,
      model_type: "quality_optimized",
    };
    if (html) body.tag_handling = "html";
    if (this.options.formality && this.options.formality !== "default") body.formality = this.options.formality;
    if (this.options.context) body.context = this.options.context;

    let response;
    try {
      response = await requestJson(
        {
          url: `${this.baseUrl}/v2/translate`,
          method: "POST",
          headers: { Authorization: `DeepL-Auth-Key ${this.options.apiKey}` },
          body,
        },
        { timeoutMs: 30_000, ...this.options },
      );
    } catch (error) {
      throw new TranslatorError(error instanceof Error ? error.message : String(error), "batch");
    }

    if (!response.ok) throw deepLError(response.status, response.body, targetCode);

    const translations = isRecord(response.body) ? response.body.translations : undefined;
    if (!Array.isArray(translations) || translations.length !== texts.length) {
      throw new TranslatorError("unexpected response format", "batch");
    }
    return translations.map((entry) => (isRecord(entry) && typeof entry.text === "string" ? entry.text : undefined));
  }
}

function deepLError(status: number, body: unknown, targetCode: string): TranslatorError {
  const message = errorMessageFrom(body, `HTTP ${status}`);
  switch (status) {
    // An unsupported language or formality fails every request for that language; other 400s only this one.
    case 400:
      return /lang|formality/i.test(message)
        ? new TranslatorError(`cannot translate into ${targetCode}: ${message}`, "language")
        : new TranslatorError(`bad request: ${message}`, "batch");
    case 401:
    case 403:
      return new TranslatorError(`authentication failed, check DEEPL_API_KEY (${message})`, "provider");
    case 456:
      return new TranslatorError(`character quota exceeded (${message})`, "provider");
    default:
      return new TranslatorError(`HTTP ${status}: ${message}`, "batch");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
