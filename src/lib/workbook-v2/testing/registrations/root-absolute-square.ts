import { readRoot, rootRows } from "../absolute-square-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const sizes = Array.from({ length: 29 }, (_, i) => i + 2);
const integers = sizes.map(n => rootRows(`− ${n}`));
const fractions = sizes.filter(n => n <= 9)
  .flatMap(n => Array.from({ length: n - 1 }, (_, i) => rootRows(`− ${i + 1}⁄${n}`)));
const differences = sizes.filter(n => n <= 20)
  .flatMap(n => Array.from({ length: n - 1 }, (_, i) => rootRows(`${i + 1} − ${n}`)));
const limits = { form: "any", size: { min: 2, max: 30 } };
const read = (rows: readonly string[]) => readRoot(rows, false);
function example(name: string, base: string) {
  const rows = rootRows(base);
  const { answer, steps } = read(rows)!;
  return { name, rows, answer, steps };
}

export const absoluteSquareRootFacts: ShapeRegistration = {
  id: "root.absolute-square",
  working: "fractions",
  limits: { form: choiceLimit(["integer", "fraction", "difference"], "any"), size: rangeLimit(2, 30) },
  read,
  space: [...integers, ...fractions, ...differences],
  cases: [
    { name: "all three negative bases", limits },
    { name: "square of a negative fraction", limits: { ...limits, form: "fraction", size: { min: 2, max: 9 } } },
  ],
  smallSpaces: [{
    name: "the bases of size two",
    limits: { ...limits, size: { min: 2, max: 2 } },
    questions: [rootRows("− 2"), rootRows("− 1⁄2"), rootRows("1 − 2")],
  }],
  witnesses: [
    { limit: "form", limits: { ...limits, form: "difference" }, inside: rootRows("2 − 9"), outside: rootRows("− 9") },
    { limit: "size", limits: { ...limits, size: { min: 2, max: 12 } }, inside: rootRows("− 7"), outside: rootRows("− 26") },
  ],
  harder: [{ name: "evaluate the difference first", easier: rootRows("− 4"), harder: rootRows("7 − 11") }],
  examples: [
    example("whole number beyond the basic pool", "− 26"),
    example("reduce the positive fraction", "− 4⁄8"),
    example("take the opposite of a negative difference", "7 − 11"),
  ],
  refusedLimits: [{ name: "outside the integer range", raw: { ...limits, size: { min: 2, max: 31 } }, problem: "size must be from 2 to 30" }],
  refusedRows: [
    { name: "positive difference", rows: rootRows("9 − 4") },
    { name: "wrong-answer correction", rows: rootRows("− 8", 8) },
  ],
};
