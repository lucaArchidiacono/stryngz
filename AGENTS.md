# Stryngz - Localization CLI Tool

## Project Overview

Stryngz is a CLI that extracts translation keys from source code (`_("key")` by default), keeps a source localization file in sync, and translates missing strings into every target language. Machine translation (DeepL, Google Translate) does the bulk work; an optional AI refiner on OpenRouter reviews the results using the project context from `stryngz.config.json` and the code around each string. Supported file formats: iOS `.strings`, flat `.json` and Android `strings.xml`. A config describes one catalog (a set of keys with its source file, outputs and extraction) at the top level, or several in `catalogs`.

## Tech Stack

- **Runtime**: Bun for development and builds; the published bundle runs on Node
- **Language**: TypeScript (strict)
- **CLI**: Commander
- **Config validation**: Zod (v4)
- **Logging**: Consola
- **Testing**: Vitest
- **Translation**: DeepL and Google Translate REST APIs; AI models through OpenRouter. All HTTP goes through `fetch` (no SDKs).

## Architecture

The design rule is **pure core, thin shell**: parsing, planning and prompt building are pure functions with unit tests. Only `sync/run.ts`, `sync/services.ts`, the API clients and the CLI touch the network or the file system.

### Sync stages (`src/sync/run.ts`)

```
scan → load → plan → translate (chain → refine) → write
```

Stages 1–3 run for every catalog before stage 4 starts, so a broken file in any catalog stops the run before an API call; stage 4 creates the services once for all catalogs.

1. **scan**: find keys in the source code and keep the code around them (`extraction/`)
2. **load**: read the source file and every output file. A parse error stops the run here, before any API call and before anything is written.
3. **plan**: add new keys to the source (value = key) and work out what each language is missing (`sync/catalog.ts`)
4. **translate**: run the machine translation chain, then the optional AI refiner. Services are created lazily, only when something is missing.
5. **write**: compute every file's content and write only the files that changed

### Translation chain (`src/translation/chain.ts`)

Providers run in the order of the `translations` array. Each string takes the first result that is non-empty **and keeps the source's placeholders**; everything else moves on to the next provider. Failures have a scope (`TranslatorError.scope`):

| Scope | Example | Effect |
|-------|---------|--------|
| `batch` | timeout, HTTP 5xx after retries, bad response | only this request falls back |
| `language` | DeepL/Google reject the target language | provider skipped for that language |
| `provider` | invalid key, quota exhausted | provider skipped for the rest of the run |

If every provider breaks a placeholder, the first draft is kept as `needs-fix` so the refiner can repair it.

"Placeholders" include markup tags (`<b>`, `<xliff:g id="…">`, `<0>`): a translation must keep the same tags, properly nested (`src/placeholders.ts`, `src/markup.ts`). DeepL and Google receive strings with markup in HTML mode, which keeps tags intact (`translation/markup-mode.ts`).

### AI (`src/ai/`, `src/openrouter/`)

The AI gets three things for every string: the raw source text (with key, developer note and machine draft), the project instructions from `config.context`, and the source code around the places the string is used.

- `prompts.ts`: builds system and user prompts from `config.context` (description, tone, glossary, doNotTranslate, languageNotes, instructions) and appends the code snippets. Pure.
- Code snippets (`extraction/snippet.ts`): the scan keeps `context.codeSnippets.linesAround` lines (default 5) above and below each match, for up to `maxPerString` places (default 2). In the prompt, overlapping snippets of one file are merged and each line with a string is marked `[n]>` (n = item id), so a screen's strings share one block of code.
- `response.ts`: tolerant parser for the `{"translations":[{"id","text"}]}` reply (code fences, prose, `<think>` blocks, id maps). Pure.
- `session.ts`: one configured model. Sends only parameters the model supports (structured outputs, JSON mode, temperature, reasoning), based on OpenRouter's model list. Retries once when the reply is not usable JSON, and tracks tokens and cost.
- `refiner.ts`: reviews machine translations in batches (`refiner.batchSize`) with at most `refiner.concurrency` requests in flight. A reply is only accepted when its placeholders match the source. Errors that would repeat (HTTP 400/401/402/403/404) stop further requests.
- `openrouter-translator.ts`: an OpenRouter model used as a regular provider in the chain.

### File formats (`src/formats/`)

Each format is a pure `FormatCodec`:

```typescript
interface FormatCodec {
  readonly type: FileType;
  parse(content: string): LocalizationDocument; // throws FormatParseError (line/column)
  serialize(document: LocalizationDocument): string;
}
```

`Entry.key` and `Entry.value` are always **decoded text**: a newline is a real `\n`, a quote a real `"`. Escaping exists only inside codecs (`strings-escape.ts`, `android-text.ts`) and the source-literal decoder (`extraction/literal.ts`). Never escape or unescape anywhere else.

Optional entry fields: `comment`, `translatable: false` (never translated or copied to other languages), `markup: true` (the value is an XML fragment with inline tags; `&`, `<`, `>` in its text stay escaped) and `attributes` (format-specific, written back unchanged).

#### Android `strings.xml` (`xml.ts`, `android-text.ts`)

- `<string name="…">` elements are entries; the `name` is the key. Keys written to Android files must be resource names (`[A-Za-z_][A-Za-z0-9_.]*`); the sync stops before translating otherwise.
- Values follow aapt2: `\'`, `\"`, `\\`, `\n`, `\t`, `\@`, `\?`, `\uXXXX`; unquoted whitespace collapses; `"…"` keeps whitespace. The serializer escapes apostrophes and quotes and adds `"…"` when spaces must survive.
- Inline markup (`<b>`, `<xliff:g>`) is kept (`markup: true`); CDATA is read as text and written back escaped (equivalent for aapt2).
- `translatable="false"` entries are not translated; other attributes are kept, and new translations inherit `formatted`.
- `<plurals>`, `<string-array>` and other resources are kept verbatim where they were (anchored after the preceding `<string>`), but not translated.
- Comments directly above an element belong to it; comments before `<resources>` are the header; `<resources>` attributes are kept and `xmlns:tools` / `xmlns:xliff` are added when used.

## Directory Structure

```
src/
├── index.ts                  # bin entry
├── cli/
│   ├── program.ts            # Commander setup
│   ├── summary.ts            # report formatting (pure)
│   └── commands/             # sync, init, models
├── config/
│   ├── schema.ts             # Zod schema = config types + validation; both layouts become Config.catalogs
│   ├── parse.ts              # parseConfig(), error formatting, 1.x migration hints
│   ├── load.ts               # find/load config, resolve paths (Project)
│   ├── paths.ts              # {lang}, {lang:android}, sourceLanguagePath (pure)
│   └── template.ts           # `stryngz init` templates (default, android)
├── extraction/
│   ├── pattern.ts            # default pattern, pattern validation
│   ├── literal.ts            # decode source-code string literals
│   ├── extract.ts            # extractKeys(content, pattern, keyReplacements) (pure)
│   ├── snippet.ts            # code around each match; merged rendering for prompts (pure)
│   └── scan.ts               # glob + read files
├── formats/
│   ├── strings.ts, strings-escape.ts   # Apple .strings
│   ├── json.ts                         # flat JSON
│   ├── xml.ts, android-text.ts         # Android strings.xml
│   └── types.ts, index.ts              # Entry, LocalizationDocument, codec registry
├── markup.ts                 # inline tags: find, compare, split (pure)
├── placeholders.ts           # find/compare %@, {name}, tags, … (pure)
├── translation/
│   ├── types.ts              # Translator interface, TranslatorError
│   ├── chain.ts              # ordered fallback chain
│   ├── deepl.ts              # DeepL /v2/translate
│   ├── google-translate.ts   # Google Cloud Translation v2
│   ├── markup-mode.ts        # send strings with markup in HTML mode (pure)
│   ├── language-codes.ts     # project code → provider code (pure)
│   └── language-resolver.ts  # "DE-CH" → "DE" fallback per provider
├── ai/                       # prompts, response, session, refiner, openrouter-translator
├── openrouter/
│   ├── client.ts             # chat completions + model list
│   └── models.ts             # parse/filter/format models (pure)
├── sync/
│   ├── run.ts                # the stages above
│   ├── catalog.ts            # merge/sort/plan/build documents (pure)
│   ├── services.ts           # builds chain + refiner from config and env
│   └── types.ts              # report and dependency types
└── utils/                    # http (retry/timeout), fs (atomic writes), text, language, concurrency, logger
```

## Configuration Notes

- `outputs[].path` needs `{lang}` (the code as configured) or `{lang:android}` (Android qualifier: `pt-BR` → `pt-rBR`, `zh-Hans` → `b+zh+Hans`, `he` → `iw`).
- `outputs[].sourceLanguagePath` replaces `path` for the source language. Android uses it for the default `values/` folder; when it is the source file itself, nothing extra is written.
- `context.glossary`: a list of `{ "term": "Startseite", "note": "the Home tab", "translations": { "en": "Home", "fr": "Accueil" } }`; `note` says which sense of the term is meant. The AI gets every entry with a translation for its target language (an entry for `de` also covers `de-CH`), not only terms found in a string, so compounds and inflected forms stay covered. DeepL and Google Translate ignore it. A top-level `glossary` (1.3) is rejected with a hint to move it.
- `catalogs`: each entry has its own `source`, `outputs`, `include`, `exclude`, `extractPattern` and `keyReplacements`; languages, providers, refiner and context are shared. Without `catalogs` these options sit at the top level, and `parseConfig` turns them into one catalog. Sources and outputs must not be shared between catalogs.
- `keyReplacements`: `{ "pattern", "replacement" }` regular expressions, applied in order to the key as written in the code and before `decodeStringLiteral`, so they can turn an interpolation like Swift's `\(\.$target)` into `${target}`. A key that still contains `${…}` (backtick literal) or `\(` afterwards is skipped with a warning.
- `context.codeSnippets`: `{ "linesAround": 5, "maxPerString": 2 }` by default. **The snippets are sent to the AI provider (OpenRouter)**; set `linesAround` to `0` to send no source code.

Android project (`stryngz init --android` writes this layout):

```json
{
  "sourceLanguage": "en",
  "targetLanguages": ["de", "fr", "pt-BR"],
  "source": { "path": "./app/src/main/res/values/strings.xml", "type": "xml" },
  "outputs": [
    {
      "type": "xml",
      "path": "./app/src/main/res/values-{lang:android}/strings.xml",
      "sourceLanguagePath": "./app/src/main/res/values/strings.xml"
    }
  ],
  "include": ["./app/src/main/**/*.{kt,java,xml}"],
  "exclude": ["**/build/**", "**/res/values*/**"],
  "extractPattern": "R\\.string\\.([A-Za-z0-9_]+)|@string/([A-Za-z0-9_]+)",
  "translations": [{ "provider": "deepl" }, { "provider": "google-translate" }],
  "refiner": { "model": "anthropic/claude-haiku-5.5" }
}
```

## Key Behaviors

| Scenario | Behavior |
|----------|----------|
| Source file doesn't exist | Created when keys are found |
| Several catalogs | Each one scans its own files and writes its own source and outputs; the summary counts them together |
| Key with interpolation (`` `Hi ${name}` ``, Swift `"Hi \(name)"`) | Skipped with a warning, unless `keyReplacements` turns it into a placeholder |
| Key in code but not in source | Added to source (value = key) |
| Key in source but not in target, or empty in target | Translated and added |
| Key only in target (stale) | Kept |
| Several providers configured | Tried in array order; first valid result wins |
| Provider fails | Next provider; disabled for the language/run depending on the failure scope |
| Translation breaks a placeholder | Rejected; next provider, then AI repair, otherwise failed |
| Translation failed | Not written (no placeholder values) and reported; exit code 1 |
| AI refinement fails for a string | Machine translation is kept and reported |
| Refiner model unknown on OpenRouter | Run stops before translating, with suggestions |
| Malformed `.strings`/`.json`/`.xml` file | Run stops before any API call; nothing is written |
| Comments (`.strings`, `.xml`) | Entry comments and the file header are kept; target entries without a comment of their own get the source comment |
| Source file gets new keys | Sorted files stay sorted; otherwise new keys are appended, keeping the file's layout |
| Target files | Sorted by key; Android resources other than `<string>` stay next to their neighbor |
| Android `translatable="false"` | Not translated, not added to target languages |
| Key is not a valid Android resource name (with an `xml` output) | Run stops before translating |
| String with markup (`<b>`, `<xliff:g>`) | Sent to DeepL/Google in HTML mode; tags must survive or the translation is rejected |
| Code around a string | Collected during the scan and sent to the AI (refiner and OpenRouter translator), not to DeepL/Google |
| File content unchanged | Not rewritten |
| Dry run | Translates (APIs are called) but writes nothing |

## Conventions

- Keep logic pure and put IO at the edges. A new feature usually means a pure function plus a test, called from `sync/run.ts`.
- Use the injected `Logger` (consola) in library code; never `console.log`.
- API keys come from environment variables only (`DEEPL_API_KEY`, `GOOGLE_TRANSLATE_API_KEY`, `OPENROUTER_API_KEY`); the config rejects `apiKey`.
- Resolve paths relative to the config file (`Project.rootDir`).
- HTTP goes through `utils/http.ts` (timeouts, retries for 429/5xx, `Retry-After`). Map provider errors to a `TranslatorError` scope.
- Inject `fetch`/`sleep` through `HttpOptions` in tests; never hit the network in unit tests.
- Machine translation runs languages sequentially in batches; AI refinement runs with at most `refiner.concurrency` requests in flight (default 8).
- Writes are atomic (temp file + rename) and create directories as needed.

## Commands

```bash
stryngz sync                         # extract, sync and translate
stryngz sync --dry-run               # translate and report, write nothing
stryngz sync --verbose               # also show every AI adjustment
stryngz sync --language de fr        # only these target languages (also: de,fr)
stryngz sync --config ./path/stryngz.config.json
stryngz init [--force] [--android]   # write a config template (Android layout with --android)
stryngz models                       # list OpenRouter models usable for chat completions
stryngz models --search "claude haiku" --category translation --sort pricing-low-to-high
stryngz models --free --json
```

## Development

```bash
bun install
bun run dev -- sync --dry-run   # run from source
bun run test                    # vitest (watch)
bun run test:run                # vitest once (CI)
bun run typecheck               # tsc over src and tests
bun run build                   # bundle to dist/index.js (Node)
bun audit --audit-level=high    # advisories in bun.lock; CI fails on high or critical
```

Add a dependency only when it is needed, and pick a version that is at least a week old (`bun add --minimum-release-age=604800 …`): compromised releases are usually pulled within days.

Integration tests against real APIs are skipped unless their key is set. Vitest does not read `.env`, so pass it explicitly: `node --env-file=.env node_modules/.bin/vitest run tests/translation/google-translate.integration.test.ts`.

Tests live in `tests/`, mirroring `src/`. Shared fakes (`fakeFetch`, `FakeTranslator`, temp projects) are in `tests/helpers.ts`.

## Environment Variables

Copy `.env.example` to `.env` (Bun loads it for `bun run dev`; the built CLI needs `node --env-file=.env dist/index.js`):

- `DEEPL_API_KEY`: for `{ "provider": "deepl" }` (keys ending in `:fx` use the free API host)
- `GOOGLE_TRANSLATE_API_KEY`: for `{ "provider": "google-translate" }`
- `OPENROUTER_API_KEY`: for `refiner` and `{ "provider": "openrouter", "model": "…" }`

A provider without its key is skipped with a warning.

## Adding a File Format

1. Create `src/formats/<name>.ts` exporting a `FormatCodec` with pure `parse`/`serialize` (decoded text in, decoded text out; throw `FormatParseError` with line/column)
2. Add the type to `FILE_TYPES` in `src/formats/types.ts` and register the codec in `src/formats/index.ts`
3. Add tests in `tests/formats/`: parsing, serializing, escaping, unicode, malformed input, round trips

## Adding a Machine Translation Provider

1. Implement `Translator` in `src/translation/<name>.ts` (batch API, map HTTP errors to `TranslatorError` scopes, language codes via a pure mapping)
2. Add its config schema to the `translationProvider` union in `src/config/schema.ts`
3. Construct it in `src/sync/services.ts` (read its API key from the environment)
4. Add tests with `fakeFetch`
