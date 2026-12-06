import type { Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

// A square (bi)² or a product (ai)(bi) of imaginary numbers, a and b whole, not 0. The answer is a whole number.
const kinds = ["square", "product"] as const;
type Kind = (typeof kinds)[number];
interface Limits { kind: Kind | "any"; size: Range }
/** A square has b equal to a. */
interface Question { kind: Kind; a: number; b: number }

const bounds: Range = { min: 1, max: 9 };
const nonzero = Array.from({ length: 18 }, (_, i) => (i < 9 ? i - 9 : i - 8));
const coefficient = (n: number) => (Math.abs(n) === 1 ? (n < 0 ? "-" : "") : String(n));
const faceText = ({ kind, a, b }: Question) => (kind === "square" ? `(${coefficient(a)}i)^2` : `(${coefficient(a)}i)(${coefficient(b)}i)`);
const value = ({ a, b }: Question) => String(-a * b);
const answer = (q: Question): Answer => ({ parts: [{ name: "answer", kind: "signed-number", value: value(q) }] });

const POOL: Question[] = [
  ...nonzero.map(a => ({ kind: "square" as const, a, b: a })),
  ...nonzero.flatMap(a => nonzero.map(b => ({ kind: "product" as const, a, b }))),
];
const sizeOf = ({ a, b }: Question) => Math.max(Math.abs(a), Math.abs(b));
function list({ kind, size }: Limits): Question[] {
  return POOL.filter(q => (kind === "any" || q.kind === kind) && sizeOf(q) >= size.min && sizeOf(q) <= size.max);
}
const byText = new Map(POOL.map(q => [faceText(q), q]));

export const complexImaginaryProduct: Shape<Limits, Question> = {
  id: "complex.imaginary-product",
  version: 1,
  answerKind: "signed-number",
  readLimits: raw => readLimitsThat<Limits>(readLimitFields(raw, { size: bounds }, { kind: [...kinds, "any"] }), l => list(l).length),
  ...smallSpace({
    list,
    item: question => ({ question: { ...question }, answer: answer(question) }),
    difficulty: q => 1000 * kinds.indexOf(q.kind) + 10 * sizeOf(q) + Number(q.a < 0) + Number(q.b < 0),
    width: q => Math.max(faceText(q).length, value(q).length),
  }),
  answer,
  face: q => expressionFace(faceText(q)),
  steps(q) {
    const squared = Math.abs(q.a * q.b);
    const written = `${q.a * q.b < 0 ? "-" : ""}${squared === 1 ? "" : squared}i^2`;
    return [`${faceText(q)} = ${written}`, `${written} = ${value(q)}`, value(q)].map(text => ({ text, marks: [] }));
  },
  solveAgain(rows) {
    const text = expressionOf(rows);
    const found = text && /^\((-?\d?)i\)(?:\^2|\((-?\d?)i\))$/.exec(text);
    if (!found) return null;
    const read = (digits: string) => (digits === "" ? 1 : digits === "-" ? -1 : Number(digits));
    const [a, b] = [read(found[1]), found[2] === undefined ? read(found[1]) : read(found[2])];
    const question = byText.get(text);
    // i times i is -1, so the two numbers multiply and the sign turns.
    return question && a !== 0 && b !== 0 ? { question, answer: { parts: [{ name: "answer", kind: "signed-number", value: String(0 - a * b) }] } } : null;
  },
};
