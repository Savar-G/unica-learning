import { numbersIn } from "@/lib/maya-live-board";

const UNFINISHED = /(?:\b(?:is|it's|its|it|the|a|an|and|or|plus|minus|times|equals|so|because|cause|to|of|i|i'm|um|uh|like|then|but|with|from|my|are|makes|got|get|wrote|write|said|have|was|that's|be|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)|[-+,…]|\.\.\.)$/i;
export const unfinished = (text: string) => UNFINISHED.test(text.replace(/[’]/g, "'"));

const TENS = "(?:twen|thir|for|fif|six|seven|eigh|nine)ty";
const UNIT = "(?:one|two|three|four|five|six|seven|eight|nine)";
const DASH_APART = new RegExp(`\\b(${TENS})( +- *|- +)(?=${UNIT}\\b)`, "gi");
const TENS_APART = new RegExp(`\\b(${TENS})[\\s\u2011-]+(?=${UNIT}\\b)`, "gi");
const LONE_ONE = new RegExp(`(?<!\\b(?:${TENS}-|(?:hundred|thousand) (?:and )?))\\bone\\b(?! (?:hundred|thousand)\\b)`, "gi");
export const compoundOnly = (text: string) => text.replace(TENS_APART, "$1-").replace(LONE_ONE, "");
const WORTH = `(?:\\d[\\d,]*(?:\\.\\d+)?|${TENS}(?:[ -]${UNIT})?|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|${UNIT})`;
export const NEXT_NUMBER = new RegExp(`\\b(?:${WORTH}|zero|hundred|thousand)\\b`, "i");
const LEFT = new RegExp(`^(${UNIT})[,.]? (?:(?:so|and) )?(?:is(?: equal to)?|that's|that is|would be|makes|equals|leaves|gives(?: you)?|=) (${WORTH})(?: (plus|\\+|minus|-|less than|more than) (${WORTH}))?(?=$|[.!?;,](?!\\d)| (?:so|and|which|because|then)\\b)`, "i");
function takesAway(tens: string, rest: string): boolean {
  const read = LEFT.exec(rest);
  if (!read) return false;
  const [whole, less, first, last] = [tens, read[1], read[2], read[4] ?? "0"].map((x) => numbersIn(x)[0] ?? 0);
  const how = read[3]?.toLowerCase();
  const right = how === "less than" ? last - first : how === "minus" || how === "-" ? first - last : first + last;
  return Math.abs(whole - less - right) < 1e-9;
}
const UNSURE = "\u2011";
const DASHES = new RegExp(`(\\w+)( ${UNSURE} |${UNSURE})(\\w+)`, "g");
export const spelled = (raw: string) => raw.replace(DASH_APART, (all, tens: string, dash: string, at: number) => `${tens}${/^ +- +$/.test(dash) || takesAway(tens, raw.slice(at + all.length)) ? ` ${UNSURE} ` : UNSURE}`);
export const asSaid = (text: string) => text.replaceAll(` ${UNSURE} `, " - ").replaceAll(UNSURE, "-");
export const joinedTens = (raw: string) => asSaid(spelled(raw));
export const isUnsure = (text: string) => text.includes(UNSURE);

const numberAt = (x: RegExpMatchArray) => numbersIn(`${x[1]}-${x[3]}`)[0];
export const unsureNumbers = (text: string): number[] => [...text.matchAll(DASHES)].map(numberAt);
const ONE_LEAD = "(?:^|(?<!\\b(?<!\\bi )(?:say|says|said))[.,!?;:…—])\\s*(?:(?:no|nope|yes|yeah|wait|oh|um|uh|ok|okay|well|so|and|but|then|actually|maybe|i (?:think|guess|mean|meant|said)) )*";
const ONE_WHO = "(?:(?:i|we|you)(?:'ll)? )?(?:should |have to |just |only )?";
const ONE_VERB = `(?:${ONE_WHO}(?:carry|carried|write|wrote|put)(?: (?:a|the))?|i (?:just |only )?(?:get|got)|it's|it is|it should be|is it|that's|that is|(?:the |my )?answer(?: is|'s)|equals|makes)`;
const ONE_WHY = "because (?:(?:i|we|you) )?regroup(?:ed|ing)?(?: the (?:ones|tens|hundreds))?\\s*(?:[.,!?;:…—]|$)";
const ONE_END = `(?=\\s*(?:[.,!?;:…—]|$)| (?:instead|not)\\b| ${ONE_WHY}| (?:in|to|on|above) (?:top|the (?:top|ones|tens|hundreds))\\b)`;
const CARRY_OVER = new RegExp(`(${ONE_LEAD}${ONE_WHO}(?:carry|carried) (?:(?:a|the) )?${WORTH}) over${ONE_END}`, "gi");
const ONE_ANSWER = new RegExp(`(${ONE_LEAD}(?:${ONE_VERB} )?)(?<!\\bno )one\\b${ONE_END}`, "gi");
export const answersIn = (text: string) => numbersIn(compoundOnly(asSaid(text).replace(/[’]/g, "'").replace(CARRY_OVER, "$1").replace(ONE_ANSWER, (_, lead: string) => `${lead}1`)));

const MOST_DASHES = 4;
export interface Words { sentence: string; talk: string[]; before: string[] }
export function allReadings(said: Words, own: readonly number[] = []): Words[] {
  const texts = [said.sentence, ...said.before.toReversed(), ...said.talk.toReversed()];
  const found = texts.flatMap((text, i) => [...text.matchAll(DASHES)].map((x) => ({ i, at: x.index + x[1].length, dash: x[2], own: i > 0 && own.includes(numberAt(x)) })));
  const open = [...found.filter((x) => !x.own), ...found.filter((x) => x.own)].slice(0, MOST_DASHES);
  return Array.from({ length: 2 ** open.length }, (_, bits) => {
    const [sentence, ...rest] = texts.map((text, i) => asSaid(open.filter((x, k) => x.i === i && (bits >> k) & 1).toSorted((a, b) => b.at - a.at)
      .reduce((all, { at, dash }) => `${all.slice(0, at)}${dash === UNSURE ? " minus " : "-"}${all.slice(at + dash.length)}`, text)));
    const before = rest.slice(0, said.before.length).toReversed();
    return { sentence, before, talk: rest.slice(said.before.length).toReversed() };
  });
}

const TENS_LAST = /\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\W*$/i;
const UNIT_FIRST = /^-?(?:one|two|three|four|five|six|seven|eight|nine)\b/i;

export function joinedLine(before: string, next: string): string | null {
  const line = next.trim();
  if (TENS_LAST.test(before) && UNIT_FIRST.test(line)) return `${before.replace(/\W+$/, "")}${line.startsWith("-") || /-\W*$/.test(before) ? " -" : "-"}${line.replace(/^-/, "")}`;
  return line.startsWith("-") || unfinished(before.trim()) ? `${before.trim()} ${line}` : null;
}

const SAID_IN_TWO = /\b(it's|it is|that's|i got|answer is) ((?:twen|thir|for|fif|six|seven|eigh|nine)ty) [-\u2011] ((?:one|two|three|four|five|six|seven|eight|nine)[.!]*)$/i;
export const oneNumber = (text: string) => text.replace(SAID_IN_TWO, "$1 $2\u2011$3");
export const twoHalves = (before: string, next: string): string | null => (TENS_LAST.test(before) && UNIT_FIRST.test(next.trim()) ? oneNumber(spelled(joinedLine(before, next)!)) : null);
