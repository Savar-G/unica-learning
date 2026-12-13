import { isDiscriminantAnswer } from "../discriminant";
// What an answer must look like, whoever computed it. The build asks it of both computations before it compares them.
import { answerPartProblem, canonicalPartOrder } from "../answer-kinds";
import type { Answer, AnswerKind } from "../contract";

/** What is wrong with an answer of a kind, or null: known names, each one time, and a value in the form of the kind. */
export function answerProblem(answer: Answer, kind: AnswerKind): string | null {
  const { parts, ...more } = answer;
  if (!Array.isArray(parts) || Object.keys(more).length > 0) return "is not a list of parts";
  if (parts.length === 0) return "has no part";
  if (kind === "solution-kind") {
    // Malformed persisted parts still go through the normal read boundary.
    if (!parts.every(p => p && typeof p === "object") || !isDiscriminantAnswer(parts)) return "has no matching discriminant and solution classification";
    for (const part of parts) {
      const problem = answerPartProblem(part, part.kind);
      if (problem) return problem;
    }
    return null;
  }
  if (kind === "linear-model") {
    if (parts.length !== 2 || parts[0]?.name !== "blank-1" || parts[1]?.name !== "x") return "has no model equation and solution";
    return answerPartProblem(parts[0], "linear-model") ?? answerPartProblem(parts[1], "fraction");
  }
  if (kind === "fraction" && parts[0]?.kind === "whole-number") {
    if (parts.length < 2 || parts.length > 3) return "has no matching numerators and fraction";
    for (const [i, part] of parts.entries()) {
      const problem = answerPartProblem(part, i < parts.length - 1 ? "whole-number" : "fraction");
      if (problem) return problem;
    }
    const names = parts.map(part => part.name);
    return names[0] === "blank-1" && canonicalPartOrder(names) ? null : "has no matching numerators and fraction";
  }
  for (const part of parts as unknown[]) {
    const problem = answerPartProblem(part, kind);
    if (problem) return problem;
  }
  const twice = parts.find((part, i) => parts.findIndex((other) => other.name === part.name) !== i);
  return twice ? `has two parts with the name "${twice.name}"` : null;
}
