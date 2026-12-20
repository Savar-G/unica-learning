import { deriveComposedStory, readComposedStory, type ComposedStory } from "./composed-story";
import { readRootStory, solveRootStory, type RootStory } from "./root-story";
import { readAffineStory, solveAffineStory, type AffineStory } from "./affine-story";
import { readBoundedStory, solveBoundedStory, type BoundedStory } from "./bounded-story";
import { writtenFraction } from "../contract";
import { isRecord } from "../shapes/shape";
import { readRationalStory, solveRationalStory, type RationalStory } from "./rational-story";
import { exprFractions, exprHasSlot, readExpr as readWholeStory, solve, type Expr } from "./solver";

export interface FractionStory { fractionSum: readonly string[] }
export type FixedStory = FractionStory | RationalStory;
export type StoryExpr = Expr | FixedStory | BoundedStory | AffineStory | RootStory | ComposedStory;
export const isFixedStory = (expr: StoryExpr): expr is FixedStory => "fractionSum" in expr || "rational" in expr;
export function storyExprFractions(expr: Exclude<StoryExpr, FixedStory>): string[] {
  if ("exactRoot" in expr || "composed" in expr) return [];
  if ("affine" in expr) return [...exprFractions(expr.affine.rate), ...exprFractions(expr.affine.starting)];
  return "bounded" in expr ? [...exprFractions(expr.bounded.lower.expression), ...exprFractions(expr.bounded.upper.expression)]
    : exprFractions(expr);
}

export function storyExprHasSlot(expr: Exclude<StoryExpr, FixedStory>): boolean {
  if ("exactRoot" in expr) return exprHasSlot(expr.exactRoot);
  if ("composed" in expr) return JSON.stringify(expr.composed).includes("$");
  if ("affine" in expr) return exprHasSlot(expr.affine.rate) || exprHasSlot(expr.affine.starting);
  return "bounded" in expr ? exprHasSlot(expr.bounded.lower.expression) || exprHasSlot(expr.bounded.upper.expression) : exprHasSlot(expr);
}

type StorySolution = { ok: true; value: string; lines: string[] } | { ok: false; problem: string };

export function isStoryAddend(text: unknown): text is string {
  if (typeof text !== "string") return false;
  const read = writtenFraction(text);
  return read !== null && read.text === text && read.fraction !== null && read.fraction.top > 0
    && read.fraction.top < read.fraction.bottom && read.fraction.bottom <= 99
    && (read.whole ?? 0) * read.fraction.bottom + read.fraction.top <= 9999;
}

export function readStoryExpr(raw: unknown, slots: readonly string[]): { ok: true; expr: StoryExpr } | { ok: false; problem: string } {
  if (isRecord(raw) && Object.hasOwn(raw, "composed")) {
    const expr = readComposedStory(raw, slots);
    return expr ? { ok: true, expr } : { ok: false, problem: "a composed story needs supported expressions and response format" };
  }
  if (isRecord(raw) && Object.hasOwn(raw, "exactRoot")) {
    const expr = readRootStory(raw, slots);
    return expr ? { ok: true, expr } : { ok: false, problem: "an exact root story needs a supported exact expression" };
  }
  if (isRecord(raw) && Object.hasOwn(raw, "affine")) {
    const expr = readAffineStory(raw, slots);
    return expr ? { ok: true, expr } : { ok: false, problem: "an affine story needs variables, a starting amount and a rate" };
  }
  if (isRecord(raw) && Object.hasOwn(raw, "bounded")) {
    const expr = readBoundedStory(raw, slots);
    return expr ? { ok: true, expr } : { ok: false, problem: "a bounded story needs a variable, two endpoints and a response form" };
  }
  if (isRecord(raw) && Object.hasOwn(raw, "rational")) {
    const expr = slots.length === 0 ? readRationalStory(raw) : null;
    return expr ? { ok: true, expr } : { ok: false, problem: "a fixed rational story needs a formula, ordered exact operands, an answer format and no variable slots" };
  }
  if (!isRecord(raw) || !Object.hasOwn(raw, "fractionSum")) return readWholeStory(raw, slots);
  const addends = raw.fractionSum;
  if (Object.keys(raw).length !== 1 || slots.length !== 0 || !Array.isArray(addends)
    || (addends.length !== 2 && addends.length !== 3) || !addends.every(isStoryAddend)) {
    return { ok: false, problem: "a fractional story needs two or three exact fractional addends and no variable slots" };
  }
  return { ok: true, expr: { fractionSum: addends } };
}


function printedValue(text: string): { n: bigint; d: bigint } {
  const read = writtenFraction(text)!;
  const d = BigInt(read.fraction?.bottom ?? 1);
  return { n: BigInt(read.whole ?? 0) * d + BigInt(read.fraction?.top ?? 0), d };
}

function sharedFactor(a: bigint, b: bigint): bigint {
  while (b !== BigInt(0)) [a, b] = [b, a % b];
  return a;
}

function mixedAt(n: bigint, d: bigint): string {
  const whole = n / d;
  const top = n % d;
  if (top === BigInt(0)) return String(whole);
  return `${whole > BigInt(0) ? `${whole} ` : ""}${top}/${d}`;
}

export function solveStory(expr: StoryExpr, values: Readonly<Record<string, number>>): StorySolution {
  if ("exactRoot" in expr) return solveRootStory(expr, values);
  if ("composed" in expr) {
    const result = deriveComposedStory(expr, values);
    return result ? { ok: true, ...result } : { ok: false, problem: "the expressions do not give the required exact response" };
  }
  if ("affine" in expr) return solveAffineStory(expr, values);
  if ("bounded" in expr) return solveBoundedStory(expr, values);
  if ("rational" in expr) {
    const result = solveRationalStory(expr);
    return result ? { ok: true, ...result } : { ok: false, problem: "the formula must give an exact nonnegative answer in the chosen format" };
  }
  if (!("fractionSum" in expr)) {
    const result = solve(expr, values);
    return result.ok ? { ...result, value: String(result.value) } : result;
  }
  const [first, ...rest] = expr.fractionSum;
  let value = first;
  const lines: string[] = [];
  for (const term of rest) {
    const a = printedValue(value);
    const b = printedValue(term);
    const bottom = a.d / sharedFactor(a.d, b.d) * b.d;
    const aTop = a.n * (bottom / a.d);
    const bTop = b.n * (bottom / b.d);
    const aCommon = mixedAt(aTop, bottom);
    const bCommon = mixedAt(bTop, bottom);
    if (value !== aCommon) lines.push(`${value} = ${aCommon}`);
    if (term !== bCommon) lines.push(`${term} = ${bCommon}`);
    const top = aTop + bTop;
    const sum = mixedAt(top, bottom);
    const whole = aTop / bottom + bTop / bottom;
    const remainder = aTop % bottom + bTop % bottom;
    const beforeCarry = remainder >= bottom ? `${whole > BigInt(0) ? `${whole} ` : ""}${remainder}/${bottom}` : sum;
    const factor = sharedFactor(top, bottom);
    const simplest = mixedAt(top / factor, bottom / factor);
    lines.push(`${aCommon} + ${bCommon} = ${beforeCarry}`);
    if (beforeCarry !== sum) lines.push(`${beforeCarry} = ${sum}`);
    if (sum !== simplest) lines.push(`${sum} = ${simplest}`);
    value = simplest;
  }
  return { ok: true, value, lines };
}
