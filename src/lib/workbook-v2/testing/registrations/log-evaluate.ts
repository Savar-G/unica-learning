import { expressionIn, fractionAnswer, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const range = (min: number, max: number) => ({ min, max });
const limits = { base: range(2, 18), mode: "either" };
const rows = (base: number, argument: string) => line(`log base ${base} of ${argument}`);
const cases = Array.from({ length: 17 }, (_, i) => {
  const base = i + 2;
  return [
    { base, mode: "reciprocal-square", argument: `(1/${base * base})`, exponent: "-2" },
    { base, mode: "square-root", argument: `sqrt(${base})`, exponent: "1/2" },
  ];
}).flat();
const known = new Map(cases.map(f => [expressionIn(rows(f.base, f.argument)), f]));
const key = (value: string) => fractionAnswer("fraction", value);

export const logarithmPowersRegistration: ShapeRegistration = {
  id: "log.evaluate",
  working: "log-power",
  limits: { base: rangeLimit(2, 18), mode: choiceLimit(["reciprocal-square", "square-root"], "either") },
  read(printed) {
    const expression = expressionIn(printed) ?? "";
    const fixture = known.get(expression);
    if (!fixture) return null;
    const { base, mode, argument, exponent } = fixture;
    return {
      answer: key(exponent), widths: { characters: expression.length }, features: { base, mode },
      steps: [`${argument} = ${base}^(${exponent})`, exponent].map(said),
    };
  },
  space: cases.map(f => rows(f.base, f.argument)),
  cases: [{ name: "negative and fractional logarithm values", limits }],
  smallSpaces: [{
    name: "one base with a reciprocal and a root",
    limits: { ...limits, base: range(7, 7) },
    questions: [rows(7, "(1/49)"), rows(7, "sqrt(7)")],
  }],
  witnesses: [
    { limit: "base", limits: { ...limits, base: range(3, 4) }, inside: rows(4, "(1/16)"), outside: rows(5, "(1/25)") },
    { limit: "mode", limits: { ...limits, mode: "square-root" }, inside: rows(4, "sqrt(4)"), outside: rows(4, "(1/16)") },
  ],
  harder: [{ name: "recognize a fractional exponent", easier: rows(4, "(1/16)"), harder: rows(4, "sqrt(4)") }],
  examples: [
    { name: "reciprocal of a two-digit base squared", rows: rows(12, "(1/144)"), answer: key("-2"), steps: ["(1/144) = 12^(-2)", "-2"].map(said) },
    { name: "square root of a prime base", rows: rows(13, "sqrt(13)"), answer: key("1/2"), steps: ["sqrt(13) = 13^(1/2)", "1/2"].map(said) },
  ],
  refusedLimits: [{ name: "undefined base", raw: { ...limits, base: range(1, 4) }, problem: "base must be from 2 to 18" }],
  refusedRows: [
    { name: "wrong reciprocal power", rows: rows(8, "(1/16)") },
    { name: "square root of the wrong base", rows: rows(8, "sqrt(4)") },
    { name: "unsupported logarithm base", rows: rows(19, "sqrt(19)") },
  ],
};
