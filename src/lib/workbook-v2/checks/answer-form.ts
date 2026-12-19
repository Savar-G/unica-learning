import { isDiscriminantAnswer } from "../discriminant";
import { answerPartProblem, canonicalPartOrder } from "../answer-kinds";
import type { Answer, AnswerKind, StoredAnswerKind } from "../contract";

export function storedAnswerProblem(answer: Answer, kind: StoredAnswerKind, shape: string): string | null {
  if (shape !== "word.linear-model") return answerProblem(answer, kind);
  return kind === "simplified-expression"
    ? answerProblem(answer, "linear-model")
    : "a linear model must use the algebra answer category";
}

export function answerProblem(answer: Answer, kind: AnswerKind): string | null {
  const { parts, ...more } = answer;
  if (!Array.isArray(parts) || Object.keys(more).length > 0) return "is not a list of parts";
  if (parts.length === 0) return "has no part";
  if (kind === "solution-kind") {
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
