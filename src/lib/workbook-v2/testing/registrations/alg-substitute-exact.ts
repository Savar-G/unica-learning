import fc from "fast-check";
import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

interface Fixture { expression: string; value: string }
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "fraction", value }] });
const steps = ({ expression, value }: Fixture) => [`${expression} = ${value}`, value].map(said);
const fixtures = new Map<string, Fixture>();
function record(prompt: string, expression: string, value: number | string) {
  fixtures.set(prompt, { expression, value: String(value) });
}

for (const a of [2, 3, 4, 5, 6, 7]) {
  record(`At x = -${a}, -x^2`, `-(-${a})^2`, -(a ** 2));
  record(`At x = -${a}, x^2 + x`, `(-${a})^2 + (-${a})`, a * a - a);
  record(`At x = -1/${a}, x^2 - x`, `(-1/${a})^2 - (-1/${a})`, `${a + 1}/${a * a}`);
  for (const b of [2, 3, 4, 5, 6, 7]) {
    record(`At a = -${a}, b = ${b}, (a + b)^2`, `((-${a}) + (${b}))^2`, (b - a) ** 2);
    record(`At x = -${a}, ${b}x + 2`, `${b} × (-${a}) + 2`, 2 - a * b);
  }
}

const power = "At x = -4, -x^2";
const fraction = "At x = -1/4, x^2 - x";
const paired = "At a = -4, b = 3, (a + b)^2";
const product = "At x = -2, 4x + 2";
const all = [...fixtures.keys()].sort();
// Exercise both a signed constant and a non-unit coefficient on a square.
const signedConstant = "At x = -8, 7x - 6";
const scaledSquare = "At x = -5, 3x^2 - 4x";
record(signedConstant, "7 × (-8) - 6", -62);
record(scaledSquare, "3 × (-5)^2 - 4 × (-5)", 95);
const named = [power, fraction, paired, product, "At x = -4, x^2 + x"];
const pool = [...new Set([...all.slice(0, 60), ...named])].sort();
const limits = (prompts: readonly string[]) => ({ prompts: [...prompts].sort() });
const rule: LimitRule = {
  values: fc.subarray(pool, { minLength: 1, maxLength: 28 }),
  allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
  widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
  bad: [undefined, null, [], [2], [power, power], [power, paired], ["At x = 1/0, x^2"], ["At x = -2, x + y"]],
};

export const exactSubstitutionFacts: ShapeRegistration = {
  id: "alg.substitute-exact",
  working: "signed-expressions",
  limits: { prompts: rule },
  read(rows) {
    const prompt = expressionIn(rows);
    if (prompt === null) return null;
    const fixture = fixtures.get(prompt);
    if (!fixture) return null;
    return {
      answer: key(fixture.value),
      features: { prompts: prompt },
      widths: { characters: Math.max(prompt.length, fixture.value.length) },
      steps: steps(fixture),
    };
  },
  space: all.map(line),
  cases: [{ name: "one or two signed inputs", limits: limits(named) }],
  smallSpaces: [{ name: "two ways to square the same input", limits: limits([power, "At x = -4, x^2 + x"]), questions: [power, "At x = -4, x^2 + x"].map(line) }],
  witnesses: [{ limit: "prompts", limits: limits([power]), inside: line(power), outside: line(product) }],
  harder: [{ name: "substitute two numbers into a group before squaring", easier: line(power), harder: line(paired) }],
  examples: [power, fraction, paired, product, signedConstant, scaledSquare].map(prompt => {
    const example = fixtures.get(prompt)!;
    return { name: prompt, rows: line(prompt), answer: key(example.value), steps: steps(example) };
  }),
  refusedLimits: [{ name: "no value for a used letter", raw: limits(["At x = -2, x + y"]), problem: "prompts contains an invalid substitution question" }],
  refusedRows: [
    { name: "zero denominator", rows: line("At x = 1/0, x^2") },
    { name: "unused value", rows: line("At x = -2, y = 4, x^2") },
    { name: "duplicate value", rows: line("At x = 2, x = 3, x^2") },
    { name: "unbound letter", rows: line("At x = -2, x + y") },
  ],
};
