// _("double"), _('single') or _(`backtick`) with one literal argument, one capture group per quote style.
// (?<![\w$]) makes "_" the whole function name, so my_("x") does not match.
export const DEFAULT_EXTRACT_PATTERN =
  /(?<![\w$])_\(\s*(?:"((?:[^"\\\n]|\\[\s\S])*)"|'((?:[^'\\\n]|\\[\s\S])*)'|`((?:[^`\\]|\\[\s\S])*)`)\s*\)/.source;

export function validateExtractPattern(pattern: string): string | undefined {
  try {
    new RegExp(pattern, "gd");
  } catch (error) {
    return `is not a valid regular expression (${error instanceof Error ? error.message : String(error)})`;
  }
  if (countCaptureGroups(pattern) === 0) {
    return 'must contain a capture group around the key, for example: tr\\(\\s*"((?:[^"\\\\]|\\\\.)*)"\\s*\\)';
  }
  return undefined;
}

export function countCaptureGroups(pattern: string): number {
  const match = new RegExp(`${pattern}|`).exec("");
  return match ? match.length - 1 : 0;
}
