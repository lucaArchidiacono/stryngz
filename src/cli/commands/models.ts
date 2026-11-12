import { Command, Option } from "commander";
import { OpenRouterClient } from "../../openrouter/client.js";
import { filterModels, MODEL_SORT_ORDERS, renderModelTable, toModelJson } from "../../openrouter/models.js";
import { logger } from "../../utils/logger.js";
import { plural } from "../../utils/text.js";

interface ModelsCommandOptions {
  search?: string;
  sort?: string;
  category?: string;
  free: boolean;
  json: boolean;
}

export function modelsCommand(): Command {
  return new Command("models")
    .description("list the AI models available on OpenRouter (no API key needed)")
    .option("-s, --search <words>", "only models whose ID or name contains all of these words")
    .addOption(new Option("--sort <order>", "order of the list").choices(MODEL_SORT_ORDERS))
    .option("--category <name>", 'only models OpenRouter recommends for a use case, e.g. "translation"')
    .option("--free", "only models that cost nothing", false)
    .option("--json", "print JSON instead of a table", false)
    .action(async (options: ModelsCommandOptions) => {
      const client = new OpenRouterClient();
      const all = await client.listModels({ sort: options.sort, category: options.category });
      const models = filterModels(all, { search: options.search, free: options.free, chatCompletions: true });

      if (options.json) {
        process.stdout.write(`${JSON.stringify(models.map(toModelJson), null, 2)}\n`);
        return;
      }
      if (models.length === 0) {
        logger.warn("No model matches these filters");
        return;
      }

      process.stdout.write(`${renderModelTable(models)}\n\n`);
      logger.info(
        `${plural(models.length, "model")}. Prices are USD per million tokens. ` +
          'Use an ID as "refiner.model", or in a { "provider": "openrouter", "model": "…" } translation entry.',
      );
    });
}
