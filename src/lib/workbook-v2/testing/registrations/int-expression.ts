import fc from "fast-check";
import type { Answer, Step } from "../../contract";
import { evaluate, expressionIn, line, lowest, said, simplest, type Pair } from "../fraction-facts";
import { choiceLimit, type Limits, type Printed, type Rows, type ShapeRegistration } from "../shape-registration";

const decimal = (min: number, max = min) => ({ min, max });
const sum = { pattern: "a - b", ranges: { a: decimal(2, 5), b: decimal(2, 5) } };
const power = { pattern: "-(a)^2 + b", ranges: { a: decimal(2, 4), b: decimal(2, 4) } };
const quotient = { pattern: "a ÷ b", ranges: { a: decimal(2, 5), b: decimal(2, 5) } };
const fractions = { pattern: "(-a/c) + b/c", ranges: { a: decimal(1, 3), b: decimal(1, 3), c: decimal(4, 5) } };
const product = { pattern: "(a/b - c/b)(-d/e + a/e)", ranges: { a: decimal(1, 2), b: decimal(4), c: decimal(3), d: decimal(2), e: decimal(5) } };
const one = { pattern: "a - b", ranges: { a: decimal(2), b: decimal(3) } };

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "fraction", value }] });
function text(value: Pair): string {
  const [top, bottom] = lowest(value);
  return (top < BigInt(0) ? "-" : "") + simplest([top < BigInt(0) ? -top : top, bottom]);
}
const operand = (value: Pair) => value[0] < BigInt(0) ? `(${text(value)})` : text(value);

function read(rows: Rows): Printed | null {
  const expression = expressionIn(rows);
  if (!expression || expression !== expression.trim() || expression.length > 72 || !/ [-+×÷] |\^[23]|\)\(/.test(expression)) return null;
  const tokens = expression.match(/(?:[1-9]\d? )?[1-9]\d?\/[1-9]\d?|(?:0|[1-9]\d?)(?:\.\d{1,2})?| [-+×÷] |[-()]|\^[23]/g) ?? [];
  if (tokens.join("") !== expression || tokens.length > 28) return null;
  if (tokens.some((token, index) => /^\d/.test(token) && /^\d/.test(tokens[index - 1] ?? ""))) return null;
  if (tokens.some((token, index) => token === "-" && /[\d)]$/.test(tokens[index - 1] ?? ""))) return null;
  for (const token of tokens) {
    const ratio = /(?:^| )([1-9]\d?)\/([1-9]\d?)$/.exec(token);
    if (ratio && Number(ratio[1]) >= Number(ratio[2])) return null;
  }
  const steps: Step[] = [];
  const value = evaluate(expression,
    (a, sign, b, result) => steps.push(said(`${operand(a)} ${sign} ${operand(b)} = ${text(result)}`)),
    (base, exponent, result) => steps.push(said(`${Array.from({ length: exponent }, () => operand(base)).join(" × ")} = ${text(result)}`)),
  );
  if (!value) return null;
  const answer = text(value);
  const calculation = `${expression} = ${answer}`;
  if (steps.at(-1)?.text !== calculation) steps.push(said(calculation));
  return {
    answer: key(answer),
    features: { forms: expression, result: lowest(value)[1] === BigInt(1) ? "whole" : "rational" },
    widths: { characters: Math.max(expression.length, answer.length) },
    steps: [...steps, said(answer)],
  };
}

function* expressions(limits: unknown): Generator<string> {
  if (!Array.isArray(limits)) return;
  for (const { pattern, ranges } of limits) {
    const entries: [string, { min: number; max: number }][] = Object.entries(ranges);
    const expand = function* (template: string, index: number): Generator<string> {
      if (index >= entries.length) yield template;
      else {
        const [letter, { min, max }] = entries[index];
        for (let value = min; value <= max; value++) yield* expand(template.replaceAll(letter, String(value)), index + 1);
      }
    };
    yield* expand(pattern, 0);
  }
}

function rowsOf(limits: Limits): Rows[] {
  return [...new Set(expressions(limits.forms))].flatMap(expression => {
    const rows = line(expression);
    const printed = read(rows);
    return printed && (limits.result !== "whole" || printed.features.result === "whole") ? [rows] : [];
  });
}
const score = (rows: Rows): number => {
  const prompt = rows[0].slice(0, -2);
  return [...prompt].filter(char => "+×÷^/()-".includes(char)).length * 100 + prompt.length;
};
const widest = (rows: Rows): number => read(rows)?.widths.characters ?? 0;

const forms = {
  sum: [sum], power: [power], quotient: [quotient], fractions: [fractions],
  product: [product], one: [one], mixed: [sum, power, fractions],
};
const whole = { forms: forms.sum, result: "whole" };
const variedForms = Array.from({ length: 64 }, (_, i) => [{
  pattern: "a - b",
  ranges: { a: decimal(i + 1, i + 2), b: decimal(2, 5) },
}]);
const square = line("-(2)^2 + 3");
const rational = line("(-2/5) + 1/5");
export const signedExpressionFacts: ShapeRegistration = {
  id: "int.expression",
  working: "signed-expressions",
  limits: {
    forms: {
      values: fc.constantFrom(...Object.values(forms), ...variedForms),
      allows: (expression, forms) => [...expressions(forms)].includes(String(expression)),
      widen: (a, b) => (Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])] : []),
      bad: [undefined, null, [], [null], [{ pattern: "a + console", ranges: {} }]],
    },
    result: {
      ...choiceLimit(["whole", "rational"], "rational"),
      allows: (value, limit) => limit === "rational" || value === "whole",
    },
  },
  read,
  space: {
    count: limits => rowsOf(limits).length,
    easiest: limits => rowsOf(limits).reduce((a, b) => score(a) <= score(b) ? a : b),
    hardest: limits => rowsOf(limits).reduce((a, b) => score(a) >= score(b) ? a : b),
    widest: limits => rowsOf(limits).reduce((a, b) => widest(a) >= widest(b) ? a : b),
    listed: [square, rational, line("(-2)^3 ÷ 2"), line("(2/5 - 1/5)(-1/4 + 3/4)"), line("0.7 - 1 1/2")],
  },
  cases: [
    { name: "signed differences", limits: whole },
    { name: "opposite of a square", limits: { forms: forms.power, result: "whole" } },
    { name: "exact whole quotients", limits: { forms: forms.quotient, result: "whole" } },
    { name: "signed fractions", limits: { forms: forms.fractions, result: "rational" } },
    { name: "adjacent groups", limits: { forms: forms.product, result: "rational" } },
    { name: "more than one form", limits: { forms: forms.mixed, result: "rational" } },
  ],
  smallSpaces: [{ name: "fixed difference", limits: { forms: forms.one, result: "whole" }, questions: [line("2 - 3")] }],
  witnesses: [
    { limit: "forms", limits: whole, inside: line("2 - 3"), outside: line("2 + 3") },
    { limit: "result", limits: { forms: forms.quotient, result: "whole" }, inside: line("4 ÷ 2"), outside: line("3 ÷ 2") },
  ],
  harder: [{ name: "a power inside a sum", easier: line("2 - 3"), harder: square }],
  examples: [
    { name: "power before the leading minus", rows: square, answer: key("-1"),
      steps: ["2 × 2 = 4", "(-4) + 3 = -1", "-(2)^2 + 3 = -1", "-1"].map(said) },
    { name: "a negative fractional result", rows: rational, answer: key("-1/5"),
      steps: ["(-2/5) + 1/5 = -1/5", "-1/5"].map(said) },
  ],
  refusedLimits: [{
    name: "a quotient not in the whole numbers",
    raw: { forms: [{ pattern: "a ÷ b", ranges: { a: decimal(2), b: decimal(3) } }], result: "whole" },
    problem: "no question meets these limits",
  }],
  refusedRows: [{ name: "division by zero", rows: line("3 ÷ (2 - 2)") }, { name: "operator after a square", rows: line("(-3)^2 ×") }],
};
