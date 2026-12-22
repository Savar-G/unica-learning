const UNFINISHED = /(?:\b(?:is|it's|its|it|the|a|an|and|or|plus|minus|times|equals|so|because|cause|to|of|i|i'm|um|uh|like|then|but|with|from|my|are|makes|got|get|wrote|write|said|have|was|that's|be|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)|[-+,…]|\.\.\.)$/i;
export const unfinished = (text: string) => UNFINISHED.test(text.replace(/[’]/g, "'"));

const TENS = "(?:twen|thir|for|fif|six|seven|eigh|nine)ty";
const UNIT = "(?:one|two|three|four|five|six|seven|eight|nine)";
const TAKES_AWAY = new RegExp(`^${UNIT}\\W+(?:(?:is|makes?|equals?|gives|leaves|that's|are)\\b|=)\\W*(?:\\d|(?:zero|${UNIT}|ten|eleven|twelve|\\w+teen|${TENS})\\b)`, "i");
const IN_A_SUM = new RegExp(`(?:\\b(?:plus|minus|times|and|add|by)|[+×*÷/-]) ${TENS}\\W*$`, "i");
const DASH_APART = new RegExp(`\\b(${TENS})(?: +-|- +)(?=${UNIT}\\b)`, "gi");
const takesAway = (before: string, rest: string) => TAKES_AWAY.test(rest.replace(/[’]/g, "'")) && !IN_A_SUM.test(before);
export const joinedTens = (text: string) => text.replace(DASH_APART, (dash, tens: string, at: number) => (takesAway(text.slice(0, at + tens.length), text.slice(at + dash.length)) ? `${tens} - ` : `${tens}-`));

const TENS_LAST = /\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\W*$/i;
const UNIT_FIRST = /^-?(?:one|two|three|four|five|six|seven|eight|nine)\b/i;

export function joinedLine(before: string, next: string): string | null {
  const line = next.trim();
  if (TENS_LAST.test(before) && UNIT_FIRST.test(line)) {
    const [tens, unit] = [before.replace(/\W+$/, ""), line.replace(/^-/, "")];
    return `${tens}${(line !== unit || /-\W*$/.test(before)) && takesAway(tens, unit) ? " - " : "-"}${unit}`;
  }
  return line.startsWith("-") || unfinished(before.trim()) ? `${before.trim()} ${line}` : null;
}
