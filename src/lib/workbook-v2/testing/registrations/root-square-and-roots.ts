import type { Answer } from "../../contract";
import { FULL_WIDTH_MATH } from "../../contract";
import { TEMPLATES } from "../../layout/templates";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";
const range = (min: number, max = min) => ({ base: { min, max } });
const facts = Array.from({ length: 19 }, (_, i) => {
  const base = i + 2, square = base * base;
  const text = `Square ${base} and give both roots`;
  const value = `${square}, ±${base}`;
  const answer: Answer = { parts: [{ name: "answer", kind: "square-and-roots", value }] };
  return { text, answer, features: { base }, widths: { answer: value.length },
    steps: [said(`${base} × ${base} = ${square}`), said(`(-${base}) × (-${base}) = ${square}`), said(`${square}, -${base}, ${base}`)] };
});

export const squareAndRootsFacts: ShapeRegistration = {
  id: "root.square-and-roots", working: "square-and-roots",
  templates: new Map([[FULL_WIDTH_MATH, TEMPLATES.get(FULL_WIDTH_MATH)!]]),
  limits: { base: rangeLimit(2, 20) },
  space: facts.map(fact => line(fact.text)),
  read: rows => facts.find(fact => fact.text === expressionIn(rows)) ?? null,
  cases: [{ name: "square and reverse", limits: range(2, 20) }],
  smallSpaces: [{ name: "first two bases", limits: range(2, 3), questions: [line(facts[0].text), line(facts[1].text)] }],
  witnesses: [{ limit: "base", limits: range(2, 12), inside: line(facts[0].text), outside: line(facts[18].text) }],
  examples: [{ name: "two roots", rows: line(facts[0].text), answer: facts[0].answer, steps: facts[0].steps }],
  harder: [{ name: "larger squares", easier: line(facts[0].text), harder: line(facts[18].text) }],
  refusedRows: [{ name: "one root requested", rows: line("Square 7 and give one root") }],
  refusedLimits: [{ name: "base outside the pool", raw: range(21), problem: "base must be from 2 to 20" }],
};
