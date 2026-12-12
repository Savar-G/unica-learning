/** Keep the level name and number on one line in rendered headlines. */
export function keepLevelNumber(headline: string): string {
  return headline.replace(/\b(Level|Calc) (\d+)\b/g, "$1\u00a0$2");
}
