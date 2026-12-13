import fc from "fast-check";
import { POLYNOMIAL_STORY_TEMPLATE } from "../../layout/story-place";
import { TEMPLATES } from "../../layout/templates";
import { said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";

const examples = [
  ["Multiply a number by 3 and add 4. The result is 22. What is the number?", "6", "3x+4=22, x = 6", "6"],
  ["Solve 2x+a=b for x. Write the solution as a simplified expression.", "(-a+b)/2", "2x+a=b, x = (-a+b)/2", "(-a+b)/2"],
  ["Solve 2x-a=b for x. Write the solution as a simplified expression.", "(a+b)/2", "2x-a=b, x = (a+b)/2", "(a+b)/2"],
  ["Solve 3x+b=c for x. Write the solution as a simplified expression.", "(-b+c)/3", "3x+b=c, x = (-b+c)/3", "(-b+c)/3"],
  ["Multiply a number by 5 and subtract 7. The result is 18. What is the number?", "5", "5x-7=18, x = 5", "5"],
  ["Multiply a number by 4 and add 3. The result is -9. What is the number?", "-3", "4x+3=-9, x = -3", "-3"],
  ["Solve 3x-b=c for x. Write the solution as a simplified expression.", "(b+c)/3", "3x-b=c, x = (b+c)/3", "(b+c)/3"],
  ["2 times a number plus 8 equals 4 times the same number minus 2. What is the number?", "5", "2x+8=4x-2, x = 5", "5"],
].map(([sentence, value, first, second]) => ({
  name: sentence.slice(0, 20), rows: [sentence + "□"],
  answer: { parts: [{ name: "x", kind: "simplified-expression" as const, value }] },
  steps: [said(first), said(second)], features: { sentences: sentence }, widths: { characters: value.length },
}));
const sentences = examples.map(example => example.features.sentences);
const has = (value: unknown, list: unknown) => Array.isArray(list) && list.includes(value);
const bothSides = sentences.length - 1;
const impossible = sentences[bothSides].replace("4 times", "2 times");

export const wordSentenceEquationFacts: ShapeRegistration = {
  id: "word.sentence-equation",
  working: "literal-equations",
  templates: new Map([[POLYNOMIAL_STORY_TEMPLATE, TEMPLATES.get(POLYNOMIAL_STORY_TEMPLATE)!]]),
  limits: { sentences: {
    values: fc.subarray(sentences, { minLength: 1 }), allows: has,
    widen: (a, b) => sentences.filter(sentence => has(sentence, a) || has(sentence, b)),
    bad: [undefined, [], [impossible], [sentences[0], sentences[0]]],
  } },
  read: rows => examples.find(example => rows.length === 1 && rows[0] === example.rows[0]) ?? null,
  space: examples.map(example => example.rows),
  cases: [{ name: "translate and solve both sides", limits: { sentences } }],
  smallSpaces: [{ name: "two ways to write an equation", limits: { sentences: sentences.slice(0, 2) }, questions: examples.slice(0, 2).map(example => example.rows) }],
  witnesses: [{ limit: "sentences", limits: { sentences: sentences.slice(0, 1) }, inside: examples[0].rows, outside: examples[1].rows }],
  harder: [{ name: "unknown on both sides", easier: examples[0].rows, harder: examples[bothSides].rows }],
  examples,
  refusedLimits: [{ name: "matching coefficients with unequal constants", raw: { sentences: [impossible] }, problem: "sentences must be distinct equations with one solution" }],
  refusedRows: [{ name: "missing written question", rows: ["Only a number.□"] }],
};
