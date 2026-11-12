import { describe, expect, it } from "vitest";
import { decodeText, matchOuterWhitespace } from "../../src/utils/text.js";

describe("decodeText", () => {
  it("honors a byte order mark and rejects bytes that are not UTF-8 instead of guessing", () => {
    const utf16le = (text: string) => [...text].flatMap((char) => [char.charCodeAt(0) & 0xff, char.charCodeAt(0) >> 8]);
    const utf16be = (text: string) => [...text].flatMap((char) => [char.charCodeAt(0) >> 8, char.charCodeAt(0) & 0xff]);

    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('"a" = "ä";')]))).toBe('"a" = "ä";');
    expect(decodeText(new Uint8Array([0xff, 0xfe, ...utf16le('"é" = "ß";')]))).toBe('"é" = "ß";');
    expect(decodeText(new Uint8Array([0xfe, 0xff, ...utf16be("Hi é")]))).toBe("Hi é");
    expect(() => decodeText(new Uint8Array([0x48, 0xe4, 0x6c]))).toThrow();
  });
});

describe("matchOuterWhitespace", () => {
  it("takes the outer whitespace from the source and keeps the inner whitespace", () => {
    expect(matchOuterWhitespace("Name: ", "Name:")).toBe("Name: ");
    expect(matchOuterWhitespace("\nDetails", "Details")).toBe("\nDetails");
    expect(matchOuterWhitespace("Save", " Speichern\n")).toBe("Speichern");
    expect(matchOuterWhitespace(" a b ", "x  y")).toBe(" x  y ");
  });
});
