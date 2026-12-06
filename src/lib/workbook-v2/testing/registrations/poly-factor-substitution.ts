import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line as withBlank, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

interface Fixture { value: string; printed: string }
const fixtures = new Map<string, Fixture>();
for (const letter of ["a", "x", "y"]) for (const a of [1, 2, 3, 4, 5]) for (const b of [2, 3, 4, 5, 6]) {
  const group = `(${letter}+${a})`, printed = `(${letter} + ${a})`;
  fixtures.set(`${group}^2+${2*b}${group}+${b*b}`, { value: `(${letter}+${a+b})^2`, printed: `${printed}^2 + ${2*b} ${printed} + ${b*b}` });
}
const basic = "(a+1)^2+4(a+1)+4";
const split = "(x-3)^2+(x-3)-6";
fixtures.set(split, { value: "x(x-5)", printed: "(x − 3)^2 + (x − 3) − 6" });
const letter = "(2a-b)^2+4b(2a-b)+4b^2";
fixtures.set(letter, { value: "(2a+b)^2", printed: "(2 a − b)^2 + 4 b (2 a − b) + 4 b^2" });
const difference = "(x+2)^2-9";
fixtures.set(difference, { value: "(x-1)(x+5)", printed: "(x + 2)^2 − 9" });
const extracted = "(2x+3)^2-2(2x+3)-3";
fixtures.set(extracted, { value: "4x(x+2)", printed: "(2 x + 3)^2 − 2 (2 x + 3) − 3" });
const all = [...fixtures.keys()].sort();
fixtures.set("(x-3)^2-(x-3)-6", { value: "(x-6)(x-1)", printed: "(x − 3)^2 − (x − 3) − 6" });
fixtures.set("(2a-b)^2-4b(2a-b)+4b^2", { value: "(2a-3b)^2", printed: "(2 a − b)^2 − 4 b (2 a − b) + 4 b^2" });
fixtures.set("(x-2)^2-9", { value: "(x-5)(x+1)", printed: "(x − 2)^2 − 9" });
const line = (expression: string) => withBlank(fixtures.get(expression)?.printed ?? expression);
const limits = (expressions: readonly string[]) => ({ expressions: [...expressions].sort() });
const limit: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 24 }),
  allows: (feature, value) => Array.isArray(value) && value.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [3], [basic, basic], ["(x+2)^2+2(x+2)+3"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function evidence(expression: string, { value }: Fixture) {
  return { answer: key(value), features: { expressions: expression }, widths: { characters: value.length },
    steps: [`${expression} = ${value}`, value].map(said) };
}

export const factorSubstitutionFacts: ShapeRegistration = {
  id: "poly.factor-substitution",
  working: "polynomial-substitution-factors",
  limits: { expressions: limit },
  read(rows) {
    const ink = expressionIn(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const expression = ink.replaceAll("−", "-").replace(/\s+/g, "");
    const fixture = fixtures.get(expression);
    return fixture ? evidence(expression, fixture) : null;
  },
  space: all.map(line),
  cases: [{ name: "squares, different offsets and extracted factors", limits: limits([basic, split, letter, difference, extracted]) }],
  smallSpaces: [{ name: "two squares with shifted letters", limits: limits([basic, "(x+2)^2+4(x+2)+4"]), questions: [line(basic), line("(x+2)^2+4(x+2)+4")] }],
  witnesses: [{ limit: "expressions", limits: limits([basic]), inside: line(basic), outside: line(letter) }],
  harder: [{ name: "put back a literal offset", easier: line(basic), harder: line(letter) }],
  examples: [basic, split, letter, difference, extracted].map(expression => ({
    name: expression, rows: line(expression), ...evidence(expression, fixtures.get(expression)!),
  })),
  refusedLimits: [{ name: "noninteger offsets", raw: limits(["(x+2)^2+2(x+2)+3"]), problem: "expressions must be distinct factorable quadratics in a repeated linear bracket" }],
  refusedRows: [
    { name: "noninteger offsets", rows: line("(x+2)^2+2(x+2)+3") },
    { name: "another bracket in the second term", rows: line("(x+2)^2+2(x-2)+1") },
    { name: "incompatible offset letter", rows: line("(x+2)^2+2y(x+2)+y^2") },
  ],
};
