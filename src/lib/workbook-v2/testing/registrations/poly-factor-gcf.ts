import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line as withBlank, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

interface Fixture { value: string; print: string }
const fixtures = new Map<string, Fixture>();
for (const d of [2, 4, 5, 7, 8]) {
  for (const n of [1, 2, 4, 6, 7]) {
    const expression = `${d}x-${d * n}`;
    fixtures.set(expression, { value: `${d}(x-${n})`, print: `${d} x − ${d * n}` });
  }
}
const simple = "4x-8";
const next = "5x-5";
const power = "6x^4+9x^3";
const trinomial = "5x^3+5x^2-15x";
const negative = "-x^2+x";
fixtures.set(power, { value: "3x^3(2x+3)", print: "6 x^4 + 9 x^3" });
fixtures.set(trinomial, { value: "5x(x^2+x-3)", print: "5 x^3 + 5 x^2 − 15 x" });
fixtures.set(negative, { value: "x(-x+1)", print: "− x^2 + x" });
fixtures.set("5x+5", { value: "5(x+1)", print: "5 x + 5" });
fixtures.set("-5x-5", { value: "5(-x-1)", print: "− 5 x − 5" });
fixtures.set("4x+8", { value: "4(x+2)", print: "4 x + 8" });
fixtures.set("-4x-8", { value: "4(-x-2)", print: "− 4 x − 8" });
fixtures.set("6x^4-9x^3", { value: "3x^3(2x-3)", print: "6 x^4 − 9 x^3" });
fixtures.set("-6x^4+9x^3", { value: "3x^3(-2x+3)", print: "− 6 x^4 + 9 x^3" });
fixtures.set("5x^3-5x^2-15x", { value: "5x(x^2-x-3)", print: "5 x^3 − 5 x^2 − 15 x" });
fixtures.set("5x^3+5x^2+15x", { value: "5x(x^2+x+3)", print: "5 x^3 + 5 x^2 + 15 x" });
fixtures.set("x^2+x", { value: "x(x+1)", print: "x^2 + x" });
fixtures.set("-x^2-x", { value: "x(-x-1)", print: "− x^2 − x" });
const all = [...fixtures.keys()];
fixtures.set("-5x^3+5x^2-15x", { value: "5x(-x^2+x-3)", print: "− 5 x^3 + 5 x^2 − 15 x" });
const line = (expression: string) => withBlank(fixtures.get(expression)?.print ?? expression);
const limits = (expressions: readonly string[]) => ({ expressions: [...expressions] });
const rule: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 18 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])] : [],
  bad: [undefined, null, [], [3], [simple, simple], ["3x+2"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
function evidence(expression: string, { value }: Fixture) {
  return { answer: key(value), features: { expressions: expression }, widths: { characters: value.length },
    steps: [`${expression} = ${value}`, value].map(said) };
}
export const commonPolynomialFactorFacts: ShapeRegistration = {
  id: "poly.factor-gcf",
  working: "common-monomial-factor",
  limits: { expressions: rule },
  read(rows) {
    const print = expressionIn(rows);
    if (!print || print !== print.trim() || /\d\s+\d/.test(print)) return null;
    const expression = print.replaceAll("−", "-").replace(/\s+/g, "");
    const fixture = fixtures.get(expression);
    return fixture ? evidence(expression, fixture) : null;
  },
  space: all.map(line),
  cases: [{ name: "numeric factor, common power and three terms", limits: limits([simple, power, trinomial, negative]) }],
  smallSpaces: [{ name: "common constants", limits: limits([simple, next]), questions: [line(simple), line(next)] }],
  witnesses: [{ limit: "expressions", limits: limits([simple]), inside: line(simple), outside: line(power) }],
  harder: [{ name: "extract a common power with the number", easier: line(simple), harder: line(power) }],
  examples: [simple, power, trinomial, negative].map(expression => ({
    name: expression, rows: line(expression), ...evidence(expression, fixtures.get(expression)!),
  })),
  refusedLimits: [
    { name: "no nontrivial factor", raw: limits(["3x+2"]), problem: "expressions must have two or three unlike terms in x with a common factor" },
    { name: "terms reordered", raw: limits([simple, "-8+4x"]), problem: "expressions must not repeat when their terms change order" },
  ],
  refusedRows: [
    { name: "no nontrivial factor", rows: line("3x+2") },
    { name: "like terms", rows: line("4x+2x") },
    { name: "unsupported variable", rows: line("4y+8") },
  ],
};
