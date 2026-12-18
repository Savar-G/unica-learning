import {
  operationProblem, operationResult, sameValue,
  type AnswerValue, type Operation, type QuestionPackage,
} from "@/lib/question-package";
import { templateAnswer, templateAnswerValue, templateNumbers, type TemplateSource } from "@/lib/question-package-template";
import { hasPrintedOperands } from "@/lib/workbook-maya-operation";
import { MAYA_TEACHING_LIMITS } from "./limits";

const FORMATS: readonly string[] = ["show-work", "write-number", "tick-and-number"];

const SIGNS: Partial<Record<Operation["kind"], string>> = { add: "+", subtract: "−", multiply: "×", divide: "÷" };

const TEMPLATE_SIGNS: Partial<Record<Operation["kind"], string>> = { add: "+", subtract: "-", multiply: "*" };

const BINARY = /^([A-Za-z][A-Za-z0-9_]*) ([+*-]) ([A-Za-z][A-Za-z0-9_]*)$/;

export interface Agreed {
  answer: AnswerValue;
  source: TemplateSource;
}

export function agreedAnswer(pkg: QuestionPackage, operation: Operation, shape: "one-step" | "result"): Agreed | null {
  const item = pkg.item;
  if (!item || !item.scorable || !FORMATS.includes(item.format) || item.error !== null) return null;
  const templates = item.checks.filter(c => c.kind === "template");
  const choices = item.checks.filter(c => c.kind === "template-choice");
  if (templates.length !== 1 || templates[0].kind !== "template") return null;
  if (item.checks.length !== 1 + choices.length || choices.length !== (item.format === "tick-and-number" ? 1 : 0)) return null;
  const check = templates[0];
  const key = templateAnswer(check.source);
  if (!("answer" in key)) return null;
  const answer = templateAnswerValue(key.answer);
  if (answer.type !== "number") return null;
  if (operationProblem(operation, MAYA_TEACHING_LIMITS) || !sameValue(operationResult(operation), answer)) return null;
  const box = item.regions.find(r => r.id === check.region);
  if (box?.kind !== "box" || !box.answer || !sameValue(box.answer, answer)) return null;
  if (!hasPrintedOperands(operation, pkg.text)) return null;
  for (const choice of choices) {
    if (choice.kind !== "template-choice") return null;
    const sign = SIGNS[operation.kind];
    const ticked = templateAnswer(choice.source);
    const region = item.regions.find(r => r.id === choice.region);
    if (!sign || !("answer" in ticked) || ticked.answer !== sign || region?.kind !== "choice" || region.answer !== sign) return null;
  }
  if (shape === "one-step" && !sameOperation(check.source, operation)) return null;
  return { answer, source: check.source };
}

function sameOperation(source: TemplateSource, operation: Operation): boolean {
  const sign = TEMPLATE_SIGNS[operation.kind];
  const match = BINARY.exec(source.answer.trim());
  const values = templateNumbers(source);
  if (!sign || !match || match[2] !== sign || !values || !Object.hasOwn(values, match[1]) || !Object.hasOwn(values, match[3])) return false;
  const [a, b] = operation.operands as [number, number];
  const [x, y] = [values[match[1]], values[match[3]]];
  return (x === a && y === b) || (sign !== "-" && x === b && y === a);
}
