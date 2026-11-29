# stryngz

A command-line tool that finds the strings in your app's code, keeps your localization files in sync and translates whatever is missing into every language.

DeepL and Google Translate do the translating. An optional AI review through [OpenRouter](https://openrouter.ai) then checks each translation against your glossary, your tone and the code where the string appears.

It reads and writes iOS `.strings`, flat JSON (React Native, web) and Android `strings.xml`.

## Install

Requires Node.js 20 or later.

```bash
npm install --save-dev stryngz   # or run it directly with npx stryngz
```

## Quick start

```bash
npx stryngz init             # creates stryngz.config.json (--android for an Android project)
export DEEPL_API_KEY=…       # keys for the services you use, see below
npx stryngz sync --dry-run   # translate and show what would change, write nothing
npx stryngz sync             # translate and write the files
```

## How it works

`stryngz sync` runs these steps:

1. **Scan** the files matched by `include` for keys. By default it finds `_("…")`, `_('…')` and `` _(`…`) ``. Set `extractPattern` for other code, such as `R.string.name` on Android. A key must be static: `` _(`Hi ${name}`) `` and Swift's `_("Hi \(name)")` are skipped with a warning.
2. **Update the source file.** A key found in the code but missing from the source file is added, with the key as its value.
3. **Find what's missing.** A source string with no translation in a target language, or an empty one, gets translated. Existing translations are never changed, and keys that are no longer used are kept.
4. **Translate** with the providers in `translations`, in order. When a provider fails, or its translation breaks a placeholder (`%@`, `%1$d`, `{name}`) or a tag (`<b>`), the next one is tried.
5. **Review with AI** (optional). A model on OpenRouter reviews each new translation and fixes wording, terms and tone. A suggestion that breaks a placeholder is rejected, and the machine translation is kept.
6. **Write** the files that changed.

If a localization file can't be parsed, the run stops before any API call and writes nothing. Strings that couldn't be translated are listed at the end and the command exits with code 1.

## Configuration

`stryngz.config.json`, with paths relative to the config file:

```json
{
  "sourceLanguage": "en",
  "targetLanguages": ["de", "fr", "pt-BR"],
  "source": { "path": "./locales/en/Localizable.strings", "type": "strings" },
  "outputs": [
    { "type": "strings", "path": "./locales/{lang}/Localizable.strings" },
    { "type": "json", "path": "./locales/{lang}/Localizable.json" }
  ],
  "include": ["./src/**/*.{ts,tsx,swift}"],
  "translations": [{ "provider": "deepl", "formality": "prefer_less" }, { "provider": "google-translate" }],
  "refiner": { "model": "anthropic/claude-haiku-5.5" },
  "context": {
    "description": "Budgeting app for young adults in Switzerland.",
    "tone": "Friendly, simple and informal.",
    "glossary": [{ "term": "Wallet", "note": "the wallet tab", "translations": { "de": "Portemonnaie" } }],
    "doNotTranslate": ["Pro"],
    "languageNotes": { "fr": "Address the user with tu." }
  }
}
```

| Option | What it does |
|---|---|
| `sourceLanguage`, `targetLanguages` | Language codes such as `en`, `de-CH`, `pt-BR` or `zh-Hans`. |
| `source` | The file with the source strings: its `path` and `type` (`strings`, `json` or `xml`). |
| `outputs` | The files to write for each language. `{lang}` becomes the language code and `{lang:android}` the Android folder name (`pt-BR` → `pt-rBR`). `sourceLanguagePath` replaces `path` for the source language. |
| `include`, `exclude` | Globs of the code to scan. |
| `extractPattern` | A regular expression that finds keys in code. The first capture group that matches, or a group named `key`, is the key. |
| `keyReplacements` | Regular expression replacements, `{ "pattern", "replacement" }`, applied in order to each key as written in the code, before its escapes are decoded. See [Several catalogs](#several-catalogs). |
| `translations` | The providers, tried in order: `deepl` (optional `formality`), `google-translate` and `openrouter` (with a `model`). |
| `refiner` | The optional AI review: `model` (an OpenRouter model ID), `batchSize`, `concurrency`, `reasoning`, `temperature`. |
| `context` | What the AI knows about your app: `description`, `tone`, `instructions`, `glossary`, `doNotTranslate`, `languageNotes` (rules for one language) and `codeSnippets`. |

To find a model ID, run `npx stryngz models --search "claude haiku"` or `npx stryngz models --category translation`.

### Several catalogs

When some keys belong in other files, for example a second string table that is found with another pattern, list each set of keys in `catalogs`. A catalog has its own `source`, `outputs`, `include`, `exclude`, `extractPattern` and `keyReplacements`; the languages, providers, refiner and context are shared. Every catalog is scanned and loaded before anything is translated.

```json
{
  "sourceLanguage": "en",
  "targetLanguages": ["de", "fr"],
  "catalogs": [
    {
      "source": { "path": "./App/en.lproj/Localizable.strings", "type": "strings" },
      "outputs": [{ "type": "strings", "path": "./App/{lang}.lproj/Localizable.strings" }],
      "include": ["./App/**/*.swift"],
      "extractPattern": "tr\\(\\s*\"((?:[^\"\\\\]|\\\\.)*)\"\\s*\\)"
    },
    {
      "source": { "path": "./App/en.lproj/Summaries.strings", "type": "strings" },
      "outputs": [{ "type": "strings", "path": "./App/{lang}.lproj/Summaries.strings" }],
      "include": ["./App/**/*.swift"],
      "extractPattern": "Summary\\(\\s*\"((?:[^\"\\\\]|\\\\.)*)\"",
      "keyReplacements": [{ "pattern": "\\\\\\(\\\\\\.\\$(\\w+)\\)", "replacement": "${$1}" }]
    }
  ],
  "translations": [{ "provider": "deepl" }]
}
```

Here `keyReplacements` turns the Swift interpolation in `Summary("Open \(\.$target)")` into the key `Open ${target}`. An interpolation that no replacement turns into a placeholder is skipped with a warning. A config without `catalogs` is one catalog, with its options at the top level.

### Android

`stryngz init --android` sets up `values/strings.xml` as the source and `values-{lang:android}/strings.xml` as the outputs, and finds keys through `R.string.name` and `@string/name`. Styled text (`<b>`, `<xliff:g>`) and `translatable="false"` are supported. Plurals and string arrays are kept as they are but not translated.

## API keys

Keys are only read from environment variables. A provider without its key is skipped with a warning.

| Variable | Used for |
|---|---|
| `DEEPL_API_KEY` | DeepL. Keys ending in `:fx` use the free API. |
| `GOOGLE_TRANSLATE_API_KEY` | Google Cloud Translation |
| `OPENROUTER_API_KEY` | The AI review and the `openrouter` provider |

## What gets sent where

DeepL and Google Translate receive the strings to translate; DeepL also gets `context.description`. The AI review gets the strings, the project context and the code around each place a string is used: 5 lines above and below, in up to 2 places. To send no code, set `"codeSnippets": { "linesAround": 0 }` in `context`.

## Commands

```bash
stryngz sync                    # extract, sync and translate
stryngz sync --dry-run          # translate and report, write nothing
stryngz sync --language de fr   # only these languages
stryngz sync --verbose          # also show every change the AI made
stryngz sync --config path/to/stryngz.config.json
stryngz init [--android] [--force]
stryngz models [--search <words>] [--category translation] [--free] [--json]
```

## Upgrading from 1.x

stryngz 2 runs all AI through OpenRouter. If you run it with a 1.x config, it tells you what to change:

- AI providers become `{ "provider": "openrouter", "model": "…" }`.
- `apiKey` fields become environment variables.
- `refiner.systemPrompt` becomes `context.instructions`.
- `glossary` moves into `context`.

## Development

```bash
bun install
bun run test:run
bun run build
```

[AGENTS.md](AGENTS.md) describes the architecture.

## License

[AGPL-3.0](LICENSE). Running stryngz on your project doesn't put your project under the AGPL, and the license doesn't cover the files stryngz writes. If you publish a changed version of stryngz or run one as a service, you have to release its source code under the AGPL too and keep the copyright notice. Versions up to 2.0.0 were released under the MIT license.

Copyright © 2025–2026 Luca Archidiacono
