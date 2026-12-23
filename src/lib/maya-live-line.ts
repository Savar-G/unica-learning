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

const MOST_DASHES = 4;
const MOST_APART = 3;
const APART = `(?<=\\b${TENS})(?: +-|-(?= )) *(?=${UNIT}\\b)`;
export const heardApart = (raw: string): string[] => [...raw.matchAll(new RegExp(`\\b(${TENS})${APART}(${UNIT})\\b`, "gi"))].map((x) => `${x[1]}-${x[2]}`.toLowerCase());
export const asMinus = (text: string, apart: readonly string[]): string => apart.reduce((all, x) => all.replace(new RegExp(`\\b${x}\\b`, "gi"), (found) => found.replace("-", " minus ")), text);

export interface Reading { sentence: string; minus?: string[] }
export function allReadings(sentence: string, others: readonly string[], talk: readonly string[], apart: readonly string[]): Reading[] {
  const said = talk.join(" ").toLowerCase();
  const near = apart.filter((x) => said.includes(x)).sort((a, b) => said.lastIndexOf(b) - said.lastIndexOf(a)).slice(0, MOST_APART);
  const ways = near.length > 1 ? [...near.map((x) => [x]), near] : near.map((x) => [x]);
  return [...others.map((x) => ({ sentence: x })), ...ways.map((minus) => ({ sentence, minus })), ...(near.length ? others.map((x) => ({ sentence: x, minus: near })) : [])];
}

export function otherReadings(raw: string): string[] {
  const parts = raw.split(new RegExp(APART, "i"));
  const count = parts.length - 1;
  if (count < 1 || count > MOST_DASHES) return [];
  const same = (text: string) => text.replace(/ - /g, " minus ");
  const readings = Array.from({ length: 2 ** count }, (_, bits) => parts.reduce((text, part, i) => `${text}${(bits >> (i - 1)) & 1 ? " minus " : "-"}${part}`));
  return readings.filter((x) => x !== same(joinedTens(raw)));
}

const TENS_LAST = /\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\W*$/i;
const UNIT_FIRST = /^-?(?:one|two|three|four|five|six|seven|eight|nine)\b/i;

export function joinedLine(before: string, next: string): string | null {
  const line = next.trim();
  if (TENS_LAST.test(before) && UNIT_FIRST.test(line)) return `${before.replace(/\W+$/, "")}${line.startsWith("-") || /-\W*$/.test(before) ? " -" : "-"}${line.replace(/^-/, "")}`;
  return line.startsWith("-") || unfinished(before.trim()) ? `${before.trim()} ${line}` : null;
}
