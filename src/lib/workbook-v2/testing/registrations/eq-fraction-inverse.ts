import fc from "fast-check";
import { expressionIn, line, said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const fixtures = [
  { equation: "1/3 + x = 3/4", value: "5/12", work: ["3/4 - 1/3 = 5/12", "1/3 + (5/12) = 3/4"] },
  { equation: "3/4 - x = 1/4", value: "1/2", work: ["3/4 - 1/4 = 1/2", "3/4 - (1/2) = 1/4"] },
  { equation: "1/2 × x = 3/4", value: "1 1/2", work: ["3/4 ÷ 1/2 = 1 1/2", "1/2 × (1 1/2) = 3/4"] },
  { equation: "x ÷ 1/2 = 3", value: "1 1/2", work: ["3 × 1/2 = 1 1/2", "(1 1/2) ÷ 1/2 = 3"] },
  { equation: "(x - 1/4) × 2/3 = 1/2", value: "1", work: ["1/2 ÷ 2/3 = 3/4", "3/4 + 1/4 = 1", "((1) - 1/4) × 2/3 = 1/2"] },
  { equation: "1/2 ÷ (x + 1/4) = 2/3", value: "1/2", work: ["1/2 ÷ 2/3 = 3/4", "3/4 - 1/4 = 1/2", "1/2 ÷ ((1/2) + 1/4) = 2/3"] },
  { equation: "x + 1/3 = 3/4, x = 5/12", value: "3/4", work: ["(5/12) + 1/3 = 3/4"], given: true },
];
const catalog = fixtures.map(({ equation, value, work, given }) => {
  const text = `${equation}, ${given ? "value" : "x"}`;
  return {
    text,
    equation,
    answer: { parts: [{ name: "answer", kind: "fraction" as const, value }] },
    steps: [...work, value].map(said),
    features: { equations: equation },
    widths: { characters: Math.max(text.length, value.length) },
  };
});
const all = catalog.map(item => item.equation).sort();

// The harness changes operators in printed fixtures. These changed rows still have valid, distinct answers.
const changed = new Map([
  ["1/3 × x = 3/4, x", "2 1/4"], ["1/3 ÷ x = 3/4, x", "4/9"],
  ["3/4 × x = 1/4, x", "1/3"], ["3/4 ÷ x = 1/4, x", "3"],
  ["1/2 + x = 3/4, x", "1/4"], ["1/2 ÷ x = 3/4, x", "2/3"],
  ["x + 1/2 = 3, x", "2 1/2"], ["x - 1/2 = 3, x", "3 1/2"], ["x × 1/2 = 3, x", "6"],
  ["(x + 1/4) × 2/3 = 1/2, x", "1/2"], ["(x × 1/4) × 2/3 = 1/2, x", "3"],
  ["(x ÷ 1/4) × 2/3 = 1/2, x", "3/16"], ["1/2 × (x + 1/4) = 2/3, x", "1 1/12"],
]);

export const fractionInverseEquationFacts: ShapeRegistration = {
  id: "eq.fraction-inverse",
  working: "signed-expressions",
  limits: {
    equations: {
      values: fc.subarray(all, { minLength: 1 }),
      allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
      widen: (a, b) => Array.isArray(a) && Array.isArray(b) ? [...new Set([...a, ...b])].sort() : [],
      bad: [undefined, [], ["0 × x = 0"], ["x ÷ 0 = 1"], ["x + x = 4"], [all[0], all[0]]],
    },
  },
  read(rows) {
    const text = expressionIn(rows);
    if (!text) return null;
    const fixture = catalog.find(item => item.text === text);
    if (fixture) return fixture;
    const value = changed.get(text);
    return value === undefined ? null : {
      answer: { parts: [{ name: "answer", kind: "fraction", value }] },
      features: { equations: text.slice(0, -3) },
      widths: { characters: Math.max(text.length, value.length) },
      steps: [],
    };
  },
  space: catalog.map(item => line(item.text)),
  cases: [{ name: "single missing operand and common value", limits: { equations: all } }],
  examples: catalog.map(item => ({ name: item.equation, rows: line(item.text), answer: item.answer, steps: item.steps })),
  smallSpaces: [{ name: "two inverse problems", limits: { equations: catalog.slice(0, 2).map(item => item.equation).sort() },
    questions: catalog.slice(0, 2).map(item => line(item.text)) }],
  harder: [{ name: "grouped denominator", easier: line(catalog[0].text), harder: line(catalog[5].text) }],
  witnesses: [{ limit: "equations", limits: { equations: [catalog[0].equation] }, inside: line(catalog[0].text), outside: line(catalog[1].text) }],
  refusedLimits: [{ name: "non-unique equation", raw: { equations: ["0 × x = 0"] },
    problem: "equations must have one missing or given value and an exact answer" }],
  refusedRows: [
    { name: "division by zero", rows: line("x ÷ 0 = 1, x") },
    { name: "non-unique equation", rows: line("0 × x = 0, x") },
    { name: "repeated unknown", rows: line("x × x = 4, x") },
    { name: "false given value", rows: line("x + 1/2 = 3/4, x = 1/3, value") },
  ],
};
