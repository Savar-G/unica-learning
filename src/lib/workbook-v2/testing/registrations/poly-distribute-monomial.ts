import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line as withBlank, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

interface Fixture { value: string; printed: string }
const fixtures = new Map<string, Fixture>();
const single = "2m(m+3)";
const two = "3p(p+2)-2p(p+4)";
const letters = "a(a+b)+b(a+b)";
const three = "x(x+x^2+1)";
for (const k of [2, 3, 4, 5, 6]) {
  for (const c of [1, 2, 3, 4, 5, 6]) {
    fixtures.set(`${k}m(m+${c})`, { value: `${k}m^2+${k*c}m`, printed: `${k} m (m + ${c})` });
  }
}
fixtures.set("2m(m-3)", { value: "2m^2-6m", printed: "2 m (m − 3)" });
fixtures.set("-2m(m+3)", { value: "-2m^2-6m", printed: "− 2 m (m + 3)" });
fixtures.set(two, { value: "p^2-2p", printed: "3 p (p + 2) − 2 p (p + 4)" });
fixtures.set("3p(p-2)-2p(p+4)", { value: "p^2-14p", printed: "3 p (p − 2) − 2 p (p + 4)" });
fixtures.set("3p(p+2)+2p(p+4)", { value: "5p^2+14p", printed: "3 p (p + 2) + 2 p (p + 4)" });
fixtures.set("3p(p+2)-2p(p-4)", { value: "p^2+14p", printed: "3 p (p + 2) − 2 p (p − 4)" });
fixtures.set("-3p(p+2)-2p(p+4)", { value: "-5p^2-14p", printed: "− 3 p (p + 2) − 2 p (p + 4)" });
fixtures.set(letters, { value: "a^2+2ab+b^2", printed: "a (a + b) + b (a + b)" });
fixtures.set("a(a-b)+b(a+b)", { value: "a^2+b^2", printed: "a (a − b) + b (a + b)" });
fixtures.set("a(a+b)-b(a+b)", { value: "a^2-b^2", printed: "a (a + b) − b (a + b)" });
fixtures.set("a(a+b)+b(a-b)", { value: "a^2+2ab-b^2", printed: "a (a + b) + b (a − b)" });
fixtures.set("-a(a+b)+b(a+b)", { value: "-a^2+b^2", printed: "− a (a + b) + b (a + b)" });
fixtures.set(three, { value: "x^3+x^2+x", printed: "x (x + x^2 + 1)" });
fixtures.set("x(x-x^2+1)", { value: "-x^3+x^2+x", printed: "x (x − x^2 + 1)" });
fixtures.set("x(x+x^2-1)", { value: "x^3+x^2-x", printed: "x (x + x^2 − 1)" });
fixtures.set("-x(x+x^2+1)", { value: "-x^3-x^2-x", printed: "− x (x + x^2 + 1)" });
const all = [...fixtures.keys()];
fixtures.set("-2m(m+2)", { value: "-2m^2-4m", printed: "− 2 m (m + 2)" });
fixtures.set("2m(m-2)", { value: "2m^2-4m", printed: "2 m (m − 2)" });

const line = (expression: string) => withBlank(fixtures.get(expression)?.printed ?? expression);
const limits = (expressions: readonly string[]) => ({ expressions: [...expressions] });
const rule: LimitRule = {
  values: fc.subarray(all, { minLength: 1, maxLength: 20 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])] : [],
  bad: [undefined, null, [], [3], [single, single], ["m(m)"]],
};
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });

function evidence(expression: string, { value }: Fixture) {
  return { answer: key(value), features: { expressions: expression }, widths: { characters: value.length },
    steps: [`${expression} = ${value}`, value].map(said) };
}

export const distributeMonomialFacts: ShapeRegistration = {
  id: "poly.distribute-monomial",
  working: "monomial-distribution",
  limits: { expressions: rule },
  read(rows) {
    const ink = expressionIn(rows);
    if (!ink || ink !== ink.trim() || /\d\s+\d/.test(ink)) return null;
    const expression = ink.replaceAll("−", "-").replace(/\s+/g, "");
    const value = fixtures.get(expression);
    return value ? evidence(expression, value) : null;
  },
  space: all.map(line),
  cases: [{ name: "distribute through one or two brackets and collect", limits: limits([single, two, letters, three]) }],
  smallSpaces: [{ name: "one product", limits: limits([single, "2m(m+2)"]), questions: [line(single), line("2m(m+2)")] }],
  witnesses: [{ limit: "expressions", limits: limits([single]), inside: line(single), outside: line(two) }],
  harder: [{ name: "expand two products", easier: line(single), harder: line(two) }],
  examples: [single, two, letters, three].map(expression => ({
    name: expression, rows: line(expression), ...evidence(expression, fixtures.get(expression)!),
  })),
  refusedLimits: [{ name: "no sum to distribute across", raw: limits(["m(m)"]), problem: "expressions must be distinct and multiply one or two monomials by sums of unlike terms" }],
  refusedRows: [
    { name: "no sum to distribute across", rows: line("m(m)") },
    { name: "uncleared like terms inside a bracket", rows: line("2m(m+3m)") },
    { name: "more than two variables", rows: line("a(b+c)") },
  ],
};
