import {
  checkQuestionPackage, operationProblem, operationResult, sameValue, workedSteps,
  type AnswerValue, type Operation, type QuestionPackage,
} from "@/lib/question-package";
import { templateAnswer, templateAnswerValue, templateNumbers, type TemplateSource } from "@/lib/question-package-template";

export interface TopicExample {
  text: string;
  operation: Operation;
}

export function boxTemplate(pkg: QuestionPackage, format: string): { source: TemplateSource; key: AnswerValue; values: Record<string, number> } | null {
  const item = pkg.item;
  if (!item || !item.scorable || item.format !== format || item.error !== null || item.checks.length !== 1) return null;
  const check = item.checks[0];
  if (check.kind !== "template") return null;
  const answer = templateAnswer(check.source);
  if (!("answer" in answer)) return null;
  const key = templateAnswerValue(answer.answer);
  const box = item.regions.find((r) => r.id === check.region);
  if (box?.kind !== "box" || !box.answer || !sameValue(box.answer, key)) return null;
  const values = templateNumbers(check.source);
  return values ? { source: check.source, key, values } : null;
}

export function withTopicOperation(printed: QuestionPackage, operation: Operation, answer: AnswerValue, example: TopicExample): QuestionPackage | null {
  if (operationProblem(operation) || operationProblem(example.operation)) return null;
  if (!sameValue(operationResult(operation), answer) || answer.type !== "number") return null;
  const candidate: QuestionPackage = {
    ...printed,
    operation,
    answer: { value: answer, accepted: [], unit: null },
    steps: workedSteps(operation),
    wrongAnswers: [{ value: { type: "number", value: answer.value + 1 }, cause: "calculation", description: "Gives a different result.", step: null }],
    easierExample: { text: example.text, operation: example.operation, answer: operationResult(example.operation), steps: workedSteps(example.operation) },
  };
  return checkQuestionPackage(candidate).ok ? candidate : null;
}
