import { simplestText, type Fraction } from "../shapes/fraction";
import { decimalLiteral, evaluateExpression, expressionTokens, fractionLiteral, terminatingDecimal, wholeLiteral } from "../shapes/rational-expression";
import { evaluateSignedExpression } from "../shapes/signed-expression";
import { isRecord } from "../shapes/shape";

export interface RationalStory {
  rational: { formula: string; operands: readonly string[]; answer: "fraction" | "decimal" | "signed-fraction" };
}

const LETTERS = "abcd";
const letter = /[a-d]/g;
export const rationalMagnitude = (name: string): boolean => /^magnitude-[a-d]$/.test(name);
export const rationalDecrease = (word: string): boolean => /^(falls|descends|loses|lost|refunds|moves down)$/i.test(word);
export const rationalSlot = (name: string): number => /^(?:magnitude-)?[a-d]$/.test(name) ? LETTERS.indexOf(name.slice(-1)) : -1;

export function isRationalOperand(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const magnitude = /^[-+]/.test(value) ? value.slice(1) : value;
  return (decimalLiteral.test(magnitude) || wholeLiteral.test(magnitude) || fractionLiteral.test(magnitude))
    && expressionTokens(magnitude) !== null;
}

export function rationalExpression(formula: string, operands: readonly string[]): string | null {
  if (formula.length > 40 || !/^[a-d +×÷()-]+$/.test(formula)) return null;
  if (/[a-d)][a-d(]/.test(formula.replaceAll(" ", ""))) return null;
  const used = [...new Set(formula.match(letter))].join("");
  if (operands.length < 2 || operands.length > 4 || used !== LETTERS.slice(0, operands.length)) return null;
  return formula.replace(letter, name => {
    const operand = operands[LETTERS.indexOf(name)].replace(/^\+/, "");
    return operand.startsWith("-") ? `(${operand})` : operand;
  });
}

export function readRationalStory(raw: unknown): RationalStory | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1 || !isRecord(raw.rational)) return null;
  const { formula, operands, answer } = raw.rational;
  if (Object.keys(raw.rational).length !== 3 || typeof formula !== "string" || !Array.isArray(operands)
    || !operands.every(isRationalOperand) || (answer !== "fraction" && answer !== "decimal" && answer !== "signed-fraction")) return null;
  if (answer !== "signed-fraction" && operands.some(value => /^[-+]/.test(value))) return null;
  return rationalExpression(formula, operands) === null ? null : { rational: { formula, operands: [...operands], answer } };
}

function show(value: Fraction): string {
  return value.top < 0 ? "-" + simplestText({ top: -value.top, bottom: value.bottom }) : simplestText(value);
}

export function solveRationalStory({ rational: { formula, operands, answer } }: RationalStory) {
  const expression = rationalExpression(formula, operands);
  if (expression === null) return null;
  if (answer === "signed-fraction") {
    const steps: { text: string; marks: [] }[] = [];
    const value = evaluateSignedExpression(expression, steps, true);
    return value ? { value: show(value), lines: steps.map(step => step.text) } : null;
  }
  const lines: string[] = [];
  const found = evaluateExpression(expression, (left, op, right, value) => {
    lines.push(show(left) + " " + op + " " + show(right) + " = " + show(value));
  });
  const value = found && (answer === "decimal" ? terminatingDecimal(found) : simplestText(found));
  if (value === null) return null;
  const last = lines.at(-1)?.split(" = ")[1];
  if (last && last !== value) lines.push(last + " = " + value);
  return { value, lines };
}
