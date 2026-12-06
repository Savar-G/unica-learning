// Exact fractions for the shapes that make fraction questions, their answers and their worked steps. The second
// computation of those shapes reads the printed rows with its own arithmetic (fraction-read.ts), never with this one.
import { greatestCommonDivisor, type Answer, type AnswerKind, type Face, type Notation } from "../contract";
import type { NumberNode } from "../notation";

/** A fraction with a bottom of 1 or more. `fraction` gives it in lowest terms. */
export interface Fraction { top: number; bottom: number }

const safe = (n: number): number => {
  if (!Number.isSafeInteger(n)) throw new Error(`the fraction arithmetic left the safe whole numbers: ${n}`);
  return n;
};

export const gcd = greatestCommonDivisor;
export const lcm = (a: number, b: number): number => safe((a / gcd(a, b)) * b);

/** The fraction in lowest terms. */
export function fraction(top: number, bottom: number): Fraction {
  if (bottom === 0) throw new Error("a fraction has no bottom of 0");
  const sign = bottom < 0 ? -1 : 1;
  const common = gcd(top, bottom) || 1;
  return { top: safe((sign * top) / common), bottom: safe((sign * bottom) / common) };
}

export const add = (a: Fraction, b: Fraction): Fraction => fraction(safe(a.top * b.bottom + b.top * a.bottom), safe(a.bottom * b.bottom));
export const subtract = (a: Fraction, b: Fraction): Fraction => fraction(safe(a.top * b.bottom - b.top * a.bottom), safe(a.bottom * b.bottom));
export const multiply = (a: Fraction, b: Fraction): Fraction => fraction(safe(a.top * b.top), safe(a.bottom * b.bottom));
export const divide = (a: Fraction, b: Fraction): Fraction => fraction(safe(a.top * b.bottom), safe(a.bottom * b.top));

/** How a fraction prints in a row and in a step: 3/4. Its parts are printed as they are, not reduced. */
export const fractionText = (top: number, bottom: number): string => `${top}/${bottom}`;
/** A whole number and a fraction: 2 3/4. */
export const mixedText = (whole: number, top: number, bottom: number): string => `${whole} ${fractionText(top, bottom)}`;

const numberNode = (value: number): NumberNode => ({ kind: "num", text: String(value) });
export const stackedFraction = (top: number, bottom: number): Notation =>
  ({ kind: "frac", form: "stacked", num: numberNode(top), den: numberNode(bottom) });
export const stackedMixedNumber = (whole: number, top: number, bottom: number): Notation =>
  ({ kind: "mixed", whole: numberNode(whole), num: numberNode(top), den: numberNode(bottom) });

/** The simplest form of a value of 0 or more: a whole number, a proper fraction or a mixed number, all in lowest terms. */
export function simplestText(value: Fraction): string {
  const { top, bottom } = fraction(value.top, value.bottom);
  if (top < 0) throw new Error("a fraction answer is never below 0");
  const whole = Math.floor(top / bottom), rest = top % bottom;
  if (rest === 0) return String(whole);
  return whole === 0 ? fractionText(rest, bottom) : mixedText(whole, rest, bottom);
}

/** An answer in one area, of a fraction kind. */
export const fractionAnswer = (kind: Extract<AnswerKind, "fraction" | "improper-fraction">, value: string): Answer => ({ parts: [{ name: "answer", kind, value }] });

/** The smallest prime that divides both numbers, or null when they have none. */
export function smallestCommonPrime(a: number, b: number): number | null {
  const common = gcd(a, b);
  for (let p = 2; p * p <= common; p++) if (common % p === 0) return p;
  return common > 1 ? common : null;
}

/** An expression, "=" and one answer area. A shape can supply typed notation for the expression. */
export const expressionFace = (expression: string | Notation): Face => ({
  kind: "equation",
  tokens: [typeof expression === "string" ? { text: expression } : { notation: expression }, { text: "=" }, { blank: "answer" }],
});

