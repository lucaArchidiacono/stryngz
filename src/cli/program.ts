import { Command } from "commander";
import packageJson from "../../package.json";
import { logger } from "../utils/logger.js";
import { initCommand } from "./commands/init.js";
import { modelsCommand } from "./commands/models.js";
import { syncCommand } from "./commands/sync.js";

function createProgram(): Command {
  return new Command()
    .name("stryngz")
    .description("Extract, sync and translate localization strings")
    .version(packageJson.version)
    .addCommand(syncCommand())
    .addCommand(initCommand())
    .addCommand(modelsCommand());
}

export async function run(argv: string[]): Promise<void> {
  try {
    await createProgram().parseAsync(argv);
  } catch (error) {
    logger.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
