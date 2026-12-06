import { greatestCommonDivisor } from "./contract";

const SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
export function normalizeMonomialPowers(text: string): string {
  return text.replace(/([a-z)])([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_, letter: string, digits: string) =>
    letter + "^" + [...digits].map(digit => SUPERSCRIPT_DIGITS.indexOf(digit)).join(""));
}

type Power = readonly [letter: string, exponent: number];
type Coefficient = { top: number; bottom: number };

const writtenPowers = (powers: readonly Power[]) => powers.map(([letter, exponent]) =>
  exponent === 1 ? letter : `${letter}^${exponent}`).join("");

/** The quotient in lowest numeric terms, with remaining letter powers
 * written above or below the division sign according to their sign. */
export function writtenRationalMonomial({ top, bottom }: Coefficient, powers: readonly Power[]): string {
  const heading = top < 0 ? "-" : "";
  const magnitude = Math.abs(top);
  const above = powers.filter(([, exponent]) => exponent > 0);
  const below = powers.filter(([, exponent]) => exponent < 0).map(([letter, exponent]) => [letter, -exponent] as const);
  if (!below.length) {
    const coefficient = bottom !== 1 ? `${magnitude}/${bottom}` : magnitude === 1 && above.length ? "" : String(magnitude);
    return heading + coefficient + writtenPowers(above);
  }
  const numerator = (magnitude === 1 && above.length ? "" : String(magnitude)) + writtenPowers(above);
  const denominator = (bottom === 1 ? "" : String(bottom)) + writtenPowers(below);
  return `${heading}${numerator}/${below.length === 1 && bottom === 1 ? denominator : "(" + denominator + ")"}`;
}

function monomialSide(text: string, allowUngroupedProduct = true) {
  // A sign may sit outside the brackets, as in -(3b^4).
  const wrapped = /^([+-]?)\(([^()]+)\)$/.exec(text);
  const body = wrapped ? wrapped[2] : text;
  const outside = wrapped?.[1] === "-" ? -1 : 1;
  // An explicit product belongs in the denominator only when it is grouped.
  const compact = wrapped || allowUngroupedProduct ? body.replace(/(?<=[0-9a-z])[×·*](?=[a-z])/g, "") : body;
  const found = /^([+-]?)([1-9]\d*)?((?:[a-z](?:\^[1-9]\d?)?)*)$/.exec(compact);
  if (!found || (!found[2] && !found[3])) return null;
  const [, sign, digits, letters] = found;
  const magnitude = Number(digits ?? 1);
  if (!Number.isSafeInteger(magnitude)) return null;
  const powers = new Map<string, number>();
  let collected = true;
  for (const [, letter, exponent] of letters.matchAll(/([a-z])(?:\^([1-9]\d?))?/g)) {
    if (powers.has(letter)) collected = false;
    powers.set(letter, (powers.get(letter) ?? 0) + Number(exponent ?? 1));
  }
  return { coefficient: outside * (sign === "-" ? -1 : 1) * magnitude, powers, collected };
}

/** Remove one pair of brackets that holds the whole quotient, keeping a sign in front of it: -(3b^4/(5a^3)). */
function unwrapWhole(text: string): string {
  const found = /^([+-]?)\((.*)\)$/.exec(text);
  if (!found) return text;
  let depth = 0;
  for (const char of found[2]) {
    if (char === "(") depth++;
    if (char === ")" && --depth < 0) return text;
  }
  return depth === 0 ? found[1] + found[2] : text;
}

interface RationalMonomial { value: string; complete: boolean; reduce: boolean }

/** These answers have a letter in the denominator. A bare number followed by
 * a letter stays outside the denominator unless parentheses group them. */
export function readRationalMonomial(written: string): RationalMonomial | null {
  if (written.length > 256 || /\d\s+\d/.test(written)) return null;
  const spaced = normalizeMonomialPowers(written).replace(/[−–]/g, "-").replace(/⁄/g, "/").replace(/\s+/g, "");
  const [top, bottom, ...extra] = unwrapWhole(spaced).split("/");
  if (!bottom || extra.length || !/[a-z]/.test(bottom) || /^[-+]?\d/.test(bottom)) return null;
  const numerator = monomialSide(top), denominator = monomialSide(bottom, false);
  if (!numerator || !denominator) return null;
  const g = greatestCommonDivisor(numerator.coefficient, denominator.coefficient);
  const sign = denominator.coefficient < 0 ? -1 : 1;
  const letters = [...new Set([...numerator.powers.keys(), ...denominator.powers.keys()])].sort();
  const remaining = letters.map(letter => [letter, (numerator.powers.get(letter) ?? 0) - (denominator.powers.get(letter) ?? 0)] as const);
  const complete = numerator.collected && denominator.collected && [...denominator.powers.keys()].every(letter => !numerator.powers.has(letter));
  const value = writtenRationalMonomial({ top: sign * numerator.coefficient / g, bottom: sign * denominator.coefficient / g }, remaining);
  return { value, complete, reduce: g !== 1 };
}
