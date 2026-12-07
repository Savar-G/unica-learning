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

/**
 * The exact value of an answer in a format the report shows: a whole number ("0", "-3"), a fraction ("2/10"), a mixed
 * number ("1 1/12") or a decimal ("0.5"). Null for anything else, so an answer we cannot read is never called wrong.
 */
function valueOf(text: string): Fraction | null {
  const t = text.trim();
  let m = /^(-?)(\d{1,6})$/.exec(t);
  if (m) return { n: Number(m[1] + m[2]), d: 1 };
  m = /^(-?)(\d{1,4})\s*\/\s*(\d{1,4})$/.exec(t);
  if (m) return Number(m[3]) === 0 ? null : { n: Number(m[1] + m[2]), d: Number(m[3]) };
  m = /^(-?)(\d{1,4})\s+(\d{1,4})\s*\/\s*(\d{1,4})$/.exec(t);
  if (m) {
    const [whole, n, d] = [Number(m[2]), Number(m[3]), Number(m[4])];
    return d === 0 ? null : { n: (m[1] ? -1 : 1) * (whole * d + n), d };
  }
  m = /^(-?)(\d{0,6})\.(\d{1,4})$/.exec(t);
  if (m) return { n: Number(m[1] + (m[2] || "0") + m[3]), d: 10 ** m[3].length };
  return null;
}

const sameValue = (x: Fraction, y: Fraction) => x.n * y.d === y.n * x.d;

/**
 * The known mistake a wrong answer shows, or null. `question` and the answers are as the report shows them ("1/4 + 1/6",
 * "2/10"). An answer worth the same as the right one ("0/5" for "0", "10/12" for "5/6") never has a mistake, and
 * neither does an answer whose value or whose right answer's value cannot be read.
 */
export function knownMistake(question: string, wrote: string, answer: string): KnownMistake | null {
  const terms = addends(question);
  const given = fractionOf(wrote);
  const givenValue = valueOf(wrote);
  const right = valueOf(answer);
  if (!terms || !given || !givenValue || !right || sameValue(givenValue, right)) return null;
  const tops = terms.reduce((sum, f) => sum + f.n, 0);
  const bottoms = terms.reduce((sum, f) => sum + f.d, 0);
  return given.n === tops && given.d === bottoms ? "add-across" : null;
}
