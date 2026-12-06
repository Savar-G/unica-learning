import fc from "fast-check";
import type { Answer } from "../../contract";
import { said } from "../fraction-facts";
import type { LimitRule, ShapeRegistration } from "../shape-registration";

const examples = [
  [[9], "x+9", "The red box holds x cards. The blue box holds 9 more cards than the red box. Write the number of cards in the blue box as an expression in x.", "x + 9"],
  [[-14], "x-14", "The red box holds x cards. The blue box holds 14 fewer cards than the red box. Write the number of cards in the blue box as an expression in x.", "x - 14"],
  [[16, -4], "x+12", "The red box holds x cards. The blue box holds 16 more cards than the red box. The green box holds 4 fewer cards than the blue box. Write the number of cards in the green box as an expression in x.", "x + 16 - 4"],
  [[-11, 11], "x", "The red box holds x cards. The blue box holds 11 fewer cards than the red box. The green box holds 11 more cards than the blue box. Write the number of cards in the green box as an expression in x.", "x - 11 + 11"],
  [[20], "x+20", "The red box holds x cards. The blue box holds 20 more cards than the red box. Write the number of cards in the blue box as an expression in x.", "x + 20"],
  [[-2], "x-2", "The red box holds x cards. The blue box holds 2 fewer cards than the red box. Write the number of cards in the blue box as an expression in x.", "x - 2"],
  [[3, -19], "x-16", "The red box holds x cards. The blue box holds 3 more cards than the red box. The green box holds 19 fewer cards than the blue box. Write the number of cards in the green box as an expression in x.", "x + 3 - 19"],
  [[-10, 15], "x+5", "The red box holds x cards. The blue box holds 10 fewer cards than the red box. The green box holds 15 more cards than the blue box. Write the number of cards in the green box as an expression in x.", "x - 10 + 15"],
] as const;
const printed = examples.map(([, , prose]) => [prose + "□"]);
const entries = examples.map(([changes, value, , calculation]) => {
  const answer: Answer = { parts: [{ name: "answer", kind: "simplified-expression", value }] };
  return { answer, steps: [`${calculation} = ${value}`, value].map(said), features: { changes: [...changes] }, widths: { characters: value.length } };
});
const every = examples.map(([changes]) => [...changes]);
const key = (change: unknown): string => JSON.stringify(change);
const contains = (limit: unknown, question: unknown): boolean => Array.isArray(limit) && limit.some(option => key(option) === key(question));
const rule: LimitRule = {
  values: fc.subarray(every, { minLength: 1 }),
  allows: (feature, limit) => contains(limit, feature),
  widen: (a, b) => every.filter(question => contains(a, question) || contains(b, question)),
  bad: [undefined, null, [], [[1]], [[21]], [[3, 4]], [[9], [9]], [[3, null]]],
};
export const wordExpressionFacts: ShapeRegistration = {
  id: "word.expression",
  working: "collect-terms",
  limits: { changes: rule },
  read(rows) {
    const index = rows.length === 1 ? printed.findIndex(([line]) => line === rows[0]) : -1;
    return entries[index] ?? null;
  },
  space: printed,
  cases: [{ name: "direct and chained comparisons", limits: { changes: every } }],
  smallSpaces: [{ name: "two directions", limits: { changes: every.slice(0, 2) }, questions: printed.slice(0, 2) }],
  witnesses: [{ limit: "changes", limits: { changes: [every[0]] }, inside: printed[0], outside: printed[1] }],
  harder: [{ name: "follow a second comparison", easier: printed[0], harder: printed[2] }],
  examples: entries.map((entry, index) => ({ name: `comparison ${index+1}`, rows: printed[index], answer: entry.answer, steps: entry.steps })),
  refusedLimits: [{ name: "duplicate comparison", raw: { changes: [[8], [8]] }, problem: "use distinct changes of magnitude 2 to 20, with opposite signs in a chain" }],
  refusedRows: [
    { name: "missing answer slot", rows: [printed[0][0].slice(0, -1)] },
    { name: "asks for the wrong box", rows: [printed[2][0].replace("in the green box", "in the blue box")] },
  ],
};
