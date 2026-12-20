import { isLeftWorkingMath, isWorkingMath, MIXED_DIVISION_TEMPLATE, WORKING_MIXED, type Rect, type Region } from "../contract";
import { WORKSHEET_MATH_GAP, WORKSHEET_MATH_ROW_BASELINE, worksheetAnswerGap, worksheetMathBaseline } from "../layout/worksheet-math-ink";
import { PRINTED_ROLES } from "../type-roles";
import { EPSILON, near, right } from "./rects";
import { REFERENCE_LABEL_GAP } from "../layout/reference-label-gap";

export function matchesEquationLabelGap(label: Rect, x: number): boolean {
  return Math.abs(x - right(label) - REFERENCE_LABEL_GAP.equation) <= REFERENCE_LABEL_GAP.tolerance;
}

export function foldedVariableCue(question: Region): boolean {
  const cue = question.ink.at(-2);
  const equals = question.ink.at(-1);
  const first = question.ink[0];
  return cue?.kind === "text" && cue.text === "x" && equals?.kind === "text" && equals.text === "=" &&
    cue.rect.y > first.rect.y && near(worksheetMathBaseline(cue.rect), worksheetMathBaseline(equals.rect));
}

export function checkCompactEquationPrint(template: string, number: number, label: Region | undefined, question: Region, answer: Rect | undefined, tell: (problem: string) => void, leftAnchored = false, fullEqualsClearance = false): void {
  const mark = label?.ink[0];
  const last = question.ink.at(-1);
  if (mark?.kind !== "text" || mark.role !== PRINTED_ROLES.tokens ||
      right(mark.rect) + WORKSHEET_MATH_GAP - EPSILON > question.rect.x ||
      question.ink.some(mark => mark.kind !== "text" || mark.role !== PRINTED_ROLES.tokens)) {
    tell(`question ${number} must use the worksheet maths type and leave at least four points after its label`);
  }
  if (leftAnchored && mark && !matchesEquationLabelGap(mark.rect, question.ink[0]?.rect.x ?? Infinity)) {
    tell(`question ${number} must start ${REFERENCE_LABEL_GAP.equation} points after its label`);
  }
  const axis = answer && answer.y + answer.h / 2 + WORKSHEET_MATH_ROW_BASELINE;
  const folded = (isWorkingMath(template) || template === WORKING_MIXED) && question.ink.some(ink => axis !== undefined && !near(worksheetMathBaseline(ink.rect), axis));
  const boxInColumn = leftAnchored && (!isLeftWorkingMath(template) || fullEqualsClearance && !folded);
  const legacyMixed = answer && template === MIXED_DIVISION_TEMPLATE && near(right(question.rect) + WORKSHEET_MATH_GAP, answer.x);
  if (!answer || (!legacyMixed && (last?.kind !== "text" || (!folded && !boxInColumn && !near(right(question.rect), right(last.rect))) ||
      (boxInColumn ? right(last.rect) + worksheetAnswerGap(last.text, fullEqualsClearance) > answer.x + EPSILON
        : !near(right(last.rect) + worksheetAnswerGap(last.text, fullEqualsClearance), answer.x))))) {
    tell(`question ${number} must clear its answer column`);
  }
  if (axis !== undefined && folded) {
    const variableCue = foldedVariableCue(question);
    if (!mark || !last || !near(worksheetMathBaseline(last.rect), axis) ||
      question.ink.slice(0, variableCue ? -2 : -1).some(ink => !near(worksheetMathBaseline(ink.rect), worksheetMathBaseline(mark.rect)))) {
      tell("question " + number + " must keep its long prompt above the equals and answer line");
    }
  } else if (axis !== undefined && question.ink.some(ink => !near(worksheetMathBaseline(ink.rect), axis))) {
    tell("question " + number + " must keep its compact equation on one baseline");
  }
}

export function inlineAnswerColumnAligned(leftEdges: readonly number[]): boolean {
  return leftEdges.length < 2 || Math.max(...leftEdges) - Math.min(...leftEdges) <= EPSILON;
}
