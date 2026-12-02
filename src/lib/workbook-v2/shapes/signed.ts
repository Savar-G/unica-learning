// The four operations with signed whole numbers: (-3) + 5, 4 - (-7), (-6) × 3, (-24) ÷ (-6). A number below 0 prints in
// brackets, so its sign never reads as the sign of the operation. The second computation reads the printed expression
// with the exact arithmetic of fraction-read.ts, never with this one.
import type { Answer, Step } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Item, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

export const OPERATIONS = ["add", "subtract", "multiply", "divide"] as const;
type Operation = (typeof OPERATIONS)[number];
const SIGN: Readonly<Record<Operation, string>> = { add: "+", subtract: "-", multiply: "×", divide: "÷" };
/** The size of each number of a sum, a difference or a product, and of the divisor and the quotient of a division. */
const SIZE: Range = { min: 1, max: 20 };
const ONLY = ["never", "allowed", "only"] as const;
type Only = (typeof ONLY)[number];
const allows = (limit: Only, is: boolean) => limit === "allowed" || (limit === "only") === is;
const line = (text: string): Step => ({ text, marks: [] });

export interface SignedLimits { operation: Operation | "any"; size: Range; negativeFirst: Only; negativeSecond: Only; negativeResult: Only }
export interface SignedQuestion { first: number; operation: Operation; second: number }

function resultOf({ first, operation, second }: SignedQuestion): number {
  if (operation === "add") return first + second;
  if (operation === "subtract") return first - second;
  return operation === "multiply" ? first * second : first / second;
}
const signedAnswer = (q: SignedQuestion): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value: String(resultOf(q) || 0) }] });

/** A number as it prints: in brackets when it is below 0. */
const term = (n: number): string => (n < 0 ? `(${n})` : String(n));
const expression = ({ first, operation, second }: SignedQuestion): string => `${term(first)} ${SIGN[operation]} ${term(second)}`;

function list({ operation, size, negativeFirst, negativeSecond, negativeResult }: SignedLimits): SignedQuestion[] {
  const sizes: number[] = [];
  for (let n = size.min; n <= size.max; n++) sizes.push(n);
  const signed = [...sizes.map((n) => -n).reverse(), ...sizes];
  const out: SignedQuestion[] = [];
  for (const op of OPERATIONS.filter((o) => operation === "any" || o === operation)) {
    for (const a of signed) {
      for (const b of signed) {
        // A division is made from its divisor b and quotient a, so that it is exact.
        const q: SignedQuestion = op === "divide" ? { first: a * b, operation: op, second: b } : { first: a, operation: op, second: b };
        if (allows(negativeFirst, q.first < 0) && allows(negativeSecond, q.second < 0) && allows(negativeResult, resultOf(q) < 0)) out.push(q);
      }
    }
  }
  return out;
}

/** Adds two signed numbers in the steps that a child writes: same signs add their sizes, opposite signs take the smaller size from the larger. */
function sumSteps(a: number, b: number): Step[] {
  const printed = `${term(a)} + ${term(b)}`, sum = String(a + b || 0);
  if (a >= 0 && b >= 0) return [line(`${printed} = ${sum}`)];
  if (a < 0 && b < 0) return [line(`${printed} = -(${-a} + ${-b})`), line(`-(${-a} + ${-b}) = ${sum}`)];
  const [positive, negative] = a < 0 ? [b, -a] : [a, -b];
  const worked = positive >= negative ? `${positive} - ${negative}` : `-(${negative} - ${positive})`;
  return [line(`${printed} = ${worked}`), line(`${worked} = ${sum}`)];
}

/** A product or a quotient: the sizes, with a minus sign in front when the signs are opposite. */
function productSteps(q: SignedQuestion): Step[] {
  const result = String(resultOf(q) || 0);
  if (q.first >= 0 && q.second > 0) return [line(`${expression(q)} = ${result}`)];
  const sizes = `${Math.abs(q.first)} ${SIGN[q.operation]} ${Math.abs(q.second)}`;
  const worked = (q.first < 0) === (q.second < 0) ? sizes : `-(${sizes})`;
  return [line(`${expression(q)} = ${worked}`), line(`${worked} = ${result}`)];
}

function steps(q: SignedQuestion): Step[] {
  const answer = line(String(resultOf(q) || 0));
  if (q.operation === "add") return [...sumSteps(q.first, q.second), answer];
  // Taking away a number is adding its opposite.
  if (q.operation === "subtract") return [line(`${expression(q)} = ${term(q.first)} + ${term(-q.second)}`), ...sumSteps(q.first, -q.second), answer];
  return [...productSteps(q), answer];
}

const negatives = (q: SignedQuestion) => Number(q.first < 0) + Number(q.second < 0);

export const signed: Shape<SignedLimits, SignedQuestion> = {
  id: "int.signed",
  version: 1,
  answerKind: "signed-number",
  readLimits: (raw) => readLimitsThat<SignedLimits>(readLimitFields(raw, { size: SIZE }, { operation: [...OPERATIONS, "any"], negativeFirst: ONLY, negativeSecond: ONLY, negativeResult: ONLY }), (l) => list(l).length),
  ...smallSpace({
    list,
    item: (question): Item<SignedQuestion> => ({ question, answer: signedAnswer(question) }),
    // An operation later in the list is harder, then a result below 0, then more numbers below 0, then larger sizes.
    difficulty: (q) => OPERATIONS.indexOf(q.operation) * 1_000_000 + Number(resultOf(q) < 0) * 100_000 + negatives(q) * 10_000 + Math.abs(q.first) * 10 + Math.abs(q.second),
    width: (q) => Math.max(expression(q).length, String(resultOf(q)).length),
  }),
  answer: signedAnswer,
  /** Reads the printed expression and works out its value with its own arithmetic. */
  solveAgain(rows) {
    const found = /^(\(-[1-9]\d*\)|[1-9]\d*) ([-+×÷]) (\(-[1-9]\d*\)|[1-9]\d*)$/.exec(expressionOf(rows) ?? "");
    if (!found) return null;
    const read = (text: string) => Number(text.replace(/[()]/g, ""));
    const operation = OPERATIONS.find((o) => SIGN[o] === found[2])!;
    const question = { first: read(found[1]), operation, second: read(found[3]) };
    const value = valueOf(found[0]);
    if (!value || value.bottom !== BigInt(1)) return null;
    const sized = operation === "divide" ? [question.second, Number(value.top)] : [question.first, question.second];
    if (!sized.every((n) => within(Math.abs(n), SIZE))) return null;
    return { question, answer: { parts: [{ name: "answer", kind: "signed-number", value: String(value.top) }] } };
  },
  steps,
  face: (q) => expressionFace(expression(q)),
};
