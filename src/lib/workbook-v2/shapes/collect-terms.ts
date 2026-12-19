import type { Answer } from "../contract";
import { collectExpression } from "./collect-expression";
import { collectedFromPrint, normalizeCollectExpression } from "./collect-expression-read";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Question { expression: string }
interface Limits { expressions: string[]; practiceSets?: string[][] }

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
      practiceSets(row) {
        const { practiceSets, expressions } = row;
        if (practiceSets === undefined) return { value: undefined };
        const listed = new Set(Array.isArray(expressions) ? expressions : []);
        if (!Array.isArray(practiceSets) || practiceSets.length < 2 || !Array.isArray(practiceSets[0]) ||
            practiceSets[0].length < 2 || !practiceSets.every(set => Array.isArray(set) &&
              set.length === practiceSets[0].length && set.every(expression => listed.has(expression)))) {
          return { problem: "practice sets must contain the same number of listed expressions" };
        }
        const names = practiceSets.flat();
        if (names.length !== listed.size || new Set(names).size !== listed.size) {
          return { problem: "each listed expression must occur in one practice set" };
        }
        return { value: practiceSets.map(set => [...set]) };
      },
    });
    if (typeof fields !== "string" && fields.practiceSets === undefined) delete fields.practiceSets;
    return readLimitsThat<Limits>(fields, limits => limits.expressions.length);
  },
  ...smallSpace({
    list: (limits: Limits) => limits.expressions.map(expression => ({ expression })),
    item: question => ({ question, answer: answer(question) }),
    difficulty,
    width: ({ expression }) => Math.max(expression.length, work(expression).length),
  }),
  orderedRuns({ practiceSets }, count) {
    return practiceSets?.filter(set => set.length === count).map(set => set.map(expression => ({ expression }))) ?? null;
  },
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
  steps({ expression }) {
    const value = work(expression);
    return [`${expression} = ${value}`, value].map(text => ({ text, marks: [] }));
  },
};
