import type { Answer } from "../../contract";
import { expressionIn, line, said } from "../fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "../shape-registration";
const modes = ["face", "space", "slant", "altitude", "height"] as const;
type Mode = (typeof modes)[number];
const limits = { mode: "any", scale: { min: 1, max: 6 } };
const mul = (n: number) => `${n} × ${n}`;
function fact(mode: Mode, n: number) {
  const [a, b, c, leg, long] = [3, 4, 5, 12, 13].map((k) => k * n);
  const spec = {
    face: [`Cuboid face ${b} by ${a}; diagonal`, `${mul(b)} + ${mul(a)}`, c, 0],
    space: [`Cuboid ${a} by ${b} by ${leg}; diagonal`, `${mul(a)} + ${mul(b)} + ${mul(leg)}`, long, 0],
    slant: [`Right sq. pyr., s=${2 * b} h=${a}: slant ht`, `${mul(b)} + ${mul(a)}`, c, b],
    altitude: [`Right sq. pyr., s=${2 * a} slant ht=${c}: h`, `${mul(c)} - ${mul(a)}`, b, a],
    height: [`Cuboid: base ${a} by ${b}, diag ${long}; ht`, `${mul(long)} - ${mul(a)} - ${mul(b)}`, leg, 0],
  } as const;
  const [text, expression, root, half] = spec[mode];
  const lines = half ? [`${half * 2} ÷ 2 = ${half}`] : [];
  const steps = [...lines, `${expression} = ${root ** 2}`, `${mul(root)} = ${root ** 2}`, String(root)].map(
    said,
  );
  const answer: Answer = { parts: [{ name: "answer", kind: "whole-number", value: String(root) }] };
  return { text, answer, steps, features: { mode, scale: n }, widths: { characters: text.length } };
}
const entries = modes.flatMap((m) => Array.from({ length: 6 }, (_, i) => fact(m, i + 1)));
const example = fact("height", 2);
export const solidDistanceFacts: ShapeRegistration = {
  id: "geometry.solid-distance",
  working: "pythagoras",
  limits: { mode: choiceLimit(modes, "any"), scale: rangeLimit(1, 6) },
  space: entries.map((e) => line(e.text)),
  read(rows) {
    return entries.find((e) => e.text === expressionIn(rows)) ?? null;
  },
  cases: [{ name: "five lengths", limits }],
  smallSpaces: [
    {
      name: "successive heights",
      limits: { mode: "height", scale: { min: 1, max: 2 } },
      questions: [line(fact("height", 1).text), line(example.text)],
    },
  ],
  examples: [
    { name: "cuboid height", rows: line(example.text), answer: example.answer, steps: example.steps },
  ],
  harder: [{ name: "larger base", easier: line(fact("face", 1).text), harder: line(fact("face", 6).text) }],
  witnesses: [
    {
      limit: "mode",
      limits: { ...limits, mode: "space" },
      inside: line(fact("space", 4).text),
      outside: line(example.text),
    },
    {
      limit: "scale",
      limits: { ...limits, scale: { min: 2, max: 3 } },
      inside: line(example.text),
      outside: line(fact("height", 4).text),
    },
  ],
  refusedRows: [{ name: "invalid diagonal", rows: line("Cuboid: base 8 by 9, diag 4; ht") }],
  refusedLimits: [
    {
      name: "zero scale",
      raw: { ...limits, scale: { min: 0, max: 2 } },
      problem: "scale must be from 1 to 6",
    },
  ],
};
