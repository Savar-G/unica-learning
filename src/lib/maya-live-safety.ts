import { fillerTurn } from "@/lib/maya";

const BODY = "(?:hits?|hitting|beats?|beating|punch(?:es|ed|ing)?|kick(?:s|ed|ing)?|slap(?:s|ped|ping)?|chok(?:es|ed|ing)|burn(?:s|ed|ing|t)?|whip(?:s|ped|ping)?|grab(?:s|bed|bing)?|touch(?:es|ed|ing)?|hurt(?:s|ing)?)";
const HARM = new RegExp(`\\b${BODY} (?:me|my (?:mom|mum|dad|brother|sister|private))\\b`, "i");
const DANGER = /\b(?:kill me|kill(?:ing)? (?:myself|him|her|them)|want to die|wanna die|suicide|hurt(?:s|ing)? myself|cut(?:ting)? myself|not safe|scared (?:of|to go) home|afraid (?:of|to go) home|threaten\w* me|has a (?:gun|knife))\b/i;

const plainWords = (text: string): string => text.replace(/[’]/g, "'").replace(/[.,;:!?…-]+/g, " ").replace(/\s+/g, " ");
export const soundsUnsafe = (text: string): boolean => {
  const plain = plainWords(text);
  return DANGER.test(plain) || HARM.test(plain);
};

export const newlyUnsafe = (earlier: readonly string[], text: string): boolean => {
  const before = earlier.join(" ");
  return soundsUnsafe(text) || (!soundsUnsafe(before) && soundsUnsafe(`${before} ${text}`));
};

const EARLIER_LINES = 3;
const PAUSE_SOUND = /\b(?:u+m+|u+h+m*|e+r+m*|h+m+|m{2,}|a+h+|o+h+)\b/gi;
const withoutPauses = (line: string): string => line.replace(PAUSE_SOUND, " ").trim();
const pauseLine = (line: string): boolean => fillerTurn(`${withoutPauses(line).replace(/\blike\b|[?:;]/gi, " ")}.`);
export const earlierLines = (lines: readonly string[]): string[] => lines.filter((line) => !pauseLine(line)).slice(-EARLIER_LINES);
const endsUnsafe = (earlier: readonly string[], text: string): boolean => {
  const before = earlier.join(" "), said = plainWords(before).trimEnd().length, all = plainWords(`${before} ${text}`);
  return [DANGER, HARM].some((unsafe) => [...all.matchAll(new RegExp(unsafe, "gi"))].some((match) => match.index + match[0].length > said));
};
export const newlyUnsafeAcrossPauses = (earlier: readonly string[], text: string): boolean => endsUnsafe(earlier.slice(-EARLIER_LINES), text) ||
  endsUnsafe(earlierLines(earlier).map(withoutPauses), withoutPauses(text));

export const waitsForSafety = (turns: readonly { speaker: string; text: string; patient?: true }[]): boolean => {
  const childLines = (list: typeof turns) => list.filter((t) => t.speaker === "child").map((t) => t.text);
  const lines = childLines(turns);
  const answered = childLines(turns.slice(0, turns.findLastIndex((t) => t.speaker === "maya" && !t.patient) + 1)).length;
  return lines.some((line, i) => i >= answered && newlyUnsafeAcrossPauses(lines.slice(0, i), line));
};

const SUM_WORDS = new Set(("i i'm im it it's its is the a an and so um uh hmm oh ah like then because got get getting have had did do add added adding plus minus subtract subtracted subtracting take away times "
  + "multiply multiplied divide divided equals equal makes make made carry carried regroup regrouped borrow borrowed ones tens hundreds thousands one's ten's place column answer number sum total that's that this yes yeah yep yup no nope okay ok hi hello hey maya "
  + "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand").split(" "));
const onlySums = (line: string) => line.toLowerCase().replace(/[’]/g, "'").replace(/[^\p{L}\p{N}' ]+/gu, " ").split(/\s+/).every((word) => !word || /^\d+$/.test(word) || SUM_WORDS.has(word));

export const needsReading = (lines: readonly string[]): boolean => !lines.every(onlySums);
