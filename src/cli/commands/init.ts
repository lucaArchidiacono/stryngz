import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Command } from "commander";
import { CONFIG_FILE_NAME } from "../../config/load.js";
import { createConfigTemplate } from "../../config/template.js";
import { writeTextFile } from "../../utils/fs.js";
import { logger } from "../../utils/logger.js";

export function initCommand(): Command {
  return new Command("init")
    .description(`create ${CONFIG_FILE_NAME} in the current directory`)
    .option("-f, --force", "overwrite an existing config file", false)
    .option("--android", "start from an Android project layout (res/values*/strings.xml)", false)
    .action(async (options: { force: boolean; android: boolean }) => {
      const path = resolve(process.cwd(), CONFIG_FILE_NAME);
      if (existsSync(path) && !options.force) {
        throw new Error(`${CONFIG_FILE_NAME} already exists. Use --force to overwrite it.`);
      }

      await writeTextFile(path, createConfigTemplate(options.android ? "android" : "default"));
      logger.success(`Created ${path}`);
      logger.info(
        [
          "Next steps:",
          "  1. Point source, outputs and include at your project's files",
          '  2. Describe your product in "context" so the AI knows what it is translating',
          "  3. Set the API keys you use: DEEPL_API_KEY, GOOGLE_TRANSLATE_API_KEY, OPENROUTER_API_KEY",
          '  4. Pick a model for "refiner.model": stryngz models --category translation',
          "  5. Preview the result: stryngz sync --dry-run",
        ].join("\n"),
      );
    });
}
