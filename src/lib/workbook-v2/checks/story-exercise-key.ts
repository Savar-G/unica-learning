import { canonicalJson } from "../hash";
import type { StoryQuestion } from "../shapes/story";
import type { Expr } from "../themes/solver";
import { rationalExpression } from "../themes/rational-story";

const operandsKey = (operator: string, values: string[]) =>
  canonicalJson([operator, operator === "+" || operator === "×" ? values.sort() : values]);

/** Match fractional story arithmetic to the same practice expression, regardless of units or wording. */
export function fractionalStoryExpression(question: unknown): string | undefined {
  const solver = (question as Partial<StoryQuestion> | null | undefined)?.solver;
  if (!solver) return undefined;
  if ("fractionSum" in solver) return solver.fractionSum.join(" + ");
  if (!("rational" in solver)) return undefined;
  const { formula, operands } = solver.rational;
  if (!operands.some(value => value.includes("/"))) return undefined;
  return rationalExpression(formula, operands) ?? undefined;
}

function applied(expr: Expr, values: ReadonlyMap<string, number>): string {
  if ("slot" in expr) return String(values.get(expr.slot));
  if ("number" in expr) return String(expr.number);
  if ("fraction" in expr) return expr.fraction.join("/");
  return operandsKey(expr.op, [applied(expr.left, values), applied(expr.right, values)]);
}

/** Wording can change between practice and a worked story, but the quantities and operation must change. */
export function storyExerciseKey(question: unknown): string | undefined {
  if (!question || typeof question !== "object") return undefined;
  const { solver, slots, unit } = question as Partial<StoryQuestion>;
  if (!solver || !Array.isArray(slots) || typeof unit !== "string") return undefined;
  if ("fractionSum" in solver) return canonicalJson(["story", unit, operandsKey("+", [...solver.fractionSum])]);
  if ("rational" in solver) {
    const { formula, operands } = solver.rational;
    const binary = /^a\s*([+×÷−-])\s*b$/.exec(formula);
    const expression = binary ? operandsKey(binary[1].replace("−", "-"), [...operands])
      : canonicalJson([formula.replace(/\s/g, ""), operands]);
    return canonicalJson(["story", unit, expression]);
  }
  return canonicalJson(["story", unit, applied(solver, new Map(slots.map(slot => [slot.name, slot.value])))]);
}
