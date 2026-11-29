import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findConfigFile, loadProject, outputPathFor, sourcePathFor } from "../../src/config/load.js";
import { ConfigError } from "../../src/config/parse.js";
import { createTempProject } from "../helpers.js";

const config = {
  sourceLanguage: "en",
  targetLanguages: ["de"],
  source: { path: "./locales/en.strings", type: "strings" },
  outputs: [{ type: "json", path: "./locales/{lang}.json" }],
  include: ["src/**/*.ts"],
  translations: [{ provider: "google-translate" }],
};

describe("loadProject", () => {
  let project: Awaited<ReturnType<typeof createTempProject>>;

  beforeEach(async () => {
    project = await createTempProject();
  });

  afterEach(async () => {
    await project.remove();
  });

  it("resolves paths against the config's directory", async () => {
    await project.write("app/stryngz.config.json", JSON.stringify(config));
    const loaded = await loadProject(project.path("app/stryngz.config.json"));

    const [catalog] = loaded.config.catalogs;
    expect(sourcePathFor(loaded, catalog)).toBe(project.path("app/locales/en.strings"));
    expect(outputPathFor(loaded, catalog.outputs[0], "de")).toBe(project.path("app/locales/de.json"));
  });

  it("finds the config in a parent directory", async () => {
    await project.write("stryngz.config.json", JSON.stringify(config));
    await project.write("app/src/index.ts", "");
    expect(findConfigFile(project.path("app/src"))).toBe(project.path("stryngz.config.json"));
  });

  it("reports invalid JSON as a config error", async () => {
    await project.write("stryngz.config.json", "{ not json");
    await expect(loadProject(project.path("stryngz.config.json"))).rejects.toThrow(ConfigError);
  });
});
