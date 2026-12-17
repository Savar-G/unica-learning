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

function addends(question: string): Fraction[] | null {
  const parts = question.split("+");
  if (parts.length < 2) return null;
  const fractions = parts.map(fractionOf);
  return fractions.every((f): f is Fraction => f !== null) ? fractions : null;
}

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
