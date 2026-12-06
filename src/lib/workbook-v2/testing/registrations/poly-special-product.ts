import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

function fact(n: number) {
  const isSquare = n % 2 === 1;
  const expression = isSquare ? `(x+${n})^2` : `(x+${n})(x-${n})`;
  const printed = isSquare ? `(x + ${n})^2` : `(x + ${n}) (x − ${n})`;
  const value = isSquare ? `x^2+${n + n}x+${n ** 2}` : `x^2-${n ** 2}`;
  const working = isSquare ? `x^2+2 × x × ${n}+${n} × ${n}` : `x^2-${n} × ${n}`;
  const answer: Answer = { parts: [{ name: "answer", kind: "simplified-expression", value }] };
  return {
    printed, answer, features: { n }, widths: { characters: value.length },
    steps: [`${expression} = ${working}`, `${working} = ${value}`, value].map(said),
  };
}
const fixtures = Array.from({ length: 17 }, (_, i) => fact(i + 2));
const key = (text: string) => text.replace(/\s+/g, "").replaceAll("−", "-");
const facts = new Map(fixtures.map(fixture => [key(fixture.printed), fixture]));
const bounds = (min: number, max: number) => ({ n: { min, max } });
const example = fact(13);

export const specialProductFacts: ShapeRegistration = {
  id: "poly.special-product",
  working: "polynomial-identities",
  limits: { n: rangeLimit(2, 18) },
  space: fixtures.map(({ printed }) => line(printed)),
  read(rows) {
    const printed = expressionIn(rows);
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    return facts.get(key(printed)) ?? null;
  },
  cases: [{ name: "all coefficients", limits: bounds(2, 18) }, { name: "two-digit coefficients", limits: bounds(11, 18) }],
  smallSpaces: [{
    name: "alternate a product and a square",
    limits: bounds(12, 13),
    questions: [line(fact(12).printed), line(example.printed)],
  }],
  witnesses: [{ limit: "n", limits: bounds(11, 17), inside: line(example.printed), outside: line(fact(18).printed) }],
  harder: [{ name: "larger coefficient", easier: line(fact(3).printed), harder: line(example.printed) }],
  examples: [{ name: "two-digit square", rows: line(example.printed), answer: example.answer, steps: example.steps }],
  refusedLimits: [{ name: "coefficient above the ceiling", raw: bounds(18, 19), problem: "n must be from 2 to 18" }],
  refusedRows: [
    { name: "out of range", rows: line("(x + 20) (x − 20)") },
    { name: "incorrect parity", rows: line("(x + 12)^2") },
    { name: "unequal constants", rows: line("(x + 14) (x − 12)") },
    { name: "padded expression", rows: line(" (x + 13)^2") },
    { name: "split coefficient", rows: line("(x + 1 3)^2") },
  ],
};
