import { describe, expect, it } from "vitest";
import { extractKeys } from "../../src/extraction/extract.js";
import { DEFAULT_EXTRACT_PATTERN, validateExtractPattern } from "../../src/extraction/pattern.js";

const keysOf = (content: string, pattern = DEFAULT_EXTRACT_PATTERN) => extractKeys(content, pattern).keys.map((found) => found.key);

describe("extractKeys with the default pattern", () => {
  it("finds keys in double quotes, single quotes, backticks and multi-line calls", () => {
    // 1.x only read the first capture group and missed '…' and `…`.
    expect(keysOf("_(\"double\"); _('single'); _(`backtick`); _(\n  \"multi\"\n)")).toEqual(["double", "single", "backtick", "multi"]);
  });

  it("decodes escapes inside the literal", () => {
    expect(keysOf(String.raw`_("Hello\nWorld") _('It\'s') _("ends with \\") _("next")`)).toEqual(["Hello\nWorld", "It's", "ends with \\", "next"]);
  });

  it("reports line and column", () => {
    expect(extractKeys('const a = 1;\n_("first")\n\n  _("second")', DEFAULT_EXTRACT_PATTERN).keys).toEqual([
      { key: "first", line: 2, column: 4 },
      { key: "second", line: 4, column: 6 },
    ]);
  });

  it("only matches _ itself with a single literal argument", () => {
    expect(keysOf('my_("no") $_("no") obj._("yes") _(name) _("a" + b) _("x", y)')).toEqual(["yes"]);
  });

  it("skips template literals with interpolation, but not ${…} in normal quotes", () => {
    const result = extractKeys("_(`Hello ${name}`)\n_(\"Price: ${price}\")", DEFAULT_EXTRACT_PATTERN);
    expect(result.keys.map((found) => found.key)).toEqual(["Price: ${price}"]);
    expect(result.skipped).toEqual([{ text: "Hello ${name}", line: 1, reason: expect.stringContaining("template literal") }]);
  });
});

describe("extractKeys with a custom pattern", () => {
  it("uses the first capture group that matched, as in Android's two alternatives", () => {
    const pattern = String.raw`R\.string\.([A-Za-z0-9_]+)|@string/([A-Za-z0-9_]+)`;
    expect(keysOf('getString(R.string.welcome)\n<TextView android:text="@string/title" />', pattern)).toEqual(["welcome", "title"]);
  });

  it("prefers a named group called key", () => {
    expect(keysOf('t("settings", "Title")', String.raw`t\("(\w+)",\s*"(?<key>[^"]*)"\)`)).toEqual(["Title"]);
  });
});

describe("extractKeys with key replacements", () => {
  const pattern = String.raw`(?:Summary|LocalizedStringResource)\(\s*"((?:[^"\\\n]|\\.)*)"`;
  const replacements = [
    { pattern: String.raw`\\\((?:\\\.\$|\.)(\w+)\)`, replacement: "${$1}" },
    { pattern: String.raw`\\\(placeholder:\s*\.int\)`, replacement: "%lld" },
  ];

  it("rewrites the key as written in the code, then decodes its escapes", () => {
    const code = String.raw`Summary("\(\.$target) in \"\(.applicationName)\" öffnen") LocalizedStringResource("\(placeholder: .int) Orte")`;
    expect(extractKeys(code, pattern, replacements).keys.map((found) => found.key)).toEqual(['${target} in "${applicationName}" öffnen', "%lld Orte"]);
  });

  it("skips Swift interpolation that no replacement turned into a placeholder, but not an escaped backslash", () => {
    const result = extractKeys(String.raw`Summary("Hallo \(name)") Summary("C:\\(x)")`, pattern, replacements);
    expect(result.keys.map((found) => found.key)).toEqual([String.raw`C:\(x)`]);
    expect(result.skipped).toEqual([{ text: String.raw`Hallo \(name)`, line: 1, reason: expect.stringContaining("interpolation") }]);
  });
});

describe("validateExtractPattern", () => {
  it("rejects invalid regular expressions and patterns without a capture group", () => {
    expect(validateExtractPattern(DEFAULT_EXTRACT_PATTERN)).toBeUndefined();
    expect(validateExtractPattern("tr(")).toMatch(/^is not a valid regular expression/);
    expect(validateExtractPattern(String.raw`tr\("[^"]*"\)`)).toMatch(/^must contain a capture group/);
  });
});
