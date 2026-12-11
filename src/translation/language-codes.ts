interface ParsedCode {
  language: string;
  subtags: string[];
}

function parseCode(code: string): ParsedCode {
  const [language = "", ...subtags] = code.replace(/_/g, "-").toLowerCase().split("-");
  return { language, subtags };
}

const TRADITIONAL_CHINESE = ["hant", "tw", "hk", "mo"];
// No provider knows Serbo-Croatian and Google answers "sh" in Cyrillic Serbian; Bosnian and Croatian are its Latin-script standards.
const SERBO_CROATIAN = "sh";
const BRITISH_ENGLISH = ["gb", "uk", "au", "nz", "ie", "za", "in"];
const LATIN_AMERICA = [
  "419", "mx", "ar", "co", "cl", "pe", "ve", "ec", "gt", "cu", "bo", "do",
  "hn", "py", "sv", "ni", "cr", "pa", "uy", "pr", "us",
];

// DeepL source languages are base languages only ("EN", not "EN-US").
export function toDeepLSourceLanguage(code: string): string {
  const { language } = parseCode(code);
  return language === "no" ? "NB" : language.toUpperCase();
}

// Candidates start with the preferred code; a translator moves on when the API rejects a regional variant.
export function deepLTargetCandidates(code: string): string[] {
  const { language, subtags } = parseCode(code);
  const has = (...tags: string[]) => tags.some((tag) => subtags.includes(tag));

  switch (language) {
    case "en":
      return [has(...BRITISH_ENGLISH) ? "EN-GB" : "EN-US"];
    case "pt":
      return [has("br") ? "PT-BR" : "PT-PT"];
    case "zh":
      return [has(...TRADITIONAL_CHINESE) ? "ZH-HANT" : "ZH-HANS"];
    case "es":
      if (has(...LATIN_AMERICA)) return ["ES-419", "ES"];
      return has("es") ? ["ES-ES", "ES"] : ["ES"];
    case "de":
      if (has("ch", "li")) return ["DE-CH", "DE"];
      return has("de") ? ["DE-DE", "DE"] : ["DE"];
    case "fr":
      if (has("ca")) return ["FR-CA", "FR"];
      return has("fr") ? ["FR-FR", "FR"] : ["FR"];
    case "no":
    case "nb":
      return ["NB"];
    case SERBO_CROATIAN:
      return ["BS", "HR"];
    default:
      return [language.toUpperCase()];
  }
}

export function googleLanguageCandidates(code: string): string[] {
  const { language, subtags } = parseCode(code);
  const has = (...tags: string[]) => tags.some((tag) => subtags.includes(tag));

  switch (language) {
    case "zh":
      return [has(...TRADITIONAL_CHINESE) ? "zh-TW" : "zh-CN"];
    case "pt":
      return has("pt") ? ["pt-PT", "pt"] : ["pt"];
    case "fr":
      return has("ca") ? ["fr-CA", "fr"] : ["fr"];
    case "nb":
    case "no":
      return ["no"];
    case "fil":
      return ["tl"];
    case SERBO_CROATIAN:
      return ["bs", "hr"];
    default:
      return [language];
  }
}

export function languageName(code: string): string {
  const normalized = code.replace(/_/g, "-");
  // Node's ICU names "sh" after its canonical form "sr-Latn": Serbian (Latin).
  if (parseCode(normalized).language === SERBO_CROATIAN) return "Serbo-Croatian";
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(normalized);
    if (name && name.toLowerCase() !== normalized.toLowerCase()) return name;
  } catch {
  }
  return code;
}
