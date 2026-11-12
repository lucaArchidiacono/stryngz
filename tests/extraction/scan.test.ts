import { writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_EXTRACT_PATTERN } from "../../src/extraction/pattern.js";
import { scanSourceCode } from "../../src/extraction/scan.js";
import { createTempProject } from "../helpers.js";

describe("scanSourceCode", () => {
  let project: Awaited<ReturnType<typeof createTempProject>>;

  beforeEach(async () => {
    project = await createTempProject();
  });

  afterEach(async () => {
    await project.remove();
  });

  const scan = (snippets?: { linesAround: number; maxPerString: number }) =>
    scanSourceCode({ rootDir: project.root, include: ["src/**/*"], exclude: ["**/vendor/**"], pattern: DEFAULT_EXTRACT_PATTERN, snippets });

  it("collects each key once, with the first place it appears", async () => {
    await project.write("src/b.ts", '_("Save")\n_("Cancel")');
    await project.write("src/a.ts", '\n_("Save")');
    await project.write("src/vendor/lib.ts", '_("Vendor")');

    const result = await scan();

    expect(result.fileCount).toBe(2);
    expect([...result.keys]).toEqual([
      ["Save", { file: "src/a.ts", line: 2, snippets: [] }],
      ["Cancel", { file: "src/b.ts", line: 2, snippets: [] }],
    ]);
  });

  it("collects code snippets for every key, up to the limit, across files", async () => {
    await project.write("src/a.ts", ["function a() {", '  save(_("Save"));', "}"].join("\n"));
    await project.write("src/b.ts", ["// b", 'button(_("Save"))', 'title(_("Title"))', "// end"].join("\n"));
    await project.write("src/c.ts", 'x(_("Save"))');

    const result = await scan({ linesAround: 1, maxPerString: 2 });

    expect(result.keys.get("Save")?.snippets).toEqual([
      { file: "src/a.ts", startLine: 1, code: ["function a() {", '  save(_("Save"));', "}"], lines: [2] },
      { file: "src/b.ts", startLine: 1, code: ["// b", 'button(_("Save"))', 'title(_("Title"))'], lines: [2] },
    ]);
    expect((await scan({ linesAround: 0, maxPerString: 2 })).keys.get("Save")?.snippets).toEqual([]);
  });

  it("reports dynamic keys and unreadable files without failing", async () => {
    await project.write("src/app.ts", "_(`Hi ${name}`)");
    await writeFile(project.path("src/logo.png"), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00]));

    const result = await scan();

    expect(result.skipped).toEqual([{ file: "src/app.ts", line: 1, text: "Hi ${name}", reason: expect.any(String) }]);
    expect(result.unreadable).toEqual([{ file: "src/logo.png", error: expect.stringContaining("not valid UTF-8") }]);
  });
});
