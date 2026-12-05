import type { Answer } from "../contract";
import { expressionIn, line, said } from "./fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "./shape-registration";

export type TriangleFact = readonly [prompt: string, work: string | readonly string[], value: string];
export const times = (n: number) => `${n} × ${n}`;
export const radical = (factor: number, base: number) => `${factor > 1 ? factor : ""}sqrt(${base})`;
export const sumOfSquares = (a: number, b: number) => `${times(a)} + ${times(b)} = ${a * a + b * b}`;

export function triangleLengthRegistration(id: string, factsAt: (scale: number) => Record<string, TriangleFact>, focus: string, refused: string): ShapeRegistration {
  const modes = Object.keys(factsAt(1));
  const make = (mode: string, scale: number, [prompt, work, value]: TriangleFact) => {
    const answer: Answer = { parts: [{ name: "answer", kind: "simplest-radical", value }] };
    return { prompt, answer, features: { mode, scale }, widths: { characters: prompt.length }, steps: [work, value].flat().map(said) };
  };
  const entries = Array.from({ length: 8 }, (_, i) => Object.entries(factsAt(i + 1)).map(
    ([mode, fact]) => make(mode, i + 1, fact),
  )).flat();
  const byPrompt = new Map(entries.map((entry) => [entry.prompt, entry]));
  const first = modes[0];
  const rows = (mode: string, scale: number) => line(factsAt(scale)[mode][0]);
  const example = make(focus, 2, factsAt(2)[focus]);
  const limits = { mode: "any", scale: { min: 1, max: 8 } };
  return {
    id,
    working: "radical-arithmetic",
    limits: { mode: choiceLimit(modes, "any"), scale: rangeLimit(1, 8) },
    space: entries.map((e) => line(e.prompt)),
    read: (printed) => byPrompt.get(expressionIn(printed) ?? "") ?? null,
    cases: [{ name: "all lengths", limits }],
    smallSpaces: [{
      name: "two lengths of one form",
      limits: { mode: focus, scale: { min: 1, max: 2 } },
      questions: [rows(focus, 1), rows(focus, 2)],
    }],
    examples: [{ name: focus, rows: line(example.prompt), answer: example.answer, steps: example.steps }],
    harder: [{ name: "larger lengths", easier: rows(focus, 1), harder: rows(focus, 8) }],
    witnesses: [
      { limit: "mode", limits: { ...limits, mode: focus }, inside: rows(focus, 1), outside: rows(first, 1) },
      { limit: "scale", limits: { ...limits, scale: { min: 2, max: 3 } }, inside: rows(focus, 2), outside: rows(focus, 1) },
    ],
    refusedRows: [{ name: "invalid dimensions", rows: line(refused) }],
    refusedLimits: [{
      name: "zero scale",
      raw: { ...limits, scale: { min: 0, max: 2 } },
      problem: "scale must be from 1 to 8",
    }],
  };
}
