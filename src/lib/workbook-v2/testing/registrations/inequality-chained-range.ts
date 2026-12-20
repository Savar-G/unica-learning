import type { Answer } from "../../contract";
import { NUMBER_LINE_PRACTICE } from "../../layout/practice-ink";
import { TEMPLATES } from "../../layout/templates";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max = min) => ({ start: { min, max } });
const facts = Array.from({ length: 10 }, (_, i) => {
  const start = i - 4, lower = 2 * start + 1, upper = lower + 8;
  const text = `${lower}<2x+1<=${upper}, x`;
  const value = `${start}<x<=${start + 4}`;
  const answer: Answer = { parts: [{ kind: "linear-inequality", name: "answer", value }] };
  return { text, answer, features: { start }, widths: { characters: text.length },
    steps: [said(`Subtract 1 throughout to get ${lower - 1}<2x<=${upper - 1}.`), said(value)] };
});
const example = facts[5];
const template = TEMPLATES.get(NUMBER_LINE_PRACTICE + "-compact-answer")!;
export const chainedRangeFacts: ShapeRegistration = {
  id: "inequality.chained-range", working: "chained-range",
  templates: new Map([[template.id, template]]),
  limits: { start: rangeLimit(-4, 5) },
  space: facts.map(fact => line(fact.text)),
  read: rows => facts.find(fact => fact.text === expressionIn(rows)) ?? null,
  cases: [{ name: "both endpoints visible on a blank number line", limits: range(-4, 5) }],
  smallSpaces: [{ name: "adjacent bounds", limits: range(1, 2), questions: [line(example.text), line(facts[6].text)] }],
  witnesses: [{ limit: "start", limits: range(1, 3), inside: line(example.text), outside: line(facts[3].text) }],
  harder: [{ name: "negative bound", easier: line(example.text), harder: line(facts[0].text) }],
  examples: [{ name: "different endpoint inclusions", rows: line(example.text), answer: example.answer, steps: example.steps }],
  refusedRows: [{ name: "upper endpoint altered", rows: line("3<2x+1<=13, x") }],
  refusedLimits: [{ name: "outside the tick window pool", raw: range(6), problem: "start must be from -4 to 5" }],
};
