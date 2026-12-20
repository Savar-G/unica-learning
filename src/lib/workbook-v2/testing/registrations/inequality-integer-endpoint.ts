import { line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, wholeAnswer, type Rows, type ShapeRegistration } from "../shape-registration";

const modes = ["greatest", "least"] as const;
const range = (min: number, max = min) => ({ min, max });
const rightSide = range(1, 17);
const rows = (mode: typeof modes[number], coefficient: number, bound: number): Rows =>
  line(mode === "greatest" ? `Greatest whole number with ${coefficient}x<${bound}` : `Least whole number with ${coefficient}x>${bound}`);

const values = modes.flatMap(mode => [2, 4].flatMap(coefficient =>
  Array.from({ length: 9 }, (_, i) => {
    const bound = 2 * i + 1;
    const options = Array.from({ length: 10 }, (_, n) => n).filter(n => mode === "greatest" ? coefficient * n < bound : coefficient * n > bound);
    const value = mode === "greatest" ? Math.max(...options) : Math.min(...options);
    const boundary = bound / coefficient;
    const gap = Math.abs(boundary - value);
    const source = rows(mode, coefficient, bound);
    return { rows: source, answer: wholeAnswer(String(value)), features: { mode, rightSide: bound }, widths: { prompt: source[0].length },
      steps: [said(`${bound} ÷ ${coefficient} = ${boundary}`), said(`${boundary} ${mode === "greatest" ? "-" : "+"} ${gap} = ${value}`), said(String(value))] };
  }),
));
const example = values.find(entry => entry.rows[0] === rows("least", 4, 13)[0])!;
export const integerEndpointFacts: ShapeRegistration = {
  id: "inequality.integer-endpoint",
  working: "fractions",
  limits: { mode: choiceLimit(modes, "any"), rightSide: rangeLimit(1, 17) },
  space: values.map(entry => entry.rows),
  read: printed => printed.length === 1 ? values.find(entry => entry.rows[0] === printed[0]) ?? null : null,
  cases: [{ name: "strict lower and upper bounds", limits: { mode: "any", rightSide } }],
  smallSpaces: [{ name: "one right side with two coefficients", limits: { mode: "least", rightSide: range(13) },
    questions: [rows("least", 2, 13), example.rows] }],
  witnesses: [
    { limit: "mode", limits: { mode: "least", rightSide }, inside: example.rows, outside: rows("greatest", 4, 13) },
    { limit: "rightSide", limits: { mode: "least", rightSide: range(13) }, inside: example.rows, outside: rows("least", 4, 1) },
  ],
  harder: [{ name: "upper comparison farther from zero", easier: rows("greatest", 2, 1), harder: rows("greatest", 4, 13) }],
  examples: [{ name: "select the whole number above the boundary", rows: example.rows, answer: example.answer, steps: example.steps }],
  refusedRows: [{ name: "a greatest number has the wrong comparison", rows: line("Greatest whole number with 2x>13") }],
  refusedLimits: [{ name: "the pool uses odd right sides", raw: { mode: "any", rightSide: range(8) }, problem: "no question meets these limits" }],
};
