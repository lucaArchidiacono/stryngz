import { describe, expect, it } from "vitest";
import { parseJson, serializeJson } from "../../src/formats/json.js";
import { FormatParseError, type LocalizationDocument } from "../../src/formats/types.js";

describe("parseJson", () => {
  it("parses a flat object into decoded entries", () => {
    expect(parseJson(String.raw`{ "Hello": "Hallo", "Line 1\nLine 2": "Say \"Hi\" é" }`).entries).toEqual([
      { key: "Hello", value: "Hallo" },
      { key: "Line 1\nLine 2", value: 'Say "Hi" é' },
    ]);
  });

  it("returns no entries for an empty file or object", () => {
    expect(parseJson(" \n")).toEqual({ entries: [] });
    expect(parseJson("{}")).toEqual({ entries: [] });
  });

  it("rejects invalid JSON and anything but a flat object of strings", () => {
    expect(() => parseJson("{ invalid }")).toThrow(FormatParseError);
    expect(() => parseJson("[]")).toThrow("Expected a JSON object at the top level, found an array");
    expect(() => parseJson('{ "a": "A", "nested": { "b": "B" } }')).toThrow(/"nested" must be a string, found an object/);
    expect(() => parseJson('{ "count": 3 }')).toThrow(/found a number/);
  });
});

describe("serializeJson", () => {
  it("writes two-space indented JSON with a trailing newline", () => {
    expect(serializeJson({ entries: [{ key: "a", value: "A" }, { key: "b", value: "B" }] })).toBe('{\n  "a": "A",\n  "b": "B"\n}\n');
    expect(serializeJson({ entries: [] })).toBe("{}\n");
  });

  it("round-trips documents without accumulating escapes", () => {
    const document: LocalizationDocument = {
      entries: [
        { key: "Hello %@", value: "Hallo %@" },
        { key: 'Quote " and \\ backslash', value: 'Zitat " und \\ Backslash' },
        { key: "Multi\nline", value: "Grüezi 👋\nzeilig" },
        { key: "Empty", value: "" },
      ],
    };
    let content = serializeJson(document);
    for (let i = 0; i < 3; i++) content = serializeJson(parseJson(content));
    expect(parseJson(content)).toEqual(document);
  });
});
