import { isWorkingMath, MIXED_DIVISION_TEMPLATE, WORKING_MIXED, PRINT_RULES, type Rect, type Region } from "../contract";
import { WORKSHEET_MATH_GAP, WORKSHEET_MATH_ROW_BASELINE, worksheetAnswerGap, worksheetMathBaseline, worksheetMathInkRect } from "../layout/worksheet-math-ink";
import { PRINTED_ROLES } from "../type-roles";
import { EPSILON, near, right } from "./rects";
import { inlineLabelEnd, isFittedInlineFact } from "../layout/stacked-operand-rails";
import { REFERENCE_LABEL_GAP } from "../layout/reference-label-gap";

export function matchesEquationLabelGap(label: Rect, x: number): boolean {
  return Math.abs(x - right(label) - REFERENCE_LABEL_GAP.equation) <= REFERENCE_LABEL_GAP.tolerance;
}

/** Checks the answer rail and the baselines of inline and folded worksheet equations. */
export function checkCompactEquationPrint(template: string, number: number, label: Region | undefined, question: Region, answer: Rect | undefined, tell: (problem: string) => void, leftAnchored = false): void {
  const mark = label?.ink[0];
  const last = question.ink.at(-1);
  const fitted = isFittedInlineFact(question.ink);
  const start = fitted ? question.ink[0].rect.x : question.rect.x;
  if (mark?.kind !== "text" || mark.role !== PRINTED_ROLES.tokens ||
      (fitted && label ? inlineLabelEnd(label) + REFERENCE_LABEL_GAP.equation : right(mark.rect) + WORKSHEET_MATH_GAP) - EPSILON > start ||
      question.ink.some(mark => mark.kind !== "text" || mark.role !== PRINTED_ROLES.tokens)) {
    tell(`question ${number} must use the worksheet maths type and leave at least four points after its label`);
  }
  if (leftAnchored && !fitted && mark && !matchesEquationLabelGap(mark.rect, question.ink[0]?.rect.x ?? Infinity)) {
    tell(`question ${number} must start ${REFERENCE_LABEL_GAP.equation} points after its label`);
  }
  const axis = answer && answer.y + answer.h / 2 + WORKSHEET_MATH_ROW_BASELINE;
  const folded = (isWorkingMath(template) || template === WORKING_MIXED) && question.ink.some(ink => axis !== undefined && !near(worksheetMathBaseline(ink.rect), axis));
  const legacyMixed = answer && template === MIXED_DIVISION_TEMPLATE && near(right(question.rect) + WORKSHEET_MATH_GAP, answer.x);
  const clearsAnswer = answer && last?.kind === "text" && (fitted
    ? answer.x - PRINT_RULES.answer.outline / 2 - right(worksheetMathInkRect(last)) >= 3
    : (folded || leftAnchored || near(right(question.rect), right(last.rect))) &&
      (leftAnchored ? right(last.rect) + worksheetAnswerGap(last.text) <= answer.x + EPSILON
        : near(right(last.rect) + worksheetAnswerGap(last.text), answer.x)));
  if (!legacyMixed && !clearsAnswer) {
    tell(`question ${number} must clear its answer column`);
  }
  if (axis !== undefined && folded) {
    if (!mark || !last || !near(worksheetMathBaseline(last.rect), axis) ||
      question.ink.slice(0, -1).some(ink => !near(worksheetMathBaseline(ink.rect), worksheetMathBaseline(mark.rect)))) {
      tell("question " + number + " must keep its long prompt above the equals and answer line");
    }
  } else if (axis !== undefined && question.ink.some(ink => !near(worksheetMathBaseline(ink.rect), axis))) {
    tell("question " + number + " must keep its compact equation on one baseline");
  }
}
