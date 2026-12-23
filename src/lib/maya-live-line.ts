import { numbersIn } from "@/lib/maya-live-board";

const UNFINISHED = /(?:\b(?:is|it's|its|it|the|a|an|and|or|plus|minus|times|equals|so|because|cause|to|of|i|i'm|um|uh|like|then|but|with|from|my|are|makes|got|get|wrote|write|said|have|was|that's|be|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)|[-+,…]|\.\.\.)$/i;
export const unfinished = (text: string) => UNFINISHED.test(text.replace(/[’]/g, "'"));

const TENS = "(?:twen|thir|for|fif|six|seven|eigh|nine)ty";
const UNIT = "(?:one|two|three|four|five|six|seven|eight|nine)";
const DASH_APART = new RegExp(`\\b(${TENS})(?: +-|- +)(?=${UNIT}\\b)`, "gi");
const WORTH = `(?:\\d[\\d,]*(?:\\.\\d+)?|${TENS}(?:[ -]${UNIT})?|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|${UNIT})`;
const LEFT = new RegExp(`^(${UNIT})[,.]? (?:(?:so|and) )?(?:is(?: equal to)?|that's|that is|would be|makes|equals|leaves|gives(?: you)?|=) (${WORTH})(?: (plus|\\+|minus|-|less than|more than) (${WORTH}))?(?=$|[.!?;,](?!\\d)| (?:so|and|which|because|then)\\b)`, "i");
function takesAway(tens: string, rest: string): boolean {
  const read = LEFT.exec(rest);
  if (!read) return false;
  const [whole, less, first, last] = [tens, read[1], read[2], read[4] ?? "0"].map((x) => numbersIn(x)[0] ?? 0);
  const how = read[3]?.toLowerCase();
  const right = how === "less than" ? last - first : how === "minus" || how === "-" ? first - last : first + last;
  return Math.abs(whole - less - right) < 1e-9;
}
export const joinedTens = (text: string) => text.replace(DASH_APART, (dash, tens: string, at: number) => `${tens}${takesAway(tens, text.slice(at + dash.length)) ? " - " : "-"}`);

const EITHER_DASH = new RegExp(`\\b(${TENS})( - |-)(?=${UNIT}[,.]? (?:(?:so|and) )?(?:is(?: equal to)?|that's|that is|would be|makes|equals|leaves|gives(?: you)?|=) ${WORTH}\\b)`, "gi");
export function otherDash(text: string): string | null {
  const other = text.replace(EITHER_DASH, (_, tens: string, dash: string) => `${tens}${dash === "-" ? " minus " : "-"}`);
  return other === text ? null : other;
}

const TENS_LAST = /\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\W*$/i;
const UNIT_FIRST = /^-?(?:one|two|three|four|five|six|seven|eight|nine)\b/i;

export function joinedLine(before: string, next: string): string | null {
  const line = next.trim();
  if (TENS_LAST.test(before) && UNIT_FIRST.test(line)) return `${before.replace(/\W+$/, "")}${line.startsWith("-") || /-\W*$/.test(before) ? " -" : "-"}${line.replace(/^-/, "")}`;
  return line.startsWith("-") || unfinished(before.trim()) ? `${before.trim()} ${line}` : null;
}
