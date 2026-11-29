// What an answer must look like, whoever computed it. The build asks it of both computations before it compares them.
import { answerPartProblem } from "../answer-kinds";
import type { Answer, AnswerKind } from "../contract";

/** What is wrong with an answer of a kind, or null: known names, each one time, and a value in the form of the kind. */
export function answerProblem(answer: Answer, kind: AnswerKind): string | null {
  const { parts, ...more } = answer;
  if (!Array.isArray(parts) || Object.keys(more).length > 0) return "is not a list of parts";
  if (parts.length === 0) return "has no part";
  for (const part of parts as unknown[]) {
    const problem = answerPartProblem(part, kind);
    if (problem) return problem;
  }
  const twice = parts.find((part, i) => parts.findIndex((other) => other.name === part.name) !== i);
  return twice ? `has two parts with the name "${twice.name}"` : null;
}
