import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const modes = ["parallel", "fractional"] as const;
type Mode = (typeof modes)[number];
const limits = { mode: "any", size: { min: 1, max: 8 } };
function entry(mode: Mode, n: number) {
  const numerator = (n % 2 ? 1 : -1) * (n + n - 1);
  const offset = 2 - n % 4;
  const first = numerator + offset;
  const second = 3 * numerator + offset;
  const output = mode === "parallel" ? (n === 1 ? "-x" : `-${n}x`) + `+${n + 2}`
    : `${numerator}/2x` + (offset ? offset > 0 ? `+${offset}` : String(offset) : "");
  const prompt = mode === "parallel" ? `Parallel to y=${n === 1 ? "-x" : `-${n}x`}+1 at (1,2); y`
    : `Line (2,${first}),(6,${second}); y`;
  const work = mode === "parallel" ? [`${1 - n} - 1 = ${-n}`, `2 - (${-n}) × 1 = ${n + 2}`]
    : [`((${second}) - (${first})) ÷ 4 = ${numerator}/2`, `(${first}) - (${numerator}/2) × 2 = ${offset}`];
  const answer: Answer = { parts: [{ name: "answer", kind: "simplified-expression", value: output }] };
  return { prompt, answer, steps: [...work, output].map(said), features: { mode, size: n }, widths: { characters: prompt.length } };
}
const entries = modes.flatMap((mode) => Array.from({ length: 8 }, (_, i) => entry(mode, i + 1)));
const byPrompt = new Map(entries.map((one) => [one.prompt, one]));
const rows = (mode: Mode, n: number) => line(entry(mode, n).prompt);
const example = entry("fractional", 2);

export const lineModelFacts: ShapeRegistration = {
  id: "line.model",
  working: "line-equation",
  limits: { mode: choiceLimit(modes, "any"), size: rangeLimit(1, 8) },
  cases: [{ name: "parallel and fractional slopes", limits }],
  space: entries.map((one) => line(one.prompt)),
  read: (printed) => byPrompt.get(expressionIn(printed) ?? "") ?? null,
  smallSpaces: [{
    name: "two slopes",
    limits: { mode: "fractional", size: { min: 1, max: 2 } },
    questions: [rows("fractional", 1), rows("fractional", 2)],
  }],
  examples: [{ name: "fractional slope", rows: line(example.prompt), answer: example.answer, steps: example.steps }],
  harder: [{ name: "larger slope", easier: rows("parallel", 1), harder: rows("parallel", 8) }],
  witnesses: [
    { limit: "mode", limits: { ...limits, mode: "parallel" }, inside: rows("parallel", 2), outside: rows("fractional", 2) },
    { limit: "size", limits: { ...limits, size: { min: 2, max: 4 } }, inside: rows("fractional", 2), outside: rows("fractional", 1) },
  ],
  refusedRows: [{ name: "coincident points", rows: line("Line (2,1),(2,1); y") }],
  refusedLimits: [{ name: "zero size", raw: { ...limits, size: { min: 0, max: 8 } }, problem: "size must be from 1 to 8" }],
};
