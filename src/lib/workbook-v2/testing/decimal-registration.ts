import fc from "fast-check";
import type { AnswerKind } from "../contract";
import { evaluate, expressionIn, line, lowest, said, simplest, type Pair } from "./fraction-facts";
import type { Printed, Rows, ShapeRegistration } from "./shape-registration";

/** Write a terminating result by long division. A repeated remainder means the decimal recurs. */
function decimalText(pair: Pair): string | null {
  const [top, bottom] = lowest(pair);
  let remainder = top % bottom;
  let digits = "";
  const seen = new Set<bigint>();
  while (remainder !== BigInt(0)) {
    if (digits.length === 6) return null;
    if (seen.has(remainder)) return null;
    seen.add(remainder);
    remainder *= BigInt(10);
    digits += String(remainder / bottom);
    remainder %= bottom;
  }
  return String(top / bottom) + (digits ? "." + digits : "");
}

type DecimalCase = {
  id: string;
  operands: readonly string[];
  prefix?: string;
  stacked?: true;
  example: { text: string; result: string; calculation?: string };
  invalid: string;
} & ({
  kind: Exclude<AnswerKind, "place-name">;
  calculation(text: string): string | null;
} | {
  kind: "place-name";
  readPlace(text: string): Pick<Printed, "steps" | "answer"> | null;
});

export function decimalRegistration(config: DecimalCase): ShapeRegistration {
  const { id, kind, operands, prefix = "", example, invalid } = config;
  const all = [...operands].sort();
  const rowsOf = (expression: string): Rows => {
    if (!config.stacked) return line(prefix + expression);
    const [first, operator, second] = expression.split(" ");
    return [first, operator + second];
  };
  const small = all.slice(0, 2);
  const byLength = [...all].sort((a, b) => a.length - b.length);
  function read(rows: Rows): Printed | null {
    const printed = config.stacked
      ? rows.length === 2 && rows[0] && rows[1] ? `${rows[0]} ${rows[1][0]} ${rows[1].slice(1)}` : null
      : expressionIn(rows);
    if (!printed?.startsWith(prefix)) return null;
    const text = printed.slice(prefix.length);
    if (text.length > 100) return null;
    if (config.kind === "place-name") {
      const result = config.readPlace(text);
      return result && { ...result, features: { expressions: text }, widths: { characters: Math.max(printed.length, result.answer.parts[0].value.length) } };
    }
    const work = config.calculation(text);
    const pair = work && evaluate(work);
    if (!pair || pair[0] < BigInt(0)) return null;
    const value = kind === "decimal" ? decimalText(pair) : simplest(pair);
    if (value === null) return null;
    let characters = Math.max(printed.length, value.length);
    if (config.stacked) {
      const [top, operator, bottom] = printed.split(" ");
      const scale = (number: string) => number.split(".")[1]?.length ?? 0;
      const places = Math.max(scale(top), scale(bottom));
      const width = (number: string) => operator === "×" ? number.length : number.split(".")[0].length + places + 1;
      characters = Math.max(width(top), 1 + width(bottom), value.length);
    }
    return {
      answer: { parts: [{ name: "answer", kind, value }] },
      features: { expressions: text },
      widths: { characters },
      steps: [said(`${work} = ${value}`), said(value)],
    };
  }
  return {
    id, working: "fractions", read, space: all.map(rowsOf),
    limits: { expressions: {
      values: fc.subarray(all, { minLength: 1 }),
      allows: (feature, limit) => Array.isArray(limit) && limit.includes(feature),
      widen: (a, b) => [...new Set([...(a as string[]), ...(b as string[])])].sort(),
      bad: [undefined, [], "", [invalid], [all[0], all[0]], [all[1], all[0]], [42]],
    } },
    cases: [{ name: "all expressions", limits: { expressions: all } }],
    smallSpaces: [{ name: "two expressions", limits: { expressions: small }, questions: small.map(rowsOf) }],
    harder: [{ name: "a longer expression", easier: rowsOf(byLength[0]), harder: rowsOf(byLength[byLength.length - 1]) }],
    witnesses: [{ limit: "expressions", limits: { expressions: small }, inside: rowsOf(small[1]), outside: rowsOf(all[2]) }],
    examples: [{ name: "exact result", rows: rowsOf(example.text), answer: { parts: [{ name: "answer", kind, value: example.result }] },
      steps: [said(`${example.calculation ?? example.text} = ${example.result}`), said(example.result)] }],
    refusedLimits: [{ name: "additional setting", raw: { expressions: all, extra: true }, problem: 'unknown limit "extra"' }],
    refusedRows: [{ name: "invalid operand", rows: rowsOf(invalid) }, { name: "missing blank", rows: [prefix + example.text + "="] }],
  };
}

export const decimalOperand = /^(?:0|[1-9]\d{0,2})\.\d{1,3}$/;
