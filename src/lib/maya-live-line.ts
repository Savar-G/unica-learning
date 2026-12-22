const UNFINISHED = /(?:\b(?:is|it's|its|it|the|a|an|and|or|plus|minus|times|equals|so|because|cause|to|of|i|i'm|um|uh|like|then|but|with|from|my|are|makes|got|get|wrote|write|said|have|was|that's|be|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)|[-+,…]|\.\.\.)$/i;
export const unfinished = (text: string) => UNFINISHED.test(text.replace(/[’]/g, "'"));

const TENS_LAST = /\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\W*$/i;
const UNIT_FIRST = /^(?:-\s*)?(?:one|two|three|four|five|six|seven|eight|nine)\b/i;

export function joinedLine(before: string, next: string): string | null {
  const line = next.trim();
  if (TENS_LAST.test(before) && UNIT_FIRST.test(line)) return `${before.replace(/\W+$/, "")}-${line.replace(/^-\s*/, "")}`;
  return line.startsWith("-") || unfinished(before.trim()) ? `${before.trim()} ${line}` : null;
}
