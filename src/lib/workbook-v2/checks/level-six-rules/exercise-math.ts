import type { BookItem } from "../../contract";
import { valueOf, type Exact } from "../../shapes/fraction-read";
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
  const visible = normalizeMath(readableFace(item.face)).split("=")[0].replace(/\s*□$/, "").trim();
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

type Operation = "+" | "-" | "×" | "÷";
export type ArithmeticNode = { value: Exact; grouped: boolean } & (
  { op: "number" } | { op: Operation; left: ArithmeticNode; right: ArithmeticNode }
);

export function arithmeticTree(raw: string): ArithmeticNode | undefined {
  const text = normalizeMath(raw).replace(/\s*([+×÷-])\s*/g, " $1 ")
    .replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").trim();
  const scanned = expressionTokens(text);
  if (!scanned || !valueOf(text, true)) return undefined;
  const tokens = scanned;
  function read(start: number, end: number): ArithmeticNode {
    let depth = 0, additive = -1, multiplicative = -1;
    for (let i = start; i < end; i++) {
      const token = tokens[i];
      if (token === "(") depth++;
      else if (token === ")") depth--;
      else if (!depth && (token === "+" || token === "-") && (i > start && /[\d)]$/.test(tokens[i - 1]))) additive = i;
      else if (!depth && (token === "×" || token === "÷")) multiplicative = i;
    }
    const split = additive < 0 ? multiplicative : additive;
    if (split < 0 && tokens[start] === "(") return { ...read(start + 1, end - 1), grouped: true };
    const value = valueOf(tokens.slice(start, end).join(" "), true)!;
    return split < 0 ? { value, grouped: false, op: "number" } : {
      value, grouped: false, op: tokens[split] as Operation, left: read(start, split), right: read(split + 1, end),
    };
  }
  return read(0, tokens.length);
}

function structureKey(op: string, left: string, right: string): string {
  const children = op === "+" || op === "×" ? [left, right].sort() : [left, right];
  return `${op}(${children.join(",")})`;
}

function formulaStructure(raw: string, named: (index: number) => string = () => "#"): string | undefined {
  const leaf = /\d/.test(raw) ? () => "#" : named;
  const text = normalizeMath(raw.replace(/\b[a-z]\b/g, key => String(key.charCodeAt(0) - 96)))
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
    if (tokens![start] === "(" && tokens![end - 1] === ")") return read(start + 1, end - 1);
    return /^\d+$/.test(tokens![start]) ? leaf(Number(tokens![start]) - 1) : "#";
  }
  return read(0, tokens.length);
}

const MEASURE_UNITS = new Set(["l", "ml", "m", "cm", "mm", "km", "kg", "g", "h", "min", "litre", "litres", "liter", "liters", "metre", "metres", "meter", "meters"]);
const PART_WORDS = new Set(["of", "full"]);
const wordAfter = (tokens: readonly { kind: string; pieces: readonly string[] }[], at: number) =>
  tokens.slice(at + 1).find(token => token.kind === "word")?.pieces.join("").toLowerCase().replace(/[.,;:?!]+$/, "");

function quantityRoles(question: Record<string, unknown>, operands: readonly unknown[]): string[] | undefined {
  if (!Array.isArray(question.tokens)) return undefined;
  const tokens = question.tokens.filter(isRecord).map(token => ({
    kind: String(token.kind), pieces: Array.isArray(token.pieces) ? token.pieces.map(String) : [],
  }));
  const used = new Set<number>();
  const roles = operands.map(operand => {
    const at = tokens.findIndex((token, i) => !used.has(i) && token.kind === "math" && token.pieces.join("") === String(operand));
    if (at < 0) return undefined;
    used.add(at);
    const next = wordAfter(tokens, at);
    if (next !== undefined && MEASURE_UNITS.has(next)) return "measure";
    if (/^\d+$/.test(String(operand))) return next === "of" ? "part" : "count";
    return next === undefined || PART_WORDS.has(next) || !MEASURE_UNITS.has(next) ? "part" : "measure";
  });
  return roles.every(role => role !== undefined) ? roles as string[] : undefined;
}

function askedRole(question: Record<string, unknown>): string {
  const text = Array.isArray(question.tokens)
    ? question.tokens.filter(isRecord).map(token => Array.isArray(token.pieces) ? token.pieces.join("") : "").join(" ") : "";
  const asked = (text.split(/(?<=[.!])\s+/).filter(sentence => sentence.includes("?")).at(-1) ?? text).toLowerCase();
  if (/\bwhat fraction\b/.test(asked)) return "part";
  return /\bhow many\b/.test(asked) ? "count" : "measure";
}

function treeStructure(node: Record<string, unknown>): string {
  if (typeof node.op !== "string" || !isRecord(node.left) || !isRecord(node.right)) return "#";
  return structureKey(node.op, treeStructure(node.left), treeStructure(node.right));
}

export function storyArithmetic(item: BookItem): string | undefined {
  const solver = solverOf(item);
  if (!solver) return undefined;
  if (isRecord(solver.rational) && typeof solver.rational.formula === "string") return formulaStructure(solver.rational.formula);
  return treeStructure(solver);
}

export function storyStructure(item: BookItem): string | undefined {
  const solver = solverOf(item);
  const arithmetic = storyArithmetic(item);
  if (!solver || !arithmetic || !isRecord(item.question) || !isRecord(solver.rational) ||
      typeof solver.rational.formula !== "string" || !Array.isArray(solver.rational.operands)) return arithmetic;
  const roles = quantityRoles(item.question, solver.rational.operands);
  const tree = roles && formulaStructure(solver.rational.formula, index => roles[index] ?? "#");
  return tree ? `${tree}→${askedRole(item.question)}` : arithmetic;
}
