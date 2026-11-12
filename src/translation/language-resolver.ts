import { TranslatorError } from "./types.js";

// Tries a language's candidate codes in order ("DE-CH", then "DE") and remembers the first one the API accepts.
export class LanguageResolver {
  private readonly accepted = new Map<string, string>();

  constructor(private readonly candidatesFor: (language: string) => string[]) {}

  async run<T>(language: string, attempt: (providerCode: string) => Promise<T>): Promise<T> {
    const known = this.accepted.get(language);
    const candidates = known ? [known] : this.candidatesFor(language);

    for (let index = 0; ; index++) {
      try {
        const result = await attempt(candidates[index]);
        this.accepted.set(language, candidates[index]);
        return result;
      } catch (error) {
        const isLast = index >= candidates.length - 1;
        if (isLast || !(error instanceof TranslatorError) || error.scope !== "language") throw error;
      }
    }
  }
}
