import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { rangeLimit, type ShapeRegistration } from "../shape-registration";

const limits = { size: { min: 1, max: 16 } };
function entry(size: number) {
  const x = String(-size);
  const prompt = `Line (${x},1),(${x},4); x`;
  const answer: Answer = { parts: [{ name: "answer", kind: "signed-number", value: x }] };
  return {
    prompt, answer, steps: [said(`(${x}) + 0 = ${x}`), said(x)],
    features: { size }, widths: { characters: prompt.length },
  };
}
const entries = Array.from({ length: 16 }, (_, i) => entry(i + 1));
const byPrompt = new Map(entries.map((one) => [one.prompt, one]));
const rows = (n: number) => line(entry(n).prompt);
const example = entry(2);
export const verticalLineFacts: ShapeRegistration = {
  id: "line.vertical",
  working: "fractions",
  limits: { size: rangeLimit(1, 16) },
  cases: [{ name: "vertical lines", limits }],
  space: entries.map((one) => line(one.prompt)),
  read: (printed) => byPrompt.get(expressionIn(printed) ?? "") ?? null,
  smallSpaces: [{ name: "two abscissas", limits: { size: { min: 1, max: 2 } }, questions: [rows(1), rows(2)] }],
  examples: [{ name: "constant x", rows: line(example.prompt), answer: example.answer, steps: example.steps }],
  harder: [{ name: "larger magnitude", easier: rows(1), harder: rows(16) }],
  witnesses: [{ limit: "size", limits: { ...limits, size: { min: 2, max: 4 } }, inside: rows(2), outside: rows(1) }],
  refusedRows: [{ name: "nonvertical", rows: line("Line (-2,1),(3,4); x") }],
  refusedLimits: [{ name: "zero size", raw: { ...limits, size: { min: 0, max: 16 } }, problem: "size must be from 1 to 16" }],
};
