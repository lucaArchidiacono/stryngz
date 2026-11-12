import { describe, expect, it } from "vitest";
import { decodeStringLiteral, hasTemplateInterpolation } from "../../src/extraction/literal.js";

describe("decodeStringLiteral", () => {
  it.each([
    [String.raw`Hello\nWorld\tTab`, "Hello\nWorld\tTab"],
    [String.raw`Say \"Hi\", it\'s a back\`tick`, "Say \"Hi\", it's a back`tick"],
    [String.raw`C:\\temp`, "C:\\temp"],
    [String.raw`\x41\u0042\u{1F600}`, "AB😀"],
    ["line \\\ncontinued", "line continued"],
  ])("decodes %j", (raw, expected) => {
    expect(decodeStringLiteral(raw)).toBe(expected);
  });
});

describe("hasTemplateInterpolation", () => {
  it("detects unescaped ${…} only", () => {
    expect(hasTemplateInterpolation("Hello ${name}")).toBe(true);
    expect(hasTemplateInterpolation("Hello \\${name}")).toBe(false);
    expect(hasTemplateInterpolation("Price: $5 {name}")).toBe(false);
  });
});
