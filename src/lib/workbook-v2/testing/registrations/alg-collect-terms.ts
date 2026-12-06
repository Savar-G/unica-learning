import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const stepsOf = (expression: string, value: string) => [`${expression} = ${value}`, value].map(said);
const integers = [2, 3, 4, 5, 6, 7];
const cases = new Map<string, string>();
for (const a of integers) {
  cases.set(`${a}x - ${a}x`, "0");
  cases.set(`x - ${a}x`, a === 2 ? "-x" : `-${a - 1}x`);
  cases.set(`-${a}x - ${a}x`, `-${2 * a}x`);
  cases.set(`(x + ${a})/${a}`, `1/${a}x+1`);
  cases.set(`(x - ${a})/${a}`, `1/${a}x-1`);
  cases.set(`-(x + ${a})/${a}`, `-1/${a}x-1`);
  cases.set(`-((x + ${a})/2 - x/2)`, a % 2 ? `-${a}/2` : String(-a / 2));
  for (const b of integers) {
    cases.set(`${a}x + ${b}x`, `${a + b}x`);
    cases.set(`-${a}(x + ${b})`, `-${a}x-${a * b}`);
    cases.set(`${a}(x + ${b})`, `${a}x+${a * b}`);
    cases.set(`${a}x - ${b}y`, `${a}x-${b}y`);
    cases.set(`-(x^2 + ${a}x) - ${b}x`, `-x^2-${a + b}x`);
    cases.set(`(x^2 - ${a}x) - ${b}x`, `x^2-${a + b}x`);
    cases.set(`(x^2 + ${a}x) - ${b}x`, "x^2" + (a === b ? "" : `${a > b ? "+" : "-"}${Math.abs(a - b) === 1 ? "" : Math.abs(a - b)}x`));
  }
}
const all = [...cases.keys()].sort();
const limits = (expressions: readonly string[]) => ({ expressions: [...expressions].sort() });
const named = ["(x + 3)/3", "(x^2 + 6x) - 3x", "2x + 2x", "-7(x + 7)", "2x - 2x", "7x - 7x"];
const sample = [...new Set([...all.slice(0, 60), ...named])].sort();
const allowed: LimitRule = {
  values: fc.subarray(sample, { minLength: 1, maxLength: 28 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [42], ["x +"], ["x/0"], ["2x + 2x", "2x + 2x"], ["2x + 3x", "2x + 2x"]],
};
const simple = "2x + 2x";
const distributes = "-7(x + 7)";
const square = "(x^2 + 6x) - 3x";
const ratio = "(x + 3)/3";

export const collectTermsFacts: ShapeRegistration = {
  id: "alg.collect-terms",
  working: "collect-terms",
  limits: { expressions: allowed },
  read(printed) {
    const expression = expressionIn(printed);
    if (expression === null) return null;
    const value = cases.get(expression);
    if (value === undefined) return null;
    return {
      answer: key(value),
      features: { expressions: expression },
      widths: { characters: Math.max(expression.length, value.length) },
      steps: stepsOf(expression, value),
    };
  },
  space: all.map(line),
  cases: [{ name: "three ways to simplify terms", limits: limits([simple, distributes, square, ratio]) }],
  smallSpaces: [{ name: "cancelling like terms", limits: limits(["2x - 2x", "7x - 7x"]), questions: ["2x - 2x", "7x - 7x"].map(line) }],
  witnesses: [{ limit: "expressions", limits: limits([simple]), inside: line(simple), outside: line(square) }],
  harder: [{ name: "collect after opening a group with a square", easier: line(simple), harder: line(square) }],
  examples: [
    { name: "distribute a signed scalar", rows: line(distributes), answer: key("-7x-49"), steps: stepsOf(distributes, "-7x-49") },
    { name: "keep the squared term separate", rows: line(square), answer: key("x^2+3x"), steps: stepsOf(square, "x^2+3x") },
    { name: "divide an entire group", rows: line(ratio), answer: key("1/3x+1"), steps: stepsOf(ratio, "1/3x+1") },
  ],
  refusedLimits: [{ name: "invalid divisor", raw: limits(["x/0"]), problem: "expressions contains an invalid question" }],
  refusedRows: [
    { name: "division by zero", rows: line("(x + 4)/0") },
    { name: "variable divisor", rows: line("(x + 4)/x") },
    { name: "product of two variables", rows: line("x(y + 4)") },
    { name: "ambiguous adjacent digits", rows: line("1 2x + x") },
  ],
};
