import type { Answer } from "../contract";
import { said } from "./fraction-facts";
import type { Rows } from "./shape-registration";

export function rootRows(base: string, wrongAnswer?: number): Rows {
  const root = `√((${base})^2)`;
  return [wrongAnswer === undefined ? root + "=□" : `${root} = − ${wrongAnswer}:□`];
}

const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);

export function readRoot(rows: Rows, correct: boolean) {
  if (rows.length !== 1) return null;
  const match = (correct ? /^√\(\((− [1-9]\d?)\)\^2\) = \1:□$/ : /^√\(\(([^()]+)\)\^2\)=□$/).exec(rows[0]);
  if (!match) return null;
  const [, base] = match;
  const integer = /^− ([1-9]\d?)$/.exec(base);
  const fraction = /^− ([1-8])⁄([2-9])$/.exec(base);
  const difference = /^([1-9]\d?) − ([1-9]\d?)$/.exec(base);
  let form: "integer" | "fraction" | "difference", top: number, bottom: number, size: number;
  if (integer) {
    form = "integer";
    top = size = Number(integer[1]);
    bottom = 1;
    if (size < 2 || size > (correct ? 15 : 30)) return null;
  } else if (fraction) {
    form = "fraction";
    top = Number(fraction[1]);
    bottom = size = Number(fraction[2]);
    if (top >= bottom) return null;
  } else if (difference) {
    form = "difference";
    top = Number(difference[2]) - Number(difference[1]);
    bottom = 1;
    size = Number(difference[2]);
    if (top <= 0 || size > 20) return null;
  } else {
    return null;
  }
  const divisor = gcd(top, bottom);
  const value = bottom === 1 ? String(top) : `${top / divisor}/${bottom / divisor}`;
  const negative = bottom === 1 ? `-${top}` : `-${top}/${bottom}`;
  const before = difference ? [`${difference[1]} - ${difference[2]} = ${negative}`] : [];
  const steps = [...before, `(${negative}) × (${negative}) = ${value} × ${value}`, `0 - (${negative}) = ${value}`, value].map(said);
  const answer: Answer = { parts: [{ name: "answer", kind: correct ? "whole-number" : "fraction", value }] };
  return { answer, steps, widths: { answerCharacters: value.length }, features: correct ? { size } : { size, form } };
}
