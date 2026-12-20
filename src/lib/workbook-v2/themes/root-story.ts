import { readLevel9Root } from "../level-9-roots";
import { isRecord } from "../shapes/shape";
import { readExpr, solve, type Expr } from "./solver";

export interface RootStory { exactRoot: Expr }

export function readRootStory(raw: unknown, slots: readonly string[]): RootStory | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1) return null;
  const parsed = readExpr(raw.exactRoot, slots, 7);
  function valid(node: Expr): boolean {
    if ("op" in node) return node.op !== "quotient" && node.op !== "remainder" && valid(node.left) && valid(node.right);
    return "squareRoot" in node ? valid(node.squareRoot) : !("fraction" in node);
  }
  return parsed.ok && valid(parsed.expr) ? { exactRoot: parsed.expr } : null;
}

function expressionOf(expr: Expr, numbers: Readonly<Record<string, number>>): string | null {
  if ("slot" in expr) return Object.hasOwn(numbers, expr.slot) ? String(numbers[expr.slot]) : null;
  if ("number" in expr) return String(expr.number);
  if ("fraction" in expr) return null;
  if ("squareRoot" in expr) {
    const interior = solve(expr.squareRoot, numbers);
    if (!interior.ok || interior.value < 0 || interior.value > 9999) return null;
    return `sqrt(${interior.value})`;
  }
  const left = expressionOf(expr.left, numbers), right = expressionOf(expr.right, numbers);
  if (left === null || right === null) return null;
  const op = expr.op === "÷" ? "/" : expr.op;
  return `(${left}${op}${right})`;
}

export function solveRootStory({ exactRoot }: RootStory, numbers: Readonly<Record<string, number>>) {
  const expression = expressionOf(exactRoot, numbers);
  const answer = expression && readLevel9Root(expression);
  return answer
    ? { ok: true as const, value: answer.value, lines: [`Simplify ${expression}.`] }
    : { ok: false as const, problem: "the story needs a nonnegative exact root expression" };
}
