// Known-mistake notes (UNI-365). A note such as "Added the tops and the bottoms." shows under a "Needs work" row only
// when code proves the child's answer is exactly what that mistake gives. No other wrong answer gets a note, and no AI
// guesses one. Each pattern names its table keys: the row note, the row note when an earlier row had the same mistake,
// and the line under the question.
import type { WordingKey } from "./table";

export const KNOWN_MISTAKES = {
  "add-across": {
    about: "Adds fractions by adding the tops and adding the bottoms: 1/4 + 1/6 gives 2/10.",
    note: "found.mistakeAddAcross",
    noteAgain: "found.mistakeAddAcrossAgain",
    detail: "found.mistakeAddAcrossDetail",
  },
} as const satisfies Record<string, { about: string; note: WordingKey; noteAgain: WordingKey; detail: WordingKey }>;

export type KnownMistake = keyof typeof KNOWN_MISTAKES;

interface Fraction { n: number; d: number }

const FRACTION = /^\s*(\d{1,4})\s*\/\s*(\d{1,4})\s*$/;

function fractionOf(text: string): Fraction | null {
  const m = FRACTION.exec(text);
  if (!m) return null;
  const [n, d] = [Number(m[1]), Number(m[2])];
  return d === 0 ? null : { n, d };
}

/** The fractions of a sum "a/b + c/d (+ e/f …)", or null when the question is anything else. */
function addends(question: string): Fraction[] | null {
  const parts = question.split("+");
  if (parts.length < 2) return null;
  const fractions = parts.map(fractionOf);
  return fractions.every((f): f is Fraction => f !== null) ? fractions : null;
}

const sameValue = (x: Fraction, y: Fraction) => x.n * y.d === y.n * x.d;

/**
 * The known mistake a wrong answer shows, or null. `question` and the answers are as the report shows them ("1/4 + 1/6",
 * "2/10"). A right answer never has a mistake.
 */
export function knownMistake(question: string, wrote: string, answer: string): KnownMistake | null {
  const terms = addends(question);
  const given = fractionOf(wrote);
  const right = fractionOf(answer);
  if (!terms || !given) return null;
  if (right ? sameValue(given, right) : wrote.trim() === answer.trim()) return null;
  const tops = terms.reduce((sum, f) => sum + f.n, 0);
  const bottoms = terms.reduce((sum, f) => sum + f.d, 0);
  return given.n === tops && given.d === bottoms ? "add-across" : null;
}
