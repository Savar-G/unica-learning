import type { Answer, Step } from "../contract";
import type { Rows } from "./shape-registration";

export type Pair = readonly [bigint, bigint];

const big = (n: number | string) => BigInt(n);
const ZERO = big(0);

function cut(a: bigint, b: bigint): bigint {
  const [x, y] = [a < ZERO ? -a : a, b < ZERO ? -b : b];
  return y === ZERO ? x : cut(y, x % y);
}
export function lowest([top, bottom]: Pair): Pair {
  const c = cut(top, bottom) || big(1);
  return [top / c, bottom / c];
}
export function isLowest(top: number, bottom: number): boolean {
  return lowest([big(top), big(bottom)])[1] === big(bottom);
}

export const same = (a: Pair, b: Pair): boolean => a[0] * b[1] === b[0] * a[1];

const OPERATIONS: Readonly<Record<string, { rank: number; apply(a: Pair, b: Pair): Pair | null }>> = {
  "+": { rank: 1, apply: (a, b) => [a[0] * b[1] + b[0] * a[1], a[1] * b[1]] },
  "-": { rank: 1, apply: (a, b) => [a[0] * b[1] - b[0] * a[1], a[1] * b[1]] },
  "×": { rank: 2, apply: (a, b) => [a[0] * b[0], a[1] * b[1]] },
  "÷": { rank: 2, apply: (a, b) => (b[0] === ZERO ? null : b[0] < ZERO ? [-a[0] * b[1], -a[1] * b[0]] : [a[0] * b[1], a[1] * b[0]]) },
};

const NUMBER = /^(?:([1-9]\d*) )?(0|[1-9]\d*)\/([1-9]\d*)$|^((?:0|[1-9]\d*)(?:\.\d+)?)$/;

export function numberOf(text: string): Pair | null {
  const m = NUMBER.exec(text);
  if (!m) return null;
  const [, whole, top, bottom, plain] = m;
  if (plain !== undefined) {
    const [integer, decimals = ""] = plain.split(".");
    return [big(integer + decimals), big(10) ** big(decimals.length)];
  }
  return [big(whole ?? 0) * big(bottom) + big(top), big(bottom)];
}

function piecesOf(text: string): string[] | null {
  const line = text.replaceAll("⁄", "/").replaceAll("−", "-").replaceAll("–", "-");
  const piece = / *([1-9]\d* (?:0|[1-9]\d*)\/[1-9]\d*|[0-9][0-9./]*|(?:[-+×÷()]|\^[23]))/y;
  const pieces: string[] = [];
  for (let at = 0; at < line.length; at = piece.lastIndex) {
    piece.lastIndex = at;
    const found = piece.exec(line);
    if (!found) return null;
    pieces.push(found[1]);
  }
  return pieces;
}

const NEGATE = "neg";
const rankOf = (sign: string): number => (sign === NEGATE ? 3 : OPERATIONS[sign].rank);

export function evaluate(
  text: string,
  onOperation?: (left: Pair, sign: string, right: Pair, result: Pair) => void,
  onPower?: (base: Pair, exponent: number, result: Pair) => void,
): Pair | null {
  const pieces = piecesOf(onPower ? text.trim().replace(/\) *\(/g, ") × (") : text.trim());
  if (!pieces || pieces.length === 0) return null;
  const values: Pair[] = [];
  const signs: string[] = [];
  const reduce = (): boolean => {
    const sign = signs.pop()!;
    if (sign === NEGATE) {
      const a = values.pop();
      if (a) values.push([-a[0], a[1]]);
      return a !== undefined;
    }
    const b = values.pop(), a = values.pop();
    if (!a || !b) return false;
    const value = OPERATIONS[sign].apply(a, b);
    if (!value) return false;
    onOperation?.(a, sign, b, value);
    values.push(value);
    return true;
  };
  let wantNumber = true;
  for (const [index, piece] of pieces.entries()) {
    if (wantNumber) {
      if (piece === "(" || piece === "-") { signs.push(piece === "-" ? NEGATE : piece); continue; }
      const value = numberOf(piece);
      if (!value) return null;
      values.push(value);
      wantNumber = false;
    } else if (onPower && (piece === "^2" || piece === "^3")) {
      if (pieces[index - 1] === "^2" || pieces[index - 1] === "^3") return null;
      const base = values.pop();
      if (!base) return null;
      const exponent = piece === "^2" ? 2 : 3;
      const result: Pair = [base[0] ** big(exponent), base[1] ** big(exponent)];
      onPower(base, exponent, result);
      values.push(result);
    } else if (piece === ")") {
      while (signs.length > 0 && signs.at(-1) !== "(") if (!reduce()) return null;
      if (signs.pop() !== "(") return null;
    } else {
      const operation = OPERATIONS[piece];
      if (!operation) return null;
      while (signs.length > 0 && signs.at(-1) !== "(" && rankOf(signs.at(-1)!) >= operation.rank) if (!reduce()) return null;
      signs.push(piece);
      wantNumber = true;
    }
  }
  if (wantNumber) return null;
  while (signs.length > 0) if (signs.at(-1) === "(" || !reduce()) return null;
  return values.length === 1 ? values[0] : null;
}

export function simplest(value: Pair): string {
  const [top, bottom] = lowest(value);
  const [whole, rest] = [top / bottom, top % bottom];
  return rest === ZERO ? String(whole) : whole === ZERO ? `${rest}/${bottom}` : `${whole} ${rest}/${bottom}`;
}

export const line = (expression: string): Rows => [`${expression}=□`];
export const expressionIn = (rows: Rows): string | null => (rows.length === 1 && rows[0].endsWith("=□") ? rows[0].slice(0, -2) : null);

export const fractionAnswer = (kind: "fraction" | "improper-fraction", value: string): Answer => ({ parts: [{ name: "answer", kind, value }] });
export const said = (text: string): Step => ({ text, marks: [] });

export function fractionStepProblem(text: string, powers = false): { unread: string } | { wrong: string } | null {
  const sides = text.split(" = ");
  if (sides.length < 2) return { unread: text };
  const values = sides.map((side) => evaluate(side, undefined, powers ? () => {} : undefined));
  const unread = sides.find((_, i) => values[i] === null);
  if (unread !== undefined) return { unread };
  const first = values[0]!;
  const other = sides.find((_, i) => !same(values[i]!, first));
  return other === undefined ? null : { wrong: `${sides[0]} = ${other}` };
}

export function fractionLinesProblem(steps: readonly Step[], { parts }: Answer, rows: Rows = []): string | null {
  const drawn = steps.find((s) => !Array.isArray(s.marks) || s.marks.length > 0);
  if (drawn) return `the step "${drawn.text}" draws something`;
  if (parts.length === 1 && parts[0].kind === "quadratic-solutions") {
    const roots = parts[0].value.split(", ");
    const checked = steps.slice(0, -1);
    const scaled = /^(\d+)x\^2=([1-4]), x$/.exec(expressionIn(rows) ?? "");
    if (scaled) return checked.length === roots.length && roots.every((root, i) =>
      checked[i].text === `${scaled[1]} × (${root}) × (${root}) = ${scaled[2]}`) ? null : "substitute both fractional roots";
    const equation = /^x\^2([+-]\d{0,2})x([+-]\d{1,2})=0, x$/.exec(expressionIn(rows) ?? "");
    if (!equation) return "substitute each root into the quadratic";
    const linear = Number(equation[1].length === 1 ? equation[1] + "1" : equation[1]);
    return roots.length === checked.length && roots.every((root, i) =>
      checked[i].text === `(${root}) × (${root}) - (${-linear}) × (${root}) + (${Number(equation[2])}) = 0`)
      ? null : "substitute each root into the quadratic";
  }
  if (parts.length === 1 && parts[0].kind === "solution-pair") {
    const values = steps.slice(-3, -1).map(s => s.text.split(" = ").at(-1));
    return values.length === 2 && `(${values.join(", ")})` === parts[0].value ? null : "the steps do not solve both coordinates in order";
  }
  const ends = new Set(steps.slice(0, -1).map(({ text }) => text.split(" = ").at(-1)));
  const missing = parts.find((p) => !ends.has(p.value));
  return missing ? `no step ends in "${missing.value}", the value of the part "${missing.name}"` : null;
}
