import { POLYNOMIAL_EXAMPLE_FOUR, PRINT_RULES, isWorkedPolynomial, type BookItem, type PageModel, type Region } from "../contract";
import { worksheetAnswerGap, worksheetMathBaseline, WORKSHEET_MATH_GAP, WORKSHEET_MATH_ROW_BASELINE } from "../layout/worksheet-math-ink";
import { notationText } from "../notation";
import { PRINTED_ROLES } from "../type-roles";
import { faceText, type Area } from "./face-print";
import { bottom, EPSILON, near, right } from "./rects";
import { matchesEquationLabelGap } from "./compact-equation-print";

export function workedEquationPrint(
  page: PageModel, item: BookItem, question: Region, label: Region | undefined, work: Region | undefined,
  areas: ReadonlyMap<string, Area>, tell: (problem: string) => void,
): void {
  const expression = isWorkedPolynomial(page.template);
  const area = areas.get(expression ? "answer" : "x");
  const [prompt, ...answerLine] = question.ink;
  const [variable, equals] = expression ? [undefined, answerLine[0]] : answerLine;
  const labelMark = label?.ink[0];
  const written = prompt?.kind === "math" && expression ? notationText(prompt.notation) : prompt?.kind === "text" ? prompt.text : null;
  const separateAnswer = expression && page.leftAnchored;
  const usesEquals = equals?.kind === "text" && equals.text === "=";
  const expectedMarks = separateAnswer ? 0 : expression ? 1 : 2;
  if (!area || !labelMark || !work || !prompt || written === null || (!separateAnswer && !usesEquals) ||
      answerLine.length !== expectedMarks || (!expression && (variable?.kind !== "text" || variable.text !== "x")) ||
      written + (expression ? "=" : ", x=") !== faceText(item.face)) {
    tell(`question ${item.number} must print its full prompt above the answer line`);
    return;
  }
  if ([labelMark, prompt, ...answerLine].some(mark => !("role" in mark) || mark.role !== PRINTED_ROLES.tokens) ||
      right(labelMark.rect) + WORKSHEET_MATH_GAP > prompt.rect.x + EPSILON ||
      (page.leftAnchored ? !matchesEquationLabelGap(labelMark.rect, prompt.rect.x) : !near(right(prompt.rect), right(question.rect) - WORKSHEET_MATH_GAP)) ||
      (equals && (!near(right(equals.rect) + worksheetAnswerGap("=", page.fullAdvanceClearance), area.answer.x) ||
        !near(worksheetMathBaseline(equals.rect), area.answer.y + area.answer.h / 2 + WORKSHEET_MATH_ROW_BASELINE) ||
        (variable && (!near(right(variable.rect) + WORKSHEET_MATH_GAP, equals.rect.x) ||
          !near(worksheetMathBaseline(variable.rect), worksheetMathBaseline(equals.rect))))))) {
    tell(`question ${item.number} must align its prompt and keep the four-point gap before the answer box`);
  }
  const workMisplaced = page.template === POLYNOMIAL_EXAMPLE_FOUR
    ? work.rect.x < right(prompt.rect) + WORKSHEET_MATH_GAP - EPSILON || bottom(work.rect) > area.reach.y + EPSILON
    : page.compactReview && item.number === 1
      ? work.rect.x < right(area.reach) + WORKSHEET_MATH_GAP - EPSILON
      : work.rect.y < bottom(area.reach) - EPSILON;
  if (bottom(prompt.rect) > area.reach.y + EPSILON || workMisplaced ||
      work.rect.h < 3 * PRINT_RULES.workLine - EPSILON) {
    tell(`question ${item.number} needs three lines of working separated from the equation and scan reach`);
  }
}
