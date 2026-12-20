import { TEMPLATES, WRITTEN_FIELDS_TEMPLATE } from "../../layout/templates";
import type { Answer } from "../../contract";
import { said } from "../fraction-facts";
import { rangeLimit, type Rows, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max = min) => ({ min, max });
const limits = { endpoint: range(2, 12), offset: range(-1, 1) };
const relations = { "at least": ">=", "at most": "<=", "greater than": ">", "less than": "<" } as const;

const rows = (word: string, endpoint: number, tested: number): Rows =>
  [`x is ${word} ${endpoint}. Test ${tested}.`, "Inequality□", "Does the value work?□"];
const space = Object.entries(relations).flatMap(([word, relation]) =>
  Array.from({ length: 11 }, (_, i) => i + 2).flatMap(endpoint => [-1, 0, 1].map(offset => {
    const tested = endpoint + offset;
    const allowed = (relation.startsWith(">") && tested > endpoint) ||
      (relation.startsWith("<") && tested < endpoint) || (relation.endsWith("=") && tested === endpoint);
    const range = `x${relation}${endpoint}`, yesNo = allowed ? "yes" : "no";
    const printed = rows(word, endpoint, tested);
    const answer: Answer = { parts: [
      { kind: "exact-range", name: "blank-1", value: range }, { kind: "yes-no", name: "blank-2", value: yesNo },
    ] };
    return { printed, answer, features: { endpoint, offset }, widths: { width: 100 * range.length + printed[0].length }, steps: [
      said(`The inequality is ${range}. Test ${tested}. The condition is ${allowed}.`), said(`${range}, ${yesNo}`),
    ] };
  })),
);
const candidate = (word: string, endpoint: number, tested: number) => {
  const expected = rows(word, endpoint, tested);
  return space.find(entry => entry.printed[0] === expected[0])!;
};
const example = candidate("at least", 10, 10);

export const inequalityConditionFacts: ShapeRegistration = {
  id: "inequality.test-condition", working: "line-worksheet",
  templates: new Map([[WRITTEN_FIELDS_TEMPLATE, TEMPLATES.get(WRITTEN_FIELDS_TEMPLATE)!]]),
  limits: { endpoint: rangeLimit(2, 12), offset: rangeLimit(-1, 1) },
  space: space.map(entry => entry.printed),
  read: input => space.find(entry => entry.printed.length === input.length && entry.printed.every((row, i) => row === input[i])) ?? null,
  cases: [{ name: "inclusive and strict conditions", limits }],
  smallSpaces: [{ name: "both inclusive comparisons at equality", limits: { endpoint: range(10), offset: range(0) },
    questions: ["at least", "at most", "greater than", "less than"].map(word => rows(word, 10, 10)) }],
  witnesses: [
    { limit: "endpoint", limits: { ...limits, endpoint: range(10) }, inside: example.printed, outside: rows("at least", 3, 3) },
    { limit: "offset", limits: { ...limits, offset: range(0) }, inside: example.printed, outside: rows("at least", 10, 9) },
  ],
  harder: [{ name: "higher endpoint at the boundary", easier: rows("at least", 2, 1), harder: example.printed }],
  examples: [{ name: "at least includes its endpoint", rows: example.printed, answer: example.answer, steps: example.steps }],
  refusedRows: [{ name: "omitted tested value", rows: ["x is at least 10.", "Inequality□", "Does the value work?□"] }],
  refusedLimits: [{ name: "outside tested neighbourhood", raw: { ...limits, offset: range(2) }, problem: "offset must be from -1 to 1" }],
};
