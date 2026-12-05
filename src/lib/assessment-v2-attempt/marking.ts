// Marks the boxes a child wrote against a question's answer key (UNI-316). Exact: numbers compare as scaled BigInt
// decimals and fractions by cross-multiplication, so no floating-point drift. A box that is not a number of the form
// (empty, letters, a zero denominator, a negative remainder, the wrong count of boxes) is refused, not marked wrong.
import type { QuestionAnswer } from "@/lib/workbook-v2-bank/ladder-reader";

export type MarkV2 = { ok: true; right: boolean; normalized: string[] } | { ok: false; error: string };

const DECIMAL = /^([+-]?)(\d+)?(?:\.(\d*))?$/;
const INTEGER = /^[+-]?\d+$/;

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
type ReadBoxes = { ok: true; number: Decimal } | { ok: true; whole: [bigint, bigint] } | { ok: false; error: string };

function readBoxes(form: AnswerForm, boxes: readonly string[]): ReadBoxes {
  if (!Array.isArray(boxes) || boxes.some((box) => typeof box !== "string")) return { ok: false, error: "Each box must be text." };
  if (form === "number") {
    if (boxes.length !== 1) return boxesError(1, boxes.length);
    const number = decimalOf(boxes[0]);
    return number ? { ok: true, number } : { ok: false, error: "Write a number." };
  }
  if (boxes.length !== 2) return boxesError(2, boxes.length);
  const [first, second] = boxes.map(integerOf);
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
  const read = readBoxes(form, boxes);
  return read.ok ? null : read.error;
}

export function markAnswerV2(submittedBoxes: readonly string[], expected: QuestionAnswer): MarkV2 {
  const read = readBoxes(expected.form, submittedBoxes);
  if (!read.ok) return read;
  if ("number" in read) {
    const key = decimalOf(expected.boxes[0] ?? "");
    if (!key) return { ok: false, error: "The question's answer is not a number." };
    return { ok: true, right: sameDecimal(read.number, key), normalized: [decimalText(read.number)] };
  }
  const [first, second] = read.whole;
  const [keyFirst, keySecond] = expected.boxes.map(integerOf);
  if (keyFirst === null || keySecond === null || keyFirst === undefined || keySecond === undefined) return { ok: false, error: "The question's answer is not in its form." };
  const normalized = [first.toString(), second.toString()];
  if (expected.form === "fraction") {
    const equal = first * keySecond === keyFirst * second;
    const lowest = !expected.lowestTerms || (second > ZERO && gcd(first, second) === ONE);
    return { ok: true, right: equal && lowest, normalized };
  }
  return { ok: true, right: first === keyFirst && second === keySecond, normalized };
}
