import { isRecord } from "../shapes/shape";
import { readExpr, solve, type Expr } from "./solver";

interface Bound {
  expression: Expr;
  inclusive: boolean;
}

export interface BoundedStory {
  bounded: {
    variable: "n" | "x" | "y";
    lower: Bound;
    upper: Bound;
    answer: "exact-range" | "whole-number-set";
  };
}

export function readBoundedStory(raw: unknown, slots: readonly string[]): BoundedStory | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1 || !isRecord(raw.bounded)) return null;
  const { variable, lower, upper, answer } = raw.bounded;
  if (Object.keys(raw.bounded).length !== 4 || (variable !== "n" && variable !== "x" && variable !== "y") ||
      (answer !== "exact-range" && answer !== "whole-number-set")) return null;
  function readBound(value: unknown): Bound | null {
    if (!isRecord(value) || Object.keys(value).length !== 2 || typeof value.inclusive !== "boolean") return null;
    const expr = readExpr(value.expression, slots);
    return expr.ok ? { expression: expr.expr, inclusive: value.inclusive } : null;
  }
  const first = readBound(lower);
  const last = readBound(upper);
  return first && last ? { bounded: { variable, lower: first, upper: last, answer } } : null;
}

export function solveBoundedStory({ bounded: { variable, lower, upper, answer } }: BoundedStory, values: Readonly<Record<string, number>>) {
  const lo = solve(lower.expression, values);
  if (!lo.ok) return lo;
  const hi = solve(upper.expression, values);
  if (!hi.ok) return hi;
  const lines = [...lo.lines, ...hi.lines];
  if (answer === "whole-number-set") {
    const min = lo.value + Number(!lower.inclusive), max = hi.value - Number(!upper.inclusive);
    if (max - min >= 20) return { ok: false as const, problem: "a written list must have at most 20 whole numbers" };
    const value = max < min ? "none" : Array.from({ length: max - min + 1 }, (_, i) => min + i).join(", ");
    return { ok: true as const, value, lines };
  }
  const value = hi.value < lo.value || (hi.value === lo.value && (!lower.inclusive || !upper.inclusive)) ? "empty set" :
    hi.value === lo.value ? `${variable}=${lo.value}` :
    `${lo.value}${lower.inclusive ? "<=" : "<"}${variable}${upper.inclusive ? "<=" : "<"}${hi.value}`;
  return { ok: true as const, value, lines };
}
