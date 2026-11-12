export const DEFAULT_REFINER_MODEL = "anthropic/claude-haiku-5.5";

export type TemplateKind = "default" | "android";

const sharedSettings = {
  translations: [{ provider: "deepl", formality: "prefer_less" }, { provider: "google-translate" }],
  refiner: {
    model: DEFAULT_REFINER_MODEL,
    batchSize: 25,
    concurrency: 8,
  },
  context: {
    description: "Describe your product and its users in one or two sentences.",
    tone: "Friendly, clear and concise.",
    glossary: [],
    doNotTranslate: [],
    languageNotes: {},
    codeSnippets: { linesAround: 5, maxPerString: 2 },
  },
};

const templates: Record<TemplateKind, object> = {
  default: {
    sourceLanguage: "en",
    targetLanguages: ["de", "fr", "it"],
    source: { path: "./locales/en/Localizable.strings", type: "strings" },
    outputs: [
      { type: "strings", path: "./locales/{lang}/Localizable.strings" },
      { type: "json", path: "./locales/{lang}/Localizable.json" },
    ],
    include: ["./src/**/*.{ts,tsx,js,jsx}"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/build/**"],
    ...sharedSettings,
  },
  android: {
    sourceLanguage: "en",
    targetLanguages: ["de", "fr", "it"],
    source: { path: "./app/src/main/res/values/strings.xml", type: "xml" },
    outputs: [
      {
        type: "xml",
        path: "./app/src/main/res/values-{lang:android}/strings.xml",
        sourceLanguagePath: "./app/src/main/res/values/strings.xml",
      },
    ],
    include: ["./app/src/main/**/*.{kt,java,xml}"],
    exclude: ["**/build/**", "**/res/values*/**"],
    extractPattern: String.raw`R\.string\.([A-Za-z0-9_]+)|@string/([A-Za-z0-9_]+)`,
    ...sharedSettings,
  },
};

export function createConfigTemplate(kind: TemplateKind = "default"): string {
  return `${JSON.stringify(templates[kind], null, 2)}\n`;
}
