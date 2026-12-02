// Exact expression questions share the same bank limits and printed-row contract.
import type { Answer } from "../contract";
import { columnCalculation, decimalLiteral, expressionTokens, evaluateExpression, fractionLiteral, terminatingDecimal } from "./rational-expression";
import { expressionFace, simplestText, type Fraction } from "./fraction";
import { expressionOf, simplestOf, valueOf, type Exact } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type ExpressionFamily = "place" | "to-fraction" | "expression" | "column" | "from-fraction" | "fraction-expression";
interface Question { expression: string }
interface Limits { expressions: string[] }
const placePrompt = "Value of last digit in ";

function fitsFamily(family: ExpressionFamily, text: string): boolean {
  if (family === "place" || family === "to-fraction") return decimalLiteral.test(text);
  if (family === "from-fraction") return fractionLiteral.test(text);
  if (family === "column") return columnCalculation.test(text) && text.includes(".");
  return text.includes("/") && text.includes(".") === (family === "expression") && / [-+×÷] /.test(text);
}

function exactDecimal(value: Exact): string | null {
  if (value.top < BigInt(0)) return null;
  const scale = BigInt(1000000);
  if (scale % value.bottom !== BigInt(0)) return null;
  const digits = String(value.top * scale / value.bottom).padStart(7, "0");
  return (digits.slice(0, -6) + "." + digits.slice(-6)).replace(/0+$/, "").replace(/\.$/, "");
}

function stepOperand(value: Fraction): string {
  return value.top < 0 ? "(0 - " + simplestText({ top: -value.top, bottom: value.bottom }) + ")" : simplestText(value);
}

function fractionSteps(expression: string) {
  const lines: string[] = [];
  const result = evaluateExpression(expression, (left, op, right, value) => {
    lines.push(stepOperand(left) + " " + op + " " + stepOperand(right) + " = " + stepOperand(value));
  });
  if (!result) throw new Error("Invalid fraction expression");
  return [...lines, simplestText(result)].map(text => ({ text, marks: [] }));
}

function expressionShape(family: ExpressionFamily): Shape<Limits, Question> {
  const answerKind = family === "from-fraction" || family === "column" ? "decimal" : "fraction";
  const part = (value: string): Answer => ({ parts: [{ name: "answer", kind: answerKind, value }] });
  const prompt = (expression: string) => family === "place" ? placePrompt + expression : expression;
  const calculation = (expression: string) => family === "place"
    ? expression.slice(-1) + "/" + 10 ** expression.split(".")[1].length
    : expression;
  const result = (expression: string) => {
    if (!fitsFamily(family, expression)) return null;
    const value = evaluateExpression(expression);
    if (!value) return null;
    if (family === "place") return simplestText({ top: Number(expression.slice(-1)), bottom: 10 ** expression.split(".")[1].length });
    return answerKind === "decimal" ? terminatingDecimal(value) : simplestText(value);
  };
  const answer = ({ expression }: Question) => {
    const found = result(expression);
    if (found === null) throw new Error("Invalid expression question");
    return part(found);
  };
  return {
    id: family === "fraction-expression" ? "frac.expression" : "decimal." + family, version: 1, answerKind,
    readLimits(raw) {
      const fields = readLimitFields(raw, {}, {}, {}, {
        expressions(row) {
          const list = row.expressions;
          if (!Array.isArray(list) || !list.length || list.length > 100) return { problem: "expressions must contain 1 to 100 questions" };
          for (let i = 0; i < list.length; i++) {
            const text = list[i];
            if (typeof text !== "string" || text.length > 100 || result(text) === null) return { problem: "expressions contains an invalid question" };
            if (i && list[i - 1] >= text) return { problem: "expressions must be sorted and unique" };
          }
          return { value: [...list] };
        },
      });
      return readLimitsThat<Limits>(fields, limits => limits.expressions.length);
    },
    ...smallSpace<Limits, Question>({
      list: limits => limits.expressions.map(expression => ({ expression })),
      difficulty: q => q.expression.length,
      width: q => Math.max(prompt(q.expression).length, answer(q).parts[0].value.length),
      item: question => ({ question, answer: answer(question) }),
    }),
    answer,
    steps(q) {
      if (family === "fraction-expression") return fractionSteps(q.expression);
      const value = answer(q).parts[0].value;
      return [calculation(q.expression) + " = " + value, value].map(text => ({ text, marks: [] }));
    },
    face: q => expressionFace(prompt(q.expression)),
    solveAgain(rows) {
      const row = expressionOf(rows);
      if (!row || (family === "place" && !row.startsWith(placePrompt))) return null;
      const expression = family === "place" ? row.slice(placePrompt.length) : row;
      if (!expressionTokens(expression) || !fitsFamily(family, expression)) return null;
      let input = expression;
      if (family === "place") {
        const digits = expression.split(".")[1];
        input = "0." + digits.slice(0, -1).replace(/\d/g, "0") + digits.slice(-1);
      }
      const value = valueOf(input);
      const found = value && (answerKind === "decimal" ? exactDecimal(value) : simplestOf(value));
      return found === null ? null : { question: { expression }, answer: part(found) };
    },
  };
}

export const decimalPlace = expressionShape("place");
export const decimalToFraction = expressionShape("to-fraction");
export const decimalExpression = expressionShape("expression");
export const decimalColumn = expressionShape("column");
export const decimalFromFraction = expressionShape("from-fraction");
export const fractionExpression = expressionShape("fraction-expression");
