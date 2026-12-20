import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";

const modes = ["space", "slant"] as const;
const limits = { mode: "any", scale: { min: 1, max: 6 } };
function fact(mode: typeof modes[number], scale: number) {
  const a = 3 * scale, b = 4 * scale, c = 5 * scale;
  const text = mode === "space" ? "Cuboid " + [a,b,c].join(" by ") + "; diagonal" : "Right sq. pyr., s=" + 2 * b + " h=" + c + ": slant ht";
  const squares = mode === "space" ? [a,b,c] : [b,c];
  const coefficient = mode === "space" ? c : scale === 1 ? "" : scale;
  const value = coefficient + (mode === "space" ? "sqrt(2)" : "sqrt(41)");
  const prefix = mode === "space" ? [] : [2 * b + " ÷ 2 = " + b];
  return {
    text, features: { mode, scale }, widths: { characters: text.length },
    steps: [...prefix, squares.map(n => n + " × " + n).join(" + ") + " = " + (mode === "space" ? 50 : 41) * scale ** 2, value].map(said),
    answer: { parts: [{ name: "answer", kind: "simplest-radical" as const, value }] },
  };
}
const rows = (mode: typeof modes[number], scale: number) => line(fact(mode, scale).text);
const entries = modes.flatMap(mode => Array.from({ length: 6 }, (_, i) => fact(mode, i + 1)));
const example = fact("slant", 2);

export const solidRadicalDistanceFacts: ShapeRegistration = {
  id: "geometry.solid-radical-distance",
  working: "radical-arithmetic",
  limits: { mode: choiceLimit(modes, "any"), scale: rangeLimit(1, 6) },
  space: entries.map(entry => line(entry.text)),
  read: printed => entries.find(entry => entry.text === expressionIn(printed)) ?? null,
  cases: [{ name: "both solids", limits }],
  smallSpaces: [{ name: "two cuboids", limits: { mode: "space", scale: { min: 1, max: 2 } }, questions: [rows("space", 1), rows("space", 2)] }],
  witnesses: [
    { limit: "mode", limits: { ...limits, mode: "space" }, inside: rows("space", 1), outside: rows("slant", 1) },
    { limit: "scale", limits: { ...limits, scale: { min: 2, max: 3 } }, inside: rows("slant", 2), outside: rows("slant", 1) },
  ],
  harder: [{ name: "larger length", easier: rows("space", 1), harder: rows("space", 6) }],
  examples: [{ name: "slant height", rows: line(example.text), answer: example.answer, steps: example.steps }],
  refusedLimits: [{ name: "zero scale", raw: { ...limits, scale: { min: 0, max: 2 } }, problem: "scale must be from 1 to 6" }],
  refusedRows: [{ name: "mismatched dimensions", rows: line("Cuboid 3 by 4 by 6; diagonal") }],
};
