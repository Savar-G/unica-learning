import type { Answer, AnswerKind } from "../contract";
import { expressionIn, line, said } from "./fraction-facts";
import { rangeLimit, type ShapeRegistration } from "./shape-registration";

type Fact = readonly [prompt: string, work: readonly string[], value: string];
interface Series {
  id: string;
  kind: AnswerKind;
  working: ShapeRegistration["working"];
  min: number;
  max: number;
  read(n: number): Fact;
  refused: string;
}

const power = (n: number) => `${n} × ${n} = ${n ** 2}`;
export function rootRegistration({ id, kind, working, min, max, read, refused }: Series): ShapeRegistration {
  const limits = { size: { min, max } };
  const make = (n: number) => {
    const [prompt, work, value] = read(n);
    const answer: Answer = { parts: [{ name: "answer", kind, value }] };
    return { prompt, answer, steps: [...work, value].map(said), features: { size: n }, widths: { characters: prompt.length } };
  };
  const entries = Array.from({ length: max - min + 1 }, (_, i) => make(i + min));
  const byPrompt = new Map(entries.map((e) => [e.prompt, e]));
  const rows = (n: number) => line(read(n)[0]);
  const example = make(min + 1);
  return {
    id, working, limits: { size: rangeLimit(min, max) },
    read: (printed) => byPrompt.get(expressionIn(printed) ?? "") ?? null,
    space: entries.map((e) => line(e.prompt)),
    cases: [{ name: "all sizes", limits }],
    smallSpaces: [{
      name: "two neighbouring sizes",
      limits: { size: { min, max: min + 1 } },
      questions: [rows(min), rows(min + 1)],
    }],
    examples: [{ name: "exact root", rows: line(example.prompt), answer: example.answer, steps: example.steps }],
    harder: [{ name: "larger numbers", easier: rows(min), harder: rows(max) }],
    witnesses: [{
      limit: "size", limits: { size: { min, max: min + 1 } }, inside: rows(min + 1), outside: rows(max),
    }],
    refusedRows: [{ name: "not in the shape", rows: line(refused) }],
    refusedLimits: [{
      name: "out of range", raw: { size: { min: 0, max } }, problem: `size must be from ${min} to ${max}`,
    }],
  };
}

export const evaluatedRootFacts = {
  fraction: {
    id: "root.fraction", kind: "fraction", working: "fractions", min: 1, max: 15,
    read(n) {
      const denominator = n + 1;
      const value = `${n}/${denominator}`;
      return [
        `sqrt(${n ** 2}/${denominator ** 2})`,
        [power(n), power(denominator), `${n} ÷ ${denominator} = ${value}`],
        value,
      ];
    },
    refused: "sqrt(4/0)",
  },
  negativeSquare: {
    id: "root.negative-square", kind: "whole-number", working: "fractions", min: 1, max: 15,
    read(n) {
      return [`sqrt((-${n})^2)`, [`(-${n}) × (-${n}) = ${n ** 2}`, `${n ** 2} ÷ ${n} = ${n}`], String(n)];
    },
    refused: "sqrt((-0)^2)",
  },
  decimal: {
    id: "root.decimal", kind: "decimal", working: "fractions", min: 2, max: 16,
    read(n) {
      const hundredths = n ** 2;
      const text = String(hundredths % 100).padStart(2, "0");
      return [`sqrt(${Math.floor(hundredths / 100)}.${text})`, [power(n), `${n} ÷ 10 = ${n / 10}`], String(n / 10)];
    },
    refused: "sqrt(-0.04)",
  },
} satisfies Record<string, Series>;
