import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { readTextFile } from "../utils/fs.js";
import { ConfigError, parseConfig } from "./parse.js";
import { outputPathTemplate } from "./paths.js";
import type { CatalogConfig, Config, OutputConfig } from "./schema.js";

export const CONFIG_FILE_NAME = "stryngz.config.json";

export interface Project {
  configPath: string;
  rootDir: string;
  config: Config;
}

export function findConfigFile(startDir: string = process.cwd()): string | undefined {
  let directory = resolve(startDir);
  for (;;) {
    const candidate = resolve(directory, CONFIG_FILE_NAME);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

export async function loadProject(configPath?: string): Promise<Project> {
  const path = configPath ? resolve(configPath) : findConfigFile();
  if (!path) {
    throw new Error(`Could not find ${CONFIG_FILE_NAME} in this directory or its parents. Run "stryngz init" to create one.`);
  }

  const content = await readTextFile(path);
  if (content === undefined) throw new Error(`Config file not found: ${path}`);

  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (error) {
    throw new ConfigError([`not valid JSON (${error instanceof Error ? error.message : String(error)})`], path);
  }

  return createProject(parseConfig(raw, path), path);
}

export function createProject(config: Config, configPath: string): Project {
  return { configPath: resolve(configPath), rootDir: dirname(resolve(configPath)), config };
}

export function sourcePathFor(project: Project, catalog: CatalogConfig): string {
  return resolve(project.rootDir, catalog.source.path);
}

export function outputPathFor(project: Project, output: OutputConfig, language: string): string {
  return resolve(project.rootDir, outputPathTemplate(output, language, project.config.sourceLanguage));
}
