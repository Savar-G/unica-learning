import type { Answer, AnswerKind } from "../contract";
import { expressionIn, line, said } from "./fraction-facts";
import { rangeLimit, type ShapeRegistration } from "./shape-registration";

type Fact = readonly [prompt: string, work: readonly string[], value: string];
interface Series {
  id: string;
  kind: AnswerKind;
  working: ShapeRegistration["working"];
  max: number;
  make(n: number): Fact;
  refused: string;
}

export function evaluatedRootFacts({ id, kind, working, max, make, refused }: Series): ShapeRegistration {
  const limits = { size: { min: 1, max } };
  const entries = Array.from({ length: max }, (_, i) => {
    const size = i + 1;
    const [prompt, work, value] = make(size);
    const answer: Answer = { parts: [{ name: "answer", kind, value }] };
    return { prompt, answer, steps: [...work, value].map(said), features: { size }, widths: { characters: Math.max(prompt.length, value.length) } };
  });
  const rows = (size: number) => line(entries[size - 1].prompt);
  const example = entries[3];
  return {
    id, working, limits: { size: rangeLimit(1, max) },
    read: printed => entries.find(entry => entry.prompt === expressionIn(printed)) ?? null,
    space: entries.map(entry => line(entry.prompt)),
    cases: [{ name: "all sizes", limits }],
    smallSpaces: [{ name: "first two sizes", limits: { size: { min: 1, max: 2 } }, questions: [rows(1), rows(2)] }],
    witnesses: [{ limit: "size", limits: { size: { min: 1, max: 2 } }, inside: rows(2), outside: rows(max) }],
    harder: [{ name: "larger numbers", easier: rows(1), harder: rows(max) }],
    examples: [{ name: "exact answer", rows: line(example.prompt), answer: example.answer, steps: example.steps }],
    refusedRows: [{ name: "outside the form", rows: line(refused) }],
    refusedLimits: [{ name: "below the domain", raw: { size: { min: 0, max } }, problem: `size must be from 1 to ${max}` }],
  };
}
