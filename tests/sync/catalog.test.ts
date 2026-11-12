import { describe, expect, it } from "vitest";
import type { Entry } from "../../src/formats/types.js";
import {
  addMissingSourceKeys,
  buildSourceLanguageDocument,
  buildTargetDocument,
  dedupeEntries,
  findMissingTranslations,
  mergeEntries,
  orderSourceEntries,
  sortEntries,
} from "../../src/sync/catalog.js";

const entry = (key: string, value = key, comment?: string): Entry => (comment ? { key, value, comment } : { key, value });

const appName: Entry = { key: "app_name", value: "Stryngz", translatable: false };

describe("sortEntries", () => {
  it("sorts keys alphabetically, with accents and case next to their base letter", () => {
    const sorted = sortEntries(["banana", "Apple", "cherry", "apple", "Äpfel", "Zebra"].map((key) => entry(key))).map((e) => e.key);
    expect(sorted).toEqual(["Äpfel", "apple", "Apple", "banana", "cherry", "Zebra"]);
  });
});

describe("orderSourceEntries", () => {
  it("keeps a sorted file sorted and appends new keys to a hand-organized one", () => {
    const sorted = [entry("a"), entry("c")];
    expect(orderSourceEntries(sorted, [...sorted, entry("b")]).map((e) => e.key)).toEqual(["a", "b", "c"]);

    const handOrganized = [entry("welcome"), entry("about")];
    expect(orderSourceEntries(handOrganized, [...handOrganized, entry("b"), entry("z")]).map((e) => e.key)).toEqual(["welcome", "about", "b", "z"]);
  });
});

describe("dedupeEntries", () => {
  it("keeps the first occurrence and lists the duplicates", () => {
    expect(dedupeEntries([entry("a", "1"), entry("b"), entry("a", "2")])).toEqual({
      entries: [entry("a", "1"), entry("b")],
      duplicates: ["a"],
    });
  });
});

describe("mergeEntries", () => {
  it("takes the first non-empty value and the first comment per key", () => {
    const merged = mergeEntries([
      [entry("a", "from strings"), entry("b", ""), entry("c", "C")],
      [entry("a", "from json"), entry("b", "B from json"), entry("c", "C", "note")],
    ]);
    expect([...merged.values()]).toEqual([entry("a", "from strings"), entry("b", "B from json"), entry("c", "C", "note")]);
  });
});

describe("addMissingSourceKeys", () => {
  it("adds keys from code with the key as value, without duplicates", () => {
    const result = addMissingSourceKeys([entry("Hello", "Hello!")], ["Save", "Hello", "Cancel", "Save"]);
    expect(result).toEqual({
      entries: [entry("Hello", "Hello!"), entry("Cancel"), entry("Save")],
      added: ["Cancel", "Save"],
    });
  });
});

describe("findMissingTranslations", () => {
  it("returns translatable source entries that are missing or empty in the target", () => {
    const source = [entry("a"), entry("b"), entry("c"), entry("blank", " "), appName];
    const existing = new Map([
      ["a", entry("a", "A")],
      ["b", entry("b", "")],
    ]);
    expect(findMissingTranslations(source, existing).map((e) => e.key)).toEqual(["b", "c"]);
  });
});

describe("buildSourceLanguageDocument", () => {
  it("mirrors the source with its flags, keeping the file's own comments and header", () => {
    const current = { header: "/* en */", entries: [entry("a", "old", "file note"), entry("stale")] };
    const document = buildSourceLanguageDocument(current, [entry("b", "B", "source note"), entry("a", "A", "source a"), appName]);
    expect(document).toEqual({ header: "/* en */", entries: [entry("a", "A", "file note"), appName, entry("b", "B", "source note")] });
  });
});

describe("buildTargetDocument", () => {
  const androidSource = new Map<string, Entry>([
    [appName.key, appName],
    ["styled", { key: "styled", value: "Hi <b>%1$s</b>", markup: true }],
    ["pct", { key: "pct", value: "100%", attributes: { formatted: "false", "tools:ignore": "X" } }],
  ]);

  it("adds new translations and keeps existing and stale entries", () => {
    const current = { entries: [entry("Hello", "Hallo", "translator note"), entry("Old key", "Alt")] };
    const existing = new Map([
      ["Hello", entry("Hello", "Hallo")],
      ["Old key", entry("Old key", "Alt")],
      ["Empty", entry("Empty", "")],
    ]);
    const translations = new Map([
      ["Save", "Speichern"],
      ["Empty", "Leer"],
    ]);
    const source = new Map([
      ["Save", entry("Save", "Save", "Button title")],
      ["Hello", entry("Hello", "Hello", "Greeting")],
    ]);

    expect(buildTargetDocument(current, existing, translations, source)).toEqual({
      entries: [entry("Empty", "Leer"), entry("Hello", "Hallo", "translator note"), entry("Old key", "Alt"), entry("Save", "Speichern", "Button title")],
    });
  });

  it("gives new translations the source's markup flag and inheritable attributes", () => {
    const translations = new Map([
      ["styled", "Hallo <b>%1$s</b>"],
      ["pct", "100%"],
    ]);
    expect(buildTargetDocument({ entries: [] }, new Map(), translations, androidSource).entries).toEqual([
      { key: "pct", value: "100%", attributes: { formatted: "false" } },
      { key: "styled", value: "Hallo <b>%1$s</b>", markup: true },
    ]);
  });

  it("keeps a target file's header, own flags, attributes and XML extras", () => {
    const current = {
      header: "<!-- de -->",
      rootAttributes: [["xmlns:tools", "http://schemas.android.com/tools"]] as Array<[string, string]>,
      preserved: [{ text: '<plurals name="p"/>', after: "pct" }],
      entries: [{ key: "pct", value: "100 %", attributes: { "tools:ignore": "Typos" } }, { key: "local", value: "x", translatable: false as const }],
    };
    const document = buildTargetDocument(current, mergeEntries([current.entries]), new Map(), androidSource);
    expect(document).toEqual({ ...current, entries: [current.entries[1], current.entries[0]] });
  });
});
