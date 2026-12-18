import { mayaPackageCheck } from "@/lib/maya/session";
import { equivalent, hasOperation, operationResult, type QuestionPackage } from "@/lib/question-package";
import { templateAnswer } from "@/lib/question-package-template";
import { readSpotItem } from "./spot-item";
import { deriveMissingNumber } from "./missing-number";
import { deriveOneStep } from "./one-step";
import { derivePlaceValue } from "./place-value";
import { derivePattern } from "./pattern";
import { TEACHING_SOURCE } from "./limits";

function underlyingQuestion(pkg: QuestionPackage): QuestionPackage | null {
  const item = pkg.item;
  const fix = item?.regions.find((r) => r.id === "fix");
  const check = item?.checks.find((c) => c.kind === "template");
  if (!item || fix?.kind !== "box" || !check) return null;
  return { ...pkg, item: { ...item, format: "write-number", regions: [{ ...fix, label: null }], checks: [check] } };
}

const UNDERLYING: readonly ((printed: QuestionPackage) => QuestionPackage | null)[] = [deriveMissingNumber, deriveOneStep, derivePlaceValue, derivePattern];

export function deriveSpotError(printed: QuestionPackage): QuestionPackage | null {
  if (printed.operation !== null || printed.answer !== null || printed.easierExample !== null || printed.steps.length > 0) return null;
  const spot = readSpotItem(printed);
  const question = spot ? underlyingQuestion(printed) : null;
  if (!spot || !question) return null;
  for (const derive of UNDERLYING) {
    const made = derive(structuredClone(question));
    if (!made || !hasOperation(made)) continue;
    const result = operationResult(made.operation);
    if (result.type !== "number" || !equivalent(made.answer.value, result)) continue;
    const key = templateAnswer(spot.source);
    if (!("answer" in key) || key.answer !== String(result.value) || spot.fix !== result.value) continue;
    const holds = result.value === spot.shown;
    if (spot.right !== (holds ? "Yes" : "No") || (key.answer === String(spot.shown)) !== holds) continue;
    const shownWrong = holds ? [] : [{ value: { type: "number" as const, value: spot.shown }, cause: "spot-shown", description: "Takes the answer given as right.", step: null }];
    const teaching: QuestionPackage = {
      ...printed,
      operationSource: TEACHING_SOURCE,
      operation: made.operation,
      answer: made.answer,
      steps: made.steps,
      wrongAnswers: [...shownWrong, ...made.wrongAnswers.filter((w) => !equivalent(w.value, { type: "number", value: spot.shown }))],
      easierExample: made.easierExample,
    };
    if (mayaPackageCheck(teaching).ok) return teaching;
  }
  return null;
}
