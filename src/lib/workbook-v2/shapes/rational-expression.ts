// The generator evaluates bounded operands as reduced rational numbers. The independent
// reader in fraction-read.ts uses a recursive-descent parser and bigint arithmetic.
import { add, divide, fraction, multiply, subtract, type Fraction } from "./fraction";

const integer = "(?:0|[1-9][0-9]{0,2})";
const positive = "[1-9][0-9]{0,2}";
const decimal = integer + "\\.\\d{1,3}";
const ratio = "(?:" + positive + " )?" + positive + "/(?:1000|" + positive + ")";
export const rationalLiteralPattern = "(?:" + ratio + "|" + decimal + "|" + integer + ")";
const token = new RegExp(rationalLiteralPattern + "|[()+×÷-]", "gy");
export const decimalLiteral = new RegExp("^" + decimal + "$");
export const wholeLiteral = new RegExp("^" + integer + "$");
export const fractionLiteral = new RegExp("^" + ratio + "$");
export const columnCalculation = new RegExp("^(" + integer + "(?:\\.\\d{1,3})?) ([-+×]) (" + integer + "(?:\\.\\d{1,3})?)$");

function operand(text: string): Fraction | null {
  if (text.includes("/")) {
    const [left, denominator] = text.split("/");
    const [first, rest] = left.split(" ").map(Number);
    if (rest !== undefined && rest >= Number(denominator)) return null;
    return fraction(rest === undefined ? first : first * Number(denominator) + rest, Number(denominator));
  }
  const places = text.split(".")[1]?.length ?? 0;
  return fraction(Number(text.replace(".", "")), 10 ** places);
}

const operations = { "+": add, "-": subtract, "×": multiply, "÷": divide };
type Operator = keyof typeof operations;
const priority = (op: string) => op === "(" ? 0 : op === "+" || op === "-" ? 1 : 2;

/** Bound every literal and preserve the written operand spacing used by the question and reader. */
export function expressionTokens(text: string): string[] | null {
  if (!text || text.length > 100) return null;
  const tokens: string[] = [];
  for (let i = 0; i < text.length;) {
    if (text[i] === " ") { i++; continue; }
    token.lastIndex = i;
    const word = token.exec(text)?.[0];
    if (!word || (/^\d/.test(word) && !operand(word))) return null;
    tokens.push(word);
    i = token.lastIndex;
  }
  return tokens.join(" ").replace(/\( /g, "(").replace(/ \)/g, ")") === text ? tokens : null;
}

/** Evaluate with two stacks. Reject malformed expressions, unsafe arithmetic and zero divisors. */
export function evaluateExpression(text: string, onOperation?: (left: Fraction, op: Operator, right: Fraction, value: Fraction) => void): Fraction | null {
  const tokens = expressionTokens(text);
  if (!tokens) return null;
  const values: Fraction[] = [], operators: string[] = [];
  function apply() {
    const op = operators.pop() as Operator, right = values.pop(), left = values.pop();
    if (!right || !left || !Object.hasOwn(operations, op) || (op === "÷" && right.top === 0)) return false;
    if ((op === "+" || op === "-") &&
        (!Number.isSafeInteger(left.top * right.bottom) || !Number.isSafeInteger(right.top * left.bottom))) return false;
    const value = operations[op](left, right);
    onOperation?.(left, op, right, value);
    values.push(value);
    return true;
  }
  let expectingOperand = true;
  try {
    for (const word of tokens) {
      if (word === "(" && expectingOperand) operators.push(word);
      else if (word === ")" && !expectingOperand) {
        while (operators.length && operators.at(-1) !== "(") if (!apply()) return null;
        if (operators.pop() !== "(") return null;
      } else if (Object.hasOwn(operations, word) && !expectingOperand) {
        while (operators.length && priority(operators.at(-1)!) >= priority(word)) if (!apply()) return null;
        operators.push(word);
        expectingOperand = true;
      } else if (/^\d/.test(word) && expectingOperand) {
        const value = operand(word);
        if (!value) return null;
        values.push(value);
        expectingOperand = false;
      } else return null;
    }
    if (expectingOperand) return null;
    while (operators.length) if (!apply()) return null;
    return values.length === 1 && values[0].top >= 0 ? values[0] : null;
  } catch {
    // A bounded operand chain can still exceed the safe integer range.
    return null;
  }
}

/** Print a terminating value in plain decimal notation, using at most six fractional places. */
export function terminatingDecimal({ top, bottom }: Fraction): string | null {
  let rest = top % bottom;
  const digits: number[] = [];
  while (rest && digits.length < 6) {
    if (!Number.isSafeInteger(rest * 10)) return null;
    digits.push(Math.floor(rest * 10 / bottom));
    rest = rest * 10 % bottom;
  }
  if (rest) return null;
  return String(Math.floor(top / bottom)) + (digits.length ? "." + digits.join("") : "");
}
