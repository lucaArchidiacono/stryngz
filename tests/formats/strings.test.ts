import { describe, expect, it } from "vitest";
import { parseStrings, serializeStrings } from "../../src/formats/strings.js";
import { FormatParseError, type LocalizationDocument } from "../../src/formats/types.js";

describe("parseStrings", () => {
  it("parses entries and decodes escapes", () => {
    const content = ['"Hello" = "Hallo";', String.raw`"Line 1\nLine 2" = "Zeile 1\nZeile 2";`, String.raw`"Say \"Hi\"" = "Sag \"Hallo\"";`].join("\n");
    expect(parseStrings(content).entries).toEqual([
      { key: "Hello", value: "Hallo" },
      { key: "Line 1\nLine 2", value: "Zeile 1\nZeile 2" },
      { key: 'Say "Hi"', value: 'Sag "Hallo"' },
    ]);
  });

  it("accepts free formatting, unquoted tokens and the key-only shorthand", () => {
    expect(parseStrings('"a"="A";"b"   =\n  "B"  ;\ngreeting = hello;\n"OK";').entries).toEqual([
      { key: "a", value: "A" },
      { key: "b", value: "B" },
      { key: "greeting", value: "hello" },
      { key: "OK", value: "OK" },
    ]);
  });

  it("returns no entries for an empty file", () => {
    expect(parseStrings("  \n")).toEqual({ entries: [] });
  });

  it("keeps entry comments and the file header", () => {
    const content = [
      "/*",
      "  Localizable.strings",
      "*/",
      "",
      "/* Button title */",
      '"Save" = "Save";',
      "",
      "/* MARK: Errors */",
      "",
      "// Shown on errors",
      '"Retry" = "Retry"; // trailing note',
      '"Close" = "Close";',
    ].join("\n");

    expect(parseStrings(content)).toEqual({
      header: "/*\n  Localizable.strings\n*/",
      entries: [
        { key: "Save", value: "Save", comment: "Button title" },
        { key: "Retry", value: "Retry", comment: "Shown on errors\ntrailing note" },
        { key: "Close", value: "Close" },
      ],
    });
  });

  it("handles Windows line endings and a byte order mark", () => {
    expect(parseStrings('﻿/* note */\r\n"a" = "A";\r\n"b" = "B";\r\n').entries).toEqual([
      { key: "a", value: "A", comment: "note" },
      { key: "b", value: "B" },
    ]);
  });

  it.each([
    ['"a" = "A"\n"b" = "B";', 'Expected ";"', 2, 1],
    ['"a" = "unterminated;\n', "Unterminated string", 1, 7],
    ['"a" "A";', 'Expected "="', 1, 5],
  ])("rejects %j with a position instead of dropping the entry", (content, message, line, column) => {
    const error = (() => {
      try {
        parseStrings(content);
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(FormatParseError);
    expect(error).toMatchObject({ line, column });
    expect((error as Error).message).toContain(message);
  });
});

describe("serializeStrings", () => {
  it("writes one entry per line and ends with a newline", () => {
    expect(serializeStrings({ entries: [{ key: "a", value: "A" }, { key: 'Say "Hi"', value: "Line 1\nLine 2" }] })).toBe(
      `"a" = "A";\n${String.raw`"Say \"Hi\"" = "Line 1\nLine 2";`}\n`,
    );
  });

  it("writes the header and comments, separating entries with blank lines", () => {
    const content = serializeStrings({
      header: "/* Header */",
      entries: [
        { key: "a", value: "A", comment: "Button title" },
        { key: "b", value: "B" },
      ],
    });
    expect(content).toBe('/* Header */\n\n/* Button title */\n"a" = "A";\n\n"b" = "B";\n');
  });

  it("round-trips documents", () => {
    const document: LocalizationDocument = {
      header: "/* Localizable.strings */",
      entries: [
        { key: "Hello %@", value: "Hallo %@", comment: "Greeting on the home screen" },
        { key: 'Quote " and \\ backslash', value: 'Zitat " und \\ Backslash' },
        { key: "Multi\nline", value: "Mehr\nzeilig", comment: "Two lines\nof notes" },
        { key: "Emoji 👋", value: "" },
      ],
    };
    const content = serializeStrings(document);
    expect(parseStrings(content)).toEqual(document);
    expect(serializeStrings(parseStrings(content))).toBe(content);
  });
});
