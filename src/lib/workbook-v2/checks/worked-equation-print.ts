import { PRINT_RULES, isCheckedLinear, isWorkedPolynomial, type BookItem, type PageModel, type Region } from "../contract";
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
  const checked = isCheckedLinear(page.template);
  const [prompt, ...rest] = question.ink;
  const answerLine = checked ? rest.slice(0, -1) : rest;
  const cue = checked ? rest.at(-1) : undefined;
  const [variable, equals] = expression ? [undefined, answerLine[0]] : answerLine;
  const labelMark = label?.ink[0];
  const written = prompt?.kind === "math" && expression ? notationText(prompt.notation) : prompt?.kind === "text" ? prompt.text : null;
  if (!area || !labelMark || !work || !prompt || written === null || equals?.kind !== "text" || equals.text !== "=" ||
      answerLine.length !== (expression ? 1 : 2) || (!expression && (variable?.kind !== "text" || variable.text !== "x")) ||
      written + (expression ? "=" : ", x=") !== faceText(item.face)) {
    tell(`question ${item.number} must print its full prompt above the answer line`);
    return;
  }
  if (checked && (cue?.kind !== "text" || cue.text !== "Check:" || cue.role !== PRINTED_ROLES.tokens ||
      !variable || right(cue.rect) >= variable.rect.x ||
      !near(worksheetMathBaseline(cue.rect), worksheetMathBaseline(equals.rect)))) {
    tell(`question ${item.number} needs a visible substitution check cue outside the scan reach`);
  }
  if ([labelMark, prompt, ...answerLine].some(mark => !("role" in mark) || mark.role !== PRINTED_ROLES.tokens) ||
      right(labelMark.rect) + WORKSHEET_MATH_GAP > prompt.rect.x + EPSILON ||
      (page.leftAnchored ? !matchesEquationLabelGap(labelMark.rect, prompt.rect.x) : !near(right(prompt.rect), right(question.rect) - WORKSHEET_MATH_GAP)) ||
      !near(right(equals.rect) + worksheetAnswerGap("=", page.fullEqualsClearance), area.answer.x) ||
      !near(worksheetMathBaseline(equals.rect), area.answer.y + area.answer.h / 2 + WORKSHEET_MATH_ROW_BASELINE) ||
      (variable && (!near(right(variable.rect) + WORKSHEET_MATH_GAP, equals.rect.x) ||
        !near(worksheetMathBaseline(variable.rect), worksheetMathBaseline(equals.rect))))) {
    tell(`question ${item.number} must align its prompt and keep the required gap before the answer box`);
  }
  if (bottom(prompt.rect) > area.reach.y + EPSILON || work.rect.y < bottom(area.reach) - EPSILON ||
      work.rect.h < 3 * PRINT_RULES.workLine - EPSILON) {
    tell(`question ${item.number} needs three lines of working separated from the equation and scan reach`);
  }
}
