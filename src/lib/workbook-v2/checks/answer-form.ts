import { isDiscriminantAnswer } from "../discriminant";
import { answerPartProblem, canonicalPartOrder } from "../answer-kinds";
import { ORDERED_ROOTS_SHAPE, PROOF_SHAPE, type Answer, type AnswerProfile } from "../contract";

export function mixedAnswerProfile(shape: string): AnswerProfile | undefined {
  if (shape === PROOF_SHAPE) return "proof-steps";
  if (shape === ORDERED_ROOTS_SHAPE) return "ordered-roots";
  return undefined;
}

export function answerProblem(answer: Answer, kind: AnswerProfile): string | null {
  const { parts, ...more } = answer;
  if (!Array.isArray(parts) || Object.keys(more).length > 0) return "is not a list of parts";
  if (parts.length === 0) return "has no part";
  if (kind === "proof-steps" || kind === "ordered-roots") {
    const allowed = kind === "proof-steps" ? ["proof-expression", "proof-equation", "proof-reason"] : ["root-value", "finished-root", "decimal"];
    if (parts.length < 2 || !parts.every((p, i) => p?.name === `blank-${i + 1}` && allowed.includes(p.kind))) return "has no matching ordered parts";
    const required = kind === "proof-steps" ? "proof-reason" : "decimal";
    if (!parts.some(p => p.kind === required) || parts.every(p => p.kind === required)) return "has no matching kinds of parts";
    for (const part of parts) {
      const problem = answerPartProblem(part, part.kind);
      if (problem) return problem;
    }
    return canonicalPartOrder(parts.map(p => p.name)) ? null : "has no matching ordered parts";
  }
  if (kind === "solution-kind") {
    if (!parts.every(p => p && typeof p === "object") || !isDiscriminantAnswer(parts)) return "has no matching discriminant and solution classification";
    for (const part of parts) {
      const problem = answerPartProblem(part, part.kind);
      if (problem) return problem;
    }
    return null;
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
