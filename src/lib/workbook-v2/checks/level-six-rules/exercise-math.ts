import type { BookItem } from "../../contract";
import { expressionTokens } from "../../shapes/rational-expression";
import { isRecord } from "../../shapes/shape";
import { normalizeMath, readableFace } from "./numbers";

export const storedEquation = (item: BookItem): string | undefined =>
  isRecord(item.question) && typeof item.question.equation === "string" ? normalizeMath(item.question.equation) : undefined;

export function givenVariable(text: string): { value: string; expression: string } | undefined {
  const match = /^x\s*=\s*([^=]+?)\.\s+(?:Work out\s+)?(.+)$/i.exec(normalizeMath(text));
  return match && /\bx\b/.test(match[2]) ? { value: match[1], expression: match[2] } : undefined;
}

function solverOf(item: BookItem) {
  return isRecord(item.question) && isRecord(item.question.solver) ? item.question.solver : undefined;
}

function storyExpression(node: Record<string, unknown>, slots: ReadonlyMap<string, string>): string | undefined {
  if (typeof node.slot === "string") return slots.get(node.slot);
  if (typeof node.number === "number") return String(node.number);
  if (Array.isArray(node.fraction)) return node.fraction.join("/");
  if (!isRecord(node.left) || !isRecord(node.right) || typeof node.op !== "string") return undefined;
  const left = storyExpression(node.left, slots), right = storyExpression(node.right, slots);
  return left && right ? `(${left} ${node.op} ${right})` : undefined;
}

export function exerciseExpressions(item: BookItem): string[] {
  if (item.face.kind === "story") {
    const solver = solverOf(item);
    if (!solver) return [];
    if (isRecord(solver.rational)) {
      const { formula, operands } = solver.rational;
      return typeof formula === "string" && Array.isArray(operands)
        ? [normalizeMath(formula.replace(/\b[a-z]\b/g, key => String(operands[key.charCodeAt(0) - 97] ?? key)))] : [];
    }
    const slots = new Map<string, string>();
    if (isRecord(item.question) && Array.isArray(item.question.slots)) {
      for (const slot of item.question.slots) {
        if (isRecord(slot) && typeof slot.name === "string") slots.set(slot.name, String(slot.value));
      }
    }
    const expression = storyExpression(solver, slots);
    if (!expression || expression.includes("remainder")) return [];
    return [expression.slice(1, -1)];
  }
  const equation = storedEquation(item);
  const given = equation && givenVariable(equation);
  if (given) return [given.expression.replace(/\bx\b/g, given.value)];
  if (equation?.includes("x")) {
    const answer = item.answer.parts[0]?.value;
    return answer ? equation.replace(/\bx\b/g, normalizeMath(answer)).split("=").map(side => side.trim()) : [];
  }
  const visible = normalizeMath(readableFace(item.face)).split("=")[0].trim();
  return expressionTokens(visible.replace(/\(\s*/g, "(").replace(/\s*\)/g, ")")) ? [visible] : [];
}

export function bracketGroups(expression: string): string[] {
  const starts: number[] = [];
  const groups: string[] = [];
  for (const [i, symbol] of [...expression].entries()) {
    if (symbol === "(") starts.push(i + 1);
    else if (symbol === ")" && starts.length) groups.push(expression.slice(starts.pop()!, i).trim());
  }
  return groups;
}

function structureKey(op: string, left: string, right: string): string {
  const children = op === "+" || op === "×" ? [left, right].sort() : [left, right];
  return `${op}(${children.join(",")})`;
}

function formulaStructure(raw: string): string | undefined {
  const text = normalizeMath(raw.replace(/\b[a-z]\b/g, "1"))
    .replace(/\s*([+×÷-])\s*/g, " $1 ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")");
  const tokens = expressionTokens(text);
  if (!tokens) return undefined;
  function read(start: number, end: number): string {
    let depth = 0;
    let additive = -1, multiplicative = -1;
    for (let i = start; i < end; i++) {
      const token = tokens![i];
      if (token === "(") depth++;
      else if (token === ")") depth--;
      else if (!depth && (token === "+" || token === "-")) additive = i;
      else if (!depth && (token === "×" || token === "÷")) multiplicative = i;
    }
    const split = additive >= 0 ? additive : multiplicative;
    if (split >= 0) return structureKey(tokens![split], read(start, split), read(split + 1, end));
    return tokens![start] === "(" && tokens![end - 1] === ")" ? read(start + 1, end - 1) : "#";
  }
  return read(0, tokens.length);
}

function treeStructure(node: Record<string, unknown>): string {
  if (typeof node.op !== "string" || !isRecord(node.left) || !isRecord(node.right)) return "#";
  return structureKey(node.op, treeStructure(node.left), treeStructure(node.right));
}

export function storyStructure(item: BookItem): string | undefined {
  const solver = solverOf(item);
  if (!solver) return undefined;
  if (isRecord(solver.rational) && typeof solver.rational.formula === "string") return formulaStructure(solver.rational.formula);
  return treeStructure(solver);
}
