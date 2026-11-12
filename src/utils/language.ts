export function canonicalLanguage(code: string): string {
  return code.replace(/_/g, "-").toLowerCase();
}
