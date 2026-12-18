import type { QuestionPackage } from "@/lib/question-package";
import { binary, FORM_PARTS, printedOperation, printedRelationships, type PrintedForm } from "@/lib/workbook-maya-operation";
import { agreedAnswer } from "./agreement";
import { withShapedExample } from "./examples";
import { MAYA_TEACHING_LIMITS } from "./limits";

const { WORDS, ACTOR, THINGS, n } = FORM_PARTS;
const CONTAINER = "(?<box>[a-z]+)";
const CONTAINERS = "\\k<box>(?:s|es)";

export const ONE_STEP_FORMS: readonly PrintedForm[] = [
  [`Each ${WORDS} has ${n("size")} ${THINGS}\\. ${ACTOR} has ${n("groups")} of them\\. How many \\k<things> in all\\?`, v => binary("*", +v.size, +v.groups)],
  [`${ACTOR} puts ${n("size")} ${THINGS} in each ${CONTAINER}\\. How many \\k<things> in ${n("groups")} ${CONTAINERS}\\?`, v => binary("*", +v.size, +v.groups)],
  [`${ACTOR} has ${n("a")} ${THINGS} and gives ${n("b")} away\\. How many \\k<things> are left\\?`, v => binary("-", +v.a, +v.b)],
  [`A ${CONTAINER} holds ${n("a")} ${THINGS}\\. ${ACTOR} takes out ${n("b")}\\. How many \\k<things> are left in the \\k<box>\\?`, v => binary("-", +v.a, +v.b)],
  [`${ACTOR} collected ${n("a")} ${THINGS} and a friend collected ${n("b")}\\. How many \\k<things> is that in all\\?`, v => binary("+", +v.a, +v.b)],
];
const RELATIONSHIPS = printedRelationships(ONE_STEP_FORMS);

const ONE_STEP: readonly string[] = ["add", "subtract", "multiply"];

export function deriveOneStep(printed: QuestionPackage): QuestionPackage | null {
  const operation = printedOperation(printed.text, RELATIONSHIPS);
  if (!operation || !ONE_STEP.includes(operation.kind)) return null;
  const agreed = agreedAnswer(printed, operation, "one-step");
  if (!agreed) return null;
  return withShapedExample(printed, operation, agreed.answer, MAYA_TEACHING_LIMITS);
}
