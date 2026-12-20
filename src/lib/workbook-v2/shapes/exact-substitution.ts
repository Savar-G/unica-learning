import { expressionFace } from "./fraction";
import { expressionOf, improperOf, valueOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Shape } from "./shape";
import { signedExpression } from "./signed-expression";
import { smallSpace } from "./small-space";
import { normalizeSubstitutionPrompt, substitutedExpression } from "./substitution-prompt";

interface Question { prompt: string }
interface Limits { prompts: string[] }

function numericQuestion(prompt: string): { expression: string } {
  const expression = substitutedExpression(prompt);
  if (expression === null) throw new Error("invalid substitution prompt");
  return { expression };
}

function supports(prompt: string): boolean {
  const expression = substitutedExpression(prompt);
  if (expression === null) return false;
  try {
    signedExpression.answer({ expression });
    return true;
  } catch (error) {
    if (error instanceof Error && error.message === "invalid signed expression") return false;
    throw error;
  }
}
const answer = ({ prompt }: Question) => signedExpression.answer(numericQuestion(prompt));

export const exactSubstitution: Shape<Limits, Question> = {
  id: "alg.substitute-exact",
  version: 1,
  answerKind: "fraction",
  readLimits(raw) {
    const fields = readLimitFields(raw, {}, {}, {}, {
      prompts(row) {
        const list = row.prompts;
        if (!Array.isArray(list) || list.length < 1 || list.length > 100) return { problem: "prompts must contain 1 to 100 questions" };
        for (const [i, prompt] of list.entries()) {
          if (typeof prompt !== "string" || normalizeSubstitutionPrompt(prompt) !== prompt ||
              prompt.trim() !== prompt || !supports(prompt)) return { problem: "prompts contains an invalid substitution question" };
          if (i && list[i - 1] >= prompt) return { problem: "prompts must be sorted and unique" };
        }
        return { value: [...list] };
      },
    });
    return readLimitsThat<Limits>(fields, limits => limits.prompts.length);
  },
  ...smallSpace({
    list: (limits: Limits) => limits.prompts.map(prompt => ({ prompt })),
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ prompt }) => signedExpression.difficulty(numericQuestion(prompt)),
    width: q => Math.max(q.prompt.length, answer(q).parts[0].value.length),
  }),
  answer,
  face: ({ prompt }) => expressionFace(prompt),
  solveAgain(rows) {
    const text = expressionOf(rows);
    if (!text || text.trim() !== text) return null;
    const prompt = normalizeSubstitutionPrompt(text);
    const expression = substitutedExpression(prompt);
    if (!expression) return null;
    const solved = signedExpression.solveAgain([`${expression}=□`]);
    return solved ? { question: { prompt }, answer: solved.answer } : null;
  },
  workedSteps(question) {
    const { expression } = numericQuestion(question.prompt);
    const parts = /^(\d+ × \(-?\d+\)(?:\^[23])?) ([-+]) ((?:\d+ × \(-?\d+\)(?:\^[23])?)|\d+)$/.exec(expression);
    if (!parts) return this.steps(question);
    const [, left, sign, right] = parts;
    const first = valueOf(left, true), second = valueOf(right, true);
    if (!first || !second) return this.steps(question);
    const exact = (value: NonNullable<typeof first>) => value.bottom === BigInt(1) ? String(value.top) : improperOf(value);
    const rightValue = second.top < BigInt(0) ? `(${exact(second)})` : exact(second);
    const result = answer(question).parts[0].value;
    return [
      { text: `${expression} = ${exact(first)} ${sign} ${rightValue}`, marks: [] },
      { text: `${exact(first)} ${sign} ${rightValue} = ${result}`, marks: [] },
      { text: result, marks: [] },
    ];
  },
  steps({ prompt }) {
    const { expression } = numericQuestion(prompt);
    const value = signedExpression.answer({ expression }).parts[0].value;
    return [`${expression} = ${value}`, value].map(text => ({ text, marks: [] }));
  },
};
