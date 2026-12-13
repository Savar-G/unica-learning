import { MAX_ANSWER_DIGITS } from "@/lib/workbook-v2/bank/answer-limits";
import { pairCoordinate } from "@/lib/workbook-v2/bank/pair-response";
// Marks the boxes a child wrote against a question's answer key (UNI-316). Exact: numbers compare as scaled BigInt
// decimals and fractions by cross-multiplication, so no floating-point drift. A malformed answer is refused.
// A blank remainder with a whole-number quotient is an answer with remainder zero.
import type { QuestionAnswer } from "@/lib/workbook-v2-bank/ladder-reader";
import { matchesFactoredPolynomial } from "@/lib/workbook-v2/polynomial-answer";
import { isCollectedPolynomialKey, isCompleteFactorizationKey, matchesCollectedPolynomial, matchesCompleteFactorization, polynomialResponse } from "@/lib/workbook-v2/placement-polynomial";

type Marked = { ok: true; right: boolean; normalized: string[] };
type FractionMark = Marked & { valueRight: boolean; formRight: boolean };
type MarkWithoutForm = Marked & { valueRight?: never; formRight?: never };
type Refusal = { ok: false; error: string };
export type MarkV2 = MarkWithoutForm | FractionMark | Refusal;

const DECIMAL = /^([+-]?)(\d+)?(?:\.(\d*))?$/;
const INTEGER = /^[+-]?\d+$/;
const UNSIGNED = /^\d+$/;

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TEN = BigInt(10);

interface Decimal { digits: bigint; scale: number }

/** A decimal as an integer and a power of ten, or null when the text is not a decimal number. */
function decimalOf(text: string): Decimal | null {
  const match = DECIMAL.exec(text.trim());
  if (!match) return null;
  const [, sign, whole = "", fraction = ""] = match;
  if (whole === "" && fraction === "") return null;
  const digits = BigInt(`${whole || "0"}${fraction}`);
  return { digits: sign === "-" ? -digits : digits, scale: fraction.length };
}

const pow10 = (n: number): bigint => TEN ** BigInt(n);
const sameDecimal = (a: Decimal, b: Decimal): boolean => a.digits * pow10(b.scale) === b.digits * pow10(a.scale);

/** The shortest text of a decimal: no sign on zero, no leading zeros, no trailing fraction zeros. */
function decimalText({ digits, scale }: Decimal): string {
  const negative = digits < ZERO;
  let text = (negative ? -digits : digits).toString().padStart(scale + 1, "0");
  if (scale > 0) text = `${text.slice(0, -scale)}.${text.slice(-scale)}`.replace(/\.?0+$/, "");
  return negative && text !== "0" ? `-${text}` : text;
}

const integerOf = (text: string): bigint | null => (INTEGER.test(text.trim()) ? BigInt(text.trim()) : null);
const abs = (n: bigint): bigint => (n < ZERO ? -n : n);

export function gcd(a: bigint, b: bigint): bigint {
  let [x, y] = [abs(a), abs(b)];
  while (y !== ZERO) [x, y] = [y, x % y];
  return x;
}

const boxesError = (count: number, got: number) => ({ ok: false as const, error: `This answer needs ${count} box${count === 1 ? "" : "es"}, not ${got}.` });

type AnswerForm = QuestionAnswer["form"];
/** The child's boxes read as their form's numbers, or why the form cannot mark them. Needs no answer key. */
interface MixedNumber { whole: bigint; top: bigint; bottom: bigint }
type ReadBoxes = { ok: true; coordinates: string[] } | { ok: true; number: Decimal } | { ok: true; whole: [bigint, bigint] } | { ok: true; mixed: MixedNumber } | Refusal;

function mixedNumberOf(boxes: readonly string[]): { ok: true; mixed: MixedNumber } | Refusal {
  if (boxes.length !== 3) return boxesError(3, boxes.length);
  const parts = boxes.map((box) => box.trim());
  if (!parts.every((part) => UNSIGNED.test(part))) return { ok: false, error: "Write a whole number of 0 or more in each box." };
  const [whole, top, bottom] = parts.map(BigInt);
  if (bottom === ZERO) return { ok: false, error: "The bottom number cannot be 0." };
  if (top === ZERO || top >= bottom) return { ok: false, error: "Write a fraction with a top number greater than 0 and smaller than its bottom number." };
  return { ok: true, mixed: { whole, top, bottom } };
}

function readBoxes(form: Exclude<AnswerForm, "collected_polynomial" | "complete_factorization">, boxes: readonly string[]): ReadBoxes {
  if (!Array.isArray(boxes) || boxes.some((box) => typeof box !== "string")) return { ok: false, error: "Each box must be text." };
  if (form === "number") {
    if (boxes.length !== 1) return boxesError(1, boxes.length);
    const number = decimalOf(boxes[0]);
    return number ? { ok: true, number } : { ok: false, error: "Write a number." };
  }
  if (form === "mixed_number") return mixedNumberOf(boxes);
  if (form === "solution_pair" || form === "solution_triple") {
    const count = form === "solution_pair" ? 2 : 3;
    if (boxes.length !== count) return boxesError(count, boxes.length);
    const coordinates = boxes.map(text => text.length <= 25 && text.replace(/\D/g, "").length <= MAX_ANSWER_DIGITS ? pairCoordinate(text) : null);
    if (coordinates.every(value => value !== null)) return { ok: true, coordinates };
    return { ok: false, error: form === "solution_pair" ? "Enter both x and y as exact numbers." : "Enter x, y and z as exact numbers." };
  }
  if (boxes.length !== 2) return boxesError(2, boxes.length);
  const first = integerOf(boxes[0]);
  const second = form === "quotient_remainder" && boxes[1].trim() === "" ? ZERO : integerOf(boxes[1]);
  if (first === null || second === null) return { ok: false, error: "Write a whole number in each box." };
  if (form === "fraction" && second === ZERO) return { ok: false, error: "The bottom number cannot be 0." };
  if (form === "quotient_remainder" && second < ZERO) return { ok: false, error: "The remainder cannot be negative." };
  return { ok: true, whole: [first, second] };
}

/**
 * Why the form cannot mark these boxes, or null when it can. The child's screen enables Submit only on null, so the pad
 * and the marking accept exactly the same answers (UNI-321 D13).
 */
export function boxesProblem(form: AnswerForm, boxes: readonly string[]): string | null {
  if (form === "collected_polynomial") {
    return polynomialResponse(boxes) === null ? "Write one expression." : null;
  }
  if (form === "complete_factorization") {
    return polynomialResponse(boxes) === null ? "Write one factorization." : null;
  }
  const read = readBoxes(form, boxes);
  return read.ok ? null : read.error;
}

function fractionMark(valueRight: boolean, formRight: boolean, lowestTerms: boolean, normalized: string[]): FractionMark {
  return { ok: true, right: valueRight && (!lowestTerms || formRight), valueRight, formRight, normalized };
}

export function markAnswerV2(submittedBoxes: readonly string[], expected: QuestionAnswer): MarkV2 {
  if (expected.form === "collected_polynomial") {
    const value = polynomialResponse(submittedBoxes);
    if (value === null) return { ok: false, error: "Write one expression." };
    if (expected.boxes.length !== 1 || !isCollectedPolynomialKey(expected.boxes[0])) {
      return { ok: false, error: "The question's answer is not a collected polynomial." };
    }
    const key = expected.boxes[0];
    const right = matchesCollectedPolynomial(value, key) || (expected.allowFactoredPolynomial === true && matchesFactoredPolynomial(value, key));
    return { ok: true, right, normalized: [value] };
  }
  if (expected.form === "complete_factorization") {
    const value = polynomialResponse(submittedBoxes);
    if (value === null) return { ok: false, error: "Write one factorization." };
    if (expected.boxes.length !== 1 || !isCompleteFactorizationKey(expected.boxes[0])) {
      return { ok: false, error: "The question's answer is not a complete factorization." };
    }
    return { ok: true, right: matchesCompleteFactorization(value, expected.boxes[0]), normalized: [value] };
  }
  const read = readBoxes(expected.form, submittedBoxes);
  if (!read.ok) return read;
  if ("coordinates" in read) {
    const key = readBoxes(expected.form, expected.boxes);
    if (!key.ok || !("coordinates" in key)) {
      return { ok: false, error: "The question has no complete solution." };
    }
    return { ok: true, right: read.coordinates.every((value, i) => value === key.coordinates[i]), normalized: read.coordinates };
  }
  if ("number" in read) {
    const key = decimalOf(expected.boxes[0] ?? "");
    if (!key) return { ok: false, error: "The question's answer is not a number." };
    return { ok: true, right: sameDecimal(read.number, key), normalized: [decimalText(read.number)] };
  }
  if ("mixed" in read) {
    const key = mixedNumberOf(expected.boxes);
    if (!key.ok) return { ok: false, error: "The question's answer is not in its form." };
    const { whole, top, bottom } = read.mixed;
    const valueRight = whole === key.mixed.whole && top * key.mixed.bottom === key.mixed.top * bottom;
    return fractionMark(valueRight, gcd(top, bottom) === ONE, expected.lowestTerms, [whole.toString(), top.toString(), bottom.toString()]);
  }
  const [first, second] = read.whole;
  const [keyFirst, keySecond] = expected.boxes.map(integerOf);
  if (keyFirst === null || keySecond === null || keyFirst === undefined || keySecond === undefined) return { ok: false, error: "The question's answer is not in its form." };
  const normalized = [first.toString(), second.toString()];
  if (expected.form === "fraction") {
    const equal = first * keySecond === keyFirst * second;
    return fractionMark(equal, second > ZERO && gcd(first, second) === ONE, expected.lowestTerms, normalized);
  }
  return { ok: true, right: first === keyFirst && second === keySecond, normalized };
}
