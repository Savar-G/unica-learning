// External (IEEE 754): exact rational arithmetic avoids floating-point drift (e.g., 0.1 + 0.2 !== 0.3).
import { refuse, type RefusalBody } from "@/lib/board/representation";
import { gcd } from "@/lib/question-package-math";

export interface Rational {
  readonly num: number;
  readonly den: number;
}

export function rational(num: number, den = 1): Rational {
  if (den === 0) throw new RangeError("A fraction cannot have 0 as its denominator.");
  const g = gcd(Math.abs(num), Math.abs(den));
  const s = den < 0 ? -1 : 1;
  return { num: (s * num) / g + 0, den: (s * den) / g };
}

export const add = (a: Rational, b: Rational) => rational(a.num * b.den + b.num * a.den, a.den * b.den);
export const sub = (a: Rational, b: Rational) => rational(a.num * b.den - b.num * a.den, a.den * b.den);
export const div = (a: Rational, b: Rational) => rational(a.num * b.den, a.den * b.num);
export const mul = (a: Rational, b: Rational) => rational(a.num * b.num, a.den * b.den);
export const times = (r: Rational, k: number) => rational(r.num * k, r.den);
export const max = (a: Rational, b: Rational) => (compare(a, b) >= 0 ? a : b);
export function ceil(r: Rational): number {
  const rest = ((r.num % r.den) + r.den) % r.den;
  return (r.num - rest) / r.den + (rest > 0 ? 1 : 0);
}
export const toNumber = (r: Rational) => r.num / r.den;
export const compare = (a: Rational, b: Rational) => a.num * b.den - b.num * a.den;
export const equal = (a: Rational, b: Rational) => a.num === b.num && a.den === b.den;
export const isWhole = (r: Rational) => r.den === 1;

export const valueKey = (r: Rational) => (r.den === 1 ? String(r.num) : `${r.num}/${r.den}`);

export type WrittenForm = "whole" | "decimal" | "fraction" | "mixed";

export interface ReadNumber {
  value: Rational;
  form: WrittenForm;
  sign: "" | "+" | "-";
}

export const LINE_LIMIT = 10_000;
export const MAX_DENOMINATOR = 1000;
const MAX_VALUE = 2 * LINE_LIMIT;
const MAX_PLACES = 3;
const digitsOf = (n: number) => String(n).length;
const WHOLE_DIGITS = digitsOf(MAX_VALUE);
const NUMERATOR_DIGITS = digitsOf(MAX_VALUE * MAX_DENOMINATOR);
const DENOMINATOR_DIGITS = digitsOf(MAX_DENOMINATOR);
export const MAX_NUMBER_TEXT =
  1 + Math.max(WHOLE_DIGITS + 1 + MAX_PLACES, NUMERATOR_DIGITS + 1 + DENOMINATOR_DIGITS, WHOLE_DIGITS + 1 + (DENOMINATOR_DIGITS - 1) + 1 + DENOMINATOR_DIGITS);

const digits = (max: number) => `(0|[1-9]\\d{0,${max - 1}})`;
const SIGN = "([+\\-−]?)";
const FORMS: { form: WrittenForm; re: RegExp }[] = [
  { form: "whole", re: new RegExp(`^${SIGN}${digits(WHOLE_DIGITS)}$`) },
  { form: "decimal", re: new RegExp(`^${SIGN}${digits(WHOLE_DIGITS)}\\.(\\d{1,${MAX_PLACES}})$`) },
  { form: "fraction", re: new RegExp(`^${SIGN}${digits(NUMERATOR_DIGITS)}/${digits(DENOMINATOR_DIGITS)}$`) },
  { form: "mixed", re: new RegExp(`^${SIGN}([1-9]\\d{0,${WHOLE_DIGITS - 1}}) ${digits(DENOMINATOR_DIGITS)}/${digits(DENOMINATOR_DIGITS)}$`) },
];

export function readNumber(text: string): ReadNumber | RefusalBody {
  for (const { form, re } of FORMS) {
    const m = re.exec(text);
    if (!m) continue;
    const sign = m[1] === "+" ? "+" : m[1] === "" ? "" : "-";
    const s = sign === "-" ? -1 : 1;
    const n = m.slice(2).map(Number);
    let value: Rational;
    if (form === "whole") value = rational(s * n[0]);
    else if (form === "decimal") value = rational(s * Number(m[2] + m[3]), 10 ** m[3].length);
    else {
      const [whole, num, den] = form === "fraction" ? [0, n[0], n[1]] : n;
      if (den === 0) return refuse("not_allowed", `${text} has 0 as its denominator: a whole cannot be cut into 0 equal parts.`);
      if (den > MAX_DENOMINATOR) return refuse("not_allowed", `${text}: the board writes denominators up to ${MAX_DENOMINATOR}.`);
      if (form === "mixed" && (num === 0 || num >= den)) return refuse("not_allowed", `In the mixed number ${text} the fraction part must be more than 0 and less than 1.`);
      value = rational(s * (whole * den + num), den);
    }
    if (Math.abs(value.num) > MAX_VALUE * value.den) return refuse("not_allowed", `${text}: the board writes numbers from -${MAX_VALUE} to ${MAX_VALUE}.`);
    return { value, form, sign };
  }
  return refuse("invalid_command", `"${text}" is not a number the board can read: write a whole number (-3), a decimal (0.25), a fraction (2/6) or a mixed number (1 1/2).`);
}

export function valueName(text: string): string | RefusalBody {
  const read = readNumber(text);
  return "code" in read ? read : valueKey(read.value);
}

export function toDecimal(r: Rational): string | null {
  for (let places = 0; places <= 3; places++) {
    const scaled = (r.num * 10 ** places) / r.den;
    if (!Number.isInteger(scaled)) continue;
    const abs = String(Math.abs(scaled)).padStart(places + 1, "0");
    const text = places === 0 ? abs : `${abs.slice(0, -places)}.${abs.slice(-places)}`;
    return (r.num < 0 ? "-" : "") + text;
  }
  return null;
}
