import type { Answer } from "../contract";
import type { DivisionQuestion } from "./division";
import type { Item } from "./shape";

const LINE = /^(0|[1-9]\d{0,5})÷([1-9]\d?)=□(R□)?$/;
const BRACKET = /^□(R□)?\n([1-9]\d?)\)(0|[1-9]\d{0,5})$/;

export interface Found { dividend: number; divisor: number; quotient: number; remainder: number; parts: 1 | 2 }

function printedOf(rows: readonly string[]): DivisionQuestion | null {
  const line = rows.length === 1 ? LINE.exec(rows[0]) : null;
  if (line) return { dividend: Number(line[1]), divisor: Number(line[2]), form: "line", parts: line[3] ? 2 : 1 };
  const bracket = rows.length === 2 ? BRACKET.exec(rows.join("\n")) : null;
  return bracket && { dividend: Number(bracket[3]), divisor: Number(bracket[2]), form: "bracket", parts: bracket[1] ? 2 : 1 };
}

/** The question that the rows print and its one answer, or null. `isOfShape` says which questions the shape has. */
export function solveDivision(rows: readonly string[], isOfShape: (found: Found) => boolean): Item<DivisionQuestion> | null {
  const question = printedOf(rows);
  if (!question) return null;
  const { dividend, divisor, parts } = question;
  if (divisor < 2) return null;
  // A left-to-right division by repeated subtraction uses at most nine subtractions per digit.
  let quotient = 0, remainder = 0;
  for (const digit of String(dividend)) {
    remainder = remainder * 10 + Number(digit);
    let times = 0;
    while (remainder >= divisor) {
      remainder -= divisor;
      times++;
    }
    quotient = quotient * 10 + times;
  }
  if (parts === 1 && remainder !== 0) return null;
  if (!isOfShape({ dividend, divisor, quotient, remainder, parts })) return null;
  const answer: Answer = { parts: (parts === 1 ? [["answer", quotient] as const] : [["quotient", quotient] as const, ["remainder", remainder] as const]).map(([name, value]) => ({ name, kind: "whole-number", value: String(value) })) };
  return { question, answer };
}
