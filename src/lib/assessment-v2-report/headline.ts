const LEVEL_NUMBER = /\b(Level|Grade|Secondary|Calc) (\d+)\b/g;

/** Keep the level or grade name and number on one line in rendered headlines. */
export function keepLevelNumber(headline: string): string {
  return headline.replace(LEVEL_NUMBER, "$1\u00a0$2");
}
