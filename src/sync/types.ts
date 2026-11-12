import type { AiUsage } from "../ai/session.js";
import type { Refiner } from "../ai/refiner.js";
import type { TranslationChain } from "../translation/chain.js";
import type { Logger } from "../utils/logger.js";

export type MachineTranslation = Pick<TranslationChain, "names" | "translate">;

export type Refinement = Pick<Refiner, "model" | "refine">;

export interface SyncOptions {
  dryRun: boolean;
  languages?: string[];
}

export interface TranslationServices {
  // Missing when no translation provider has an API key.
  chain?: MachineTranslation;
  refiner?: Refinement;
  aiUsage(): AiUsage[];
}

export interface SyncDependencies {
  logger: Logger;
  // Called once, and only when something needs translating.
  createTranslationServices(): Promise<TranslationServices>;
}

export interface TranslationFailure {
  key: string;
  reasons: string[];
}

export interface LanguageReport {
  language: string;
  missing: number;
  translated: number;
  byProvider: Record<string, number>;
  adjustedByAi: number;
  failed: TranslationFailure[];
  refinementSkipped: Array<{ key: string; reason: string }>;
}

export type FileStatus = "created" | "updated" | "unchanged";

export interface FileReport {
  path: string;
  status: FileStatus;
}

export interface SyncReport {
  dryRun: boolean;
  scannedFiles: number;
  keysInCode: number;
  addedSourceKeys: string[];
  languages: LanguageReport[];
  files: FileReport[];
  ai: AiUsage[];
  warnings: string[];
}
