import { errorMessageFrom, requestJson, type HttpOptions } from "../utils/http.js";
import { googleLanguageCandidates } from "./language-codes.js";
import { LanguageResolver } from "./language-resolver.js";
import { translateByMode } from "./markup-mode.js";
import { TranslatorError, type TranslationRequest, type Translator } from "./types.js";

export const GOOGLE_TRANSLATE_URL = "https://translation.googleapis.com/language/translate/v2";

export interface GoogleTranslateOptions extends HttpOptions {
  apiKey: string;
  url?: string;
}

export class GoogleTranslator implements Translator {
  readonly name = "Google Translate";
  // At most 128 strings per request; Google recommends about 5K characters.
  readonly maxBatchSize = 100;
  readonly maxBatchChars = 5_000;

  private readonly languages = new LanguageResolver(googleLanguageCandidates);

  constructor(private readonly options: GoogleTranslateOptions) {}

  async translate(request: TranslationRequest): Promise<Array<string | undefined>> {
    return this.languages.run(request.targetLanguage, (targetCode) =>
      translateByMode(request, (texts, html) => this.send(texts, request.sourceLanguage, targetCode, html)),
    );
  }

  private async send(texts: string[], sourceLanguage: string, targetCode: string, html: boolean): Promise<Array<string | undefined>> {
    let response;
    try {
      response = await requestJson(
        {
          url: this.options.url ?? GOOGLE_TRANSLATE_URL,
          method: "POST",
          // In a header instead of the URL, so the key never shows up in logs.
          headers: { "X-Goog-Api-Key": this.options.apiKey },
          body: {
            q: texts,
            source: googleLanguageCandidates(sourceLanguage).at(-1),
            target: targetCode,
            format: html ? "html" : "text",
          },
        },
        { timeoutMs: 30_000, ...this.options },
      );
    } catch (error) {
      throw new TranslatorError(error instanceof Error ? error.message : String(error), "batch");
    }

    if (!response.ok) throw googleError(response.status, response.body, targetCode);

    const data = isRecord(response.body) ? response.body.data : undefined;
    const translations = isRecord(data) ? data.translations : undefined;
    if (!Array.isArray(translations) || translations.length !== texts.length) {
      throw new TranslatorError("unexpected response format", "batch");
    }
    return translations.map((entry) =>
      isRecord(entry) && typeof entry.translatedText === "string" ? entry.translatedText : undefined,
    );
  }
}

function googleError(status: number, body: unknown, targetCode: string): TranslatorError {
  const message = errorMessageFrom(body, `HTTP ${status}`);
  // Google answers an invalid or expired API key with 400, not 401.
  if (status === 401 || status === 403 || (status === 400 && /api key/i.test(message))) {
    return new TranslatorError(`request denied, check GOOGLE_TRANSLATE_API_KEY and quota (${message})`, "provider");
  }
  if (status !== 400) return new TranslatorError(`HTTP ${status}: ${message}`, "batch");
  // "Bad language pair" and "Invalid Value" concern the language; "Text too long" only this request.
  return /lang|invalid value/i.test(message)
    ? new TranslatorError(`cannot translate into ${targetCode}: ${message}`, "language")
    : new TranslatorError(`bad request: ${message}`, "batch");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
