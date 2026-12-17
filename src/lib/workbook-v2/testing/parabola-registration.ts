import type { Answer, AnswerKind } from "../contract";
import { expressionIn, line, said } from "./fraction-facts";
import { choiceLimit, rangeLimit, type ShapeRegistration } from "./shape-registration";

const coords = { min: -4, max: 4 };
export const signed = (v: number | string) => Number(String(v).split("/")[0]) > 0 ? `+${v}` : Number(v) === 0 ? "" : String(v);
const semis = (t: number) => t % 2 === 0 ? t / 2 : `${t}/2`;
export type Length = readonly [prompt: string, work: readonly string[], answer: string];

export function expanded(x: number, y: number, coefficient: string, twiceCoefficient: number) {
  const linear = -x * twiceCoefficient;
  const constant = semis(2 * y + twiceCoefficient * x ** 2);
  const linearTerm = linear === 1 ? "+x" : linear === -1 ? "-x" : linear ? signed(linear) + "x" : "";
  const polynomial = coefficient + linearTerm + signed(constant);
  const substitutions = [
    `${-linear} ÷ (${twiceCoefficient}) = ${x}`,
    `(${semis(twiceCoefficient)}) × (${x}) × (${x}) + (${linear}) × (${x}) + (${constant}) = ${y}`,
  ];
  return { polynomial, substitutions };
}

export function parabolaRegistration(id: string, kind: AnswerKind, facts: (x: number, y: number) => Record<string, Length>, refused: string): ShapeRegistration {
  const modes = Object.keys(facts(0, 0));
  const limits = { mode: "any", x: coords, y: coords };
  function entry(mode: string, x: number, y: number, [text, work, value]: Length) {
    const answer: Answer = { parts: [{ name: mode === "axis" ? "x" : "answer", kind, value }] };
    return { text, answer, features: { mode, x, y }, widths: { characters: text.length }, steps: [...work, value].map(said) };
  }
  const entries = [];
  for (let x = -4; x <= 4; x++) {
    for (let y = -4; y <= 4; y++) {
      for (const [mode, fact] of Object.entries(facts(x, y))) entries.push(entry(mode, x, y, fact));
    }
  }
  const byPrompt = new Map(entries.map((fact) => [fact.text, fact]));
  const last = modes.at(-1)!;
  const first = modes[0];
  const rows = (mode: string, x: number, y: number) => line(facts(x, y)[mode][0]);
  const example = entry(last, 1, 2, facts(1, 2)[last]);
  return {
    id,
    working: "fractions",
    limits: { mode: choiceLimit(modes, "any"), x: rangeLimit(-4, 4), y: rangeLimit(-4, 4) },
    space: entries.map((fact) => line(fact.text)),
    read: (printed) => byPrompt.get(expressionIn(printed) ?? "") ?? null,
    cases: [{ name: "complete forms", limits }],
    smallSpaces: [{
      name: "two ordinates",
      limits: { mode: last, x: { min: 1, max: 1 }, y: { min: 1, max: 2 } },
      questions: [rows(last, 1, 1), rows(last, 1, 2)],
    }],
    examples: [{ name: last, rows: line(example.text), answer: example.answer, steps: example.steps }],
    harder: [{ name: "larger translations", easier: rows(last, 1, 0), harder: rows(last, 4, 4) }],
    witnesses: [
      { limit: "mode", limits: { ...limits, mode: last }, inside: rows(last, 1, 2), outside: rows(first, 1, 2) },
      { limit: "x", limits: { ...limits, x: { min: 1, max: 2 } }, inside: rows(last, 1, 2), outside: rows(last, 0, 2) },
      { limit: "y", limits: { ...limits, y: { min: 1, max: 2 } }, inside: rows(last, 1, 2), outside: rows(last, 1, 0) },
    ],
    refusedRows: [{ name: "out of range", rows: line(refused) }],
    refusedLimits: [{ name: "outside x bounds", raw: { ...limits, x: { min: 1, max: 5 } }, problem: "x must be from -4 to 4" }],
  };
}
