import { normalize } from "node:path";
import { z } from "zod";
import { DEFAULT_EXTRACT_PATTERN, validateExtractPattern } from "../extraction/pattern.js";
import { FILE_TYPES } from "../formats/types.js";
import { canonicalLanguage } from "../utils/language.js";
import { outputPathTemplate, unknownPlaceholders } from "./paths.js";

export { canonicalLanguage };

export const DEFAULT_EXCLUDE = ["**/node_modules/**", "**/dist/**", "**/build/**", "**/.git/**"];

export const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

const languageCode = z
  .string()
  .regex(/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{1,8})*$/, 'must be a language code such as "de", "pt-BR" or "zh-Hans"');

const fileType = z.enum(FILE_TYPES, {
  error: (issue) =>
    issue.input === undefined ? "is required" : `must be one of ${FILE_TYPES.map((type) => `"${type}"`).join(", ")}`,
});

const aiModelSettings = {
  model: z.string().trim().min(1, "is required (an OpenRouter model ID, see `stryngz models`)"),
  batchSize: z.int().min(1).max(200).default(25),
  reasoning: z.enum(REASONING_EFFORTS).optional(),
  temperature: z.number().min(0).max(2).optional(),
};

const deeplProvider = z.strictObject({
  provider: z.literal("deepl"),
  formality: z.enum(["default", "more", "less", "prefer_more", "prefer_less"]).default("default"),
});

const googleTranslateProvider = z.strictObject({
  provider: z.literal("google-translate"),
});

const openRouterProvider = z.strictObject({
  provider: z.literal("openrouter"),
  ...aiModelSettings,
});

const translationProvider = z.discriminatedUnion("provider", [deeplProvider, googleTranslateProvider, openRouterProvider], {
  error: (issue) =>
    issue.code === "invalid_union" ? 'must be one of "deepl", "google-translate", "openrouter"' : undefined,
});

const refiner = z.strictObject({
  // Accepted for clarity; the refiner always runs on OpenRouter.
  provider: z.literal("openrouter").optional(),
  ...aiModelSettings,
  concurrency: z.int().min(1).max(64).default(8),
});

const glossaryEntry = z.strictObject({
  term: z.string().trim().min(1, "must not be empty"),
  // Which sense of the term is meant, e.g. "the Home tab".
  note: z.string().optional(),
  translations: z.record(z.string(), z.string()),
});

const context = z.strictObject({
  description: z.string().optional(),
  tone: z.string().optional(),
  instructions: z.string().optional(),
  glossary: z.array(glossaryEntry).default([]),
  doNotTranslate: z.array(z.string()).default([]),
  languageNotes: z.record(z.string(), z.string()).default({}),
  // Source code around each string is sent to the AI; 0 for either value sends none.
  codeSnippets: z
    .strictObject({
      linesAround: z.int().min(0).max(50).default(5),
      maxPerString: z.int().min(0).max(10).default(2),
    })
    .prefault({}),
});

const output = z.strictObject({
  type: fileType,
  path: z
    .string()
    .min(1)
    .superRefine((path, ctx) => {
      if (!/\{lang(?::android)?\}/.test(path)) {
        ctx.addIssue({ code: "custom", message: 'must contain a "{lang}" or "{lang:android}" placeholder' });
      }
      for (const placeholder of unknownPlaceholders(path)) {
        ctx.addIssue({ code: "custom", message: `unknown placeholder ${placeholder}; use {lang} or {lang:android}` });
      }
    }),
  sourceLanguagePath: z
    .string()
    .min(1)
    .refine((path) => !path.includes("{"), "is only used for the source language and cannot contain placeholders")
    .optional(),
});

const keyReplacement = z.strictObject({
  pattern: z.string().refine((pattern) => {
    try {
      new RegExp(pattern, "g");
      return true;
    } catch {
      return false;
    }
  }, "is not a valid regular expression"),
  replacement: z.string(),
});

// A catalog is one set of keys: the code they are found in and the files they are written to.
const catalogShape = {
  source: z.strictObject({ path: z.string().min(1), type: fileType }),
  outputs: z.array(output).min(1, "must contain at least one output"),
  include: z.array(z.string().min(1)).min(1, "must contain at least one glob pattern"),
  exclude: z.array(z.string()).default(DEFAULT_EXCLUDE),
  extractPattern: z
    .string()
    .superRefine((pattern, ctx) => {
      const problem = validateExtractPattern(pattern);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    })
    .default(DEFAULT_EXTRACT_PATTERN),
  // Applied in order to each key as written in the code, before its escapes are decoded.
  keyReplacements: z.array(keyReplacement).default([]),
};

const catalog = z.strictObject(catalogShape);

const sharedShape = {
  $schema: z.string().optional(),
  sourceLanguage: languageCode,
  targetLanguages: z.array(languageCode).min(1, "must list at least one language"),
  translations: z.array(translationProvider).min(1, "must contain at least one translation provider"),
  refiner: refiner.optional(),
  context: context.prefault({}),
};

const sharedConfig = z.strictObject(sharedShape);

export type CatalogConfig = z.output<typeof catalog>;
export type Config = z.output<typeof sharedConfig> & { catalogs: CatalogConfig[] };

interface PlacedCatalog {
  catalog: CatalogConfig;
  // Where the catalog's options are in the config file, for error messages.
  path: PropertyKey[];
}

function checkLanguagesAndFiles(sourceLanguage: string, targetLanguages: string[], catalogs: PlacedCatalog[], ctx: z.RefinementCtx): void {
  const source = canonicalLanguage(sourceLanguage);
  const seen = new Set<string>();
  targetLanguages.forEach((language, index) => {
    const canonical = canonicalLanguage(language);
    if (canonical === source) {
      ctx.addIssue({ code: "custom", path: ["targetLanguages", index], message: `"${language}" is the source language` });
    } else if (seen.has(canonical)) {
      ctx.addIssue({ code: "custom", path: ["targetLanguages", index], message: `"${language}" is listed twice` });
    }
    seen.add(canonical);
  });

  const sources = new Set<string>();
  for (const { catalog: entry, path: at } of catalogs) {
    const path = normalize(entry.source.path);
    if (sources.has(path)) {
      ctx.addIssue({ code: "custom", path: [...at, "source", "path"], message: "is the source of more than one catalog" });
    }
    sources.add(path);
  }

  const outputs = new Set<string>();
  for (const { catalog: entry, path: at } of catalogs) {
    const ownSource = normalize(entry.source.path);
    entry.outputs.forEach((output, index) => {
      const path = normalize(output.path);
      if (outputs.has(path)) {
        ctx.addIssue({ code: "custom", path: [...at, "outputs", index, "path"], message: "is used by more than one output" });
      }
      outputs.add(path);

      const sourceLanguagePath = normalize(outputPathTemplate(output, sourceLanguage, sourceLanguage));
      if (sourceLanguagePath === ownSource && output.type !== entry.source.type) {
        ctx.addIssue({
          code: "custom",
          path: [...at, "outputs", index, "type"],
          message: `resolves to the source file for "${sourceLanguage}" but has type "${output.type}" instead of "${entry.source.type}"`,
        });
      } else if (sourceLanguagePath !== ownSource && sources.has(sourceLanguagePath)) {
        ctx.addIssue({
          code: "custom",
          path: [...at, "outputs", index, "path"],
          message: `resolves to the source file of another catalog for "${sourceLanguage}"`,
        });
      }
    });
  }
}

// One catalog whose options sit at the top level, as `stryngz init` writes it.
const singleCatalogConfig = z
  .strictObject({ ...sharedShape, ...catalogShape })
  .superRefine((config, ctx) => checkLanguagesAndFiles(config.sourceLanguage, config.targetLanguages, [{ catalog: config, path: [] }], ctx))
  .transform(({ source, outputs, include, exclude, extractPattern, keyReplacements, ...shared }): Config => ({
    ...shared,
    catalogs: [{ source, outputs, include, exclude, extractPattern, keyReplacements }],
  }));

const setInCatalogs = z.never({ error: 'set it in each entry of "catalogs"' }).optional();

const catalogsConfig = z
  .strictObject({
    ...sharedShape,
    catalogs: z.array(catalog).min(1, "must contain at least one catalog"),
    source: setInCatalogs,
    outputs: setInCatalogs,
    include: setInCatalogs,
    exclude: setInCatalogs,
    extractPattern: setInCatalogs,
    keyReplacements: setInCatalogs,
  })
  .superRefine((config, ctx) =>
    checkLanguagesAndFiles(
      config.sourceLanguage,
      config.targetLanguages,
      config.catalogs.map((entry, index) => ({ catalog: entry, path: ["catalogs", index] })),
      ctx,
    ),
  )
  .transform((config): Config => config);

export function configSchemaFor(raw: unknown): typeof singleCatalogConfig | typeof catalogsConfig {
  const usesCatalogs = raw !== null && typeof raw === "object" && "catalogs" in raw;
  return usesCatalogs ? catalogsConfig : singleCatalogConfig;
}

export type OutputConfig = CatalogConfig["outputs"][number];
export type TranslationProviderConfig = Config["translations"][number];
export type DeepLConfig = Extract<TranslationProviderConfig, { provider: "deepl" }>;
export type OpenRouterTranslatorConfig = Extract<TranslationProviderConfig, { provider: "openrouter" }>;
export type RefinerConfig = NonNullable<Config["refiner"]>;
export type ProjectContext = Config["context"];
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
