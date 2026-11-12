import { OpenRouterTranslator } from "../ai/openrouter-translator.js";
import { Refiner } from "../ai/refiner.js";
import { AiSession, buildRequestOptions, capabilitiesOf, type AiSettings } from "../ai/session.js";
import type { Config } from "../config/schema.js";
import { OpenRouterClient } from "../openrouter/client.js";
import { findModel, servesChatCompletions, suggestModels, type ModelInfo } from "../openrouter/models.js";
import { TranslationChain } from "../translation/chain.js";
import { DeepLTranslator } from "../translation/deepl.js";
import { GoogleTranslator } from "../translation/google-translate.js";
import type { Translator } from "../translation/types.js";
import type { HttpOptions } from "../utils/http.js";
import type { Logger } from "../utils/logger.js";
import { plural } from "../utils/text.js";
import type { TranslationServices } from "./types.js";

interface ApiKeys {
  DEEPL_API_KEY?: string;
  GOOGLE_TRANSLATE_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
}

export interface ServiceOptions {
  config: Config;
  env: Readonly<Record<string, string | undefined>>;
  logger: Logger;
  http?: HttpOptions;
  openRouterBaseUrl?: string;
}

export async function createTranslationServices(options: ServiceOptions): Promise<TranslationServices> {
  const { config, logger } = options;
  const env = trimKeys(options.env);
  const client = new OpenRouterClient({ apiKey: env.OPENROUTER_API_KEY, baseUrl: options.openRouterBaseUrl, ...options.http });

  const aiModels = new Set<string>();
  for (const entry of config.translations) if (entry.provider === "openrouter") aiModels.add(entry.model);
  if (config.refiner) aiModels.add(config.refiner.model);
  const models = aiModels.size > 0 && client.hasApiKey ? await loadModels(client, [...aiModels], logger) : undefined;

  const sessions: AiSession[] = [];
  const createSession = (settings: AiSettings, role: string): AiSession => {
    const model = models ? findModel(models, settings.model) : undefined;
    const capabilities = capabilitiesOf(model);
    if (models) {
      for (const setting of buildRequestOptions(settings, capabilities).ignored) {
        logger.warn(`${role} (${settings.model}): ignoring ${setting}`);
      }
    }
    const session = new AiSession(client, settings, capabilities);
    sessions.push(session);
    return session;
  };

  const translators: Translator[] = [];
  for (const entry of config.translations) {
    switch (entry.provider) {
      case "deepl":
        if (!env.DEEPL_API_KEY) {
          logger.warn("DEEPL_API_KEY is not set; skipping DeepL");
          break;
        }
        translators.push(
          new DeepLTranslator({
            apiKey: env.DEEPL_API_KEY,
            formality: entry.formality,
            context: config.context.description?.trim() || undefined,
            ...options.http,
          }),
        );
        break;
      case "google-translate":
        if (!env.GOOGLE_TRANSLATE_API_KEY) {
          logger.warn("GOOGLE_TRANSLATE_API_KEY is not set; skipping Google Translate");
          break;
        }
        translators.push(new GoogleTranslator({ apiKey: env.GOOGLE_TRANSLATE_API_KEY, ...options.http }));
        break;
      case "openrouter":
        if (!client.hasApiKey) {
          logger.warn(`OPENROUTER_API_KEY is not set; skipping OpenRouter (${entry.model})`);
          break;
        }
        translators.push(new OpenRouterTranslator(createSession(entry, "translations"), config.context, entry.batchSize));
        break;
    }
  }
  if (translators.length === 0) {
    logger.warn("No translation provider is available. Set DEEPL_API_KEY, GOOGLE_TRANSLATE_API_KEY or OPENROUTER_API_KEY.");
  }

  let refiner: Refiner | undefined;
  if (config.refiner) {
    if (client.hasApiKey) {
      refiner = new Refiner(createSession(config.refiner, "refiner"), config.context, {
        batchSize: config.refiner.batchSize,
        concurrency: config.refiner.concurrency,
        onProgress: (done, total) => logger.debug(`Refined batch ${done}/${total}`),
      });
    } else {
      logger.warn("OPENROUTER_API_KEY is not set; skipping AI refinement");
    }
  }

  const chain =
    translators.length > 0
      ? new TranslationChain(translators, {
          onBatch: (provider, language, size) => logger.debug(`${language}: sending ${plural(size, "string")} to ${provider}`),
          onProviderDisabled: (provider, reason, language) =>
            logger.warn(language ? `${provider} skipped for ${language}: ${reason}` : `${provider} disabled for this run: ${reason}`),
        })
      : undefined;

  return { chain, refiner, aiUsage: () => sessions.map((session) => ({ ...session.usage })) };
}

// Checks the configured model IDs before anything is translated, so a typo fails fast.
async function loadModels(client: OpenRouterClient, ids: string[], logger: Logger): Promise<ModelInfo[] | undefined> {
  let models: ModelInfo[];
  try {
    models = await client.listModels();
  } catch (error) {
    logger.warn(`Could not load the OpenRouter model list (${error instanceof Error ? error.message : String(error)}); continuing without model checks`);
    return undefined;
  }

  for (const id of ids) {
    const model = findModel(models, id);
    if (model && servesChatCompletions(model)) continue;
    if (model) {
      throw new Error(`OpenRouter model "${id}" is only available through the Batch API; use a model ID without the ":batch" suffix.`);
    }
    const similar = suggestModels(models.filter(servesChatCompletions), id).map((candidate) => candidate.id);
    throw new Error(
      `OpenRouter has no model "${id}".` +
        (similar.length > 0 ? ` Similar models: ${similar.join(", ")}.` : "") +
        ' Run "stryngz models --search <name>" to look up model IDs.',
    );
  }
  return models;
}

function trimKeys(env: ServiceOptions["env"]): ApiKeys {
  return {
    DEEPL_API_KEY: env.DEEPL_API_KEY?.trim() || undefined,
    GOOGLE_TRANSLATE_API_KEY: env.GOOGLE_TRANSLATE_API_KEY?.trim() || undefined,
    OPENROUTER_API_KEY: env.OPENROUTER_API_KEY?.trim() || undefined,
  };
}
