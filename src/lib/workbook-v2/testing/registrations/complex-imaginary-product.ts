import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

// Squares and products of imaginary numbers, every one read again from its printed text.
const sizes = [-9, -8, -7, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const coefficient = (n: number) => (n === 1 ? "" : n === -1 ? "-" : String(n));
const square = (a: number) => `(${coefficient(a)}i)^2`;
const product = (a: number, b: number) => `(${coefficient(a)}i)(${coefficient(b)}i)`;

function read(rows: readonly string[]) {
  const text = expressionIn(rows);
  const found = text === null ? null : /^\((-?\d?)i\)(\^2|\((-?\d?)i\))$/.exec(text);
  if (!found || text === null) return null;
  const number = (digits: string) => (digits === "" ? 1 : digits === "-" ? -1 : Number(digits));
  const a = number(found[1]), b = found[2] === "^2" ? a : number(found[3]);
  if (!a || !b || text !== (found[2] === "^2" ? square(a) : product(a, b))) return null;
  // Each i is the square root of -1, so i times i is -1.
  const answer = 0 - a * b;
  const squared = Math.abs(a * b);
  const written = `${a * b < 0 ? "-" : ""}${squared === 1 ? "" : squared}i^2`;
  const value: Answer = { parts: [{ name: "answer", kind: "signed-number", value: String(answer) }] };
  return {
    answer: value, features: { kind: found[2] === "^2" ? "square" : "product", size: Math.max(Math.abs(a), Math.abs(b)) },
    widths: { characters: Math.max(text.length, String(answer).length) },
    steps: [`${text} = ${written}`, `${written} = ${answer}`, String(answer)].map(said),
  };
}

const rows = (text: string) => line(text);
const all = { kind: "any", size: { min: 1, max: 9 } };
const example = (name: string, text: string) => { const found = read(rows(text))!; return { name, rows: rows(text), answer: found.answer, steps: found.steps }; };

export const complexImaginaryProductFacts: ShapeRegistration = {
  id: "complex.imaginary-product",
  working: "complex-arithmetic",
  limits: { kind: choiceLimit(["square", "product"], "any"), size: rangeLimit(1, 9) },
  read,
  space: [...sizes.map(a => rows(square(a))), ...sizes.flatMap(a => sizes.map(b => rows(product(a, b))))],
  cases: [
    { name: "every kind", limits: all },
    { name: "squares", limits: { kind: "square", size: { min: 1, max: 9 } } },
    { name: "small products", limits: { kind: "product", size: { min: 1, max: 3 } } },
  ],
  smallSpaces: [{
    name: "squares of i and minus i",
    limits: { kind: "square", size: { min: 1, max: 1 } },
    questions: [rows("(i)^2"), rows("(-i)^2")],
  }],
  witnesses: [
    { limit: "kind", limits: { ...all, kind: "square" }, inside: rows("(5i)^2"), outside: rows("(3i)(4i)") },
    { limit: "size", limits: { ...all, size: { min: 2, max: 4 } }, inside: rows("(3i)(-4i)"), outside: rows("(3i)(9i)") },
  ],
  harder: [{ name: "a product of larger numbers", easier: rows("(2i)^2"), harder: rows("(-9i)(8i)") }],
  examples: [
    example("a square", "(-5i)^2"),
    example("a product", "(3i)(-4i)"),
    example("a product with i alone", "(i)(-7i)"),
  ],
  refusedLimits: [{ name: "a size of zero", raw: { ...all, size: { min: 0, max: 3 } }, problem: "size must be from 1 to 9" }],
  refusedRows: [
    { name: "a zero number", rows: rows("(0i)^2") },
    { name: "a cube", rows: rows("(3i)^3") },
    { name: "a product with a real number", rows: rows("(3i)(4)") },
  ],
};
