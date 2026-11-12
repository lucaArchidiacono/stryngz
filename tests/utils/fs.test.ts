import { readdir } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeTextFile } from "../../src/utils/fs.js";
import { createTempProject } from "../helpers.js";

describe("writeTextFile", () => {
  let project: Awaited<ReturnType<typeof createTempProject>>;

  beforeEach(async () => {
    project = await createTempProject();
  });

  afterEach(async () => {
    await project.remove();
  });

  it("creates parent directories and leaves no temporary files behind", async () => {
    await writeTextFile(project.path("a/b/c.json"), "{}\n");
    expect(await project.read("a/b/c.json")).toBe("{}\n");
    expect(await readdir(project.path("a/b"))).toEqual(["c.json"]);
  });
});
