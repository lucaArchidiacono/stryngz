import { relative } from "node:path";
import type { RefineGroup, RefineItem, RefineOutcome } from "../ai/refiner.js";
import { outputPathFor, sourcePathFor, type Project } from "../config/load.js";
import type { CatalogConfig } from "../config/schema.js";
import { scanSourceCode, type CodeScan } from "../extraction/scan.js";
import type { CodeSnippet } from "../extraction/snippet.js";
import { isValidResourceName } from "../formats/android-text.js";
import { FormatParseError, getCodec, type Entry, type FileType, type LocalizationDocument } from "../formats/index.js";
import type { ChainResult } from "../translation/chain.js";
import { readTextFile, writeTextFile } from "../utils/fs.js";
import type { Logger } from "../utils/logger.js";
import { plural, truncate } from "../utils/text.js";
import {
  addMissingSourceKeys,
  buildSourceLanguageDocument,
  buildTargetDocument,
  dedupeEntries,
  findMissingTranslations,
  mergeEntries,
  orderSourceEntries,
  withFileExtras,
} from "./catalog.js";
import type {
  FileReport,
  FileStatus,
  LanguageReport,
  SyncDependencies,
  SyncOptions,
  SyncReport,
  TranslationServices,
} from "./types.js";

interface LoadedFile {
  path: string;
  type: FileType;
  raw?: string;
  document: LocalizationDocument;
}

interface LanguagePlan {
  language: string;
  files: LoadedFile[];
  existing: Map<string, Entry>;
  missing: Entry[];
}

interface CatalogPlan {
  scan: CodeScan;
  source: LoadedFile;
  sourceLanguageFiles: LoadedFile[];
  sourceSync: { entries: Entry[]; added: string[] };
  sourceEntries: Map<string, Entry>;
  languages: LanguagePlan[];
}

interface RunContext {
  project: Project;
  log: Logger;
  warn(message: string): void;
  display(path: string): string;
}

export async function runSync(project: Project, options: SyncOptions, deps: SyncDependencies): Promise<SyncReport> {
  const { config } = project;
  const log = deps.logger;
  const warnings: string[] = [];
  const run: RunContext = {
    project,
    log,
    warn: (message) => {
      warnings.push(message);
      log.warn(message);
    },
    display: (path) => relative(project.rootDir, path) || path,
  };

  // 1–3. Scan, load and plan every catalog first: a malformed file stops the run before any API call or write.
  const catalogs: CatalogPlan[] = [];
  for (const catalog of config.catalogs) {
    catalogs.push(await planCatalog(run, catalog, options.languages ?? config.targetLanguages));
  }

  // 4. Translate, with one set of services for every catalog.
  const shared: { services?: Promise<TranslationServices> } = {};
  const translationDeps: SyncDependencies = {
    logger: log,
    createTranslationServices: () => (shared.services ??= deps.createTranslationServices()),
  };
  const translations: TranslationRun[] = [];
  for (const catalog of catalogs) {
    const codeFor = (key: string) => {
      const snippets = catalog.scan.keys.get(key)?.snippets;
      return snippets && snippets.length > 0 ? snippets : undefined;
    };
    translations.push(await translateMissing(catalog.languages, config.sourceLanguage, catalog.sourceEntries, codeFor, translationDeps));
  }
  if (!shared.services) log.info("All translations are up to date");

  // 5. Write
  const writes: Array<{ file: LoadedFile; document: LocalizationDocument }> = [];
  catalogs.forEach(({ source, sourceLanguageFiles, sourceSync, sourceEntries, languages }, index) => {
    if (sourceSync.added.length > 0) {
      const entries = orderSourceEntries(source.document.entries, sourceSync.entries);
      writes.push({ file: source, document: withFileExtras(entries, source.document) });
    }
    for (const file of sourceLanguageFiles) {
      writes.push({ file, document: buildSourceLanguageDocument(file.document, sourceSync.entries) });
    }
    for (const plan of languages) {
      const translated = translations[index].texts.get(plan.language) ?? new Map<string, string>();
      for (const file of plan.files) {
        writes.push({ file, document: buildTargetDocument(file.document, plan.existing, translated, sourceEntries) });
      }
    }
  });

  const files: FileReport[] = [];
  for (const { file, document } of writes) {
    if (file.raw === undefined && document.entries.length === 0) continue;
    const content = getCodec(file.type).serialize(document);
    const status: FileStatus = file.raw === undefined ? "created" : file.raw === content ? "unchanged" : "updated";
    if (status !== "unchanged") {
      if (!options.dryRun) await writeTextFile(file.path, content);
      const verb = status === "created" ? ["Created", "Would create"] : ["Updated", "Would update"];
      log.info(`${verb[options.dryRun ? 1 : 0]} ${run.display(file.path)}`);
    }
    files.push({ path: run.display(file.path), status });
  }

  return {
    dryRun: options.dryRun,
    scannedFiles: catalogs.reduce((sum, catalog) => sum + catalog.scan.fileCount, 0),
    keysInCode: catalogs.reduce((sum, catalog) => sum + catalog.scan.keys.size, 0),
    addedSourceKeys: catalogs.flatMap((catalog) => catalog.sourceSync.added),
    languages: mergeLanguageReports(translations.map((translation) => translation.reports)),
    files,
    ai: shared.services ? (await shared.services).aiUsage() : [],
    warnings,
  };
}

async function planCatalog(run: RunContext, catalog: CatalogConfig, languages: readonly string[]): Promise<CatalogPlan> {
  const { project, log } = run;
  const sourcePath = sourcePathFor(project, catalog);
  const load = (path: string, type: FileType) => loadFile(path, type, run.display, run.warn);
  const loadOutputs = async (language: string): Promise<LoadedFile[]> => {
    const files: LoadedFile[] = [];
    for (const output of catalog.outputs) {
      const path = outputPathFor(project, output, language);
      // The source file is updated separately.
      if (path !== sourcePath) files.push(await load(path, output.type));
    }
    return files;
  };

  // 1. Scan
  const scan = await scanSourceCode({
    rootDir: project.rootDir,
    include: catalog.include,
    exclude: catalog.exclude,
    pattern: catalog.extractPattern,
    keyReplacements: catalog.keyReplacements,
    snippets: project.config.context.codeSnippets,
  });
  log.info(`Scanned ${plural(scan.fileCount, "file")} for ${run.display(sourcePath)}, found ${plural(scan.keys.size, "key")}`);
  for (const skipped of scan.skipped) run.warn(`${skipped.file}:${skipped.line}: skipped ${skipped.reason}`);
  for (const { file, error } of scan.unreadable) run.warn(`${file}: could not be read (${error})`);

  // 2. Load
  const source = await load(sourcePath, catalog.source.type);
  const sourceLanguageFiles = await loadOutputs(project.config.sourceLanguage);
  const targetFiles = new Map<string, LoadedFile[]>();
  for (const language of languages) {
    targetFiles.set(language, await loadOutputs(language));
  }

  // 3. Plan
  const sourceSync = addMissingSourceKeys(source.document.entries, scan.keys.keys());
  if (sourceSync.added.length > 0) {
    log.info(`${plural(sourceSync.added.length, "new key")} for ${run.display(source.path)}`);
  }
  if (catalog.source.type === "xml" || catalog.outputs.some((output) => output.type === "xml")) {
    assertAndroidResourceNames(sourceSync.entries.map((entry) => entry.key));
  }

  return {
    scan,
    source,
    sourceLanguageFiles,
    sourceSync,
    sourceEntries: new Map(sourceSync.entries.map((entry) => [entry.key, entry])),
    languages: [...targetFiles].map(([language, files]) => {
      const existing = mergeEntries(files.map((file) => file.document.entries));
      return { language, files, existing, missing: findMissingTranslations(sourceSync.entries, existing) };
    }),
  };
}

// Every catalog reports the same languages; the summary counts them together.
function mergeLanguageReports(catalogs: readonly LanguageReport[][]): LanguageReport[] {
  const merged = new Map<string, LanguageReport>();
  for (const report of catalogs.flat()) {
    const current = merged.get(report.language);
    if (!current) {
      merged.set(report.language, { ...report, byProvider: { ...report.byProvider }, failed: [...report.failed], refinementSkipped: [...report.refinementSkipped] });
      continue;
    }
    current.missing += report.missing;
    current.translated += report.translated;
    current.adjustedByAi += report.adjustedByAi;
    for (const [provider, count] of Object.entries(report.byProvider)) {
      current.byProvider[provider] = (current.byProvider[provider] ?? 0) + count;
    }
    current.failed.push(...report.failed);
    current.refinementSkipped.push(...report.refinementSkipped);
  }
  return [...merged.values()];
}

async function loadFile(
  path: string,
  type: FileType,
  display: (path: string) => string,
  warn: (message: string) => void,
): Promise<LoadedFile> {
  const raw = await readTextFile(path);
  if (raw === undefined) return { path, type, document: { entries: [] } };

  let document: LocalizationDocument;
  try {
    document = getCodec(type).parse(raw);
  } catch (error) {
    if (error instanceof FormatParseError) {
      throw new Error(`Cannot read ${display(path)}: ${error.message}. Nothing was written; fix the file and run again.`);
    }
    throw error;
  }

  const { entries, duplicates } = dedupeEntries(document.entries);
  if (duplicates.length > 0) {
    const keys = duplicates.map((key) => `"${truncate(key, 40)}"`).join(", ");
    warn(`${display(path)}: duplicate ${duplicates.length === 1 ? "key" : "keys"} ${keys}; kept the first occurrence`);
  }
  return { path, type, raw, document: { ...document, entries } };
}

type FinalOutcome =
  | { ok: true; text: string; provider: string; adjusted: boolean; refinementError?: string }
  | { ok: false; reasons: string[] };

interface TranslationRun {
  reports: LanguageReport[];
  texts: Map<string, Map<string, string>>;
}

function assertAndroidResourceNames(keys: readonly string[]): void {
  const invalid = keys.filter((key) => !isValidResourceName(key));
  if (invalid.length === 0) return;
  const shown = invalid.slice(0, 5).map((key) => `"${truncate(key, 40)}"`).join(", ");
  const more = invalid.length > 5 ? ` and ${invalid.length - 5} more` : "";
  throw new Error(
    `Android string resources need keys that are valid resource names (letters, digits, "_" and ".", not starting with a digit). ` +
      `These keys are not: ${shown}${more}. Use identifier keys such as "welcome_title", e.g. by extracting R.string.<name> references.`,
  );
}

async function translateMissing(
  plans: readonly LanguagePlan[],
  sourceLanguage: string,
  sourceEntries: ReadonlyMap<string, Entry>,
  codeFor: (key: string) => readonly CodeSnippet[] | undefined,
  deps: SyncDependencies,
): Promise<TranslationRun> {
  const log = deps.logger;
  const reports = new Map<string, LanguageReport>(
    plans.map((plan) => [
      plan.language,
      { language: plan.language, missing: plan.missing.length, translated: 0, byProvider: {}, adjustedByAi: 0, failed: [], refinementSkipped: [] },
    ]),
  );
  const texts = new Map<string, Map<string, string>>();

  const pending = plans.filter((plan) => plan.missing.length > 0);
  if (pending.length === 0) return { reports: [...reports.values()], texts };

  const services = await deps.createTranslationServices();

  const machine = new Map<string, Map<string, ChainResult>>();
  for (const plan of pending) {
    const items = plan.missing.map((entry) => ({
      id: entry.key,
      text: entry.value,
      key: entry.key,
      note: entry.comment,
      code: codeFor(entry.key),
      markup: entry.markup === true,
    }));
    if (!services.chain) {
      const failed: ChainResult = { status: "failed", reasons: ["no translation provider is available"] };
      machine.set(plan.language, new Map(items.map((item) => [item.id, failed])));
      continue;
    }
    log.start(`${plan.language}: translating ${plural(items.length, "string")} via ${services.chain.names.join(" → ")}`);
    machine.set(plan.language, await services.chain.translate(items, sourceLanguage, plan.language));
  }

  let refined: Map<string, Map<string, RefineOutcome>> | undefined;
  if (services.refiner) {
    const groups: RefineGroup[] = [];
    for (const [language, results] of machine) {
      const items: RefineItem[] = [];
      for (const [key, result] of results) {
        if (result.status === "failed") continue;
        const source = sourceEntries.get(key);
        if (!source) continue;
        items.push({
          id: key,
          key,
          source: source.value,
          draft: result.text,
          note: source.comment,
          problem: result.status === "needs-fix" ? result.problem : undefined,
          code: codeFor(key),
        });
      }
      if (items.length > 0) groups.push({ language, items });
    }

    const total = groups.reduce((sum, group) => sum + group.items.length, 0);
    if (total > 0) {
      log.start(`Refining ${plural(total, "translation")} with ${services.refiner.model}`);
      refined = await services.refiner.refine(groups, sourceLanguage);
    }
  }

  for (const plan of pending) {
    const report = reports.get(plan.language)!;
    const translated = new Map<string, string>();
    texts.set(plan.language, translated);

    for (const entry of plan.missing) {
      const result = machine.get(plan.language)?.get(entry.key) ?? { status: "failed", reasons: ["not translated"] };
      const outcome = combine(result, refined?.get(plan.language)?.get(entry.key));

      if (!outcome.ok) {
        report.failed.push({ key: entry.key, reasons: outcome.reasons });
        continue;
      }

      translated.set(entry.key, outcome.text);
      report.translated++;
      report.byProvider[outcome.provider] = (report.byProvider[outcome.provider] ?? 0) + 1;
      if (outcome.adjusted) {
        report.adjustedByAi++;
        if (result.status !== "failed") {
          log.debug(`${plan.language} "${truncate(entry.value)}": "${truncate(result.text)}" → "${truncate(outcome.text)}"`);
        }
      }
      if (outcome.refinementError) report.refinementSkipped.push({ key: entry.key, reason: outcome.refinementError });
    }

    const summary = `${plan.language}: ${report.translated}/${report.missing} translated` +
      (report.adjustedByAi > 0 ? `, ${report.adjustedByAi} improved by AI` : "");
    if (report.failed.length > 0) log.warn(`${summary}, ${report.failed.length} failed`);
    else log.success(summary);
  }

  return { reports: [...reports.values()], texts };
}

function combine(result: ChainResult, refinement: RefineOutcome | undefined): FinalOutcome {
  if (result.status === "failed") return { ok: false, reasons: result.reasons };

  if (refinement?.ok) {
    return { ok: true, text: refinement.text, provider: result.provider, adjusted: refinement.text !== result.text };
  }

  if (result.status === "needs-fix") {
    return { ok: false, reasons: refinement ? [...result.reasons, `AI refiner: ${refinement.reason}`] : result.reasons };
  }

  return { ok: true, text: result.text, provider: result.provider, adjusted: false, refinementError: refinement?.reason };
}
