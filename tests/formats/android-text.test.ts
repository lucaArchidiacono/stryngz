import { describe, expect, it } from "vitest";
import { decodeAndroidContent, encodeAndroidContent, isValidResourceName, type ContentSegment } from "../../src/formats/android-text.js";

const text = (value: string): ContentSegment => ({ kind: "text", text: value });
const tag = (xml: string): ContentSegment => ({ kind: "tag", xml });
const decode = (...segments: ContentSegment[]) => decodeAndroidContent(segments);

describe("decodeAndroidContent", () => {
  it("decodes Android escapes", () => {
    expect(decode(text(String.raw`Don\'t say \"hi\" \\ \@home é\nNext\tTab`)).value).toBe(`Don't say "hi" \\ @home é\nNext\tTab`);
  });

  it("collapses unquoted whitespace, trims the ends, and keeps whitespace inside quotes", () => {
    expect(decode(text("\n    Hello\n      world  \n")).value).toBe("Hello world");
    expect(decode(text(`"  It's  spaced "`)).value).toBe("  It's  spaced ");
    expect(decode(text(String.raw`\nIndented`)).value).toBe("\nIndented");
  });

  it("keeps markup, escaping the text around it", () => {
    expect(decode(text("\n  Tom & "), tag("<b>"), text("Jerry"), tag("</b>"), text(" <3\n"))).toEqual({
      value: "Tom &amp; <b>Jerry</b> &lt;3",
      markup: true,
    });
  });
});

describe("encodeAndroidContent", () => {
  it.each([
    ["Don't", String.raw`Don\'t`],
    ['Say "hi"', String.raw`Say \"hi\"`],
    ["a\\b", String.raw`a\\b`],
    ["Line 1\nLine 2\tx", String.raw`Line 1\nLine 2\tx`],
    ["Tom & Jerry <3", "Tom &amp; Jerry &lt;3"],
    ["@string/x", String.raw`\@string/x`],
    ["Email @ home?", "Email @ home?"],
  ])("escapes %j", (value, expected) => {
    expect(encodeAndroidContent(value, false)).toBe(expected);
  });

  it("quotes values whose spaces would otherwise collapse", () => {
    expect(encodeAndroidContent(" leading", false)).toBe('" leading"');
    expect(encodeAndroidContent("two  spaces", false)).toBe('"two  spaces"');
  });

  it("writes markup as tags and escapes stray & and < that machine translation left", () => {
    expect(encodeAndroidContent("It's <b>%1$s</b> &amp; more", true)).toBe(String.raw`It\'s <b>%1$s</b> &amp; more`);
    expect(encodeAndroidContent("<b>Tom & Jerry</b> < 3", true)).toBe("<b>Tom &amp; Jerry</b> &lt; 3");
  });

  it("round-trips through decoding", () => {
    for (const value of ["Don't", '  "quoted"  ', "@home", "a\\nb", "Line\nbreak", "100% sure", " ", "x  y"]) {
      expect(decode(text(encodeAndroidContent(value, false))).value).toBe(value);
    }
  });
});

describe("isValidResourceName", () => {
  it("accepts resource names only", () => {
    expect(["welcome_title", "Title2", "settings.title"].every(isValidResourceName)).toBe(true);
    expect(["Hello World", "2fa_code", "save-button", "Save %@"].some(isValidResourceName)).toBe(false);
  });
});
