import { checkQuestionPackage, hasOperation, type QuestionPackage } from "@/lib/question-package";
import { heldReason, mayaPackageCheck, TEACHABLE_KINDS } from "@/lib/maya";
import { printedWorkbookQuestion } from "@/lib/workbook-maya-operation";
import { TEACHING_SOURCE } from "./limits";
import { deriveOneStep } from "./one-step";
import { deriveMultiStep } from "./multi-step";
import { deriveComparison } from "./comparison";
import { derivePattern } from "./pattern";
import { derivePlaceValue } from "./place-value";
import { deriveSpotError } from "./spot-error";
import { deriveMissingNumber } from "./missing-number";
import { claimTeaching } from "./claim";
import { deriveDieCount } from "./die-count";
import { derivePerimeter } from "./perimeter";
import { deriveSymmetry } from "./symmetry";
import { TOPIC_DERIVERS } from "./topic-derivers";

export type Deriver = (printed: QuestionPackage) => QuestionPackage | null;

const DERIVERS: readonly Deriver[] = [
  deriveComparison,
  derivePattern,
  deriveMissingNumber,
  deriveOneStep,
  deriveMultiStep,
  derivePlaceValue,
  deriveSpotError,
  claimTeaching,
  deriveDieCount,
  deriveSymmetry,
  derivePerimeter,
  ...TOPIC_DERIVERS,
];

const TEACHING_FIELDS: readonly (keyof QuestionPackage)[] = ["operation", "answer", "steps", "wrongAnswers", "easierExample", "stepsVersion", "operationSource"];
const TEACHING_FIELD_SET: ReadonlySet<string> = new Set(TEACHING_FIELDS);

export function teachingPackage(stored: unknown): unknown {
  const base = marked(stored) ? printedWorkbookQuestion(stored as QuestionPackage) : stored;
  const check = checkQuestionPackage(base);
  if (!check.ok || hasOperation(check.package) || check.package.ref.source !== "workbook") return base;
  const printed = printedWorkbookQuestion(check.package);
  for (const derive of DERIVERS) {
    const made = derive(structuredClone(printed));
    if (!made) continue;
    const teaching: QuestionPackage = { ...made, operationSource: TEACHING_SOURCE };
    if (samePrinted(teaching, printed) && hasOperation(teaching) && mayaPackageCheck(teaching).ok && exampleFits(teaching)) return teaching;
  }
  return base;
}

function exampleFits(p: QuestionPackage): boolean {
  if (!p.operation || !p.easierExample || p.easierExample.operation.kind !== p.operation.kind) return false;
  return !TEACHABLE_KINDS.includes(p.operation.kind) || heldReason(p) === null;
}

const marked = (raw: unknown) => typeof raw === "object" && raw !== null && (raw as { operationSource?: unknown }).operationSource === TEACHING_SOURCE;

function samePrinted(made: QuestionPackage, printed: QuestionPackage): boolean {
  const strip = (p: QuestionPackage) => Object.fromEntries(Object.entries(p).filter(([k]) => !TEACHING_FIELD_SET.has(k)));
  return sameData(strip(made), strip(printed));
}

function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter(k => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter(k => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && sameData((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
