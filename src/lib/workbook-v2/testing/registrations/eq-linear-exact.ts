import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

interface Fixture {
  equation: string;
  left: string;
  right: string;
  coefficient: string;
  difference: string;
  x: string;
}

const key = (value: string): Answer => ({ parts: [{ name: "x", kind: "fraction", value }] });
const rows = (equation: string) => line(`${equation}, x`);
const wrap = (text: string) => text.startsWith("-") ? `(${text})` : text;
const working = ({ left, right, difference, x, coefficient }: Fixture) =>
  [`${wrap(right)} - ${wrap(left)} = ${difference}`, `${wrap(difference)} ÷ ${wrap(coefficient)} = ${x}`, x].map(said);
const fixtures = new Map<string, Fixture>();
function record(equation: string, left: number | string, right: number | string, coefficient: number | string, difference: number | string, x: number | string) {
  fixtures.set(equation, { equation, left: String(left), right: String(right), coefficient: String(coefficient), difference: String(difference), x: String(x) });
}
for (const a of [2, 3, 4, 5, 6]) {
  for (const b of [1, 2, 3, 4, 5, 6]) {
    record(`2x + ${a} = ${a + 2 * b}`, a, a + 2 * b, 2, 2 * b, b);
    record(`${a}(x - ${b}) = ${a}`, -a * b, a, a, a * (b + 1), b + 1);
    record(`x/${a} = ${b}`, 0, b, `1/${a}`, b, a * b);
    record(`0.5x + ${a} = ${a + b}`, a, a + b, "1/2", b, 2 * b);
  }
}
const decimal = "0.5x + 2 = 5";
const grouping = "4(x - 2) = 4";
const fraction = "(1/2)(x + 1) = 2";
const signed = "-2x = 3";
const basic = "2x + 2 = 4";
record(fraction, "1/2", 2, "1/2", "1 1/2", 3);
record("-(1/2)(x + 1) = 2", "-1/2", 2, "-1/2", "2 1/2", -5);
record("(1/2)(x - 1) = 2", "-1/2", 2, "1/2", "2 1/2", 5);
record("-0.5x + 2 = 5", 2, 5, "-1/2", 3, -6);
record("0.5x - 2 = 5", -2, 5, "1/2", 7, 14);
record("(x - 2) = 4", -2, 4, 1, 6, 6);
record("-4(x - 2) = 4", 8, 4, -4, -4, 1);
record("4(x + 2) = 4", 8, 4, 4, -4, -1);
record("0-2x = 3", 0, 3, -2, 3, "-1 1/2");
record(signed, 0, 3, -2, 3, "-1 1/2");
record("2x = 3", 0, 3, 2, 3, "1 1/2");
record("-x = 3", 0, 3, -1, 3, -3);
record("x = 3", 0, 3, 1, 3, 3);
const all = [...fixtures.keys()].sort();
const show = (equations: readonly string[]) => ({ equations: [...equations].sort() });
const named = [basic, grouping, decimal, signed, fraction, "2x = 3"];
const pool = [...new Set([...all.slice(0, 65), ...named])].sort();
const rule: LimitRule = {
  values: fc.subarray(pool, { minLength: 1, maxLength: 30 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [3], ["x/0 = 1"], ["x/2/3 = 1"], ["x + 1 = x"], [basic, basic], [grouping, basic]],
};

export const exactLinearEquationFacts: ShapeRegistration = {
  id: "eq.linear-exact",
  working: "signed-expressions",
  limits: { equations: rule },
  read(printed) {
    const text = expressionIn(printed);
    if (!text?.endsWith(", x")) return null;
    const eq = text.slice(0, -3);
    const fixture = fixtures.get(eq);
    if (!fixture) return null;
    return {
      answer: key(fixture.x),
      features: { equations: eq },
      widths: { characters: Math.max(text.length, fixture.x.length) },
      steps: working(fixture),
    };
  },
  space: all.map(rows),
  cases: [{ name: "groups, signs and exact coefficients", limits: show(named) }],
  smallSpaces: [{ name: "same coefficient with two signs", limits: show([signed, "2x = 3"]), questions: [signed, "2x = 3"].map(rows) }],
  witnesses: [{ limit: "equations", limits: show([basic]), inside: rows(basic), outside: rows(decimal) }],
  harder: [{ name: "handle a grouped fraction", easier: rows(basic), harder: rows(fraction) }],
  examples: [fraction, signed, decimal, grouping].map(equation => {
    const example = fixtures.get(equation)!;
    return { name: equation, rows: rows(equation), answer: key(example.x), steps: working(example) };
  }),
  refusedLimits: [{
    name: "identical sides", raw: show(["x + 1 = x + 1"]),
    problem: "equations contains an invalid equation or one without a unique solution",
  }],
  refusedRows: [
    { name: "division by zero", rows: rows("x/0 = 4") },
    { name: "unparenthesized chain of divisions", rows: rows("x/2/3 = 1") },
    { name: "nonlinear product", rows: rows("(x + 2)(x - 2) = 4") },
    { name: "variable divisor", rows: rows("2/x = 4") },
    { name: "identical sides", rows: rows("2(x + 2) = 2x + 4") },
  ],
};
