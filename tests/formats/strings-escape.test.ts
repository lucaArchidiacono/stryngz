import { describe, expect, it } from "vitest";
import { escapeStringsLiteral, unescapeStringsLiteral } from "../../src/formats/strings-escape.js";

describe("unescapeStringsLiteral", () => {
  it("decodes escapes, treating an escaped backslash as one backslash", () => {
    expect(unescapeStringsLiteral(String.raw`Line 1\nLine 2\t\"Hi\" It\'s`)).toBe("Line 1\nLine 2\t\"Hi\" It's");
    // 1.x decoded `C:\\temp` to "C:<TAB>emp".
    expect(unescapeStringsLiteral(String.raw`C:\\temp`)).toBe(String.raw`C:\temp`);
  });

  it("decodes unicode and octal escapes", () => {
    expect(unescapeStringsLiteral(String.raw`caf\U00E9 \UD83D\UDE00 \101`)).toBe("café 😀 A");
  });
});

describe("escapeStringsLiteral", () => {
  it("escapes backslashes, quotes and control characters", () => {
    expect(escapeStringsLiteral('Say "Hi"\n\tC:\\temp\u0007')).toBe(String.raw`Say \"Hi\"\n\tC:\\temp\U0007`);
  });

  it("round-trips any text", () => {
    for (const sample of ["", 'quote " and \\ backslash', "\\n literally", "tab\tnew\nline\r", "Grüezi 👋 it's", "\u0001\u001fA"]) {
      expect(unescapeStringsLiteral(escapeStringsLiteral(sample))).toBe(sample);
    }
  });
});
