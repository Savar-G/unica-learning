import { isWorkingMath, MIXED_DIVISION_TEMPLATE, isMixedWorking, type Rect, type Region } from "../contract";
import { WORKSHEET_MATH_GAP, WORKSHEET_MATH_ROW_BASELINE, worksheetAnswerGap, worksheetMathBaseline } from "../layout/worksheet-math-ink";
import { PRINTED_ROLES } from "../type-roles";
import { STACKED_WORKING_EQUALS_GAP } from "../layout/stacked-working";
import { EPSILON, near, right } from "./rects";
import { REFERENCE_LABEL_GAP } from "../layout/reference-label-gap";
import { isMathVariableX } from "../layout/math-variable-ink";

export function matchesEquationLabelGap(label: Rect, x: number): boolean {
  return Math.abs(x - right(label) - REFERENCE_LABEL_GAP.equation) <= REFERENCE_LABEL_GAP.tolerance;
}

export function checkCompactEquationPrint(template: string, number: number, label: Region | undefined, question: Region, answer: Rect | undefined, tell: (problem: string) => void, leftAnchored = false, sourceLayout = false, stackedWorking = false, mathItalicX = false): void {
  const mark = label?.ink[0];
  const last = question.ink.at(-1);
  if (mark?.kind !== "text" || mark.role !== PRINTED_ROLES.tokens ||
      right(mark.rect) + WORKSHEET_MATH_GAP - EPSILON > question.rect.x ||
      question.ink.some(mark => !(stackedWorking && mark.kind === "fill") &&
        (!(mark.kind === "text" || mathItalicX && isMathVariableX(mark)) || mark.role !== PRINTED_ROLES.tokens))) {
    tell(`question ${number} must use the worksheet maths type and leave at least four points after its label`);
  }
  const working = isWorkingMath(template) || isMixedWorking(template);
  const minStart = question.ink[0]?.rect.x ?? Infinity;
  const boxInColumn = leftAnchored && !(working && sourceLayout);
  if (leftAnchored && mark && !matchesEquationLabelGap(mark.rect, minStart)) {
    tell(`question ${number} must start ${REFERENCE_LABEL_GAP.equation} points after its label`);
  }
  const axis = answer && answer.y + answer.h / 2 + WORKSHEET_MATH_ROW_BASELINE;
  const folded = working && question.ink.some(ink => axis !== undefined && !near(worksheetMathBaseline(ink.rect), axis));
  const gap = last?.kind === "text" && stackedWorking && last.text.endsWith("=")
    ? STACKED_WORKING_EQUALS_GAP : worksheetAnswerGap(last?.kind === "text" ? last.text : "", sourceLayout);
  const legacyMixed = answer && !leftAnchored && template === MIXED_DIVISION_TEMPLATE && near(right(question.rect) + WORKSHEET_MATH_GAP, answer.x);
  if (!answer || (!legacyMixed && (last?.kind !== "text" || (!folded && !boxInColumn && !near(right(question.rect), right(last.rect))) ||
      (boxInColumn ? right(last.rect) + gap > answer.x + EPSILON
        : !near(right(last.rect) + gap, answer.x))))) {
    tell(`question ${number} must clear its answer column`);
  }
  if (stackedWorking && question.ink.some(mark => mark.kind === "fill")) return;
  if (axis !== undefined && folded) {
    if (!mark || !last || !near(worksheetMathBaseline(last.rect), axis) ||
      question.ink.slice(0, -1).some(ink => !near(worksheetMathBaseline(ink.rect), worksheetMathBaseline(mark.rect)))) {
      tell("question " + number + " must keep its long prompt above the equals and answer line");
    }
  } else if (axis !== undefined && question.ink.some(ink => !near(worksheetMathBaseline(ink.rect), axis))) {
    tell("question " + number + " must keep its compact equation on one baseline");
  }
}
