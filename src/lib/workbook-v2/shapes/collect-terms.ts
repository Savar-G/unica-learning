import type { Answer } from "../contract";
import { collectExpression, collectWorking } from "./collect-expression";
import { collectedFromPrint, normalizeCollectExpression } from "./collect-expression-read";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Question { expression: string }
interface Limits { expressions: string[] }

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
function work(expression: string) {
  const result = collectExpression(expression);
  if (!result) throw new Error("Invalid expression for collecting terms");
  return result;
}
const answer = ({ expression }: Question): Answer => key(work(expression));

function difficulty({ expression }: Question): number {
  const compact = expression.replaceAll(" ", "");
  const divisions = [...compact.matchAll(/\/(\d+)/g)].map(match => match[1]);
  return (compact.match(/\+/g)?.length ?? 0)
    + (compact.match(/-/g)?.length ?? 0) * 3
    + (compact.match(/-\(/g)?.length ?? 0) * 6
    + (compact.match(/\d\(/g)?.length ?? 0) * 8
    + (compact.match(/\^2/g)?.length ?? 0) * 8
    + (new Set(compact.match(/[a-z]/g)).size - 1) * 4
    + new Set(divisions).size * 10;
}

export const collectTerms: Shape<Limits, Question> = {
  id: "alg.collect-terms",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    const fields = readLimitFields(raw, {}, {}, {}, {
      expressions(row) {
        const list = row.expressions;
        if (!Array.isArray(list) || list.length < 1 || list.length > 100) return { problem: "expressions must contain 1 to 100 questions" };
        for (const [i, text] of list.entries()) {
          if (typeof text !== "string" || normalizeCollectExpression(text) !== text || !collectExpression(text) ||
              text.trim() !== text || /\s{2,}|[^ -~]/.test(text)) return { problem: "expressions contains an invalid question" };
          if (i && list[i - 1] >= text) return { problem: "expressions must be sorted and unique" };
        }
        return { value: [...list] };
      },
    });
    return readLimitsThat<Limits>(fields, limits => limits.expressions.length);
  },
  ...smallSpace({
    list: (limits: Limits) => limits.expressions.map(expression => ({ expression })),
    item: question => ({ question, answer: answer(question) }),
    difficulty,
    width: ({ expression }) => Math.max(expression.length, work(expression).length),
  }),
  answer,
  face: ({ expression }) => expressionFace(expression),
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text || text.trim() !== text) return null;
    const expression = normalizeCollectExpression(text);
    if (!/[a-z]/.test(expression)) return null;
    const result = collectedFromPrint(expression);
    return result === null ? null : { question: { expression }, answer: key(result) };
  },
  workedSteps({ expression }) {
    return [...collectWorking(expression), work(expression)].map(text => ({ text, marks: [] }));
  },
  steps({ expression }) {
    const value = work(expression);
    return [`${expression} = ${value}`, value].map(text => ({ text, marks: [] }));
  },
};
