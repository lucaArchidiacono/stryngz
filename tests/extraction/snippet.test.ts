import { describe, expect, it } from "vitest";
import { buildSnippets, renderSnippets } from "../../src/extraction/snippet.js";

const file = Array.from({ length: 30 }, (_, i) => `    line ${i + 1}`);

describe("buildSnippets", () => {
  it("keeps the lines around a match, within the file", () => {
    expect(buildSnippets("src/App.tsx", file, [{ line: 10, column: 5 }], { linesAround: 2 })).toEqual([
      { file: "src/App.tsx", startLine: 8, code: ["    line 8", "    line 9", "    line 10", "    line 11", "    line 12"], lines: [10] },
    ]);
    const [first] = buildSnippets("a.ts", file, [{ line: 1, column: 1 }], { linesAround: 5 });
    expect([first.startLine, first.code.length]).toEqual([1, 6]);
  });

  it("merges matches whose windows overlap, and keeps distant matches apart", () => {
    const snippets = buildSnippets("a.ts", file, [{ line: 25, column: 1 }, { line: 5, column: 1 }, { line: 8, column: 1 }], { linesAround: 2 });
    expect(snippets.map((snippet) => [snippet.startLine, snippet.code.length, snippet.lines])).toEqual([
      [3, 8, [5, 8]],
      [23, 5, [25]],
    ]);
  });

  it("leaves out blank lines at the edges and trailing whitespace", () => {
    const code = ["", "", "function f() {  ", '  _("Hi")\r', "}", "", ""];
    expect(buildSnippets("a.ts", code, [{ line: 4, column: 6 }], { linesAround: 3 })).toEqual([
      { file: "a.ts", startLine: 3, code: ["function f() {", '  _("Hi")', "}"], lines: [4] },
    ]);
  });

  it("shortens minified lines around the match", () => {
    const minified = `${"a".repeat(300)}_("Find me")${"b".repeat(300)}`;
    const [snippet] = buildSnippets("min.js", [minified], [{ line: 1, column: 304 }], { linesAround: 2, maxLineLength: 40 });
    expect(snippet.code[0]).toMatch(/^….*_\("Find me"\).*…$/);
    expect(snippet.code[0].length).toBeLessThan(45);
  });
});

describe("renderSnippets", () => {
  it("numbers the lines, marks matches with their item and removes common indentation", () => {
    const [snippet] = buildSnippets("a.tsx", ["\tfunction view() {", '\t\treturn <b>{_("Hi")}</b>;', "\t}"], [{ line: 2, column: 15 }], { linesAround: 1 });
    expect(renderSnippets([{ label: "1", snippet }])).toEqual([
      { file: "a.tsx", text: ["     1 | function view() {", '[1]> 2 | \treturn <b>{_("Hi")}</b>;', "     3 | }"].join("\n") },
    ]);
  });

  it("shows code shared by several strings once", () => {
    const code = ["a", 'title(_("Title"))', 'hint(_("Hint") + _("More"))', "b", ...Array.from({ length: 20 }, () => "x"), 'far(_("Far"))'];
    const at = (line: number, column: number) => buildSnippets("Screen.kt", code, [{ line, column }], { linesAround: 1 })[0];

    expect(
      renderSnippets([
        { label: "1", snippet: at(2, 9) },
        { label: "2", snippet: at(3, 9) },
        { label: "3", snippet: at(3, 22) },
        { label: "4", snippet: at(25, 8) },
      ]),
    ).toEqual([
      { file: "Screen.kt", text: ["       1 | a", '  [1]> 2 | title(_("Title"))', '[2,3]> 3 | hint(_("Hint") + _("More"))', "       4 | b"].join("\n") },
      { file: "Screen.kt", text: ["     24 | x", '[4]> 25 | far(_("Far"))'].join("\n") },
    ]);
  });
});
