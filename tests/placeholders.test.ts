import { describe, expect, it } from "vitest";
import { checkPlaceholders, findPlaceholders } from "../src/placeholders.js";

const tokens = (text: string) => findPlaceholders(text).map((placeholder) => placeholder.token);

describe("findPlaceholders", () => {
  it("finds printf, named and markup placeholders in text order", () => {
    expect(tokens("Hello %@, %1$@ has %2$lld (%.1f%%)")).toEqual(["%@", "%1$@", "%2$lld", "%.1f", "%%"]);
    expect(tokens("Hi {name}, {{count}} items, ${total}, %{user}, %(n)s, {0}")).toEqual(["{name}", "{{count}}", "${total}", "%{user}", "%(n)s", "{0}"]);
    expect(tokens('Hello <b>%1$s</b>, <xliff:g id="n">%2$d</xliff:g>')).toEqual(["<b>", "%1$s", "</b>", '<xliff:g id="n">', "%2$d", "</xliff:g>"]);
  });

  it("does not treat a percent sign in prose as a placeholder", () => {
    expect(tokens("100% sure, 50 % off")).toEqual([]);
  });
});

describe("checkPlaceholders", () => {
  it("accepts the same placeholders in another order, and printf arguments reordered by position", () => {
    expect(checkPlaceholders("{a} and {b}", "{b} und {a}")).toEqual({ ok: true });
    expect(checkPlaceholders("%@ has %d items", "%2$d Elemente hat %1$@")).toEqual({ ok: true });
  });

  it("rejects a positional argument with the wrong type", () => {
    expect(checkPlaceholders("%@ has %d items", "%1$d Elemente hat %2$@")).toMatchObject({ ok: false, missing: ["%@", "%d"] });
  });

  it("reports missing, unexpected and repeated placeholders", () => {
    expect(checkPlaceholders("Hello %@", "Hallo % @")).toEqual({ ok: false, missing: ["%@"], unexpected: [] });
    expect(checkPlaceholders("Hello {name}", "Hallo {Name}")).toEqual({ ok: false, missing: ["{name}"], unexpected: ["{Name}"] });
    expect(checkPlaceholders("{a} {a}", "{a}")).toEqual({ ok: false, missing: ["{a}"], unexpected: [] });
  });

  it("requires markup to be kept and properly nested, ignoring attribute quoting", () => {
    expect(checkPlaceholders("Read the <a href='/terms'>terms</a>", 'Lies die <a href="/terms">AGB</a>')).toEqual({ ok: true });
    expect(checkPlaceholders("Hello <b>%s</b>", "Hallo %s")).toEqual({ ok: false, missing: ["<b>", "</b>"], unexpected: [] });
    expect(checkPlaceholders("<b><i>x</i></b>", "<b><i>x</b></i>")).toEqual({ ok: false, missing: [], unexpected: [], misnested: true });
  });
});
