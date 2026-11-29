import { relative } from "node:path";
import { glob } from "glob";
import { mapWithConcurrency } from "../utils/concurrency.js";
import { readTextFile } from "../utils/fs.js";
import { extractKeys, type FoundKey, type KeyReplacement, type SkippedMatch } from "./extract.js";
import { buildSnippets, type CodeSnippet } from "./snippet.js";

export interface KeyUsage {
  file: string;
  line: number;
  snippets: CodeSnippet[];
}

export interface CodeScan {
  fileCount: number;
  keys: Map<string, KeyUsage>;
  skipped: Array<SkippedMatch & { file: string }>;
  unreadable: Array<{ file: string; error: string }>;
}

export interface CodeScanOptions {
  rootDir: string;
  include: string[];
  exclude: string[];
  pattern: string;
  keyReplacements?: readonly KeyReplacement[];
  snippets?: { linesAround: number; maxPerString: number };
}

export async function scanSourceCode(options: CodeScanOptions): Promise<CodeScan> {
  const matches = await glob(options.include, {
    cwd: options.rootDir,
    ignore: options.exclude,
    absolute: true,
    nodir: true,
  });
  const files = [...new Set(matches)].sort();
  const maxSnippets = options.snippets && options.snippets.linesAround > 0 ? options.snippets.maxPerString : 0;

  const results = await mapWithConcurrency(files, 16, async (absolutePath) => {
    const file = relative(options.rootDir, absolutePath);
    try {
      const content = (await readTextFile(absolutePath)) ?? "";
      const extraction = extractKeys(content, options.pattern, options.keyReplacements);
      const snippets = maxSnippets > 0 ? snippetsByKey(file, content, extraction.keys, options.snippets!.linesAround, maxSnippets) : undefined;
      return { file, extraction, snippets };
    } catch (error) {
      return { file, error: error instanceof Error ? error.message : String(error) };
    }
  });

  const scan: CodeScan = { fileCount: files.length, keys: new Map(), skipped: [], unreadable: [] };
  for (const result of results) {
    if ("error" in result) {
      scan.unreadable.push({ file: result.file, error: result.error ?? "unknown error" });
      continue;
    }
    for (const { key, line } of result.extraction.keys) {
      let usage = scan.keys.get(key);
      if (!usage) {
        usage = { file: result.file, line, snippets: [] };
        scan.keys.set(key, usage);
      }
      const fileSnippets = result.snippets?.get(key);
      if (fileSnippets) {
        for (const snippet of fileSnippets) {
          if (usage.snippets.length < maxSnippets) usage.snippets.push(snippet);
        }
        result.snippets?.delete(key);
      }
    }
    for (const skipped of result.extraction.skipped) {
      scan.skipped.push({ ...skipped, file: result.file });
    }
  }
  return scan;
}

function snippetsByKey(
  file: string,
  content: string,
  keys: readonly FoundKey[],
  linesAround: number,
  maxPerString: number,
): Map<string, CodeSnippet[]> {
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const matchesByKey = new Map<string, FoundKey[]>();
  for (const found of keys) matchesByKey.set(found.key, [...(matchesByKey.get(found.key) ?? []), found]);
  return new Map(
    [...matchesByKey].map(([key, matches]) => [key, buildSnippets(file, lines, matches, { linesAround }).slice(0, maxPerString)]),
  );
}
