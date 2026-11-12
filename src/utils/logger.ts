import { createConsola, LogLevels, type ConsolaInstance } from "consola";

export type Logger = Pick<ConsolaInstance, "info" | "warn" | "error" | "debug" | "success" | "start" | "box">;

export const logger = createConsola({
  level: LogLevels.info,
  formatOptions: { date: false, colors: true, compact: false },
});

export function setVerbose(verbose: boolean): void {
  logger.level = verbose ? LogLevels.debug : LogLevels.info;
}

export function createSilentLogger(): Logger {
  return createConsola({ level: LogLevels.silent });
}
