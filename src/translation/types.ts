import type { CodeSnippet } from "../extraction/snippet.js";

export interface TranslationItem {
  text: string;
  key?: string;
  note?: string;
  code?: readonly CodeSnippet[];
  markup?: boolean;
}

export interface TranslationRequest {
  items: TranslationItem[];
  sourceLanguage: string;
  targetLanguage: string;
}

export interface Translator {
  readonly name: string;
  readonly maxBatchSize: number;
  readonly maxBatchChars: number;
  // One result per item, in order (undefined when the provider returned nothing for it).
  // Throws a TranslatorError when the request fails.
  translate(request: TranslationRequest): Promise<Array<string | undefined>>;
}

// batch: only this request failed. language: the provider cannot translate into this language.
// provider: unusable for the rest of the run (credentials, quota).
export type FailureScope = "batch" | "language" | "provider";

export class TranslatorError extends Error {
  constructor(
    message: string,
    readonly scope: FailureScope,
  ) {
    super(message);
    this.name = "TranslatorError";
  }
}
