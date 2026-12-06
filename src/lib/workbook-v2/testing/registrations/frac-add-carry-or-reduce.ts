import { fractionAnswer, said } from "../fraction-facts";
import type { ShapeRegistration } from "../shape-registration";
import { additionSpace, fracAddRegistration, readCarryOrReduce, sumLine as line, wideAdditionLimits as WIDE } from "./frac-add";

const range = (min: number, max: number) => ({ min, max });
const tiny = { ...WIDE, left: "fraction", right: "fraction", bottom: range(2, 2) };
const demo = "2 3/4 + 1 2/3";

export const fracAddCarryOrReduceRegistration: ShapeRegistration = {
  id: "frac.add-carry-or-reduce", working: "fractions", limits: fracAddRegistration.limits, read: readCarryOrReduce,
  space: {
    count: limits => additionSpace(limits, true).count,
    easiest: limits => additionSpace(limits, true).easiest,
    hardest: limits => additionSpace(limits, true).hardest,
    widest: limits => additionSpace(limits, true).widest,
  },
  cases: [
    { name: "sums requiring a carry or reduction", limits: { ...WIDE, left: "fraction", right: "fraction", relation: "unlike" } },
    { name: "mixed sums requiring a carry or reduction", limits: { ...WIDE, left: "mixed", right: "mixed", bottom: range(2, 12) } },
  ],
  smallSpaces: [
    {
      name: "two allowed quarters sums", limits: { ...tiny, bottom: range(4, 4) },
      questions: [line("1/4 + 1/4"), line("3/4 + 3/4")],
    },
    {
      name: "carry with the coprime pair", limits: { ...tiny, bottom: range(2, 3), pairs: [[2, 3]] },
      questions: [line("1/2 + 2/3"), line("2/3 + 1/2")],
    },
  ],
  witnesses: [
    { limit: "bottom", limits: { ...WIDE, bottom: range(2, 3) }, inside: line("1/2 + 2/3"), outside: line("1/2 + 3/4") },
    { limit: "whole", limits: { ...WIDE, whole: range(1, 2) }, inside: line("2 1/2 + 2/3"), outside: line("3 1/2 + 2/3") },
    { limit: "common", limits: { ...WIDE, common: range(2, 10) }, inside: line("1/2 + 2/3"), outside: line("2/3 + 3/4") },
    { limit: "left", limits: { ...WIDE, left: "fraction" }, inside: line("1/2 + 2/3"), outside: line("1 1/2 + 2/3") },
    { limit: "right", limits: { ...WIDE, right: "mixed" }, inside: line("1/2 + 1 2/3"), outside: line("1/2 + 2/3") },
    { limit: "relation", limits: { ...WIDE, relation: "double" }, inside: line("1/2 + 3/4"), outside: line("1/2 + 5/6") },
    { limit: "pairs", limits: { ...WIDE, pairs: [[2, 3]] }, inside: line("1/2 + 2/3"), outside: line("1/2 + 3/4") },
    { limit: "regroup", limits: { ...WIDE, regroup: "above" }, inside: line("1/2 + 2/3"), outside: line("1/6 + 1/6") },
    { limit: "reduction", limits: { ...WIDE, reduction: "required" }, inside: line("1/6 + 1/6"), outside: line("1/2 + 2/3") },
  ],
  harder: [{ name: "carrying with mixed terms", easier: line("1/6 + 1/6"), harder: line(demo) }],
  examples: [
    ...fracAddRegistration.examples,
    {
      name: "reduce with no carry", rows: line("1/6 + 1/6"), answer: fractionAnswer("fraction", "1/3"),
      steps: ["1/6 + 1/6 = 2/6", "2/6 = 1/3", "1/3"].map(said),
    },
  ],
  refusedLimits: [{ name: "excludes halves that only make exactly one", raw: tiny, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "irreducible below one", rows: line("1/2 + 1/3") },
    { name: "exactly one", rows: line("1/4 + 3/4") },
  ],
};
