const LEVEL_NUMBER = /\b(Level|Grade|Secondary|Calc) (\d+)\b/g;

export function keepLevelNumber(headline: string): string {
  return headline.replace(LEVEL_NUMBER, "$1\u00a0$2");
}
