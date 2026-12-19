import type { Operation, QuestionPackage } from "@/lib/question-package";
import { expressionOperation, FORM_PARTS, printedOperation, printedRelationships, type PrintedForm } from "@/lib/workbook-maya-operation";
import { agreedAnswer } from "./agreement";
import { withShapedExample } from "./examples";
import { MAYA_TEACHING_LIMITS } from "./limits";

const { WORDS, ACTOR, SUBJECT, THINGS, n } = FORM_PARTS;
const PLACE = `(?<place>${WORDS})`;
const expression = (text: string) => expressionOperation(text);

export const MULTI_STEP_FORMS: readonly PrintedForm[] = [
  [`${ACTOR}'s ${WORDS} has ${n("a")} boxes with ${n("b")} ${THINGS} in each\\. It sells ${n("c")} \\k<things>\\. How many \\k<things> are left\\?`, v => expression(`${v.a} * ${v.b} - ${v.c}`)],
  [`A ${WORDS} orders ${n("a")} boxes of ${n("b")} ${THINGS} and ${n("c")} boxes of ${n("d")} \\k<things>\\. How many \\k<things> is that in all\\?`, v => expression(`${v.a} * ${v.b} + ${v.c} * ${v.d}`)],
  [`${ACTOR}'s town has ${n("a")} people\\. ${n("b")} people move in and ${n("c")} people move away\\. How many people live in the town now\\?`, v => expression(`${v.a} + ${v.b} - ${v.c}`)],
  [`${ACTOR}'s ${PLACE} packs ${n("a")} ${THINGS} each day for ${n("b")} days\\. It sells ${n("c")} \\k<things>\\. How many \\k<things> does the \\k<place> have now\\?`, v => expression(`${v.a} * ${v.b} - ${v.c}`)],
  [`${ACTOR}'s ${PLACE} collects ${n("a")} ${THINGS} for recycling\\. It collects ${n("b")} more and sends ${n("c")} away\\. How many \\k<things> does the \\k<place> have now\\?`, v => expression(`${v.a} + ${v.b} - ${v.c}`)],
  [`A game gives ${n("a")} points for each level\\. ${ACTOR} plays ${n("b")} levels, then loses ${n("c")} points\\. How many points does \\k<who> have now\\?`, v => expression(`${v.a} * ${v.b} - ${v.c}`)],
  [`${ACTOR}'s (?:${WORDS} )?code is ${n("a")}\\. ${SUBJECT} adds ${n("b")} to it, then takes ${n("c")} off\\. What is the new code\\?`, v => expression(`${v.a} + ${v.b} - ${v.c}`)],
  [`A food bank had ${n("a")} cans, received ${n("b")} more, then gave out ${n("c")}\\. How many cans are left\\?`, v => expression(`${v.a} + ${v.b} - ${v.c}`)],
];
const RELATIONSHIPS = printedRelationships(MULTI_STEP_FORMS);

export function multiStepOperation(printed: QuestionPackage): Operation | null {
  const operation = printedOperation(printed.text, RELATIONSHIPS);
  if (operation?.kind !== "evaluate" || operation.values !== undefined) return null;
  return agreedAnswer(printed, operation, "result") ? operation : null;
}

export function deriveMultiStep(printed: QuestionPackage): QuestionPackage | null {
  const operation = multiStepOperation(printed);
  const agreed = operation && agreedAnswer(printed, operation, "result");
  if (!operation || !agreed) return null;
  return withShapedExample(printed, operation, agreed.answer, MAYA_TEACHING_LIMITS);
}
