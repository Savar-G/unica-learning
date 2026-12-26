import type { AnswerValue, OperationPackage } from "@/lib/question-package";
import { readOptionsFor, rightForQuestion } from "./fractions";
import { readAnswer, valuesIn, type ReadOptions } from "./numbers";

export function partOfRemainder(pkg: OperationPackage, value: AnswerValue | null): boolean {
  const answer = pkg.answer.value;
  return answer.type === "remainder" && value?.type === "number" && (value.value === answer.quotient || value.value === answer.remainder);
}

export function otherRemainder(pkg: OperationPackage, text: string, options: ReadOptions = readOptionsFor(pkg)): boolean {
  if (pkg.answer.value.type !== "remainder" || text.includes("?")) return false;
  const { final, sure } = readAnswer(text, options);
  if (final?.type !== "remainder" || !sure || rightForQuestion(pkg, final)) return false;
  if (pkg.steps.some((st) => st.kind === "divide-digit" && st.quotient === final.quotient && st.remainder === final.remainder)) return false;
  const values = valuesIn(text, options);
  const others = values.filter((v) => v.type !== "remainder");
  const operands = pkg.operation.operands as unknown[];
  const restated = others.length === 2 && others.every((v, i) => v.type === "number" && v.value === operands[i]);
  return values.length - others.length === 1 && (others.length === 0 || restated);
}
