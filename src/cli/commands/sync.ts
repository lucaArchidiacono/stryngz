import { Command } from "commander";
import { loadProject } from "../../config/load.js";
import { canonicalLanguage } from "../../utils/language.js";
import { runSync } from "../../sync/run.js";
import { createTranslationServices } from "../../sync/services.js";
import { logger, setVerbose } from "../../utils/logger.js";
import { formatProblems, formatSummary } from "../summary.js";

interface SyncCommandOptions {
  config?: string;
  dryRun: boolean;
  verbose: boolean;
  language?: string[];
}

export function syncCommand(): Command {
  return new Command("sync")
    .description("extract keys from code, update the source file and translate what is missing")
    .option("-c, --config <path>", "path to stryngz.config.json (default: search upwards from here)")
    .option("-d, --dry-run", "translate and report changes without writing files", false)
    .option("-v, --verbose", "show details such as every AI adjustment", false)
    .option("-l, --language <codes...>", "only process these target languages")
    .action(async (options: SyncCommandOptions) => {
      setVerbose(options.verbose);

      const project = await loadProject(options.config);
      logger.info(`Config: ${project.configPath}`);
      const languages = selectLanguages(project.config.targetLanguages, options.language);
      if (options.dryRun) logger.info("Dry run: translations are requested, but no file is written");

      const report = await runSync(
        project,
        { dryRun: options.dryRun, languages },
        {
          logger,
          createTranslationServices: () => createTranslationServices({ config: project.config, env: process.env, logger }),
        },
      );

      const problems = formatProblems(report);
      if (problems.length > 0) logger.warn(`Problems:\n${problems.map((line) => `  ${line}`).join("\n")}`);
      logger.box(formatSummary(report));

      if (report.languages.some((language) => language.failed.length > 0)) process.exitCode = 1;
    });
}

export function selectLanguages(configured: readonly string[], requested: readonly string[] | undefined): string[] | undefined {
  const codes = (requested ?? []).flatMap((value) => value.split(",")).map((code) => code.trim()).filter(Boolean);
  if (codes.length === 0) return undefined;

  const byCanonical = new Map(configured.map((language) => [canonicalLanguage(language), language]));
  const unknown = codes.filter((code) => !byCanonical.has(canonicalLanguage(code)));
  if (unknown.length > 0) {
    throw new Error(`Not in targetLanguages: ${unknown.join(", ")} (configured: ${configured.join(", ")})`);
  }
  return [...new Set(codes.map((code) => byCanonical.get(canonicalLanguage(code))!))];
}
