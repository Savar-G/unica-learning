import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

function fact(factor: number, offset: number, right: number, x: number) {
  const text = `${factor}(x - ${offset}) = ${right}, x`;
  const answer: Answer = { parts: [{ name: "x", kind: "signed-number", value: String(x) }] };
  const steps = [`${right} ÷ ${factor} = ${x - offset}`, `${x - offset} + ${offset} = ${x}`, String(x)].map(said);
  return { text, answer, steps, features: { factor, offset }, widths: { characters: text.length } };
}

// Solve each candidate by substitution into the two sides.
const space = new Map<string, ReturnType<typeof fact>>();
for (let right = 2; right <= 14; right++) {
  for (let factor = 2; factor <= right; factor++) {
    for (let offset = 1; offset < 14; offset++) {
      for (let x = offset + 1; x <= 14; x++) {
        if (factor * (x - offset) !== right) continue;
        const printed = fact(factor, offset, right, x);
        space.set(printed.text, printed);
      }
    }
  }
}
const example = fact(4, 3, 8, 5);
const low = fact(2, 1, 2, 2);
const high = fact(6, 5, 12, 7);
const factors = { min: 2, max: 14 };
const offsets = { min: 1, max: 13 };

export const bracketEquationFacts: ShapeRegistration = {
  id: "eq.brackets",
  working: "signed-expressions",
  limits: { factor: rangeLimit(2, 14), offset: rangeLimit(1, 13) },
  space: [...space.keys()].map(line),
  read: rows => space.get(expressionIn(rows) ?? "") ?? null,
  cases: [
    { name: "positive bracket shifts", limits: { factor: factors, offset: offsets } },
    { name: "larger shifts", limits: { factor: { min: 3, max: 12 }, offset: { min: 7, max: 13 } } },
  ],
  smallSpaces: [{
    name: "two possible right sides",
    limits: { factor: { min: 6, max: 6 }, offset: { min: 5, max: 5 } },
    questions: [line(fact(6, 5, 6, 6).text), line(high.text)],
  }],
  examples: [{ name: "divide first and undo the shift", rows: line(example.text), answer: example.answer, steps: example.steps }],
  harder: [{ name: "larger factor and shift", easier: line(low.text), harder: line(high.text) }],
  witnesses: [
    { limit: "factor", limits: { factor: { min: 3, max: 5 }, offset: offsets }, inside: line(example.text), outside: line(high.text) },
    { limit: "offset", limits: { factor: factors, offset: { min: 2, max: 4 } }, inside: line(example.text), outside: line(low.text) },
  ],
  refusedRows: [
    { name: "nonintegral solution", rows: line("4(x - 3) = 7, x") },
    { name: "right side above bounds", rows: line("4(x - 3) = 16, x") },
    { name: "solution above bounds", rows: line("2(x - 12) = 6, x") },
  ],
  refusedLimits: [{ name: "unshifted bracket", raw: { factor: factors, offset: { min: 0, max: 7 } }, problem: "offset must be from 1 to 13" }],
};
