import { expressionIn, fractionAnswer, line, said, simplest } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max: number) => ({ min, max });
const limits = { shift: range(1, 9), input: range(1, 9) };
const print = (c: number, x: number) => `lim(x→${x}) (x^2 + ${c})⁄(x + ${c})`;
const rows = (c: number, x: number) => line(print(c, x));
const known = new Map<string, { shift: number; input: number; den: number; value: string }>();
for (let c = 1; c <= 9; c++) for (let x = 1; x <= 9; x++) {
  // Subtract the denominator from the numerator once, then add one to the residual quotient.
  const den = x + c;
  const rem = BigInt(x) * BigInt(x - 1);
  known.set(print(c, x), { shift: c, input: x, den, value: simplest([BigInt(den) + rem, BigInt(den)]) });
}
const key = (value: string) => fractionAnswer("fraction", value);

export const quotientLimitRegistration: ShapeRegistration = {
  id: "limit.quotient-substitution",
  working: "fractions",
  limits: { shift: rangeLimit(1, 9), input: rangeLimit(1, 9) },
  read(printed) {
    const fixture = known.get(expressionIn(printed) ?? "");
    if (!fixture) return null;
    const { shift, input, den, value } = fixture;
    return {
      answer: key(value), widths: { characters: value.length }, features: { shift, input },
      steps: [`${input} + ${shift} = ${den}`, `(${input} × ${input} + ${shift}) ÷ ${den} = ${value}`, value].map(said),
    };
  },
  space: [...known.keys()].map(line),
  cases: [{ name: "finite quotient limits", limits }],
  smallSpaces: [{
    name: "one quotient at two points",
    limits: { shift: range(4, 4), input: range(2, 3) },
    questions: [rows(4, 2), rows(4, 3)],
  }],
  witnesses: [
    { limit: "shift", limits: { ...limits, shift: range(3, 3) }, inside: rows(3, 2), outside: rows(4, 2) },
    { limit: "input", limits: { ...limits, input: range(2, 2) }, inside: rows(3, 2), outside: rows(3, 3) },
  ],
  harder: [{ name: "a greater input", easier: rows(3, 2), harder: rows(3, 4) }],
  examples: [{
    name: "substitute with an exact mixed-number result", rows: rows(3, 4),
    answer: key("2 5/7"), steps: ["4 + 3 = 7", "(4 × 4 + 3) ÷ 7 = 2 5/7", "2 5/7"].map(said),
  }],
  refusedLimits: [{ name: "zero shift outside the practice range", raw: { ...limits, shift: range(0, 3) }, problem: "shift must be from 1 to 9" }],
  refusedRows: [
    { name: "zero denominator at the target", rows: line("lim(x→4) (x^2 + 4)⁄(x − 4)") },
    { name: "unequal shifts outside this family", rows: line("lim(x→3) (x^2 + 4)⁄(x + 2)") },
    { name: "nonquotient limit", rows: line("lim(x→3) x^2 + 4") },
  ],
};
