import { simplestText, type Fraction } from "../shapes/fraction";
import { decimalLiteral, evaluateExpression, expressionTokens, fractionLiteral, terminatingDecimal, wholeLiteral } from "../shapes/rational-expression";
import { isRecord } from "../shapes/shape";

export interface RationalStory {
  rational: { formula: string; operands: readonly string[]; answer: "fraction" | "decimal" | "fraction-or-decimal" };
}

const LETTERS = "abcd";
const letter = /[a-d]/g;
const CARDINALS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const isRationalCardinal = (name: string): boolean => /^[Cc]ardinal\.[a-d]$/.test(name);
export const rationalSlot = (name: string): number =>
  /^[a-d]$/.test(name) ? LETTERS.indexOf(name) : isRationalCardinal(name) ? LETTERS.indexOf(name.at(-1)!) : -1;

export function rationalCardinal(name: string, operand: string): string | null {
  if (!isRationalCardinal(name) || !/^(?:\d|10)$/.test(operand)) return null;
  const word = CARDINALS[Number(operand)];
  return name[0] === "C" ? word[0].toUpperCase() + word.slice(1) : word;
}

export function readRationalCardinal(text: string): string | null {
  const index = CARDINALS.indexOf(text.toLowerCase());
  return index < 0 ? null : String(index);
}

export function wholeOperandInCompound(text: string): string | null {
  return /^(0|[1-9]\d*)-[a-z]+(?:-[a-z]+)*[.,!?]?$/.exec(text)?.[1] ?? null;
}

export function isRationalOperand(value: unknown): value is string {
  return typeof value === "string" && (decimalLiteral.test(value) || wholeLiteral.test(value) || fractionLiteral.test(value))
    && expressionTokens(value) !== null;
}

export function rationalExpression(formula: string, operands: readonly string[]): string | null {
  if (formula.length > 40 || !/^[a-d +×÷()-]+$/.test(formula)) return null;
  if (/[a-d)][a-d(]/.test(formula.replaceAll(" ", ""))) return null;
  const used = [...new Set(formula.match(letter))].join("");
  if (operands.length < 2 || operands.length > 4 || used !== LETTERS.slice(0, operands.length)) return null;
  return formula.replace(letter, name => operands[LETTERS.indexOf(name)]);
}

export function readRationalStory(raw: unknown): RationalStory | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1 || !isRecord(raw.rational)) return null;
  const { formula, operands, answer } = raw.rational;
  if (Object.keys(raw.rational).length !== 3 || typeof formula !== "string" || !Array.isArray(operands)
    || !operands.every(isRationalOperand) || (answer !== "fraction" && answer !== "decimal" && answer !== "fraction-or-decimal")) return null;
  return rationalExpression(formula, operands) === null ? null : { rational: { formula, operands: [...operands], answer } };
}

function show(value: Fraction): string {
  return value.top < 0 ? "-" + simplestText({ top: -value.top, bottom: value.bottom }) : simplestText(value);
}

export function solveRationalStory({ rational: { formula, operands, answer } }: RationalStory) {
  const expression = rationalExpression(formula, operands);
  if (expression === null) return null;
  const lines: string[] = [];
  const found = evaluateExpression(expression, (left, op, right, value) => {
    lines.push(show(left) + " " + op + " " + show(right) + " = " + show(value));
  });
  const value = found && (answer === "decimal" ? terminatingDecimal(found) : simplestText(found));
  if (value === null || answer === "fraction-or-decimal" && found && terminatingDecimal(found) === null) return null;
  const last = lines.at(-1)?.split(" = ")[1];
  if (last && last !== value) lines.push(last + " = " + value);
  return { value, lines };
}
