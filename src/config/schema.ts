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

export const configSchema = z
  .strictObject({
    $schema: z.string().optional(),
    sourceLanguage: languageCode,
    targetLanguages: z.array(languageCode).min(1, "must list at least one language"),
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
    translations: z.array(translationProvider).min(1, "must contain at least one translation provider"),
    refiner: refiner.optional(),
    context: context.prefault({}),
  })
  .superRefine((config, ctx) => {
    const source = canonicalLanguage(config.sourceLanguage);
    const seen = new Set<string>();
    config.targetLanguages.forEach((language, index) => {
      const canonical = canonicalLanguage(language);
      if (canonical === source) {
        ctx.addIssue({ code: "custom", path: ["targetLanguages", index], message: `"${language}" is the source language` });
      } else if (seen.has(canonical)) {
        ctx.addIssue({ code: "custom", path: ["targetLanguages", index], message: `"${language}" is listed twice` });
      }
      seen.add(canonical);
    });

    const paths = new Set<string>();
    config.outputs.forEach((entry, index) => {
      const path = normalize(entry.path);
      if (paths.has(path)) {
        ctx.addIssue({ code: "custom", path: ["outputs", index, "path"], message: "is used by more than one output" });
      }
      paths.add(path);

      const sourceLanguagePath = normalize(outputPathTemplate(entry, config.sourceLanguage, config.sourceLanguage));
      if (sourceLanguagePath === normalize(config.source.path) && entry.type !== config.source.type) {
        ctx.addIssue({
          code: "custom",
          path: ["outputs", index, "type"],
          message: `resolves to the source file for "${config.sourceLanguage}" but has type "${entry.type}" instead of "${config.source.type}"`,
        });
      }
    });
  });

export type Config = z.output<typeof configSchema>;
export type OutputConfig = Config["outputs"][number];
export type TranslationProviderConfig = Config["translations"][number];
export type DeepLConfig = Extract<TranslationProviderConfig, { provider: "deepl" }>;
export type OpenRouterTranslatorConfig = Extract<TranslationProviderConfig, { provider: "openrouter" }>;
export type RefinerConfig = NonNullable<Config["refiner"]>;
export type ProjectContext = Config["context"];
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
