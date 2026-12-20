import { ORDERED_ROOTS_SHAPE, type Answer } from "../../contract";
import { TEMPLATES, WRITTEN_FIELDS_TEMPLATE } from "../../layout/templates";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const labels = ["First□", "Second□", "Third□", "Fourth□"];
const facts = [
  ["√(3) , 1.8 , √(2) , 1.5", "sqrt(2)", "1.5", "sqrt(3)", "1.8", "2 < 2.25 < 3 < 3.24"],
  ["√(12) , 3.6 , √(8) , 3", "2sqrt(2)", "3", "2sqrt(3)", "3.6", "8 < 9 < 12 < 12.96"],
  ["√(27) , 5.4 , √(18) , 4.5", "3sqrt(2)", "4.5", "3sqrt(3)", "5.4", "18 < 20.25 < 27 < 29.16"],
  ["√(48) , 7.2 , √(32) , 6", "4sqrt(2)", "6", "4sqrt(3)", "7.2", "32 < 36 < 48 < 51.84"],
  ["√(75) , 9 , √(50) , 7.5", "5sqrt(2)", "7.5", "5sqrt(3)", "9", "50 < 56.25 < 75 < 81"],
  ["√(108) , 10.8 , √(72) , 9", "6sqrt(2)", "9", "6sqrt(3)", "10.8", "72 < 81 < 108 < 116.64"],
  ["√(147) , 12.6 , √(98) , 10.5", "7sqrt(2)", "10.5", "7sqrt(3)", "12.6", "98 < 110.25 < 147 < 158.76"],
].map(([prompt, first, second, third, fourth, comparison], i) => {
  const parts: Answer["parts"] = [first, second, third, fourth].map((value, j) => ({
    name: `blank-${j + 1}`, kind: j % 2 === 0 ? "root-value" : "decimal", value,
  }));
  return {
    rows: [prompt, ...labels],
    features: { scale: i + 1 }, widths: { scale: i + 1 }, answer: { parts },
    steps: [{ text: comparison, marks: [] }, { text: [first, second, third, fourth].join(", "), marks: [] }],
  };
});
const range = (min: number, max = min) => ({ scale: { min, max } });
export const orderRootsFacts: ShapeRegistration = {
  id: ORDERED_ROOTS_SHAPE,
  working: "order-roots",
  templates: new Map([[WRITTEN_FIELDS_TEMPLATE, TEMPLATES.get(WRITTEN_FIELDS_TEMPLATE)!]]),
  limits: { scale: rangeLimit(1, 7) },
  space: facts.map(fact => fact.rows),
  read: rows => facts.find(fact => fact.rows.length === rows.length && fact.rows.every((row, i) => row === rows[i])) ?? null,
  cases: [{ name: "exact roots and decimals", limits: range(1, 7) }],
  smallSpaces: [{ name: "first two scales", limits: range(1, 2), questions: [facts[0].rows, facts[1].rows] }],
  witnesses: [{ limit: "scale", limits: range(1, 2), inside: facts[0].rows, outside: facts[2].rows }],
  examples: [{ name: "compare four squares", rows: facts[0].rows, answer: facts[0].answer, steps: facts[0].steps }],
  harder: [{ name: "order larger numbers", easier: facts[0].rows, harder: facts[3].rows }],
  refusedRows: [{ name: "output box missing", rows: facts[0].rows.slice(0, -1) }],
  refusedLimits: [{ name: "scale outside the pool", raw: range(8), problem: "scale must be from 1 to 7" }],
};
