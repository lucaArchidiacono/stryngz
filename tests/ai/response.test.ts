import { describe, expect, it } from "vitest";
import { parseTranslationResponse, ResponseFormatError } from "../../src/ai/response.js";

const parse = (content: string) => Object.fromEntries(parseTranslationResponse(content));

describe("parseTranslationResponse", () => {
  it("reads the requested format and the variations models produce", () => {
    expect(parse('{"translations":[{"id":"1","text":"Speichern"},{"id":"2","text":"Abbrechen"}]}')).toEqual({ "1": "Speichern", "2": "Abbrechen" });
    expect(parse('{"translations":[{"id":1,"translation":"A"}]}')).toEqual({ "1": "A" });
    expect(parse('[{"id":"1","text":"A"}]')).toEqual({ "1": "A" });
    expect(parse('{"translations":{"1":"A","2":"B"}}')).toEqual({ "1": "A", "2": "B" });
    expect(parse('{"1":"A"}')).toEqual({ "1": "A" });
  });

  it("finds the JSON inside code fences, prose and after <think> blocks", () => {
    expect(parse('```json\n{"translations":[{"id":"1","text":"A"}]}\n```')).toEqual({ "1": "A" });
    expect(parse('Here you go:\n{"translations":[{"id":"1","text":"A {name}"}]}\nLet me know!')).toEqual({ "1": "A {name}" });
    expect(parse('<think>The user wants {"id": 9}</think>\n{"translations":[{"id":"1","text":"A"}]}')).toEqual({ "1": "A" });
  });

  it.each([
    ["not JSON at all", "not valid JSON"],
    ['{"translations": []}', "contains no translations"],
  ])("rejects %j", (content, message) => {
    expect(() => parseTranslationResponse(content)).toThrow(ResponseFormatError);
    expect(() => parseTranslationResponse(content)).toThrow(message);
  });
});
