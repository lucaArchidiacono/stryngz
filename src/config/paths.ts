import { canonicalLanguage } from "../utils/language.js";

export const PATH_PLACEHOLDERS = ["{lang}", "{lang:android}"] as const;

export interface OutputPaths {
  path: string;
  sourceLanguagePath?: string;
}

export function outputPathTemplate(output: OutputPaths, language: string, sourceLanguage: string): string {
  if (output.sourceLanguagePath && canonicalLanguage(language) === canonicalLanguage(sourceLanguage)) {
    return output.sourceLanguagePath;
  }
  return formatOutputPath(output.path, language);
}

export function formatOutputPath(template: string, language: string): string {
  return template.replaceAll("{lang:android}", androidQualifier(language)).replaceAll("{lang}", language);
}

export function unknownPlaceholders(template: string): string[] {
  return (template.match(/\{[^{}]*\}/g) ?? []).filter((placeholder) => !(PATH_PLACEHOLDERS as readonly string[]).includes(placeholder));
}

// Android resource directories use the old ISO 639 codes for these languages.
const LEGACY_ANDROID_LANGUAGES: Record<string, string> = { he: "iw", id: "in", yi: "ji" };

// "pt-BR" → "pt-rBR". Scripts and numeric regions need the BCP 47 form: "zh-Hans" → "b+zh+Hans", "es-419" → "b+es+419".
export function androidQualifier(code: string): string {
  const [first = "", ...subtags] = code.replace(/_/g, "-").split("-").filter(Boolean);
  const language = first.toLowerCase();

  let script: string | undefined;
  let region: string | undefined;
  const variants: string[] = [];
  for (const subtag of subtags) {
    if (script === undefined && region === undefined && /^[A-Za-z]{4}$/.test(subtag)) {
      script = subtag[0].toUpperCase() + subtag.slice(1).toLowerCase();
    } else if (region === undefined && /^(?:[A-Za-z]{2}|\d{3})$/.test(subtag)) {
      region = subtag.toUpperCase();
    } else {
      variants.push(subtag);
    }
  }

  if (script === undefined && variants.length === 0 && (region === undefined || /^[A-Z]{2}$/.test(region))) {
    const legacy = LEGACY_ANDROID_LANGUAGES[language] ?? language;
    return region === undefined ? legacy : `${legacy}-r${region}`;
  }
  return ["b", language, script, region, ...variants].filter((part) => part !== undefined).join("+");
}
