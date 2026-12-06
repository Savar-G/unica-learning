import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line as withBlank, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

interface Fixture { value: string; printed: string }
const fixtures = new Map<string, Fixture>();
const bright = (a: number) => `(x+${a})`;
for (const a of [1, 2, 3, 4, 5, 6]) {
  for (const k of [2, 3, 4, 5, 6, 7, 8]) {
    fixtures.set(`${bright(a)}^2+${k}${bright(a)}`, {
      value: `${bright(a)}${bright(a+k)}`, printed: `(x + ${a})^2 + ${k} (x + ${a})`,
    });
  }
}
const basic = "(x+1)^2+2(x+1)";
const withX = "x(x-2)^2+3x(x-2)";
fixtures.set(withX, { value: "x(x-2)(x+1)", printed: "x (x − 2)^2 + 3 x (x − 2)" });
const opposite = "2(x-3)^2+3(3-x)";
fixtures.set(opposite, { value: "(x-3)(2x-9)", printed: "2 (x − 3)^2 + 3 (3 − x)" });
const withNumber = "2(x-2)^2+4(x-2)";
fixtures.set(withNumber, { value: "2x(x-2)", printed: "2 (x − 2)^2 + 4 (x − 2)" });
const subtraction = "3(x+2)^2-(2x+1)(x+2)";
fixtures.set(subtraction, { value: "(x+2)(x+5)", printed: "3 (x + 2)^2 − (2 x + 1) (x + 2)" });
const all = [...fixtures.keys()].sort();
// Prefix mutations can leave the same binomial in both summands.
fixtures.set("-(x+1)^2+2(x+1)", { value: "-(x+1)(x-1)", printed: "− (x + 1)^2 + 2 (x + 1)" });
fixtures.set("x(x-2)^2-3x(x-2)", { value: "x(x-2)(x-5)", printed: "x (x − 2)^2 − 3 x (x − 2)" });
fixtures.set("2(x-3)^2-3(3-x)", { value: "(x-3)(2x-3)", printed: "2 (x − 3)^2 − 3 (3 − x)" });
fixtures.set("2(x-2)^2-4(x-2)", { value: "2(x-2)(x-4)", printed: "2 (x − 2)^2 − 4 (x − 2)" });
fixtures.set("-x(x-2)^2+3x(x-2)", { value: "-x(x-2)(x-5)", printed: "− x (x − 2)^2 + 3 x (x − 2)" });
fixtures.set("-2(x-3)^2+3(3-x)", { value: "-(x-3)(2x-3)", printed: "− 2 (x − 3)^2 + 3 (3 − x)" });
fixtures.set("-2(x-2)^2+4(x-2)", { value: "-2(x-2)(x-4)", printed: "− 2 (x − 2)^2 + 4 (x − 2)" });
fixtures.set("-3(x+2)^2-(2x+1)(x+2)", { value: "-(x+2)(5x+7)", printed: "− 3 (x + 2)^2 − (2 x + 1) (x + 2)" });
fixtures.set("-(x+2)^2+2(x+2)", { value: "-x(x+2)", printed: "− (x + 2)^2 + 2 (x + 2)" });
const line = (expression: string) => withBlank(fixtures.get(expression)?.printed ?? expression);
const limits = (expressions: readonly string[]) => ({ expressions: [...expressions].sort() });
const rule: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 20 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [3], [basic, basic], ["(x+1)^2+2(x+2)"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function evidence(expression: string, { value }: Fixture) {
  return { answer: key(value), features: { expressions: expression }, widths: { characters: value.length },
    steps: [`${expression} = ${value}`, value].map(said) };
}

export const commonBracketFacts: ShapeRegistration = {
  id: "poly.factor-common-bracket",
  working: "common-bracket",
  limits: { expressions: rule },
  read(rows) {
    const ink = expressionIn(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const expression = ink.replaceAll("−", "-").replace(/\s+/g, "");
    const fixture = fixtures.get(expression);
    return fixture ? evidence(expression, fixture) : null;
  },
  space: all.map(line),
  cases: [{ name: "common brackets, scalars and opposite writing", limits: limits([basic, withX, withNumber, opposite, subtraction]) }],
  smallSpaces: [{ name: "common bracket and positive offsets", limits: limits([basic, "(x+2)^2+2(x+2)"]), questions: [line(basic), line("(x+2)^2+2(x+2)")] }],
  witnesses: [{ limit: "expressions", limits: limits([basic]), inside: line(basic), outside: line(opposite) }],
  harder: [{ name: "reverse one bracket before factoring", easier: line(basic), harder: line(opposite) }],
  examples: [basic, withX, withNumber, opposite, subtraction].map(expression => ({
    name: expression, rows: line(expression), ...evidence(expression, fixtures.get(expression)!),
  })),
  refusedLimits: [{ name: "no common bracket", raw: limits(["(x+1)^2+2(x+2)"]), problem: "expressions must be distinct sums with a common binomial and a linear or constant quotient" }],
  refusedRows: [
    { name: "no common bracket", rows: line("(x+1)^2+2(x+2)") },
    { name: "one term", rows: line("(x+2)^2") },
    { name: "unrelated variable", rows: line("(x+2)^2+4(y+2)") },
  ],
};
