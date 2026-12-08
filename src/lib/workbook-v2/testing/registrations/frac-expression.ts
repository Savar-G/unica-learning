import type { Rows } from "../shape-registration";
import { decimalRegistration } from "../decimal-registration";
import { evaluate, fractionAnswer, line, said, simplest, type Pair } from "../fraction-facts";

const operand = "(?:(?:[1-9]\\d{0,2} )?[1-9]\\d{0,2}/(?:1000|[1-9]\\d{0,2})|0|[1-9]\\d{0,2})";
const term = `\\(*${operand}\\)*`;
const expression = new RegExp(`^${term}(?: [-+×÷] ${term})+$`);
const examples = [
  ["multiplication before addition", "1/2 + 1/4 × 2", "1"],
  ["grouped sum first", "(1/2 + 1/4) × 2", "1 1/2"],
  ["division from left to right", "3/4 ÷ 1/2 ÷ 2", "3/4"],
  ["divide by a quotient", "3/4 ÷ (1/2 ÷ 2)", "3"],
  ["subtraction from left to right", "2 - 1/2 - 1/4", "1 1/4"],
  ["subtract a difference", "2 - (1/2 - 1/4)", "1 3/4"],
  ["nested groups", "2 × (1/2 + (3/4 - 1/4))", "2"],
  ["two grouped sums", "(1/3 + 1/2) × (1/4 + 1/4)", "5/12"],
  ["mixed-number factor", "1 1/2 × 2/3", "1"],
  ["integer quotient", "6 ÷ (3/4 + 3/4)", "4"],
  ["zero numerator after subtraction", "(3/5 - 3/5) ÷ 2", "0"],
  ["improper fraction", "5/3 × 2", "3 1/3"],
  ["negative intermediate", "(1/2 - 3/4) + 1", "3/4"],
] as const;

const base = decimalRegistration({
  id: "frac.expression", kind: "fraction", operands: examples.map(([, text]) => text),
  calculation: (text) => expression.test(text) && text.includes("/") ? text : null,
  example: { text: examples[0][1], result: examples[0][2] }, invalid: "1/4 + 0.5",
});

const expectedSteps = [
  ["1/4 × 2 = 1/2", "1/2 + 1/2 = 1"],
  ["1/2 + 1/4 = 3/4", "3/4 × 2 = 1 1/2"],
  ["3/4 ÷ 1/2 = 1 1/2", "1 1/2 ÷ 2 = 3/4"],
  ["1/2 ÷ 2 = 1/4", "3/4 ÷ 1/4 = 3"],
  ["2 - 1/2 = 1 1/2", "1 1/2 - 1/4 = 1 1/4"],
  ["1/2 - 1/4 = 1/4", "2 - 1/4 = 1 3/4"],
  ["3/4 - 1/4 = 1/2", "1/2 + 1/2 = 1", "2 × 1 = 2"],
  ["1/3 + 1/2 = 5/6", "1/4 + 1/4 = 1/2", "5/6 × 1/2 = 5/12"],
  ["1 1/2 × 2/3 = 1"],
  ["3/4 + 3/4 = 1 1/2", "6 ÷ 1 1/2 = 4"],
  ["3/5 - 3/5 = 0", "0 ÷ 2 = 0"],
  ["1 2/3 × 2 = 3 1/3"],
  ["1/2 - 3/4 = (0 - 1/4)", "(0 - 1/4) + 1 = 3/4"],
];

function stepValue([top, bottom]: Pair): string {
  return top < BigInt(0) ? `(0 - ${simplest([-top, bottom])})` : simplest([top, bottom]);
}

export const fractionExpressionRegistration = {
  ...base,
  read(rows: Rows) {
    const printed = base.read(rows);
    if (!printed) return null;
    const steps: ReturnType<typeof said>[] = [];
    evaluate(String(printed.features.expressions), (a, sign, b, result) => {
      steps.push(said(`${stepValue(a)} ${sign} ${stepValue(b)} = ${stepValue(result)}`));
    });
    steps.push(said(printed.answer.parts[0].value));
    return { ...printed, steps };
  },
  examples: examples.map(([name, text, result], i) => ({
    name, rows: line(text), answer: fractionAnswer("fraction", result),
    steps: [...expectedSteps[i], result].map(said),
  })),
  refusedRows: [
    ...base.refusedRows,
    { name: "unclosed group", rows: line("(1/2 + 1/4") },
    { name: "zero divisor after grouping", rows: line("3/4 ÷ (1/2 - 1/2)") },
  ],
};
