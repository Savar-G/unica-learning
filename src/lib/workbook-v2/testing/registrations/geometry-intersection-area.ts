import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

function area(r: number) {
  const height = r ** 2;
  const value = String(r ** 3);
  const text = `Triangle area: y=x^2,y=${height},(0,0)`;
  const answer: Answer = { parts: [{ name: "answer", kind: "quantity", value, unit: "square units" }] };
  const steps = [`${r} × ${r} = ${height}`, `${r} - (-${r}) = ${2 * r}`, `${2 * r} × ${height} ÷ 2 = ${value}`, `${value} square units`].map(said);
  return { text, answer, steps, widths: { characters: text.length }, features: { height } };
}
const areas = [1, 2, 3].map(area);
const areaRows = (r: number) => line(area(r).text);
const ends = Array.from({ length: 11 }, (_, i) => i + 1);
const validRanges = ends.flatMap(min => ends
  .filter(max => areas.some(({ features: { height } }) => min <= height && height <= max))
  .map(max => ({ name: `${min} to ${max}`, limits: { height: { min, max } } })));

export const intersectionAreaFacts: ShapeRegistration = {
  id: "geometry.intersection-area",
  working: "fractions",
  limits: { height: rangeLimit(1, 11) },
  space: areas.map(fact => line(fact.text)),
  read: rows => areas.find(fact => fact.text === expressionIn(rows)) ?? null,
  cases: validRanges,
  smallSpaces: [{ name: "higher crossings", limits: { height: { min: 2, max: 11 } }, questions: [areaRows(2), areaRows(3)] }],
  examples: [{ name: "triangle from two crossings and the origin", ...area(3), rows: areaRows(3) }],
  witnesses: [{ limit: "height", limits: { height: { min: 3, max: 5 } }, inside: areaRows(2), outside: areaRows(3) }],
  harder: [{ name: "higher triangle base", easier: areaRows(1), harder: areaRows(3) }],
  refusedRows: [{ name: "height with irrational crossings", rows: line("Triangle area: y=x^2,y=5,(0,0)") }],
  refusedLimits: [{ name: "no square height", raw: { height: { min: 5, max: 8 } }, problem: "no question meets these limits" }],
};
