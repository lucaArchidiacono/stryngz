import type { Entry, LocalizationDocument } from "../formats/types.js";

const collator = new Intl.Collator("en", { sensitivity: "variant" });

// A fixed locale keeps the order identical on every machine; ties fall back to code units.
function compareKeys(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

export function sortEntries(entries: readonly Entry[]): Entry[] {
  return [...entries].sort((a, b) => compareKeys(a.key, b.key));
}

export function isSorted(entries: readonly Entry[]): boolean {
  return entries.every((entry, index) => index === 0 || compareKeys(entries[index - 1].key, entry.key) <= 0);
}

export function dedupeEntries(entries: readonly Entry[]): { entries: Entry[]; duplicates: string[] } {
  const seen = new Set<string>();
  const unique: Entry[] = [];
  const duplicates: string[] = [];
  for (const entry of entries) {
    if (seen.has(entry.key)) {
      duplicates.push(entry.key);
      continue;
    }
    seen.add(entry.key);
    unique.push(entry);
  }
  return { entries: unique, duplicates };
}

// For several files of one language (.strings and .json): the first non-empty value and the first comment win.
export function mergeEntries(lists: ReadonlyArray<readonly Entry[]>): Map<string, Entry> {
  const merged = new Map<string, Entry>();
  for (const entries of lists) {
    for (const entry of entries) {
      const current = merged.get(entry.key);
      if (!current) {
        merged.set(entry.key, { ...entry });
        continue;
      }
      if (current.value === "" && entry.value !== "") {
        current.value = entry.value;
        if (entry.markup) current.markup = true;
        else delete current.markup;
      }
      if (!current.comment && entry.comment) current.comment = entry.comment;
    }
  }
  return merged;
}

export function addMissingSourceKeys(entries: readonly Entry[], keys: Iterable<string>): { entries: Entry[]; added: string[] } {
  const present = new Set(entries.map((entry) => entry.key));
  const added = [...new Set(keys)].filter((key) => !present.has(key)).sort(compareKeys);
  return { entries: [...entries, ...added.map((key) => ({ key, value: key }))], added };
}

// Hand-organized source files keep their layout: new keys go to the end unless the file is sorted.
export function orderSourceEntries(existing: readonly Entry[], all: readonly Entry[]): Entry[] {
  return isSorted(existing) ? sortEntries(all) : [...all];
}

export function findMissingTranslations(sourceEntries: readonly Entry[], existing: ReadonlyMap<string, Entry>): Entry[] {
  return sourceEntries.filter((entry) => {
    if (entry.translatable === false || entry.value.trim() === "") return false;
    const current = existing.get(entry.key);
    return current === undefined || current.value === "";
  });
}

export function buildSourceLanguageDocument(current: LocalizationDocument, sourceEntries: readonly Entry[]): LocalizationDocument {
  const own = byKey(current.entries);
  const entries = sourceEntries.map((entry) => {
    const mine = own.get(entry.key);
    const result: Entry = { ...entry };
    const comment = mine?.comment ?? entry.comment;
    if (comment) result.comment = comment;
    const attributes = mine?.attributes ?? entry.attributes;
    if (attributes) result.attributes = attributes;
    return result;
  });
  return withFileExtras(sortEntries(entries), current);
}

// formatted="false" must match the source; attributes like tools:ignore only concern the source file.
const INHERITED_ATTRIBUTES = ["formatted"];

// Keys are never removed from target files.
export function buildTargetDocument(
  current: LocalizationDocument,
  existing: ReadonlyMap<string, Entry>,
  translations: ReadonlyMap<string, string>,
  sourceEntries: ReadonlyMap<string, Entry>,
): LocalizationDocument {
  const own = byKey(current.entries);
  const keys = new Set([...existing.keys(), ...translations.keys()]);

  const entries = [...keys].map((key) => {
    const mine = own.get(key);
    const source = sourceEntries.get(key);
    const translated = translations.get(key);
    const entry: Entry = { key, value: translated ?? existing.get(key)?.value ?? "" };

    const comment = mine?.comment ?? source?.comment;
    if (comment) entry.comment = comment;

    const markup = translated !== undefined ? source?.markup : existing.get(key)?.markup;
    if (markup) entry.markup = true;

    if (mine?.translatable === false) entry.translatable = false;

    const attributes = mine?.attributes ?? inheritAttributes(source);
    if (attributes) entry.attributes = attributes;
    return entry;
  });

  return withFileExtras(sortEntries(entries), current);
}

function inheritAttributes(source: Entry | undefined): Record<string, string> | undefined {
  const inherited = Object.entries(source?.attributes ?? {}).filter(([name]) => INHERITED_ATTRIBUTES.includes(name));
  return inherited.length > 0 ? Object.fromEntries(inherited) : undefined;
}

function byKey(entries: readonly Entry[]): Map<string, Entry> {
  const map = new Map<string, Entry>();
  for (const entry of entries) if (!map.has(entry.key)) map.set(entry.key, entry);
  return map;
}

export function withFileExtras(entries: Entry[], current: LocalizationDocument): LocalizationDocument {
  const document: LocalizationDocument = { entries };
  if (current.header !== undefined) document.header = current.header;
  if (current.rootAttributes !== undefined) document.rootAttributes = current.rootAttributes;
  if (current.preserved !== undefined) document.preserved = current.preserved;
  return document;
}
