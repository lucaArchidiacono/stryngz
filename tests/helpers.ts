import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ProjectContext } from "../src/config/schema.js";
import type { TranslationRequest, Translator } from "../src/translation/types.js";

// The JSON item list of a user prompt, without the code section that may follow it.
export function promptItems<T = Array<{ id: string; source: string; draft?: string; problem?: string; key?: string; note?: string }>>(
  user: string,
): T {
  const start = user.indexOf("\n[\n");
  const end = user.indexOf("\n]", start);
  return JSON.parse(user.slice(start + 1, end + 2)) as T;
}

export function testContext(overrides: Partial<ProjectContext> = {}): ProjectContext {
  return {
    glossary: [],
    doNotTranslate: [],
    languageNotes: {},
    codeSnippets: { linesAround: 5, maxPerString: 2 },
    ...overrides,
  };
}

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export function fakeFetch(handler: (request: RecordedRequest, index: number) => Response | Promise<Response>) {
  const requests: RecordedRequest[] = [];
  const fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const request: RecordedRequest = {
      url: input,
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    requests.push(request);
    return handler(request, requests.length - 1);
  };
  return { fetch, requests };
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

export function testHttp(fetch: ReturnType<typeof fakeFetch>["fetch"], retries = 0) {
  return { fetch, sleep: async () => {}, retries };
}

export class FakeTranslator implements Translator {
  readonly requests: TranslationRequest[] = [];

  constructor(
    readonly name: string,
    private readonly behavior: (request: TranslationRequest) => Array<string | undefined> | Promise<Array<string | undefined>>,
    readonly maxBatchSize = 50,
    readonly maxBatchChars = 100_000,
  ) {}

  async translate(request: TranslationRequest): Promise<Array<string | undefined>> {
    this.requests.push(request);
    return this.behavior(request);
  }
}

export const prefixWithLanguage = (request: TranslationRequest) => request.items.map((item) => `[${request.targetLanguage}] ${item.text}`);

export async function createTempProject() {
  const root = await mkdtemp(join(tmpdir(), "stryngz-test-"));
  return {
    root,
    path: (relative: string) => join(root, relative),
    async write(relative: string, content: string) {
      const path = join(root, relative);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content, "utf-8");
    },
    async read(relative: string) {
      return readFile(join(root, relative), "utf-8");
    },
    async exists(relative: string) {
      try {
        await readFile(join(root, relative));
        return true;
      } catch {
        return false;
      }
    },
    async remove() {
      await rm(root, { recursive: true, force: true });
    },
  };
}
