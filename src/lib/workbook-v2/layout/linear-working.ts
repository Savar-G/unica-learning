import { CONTENT_WIDTH, PRINT_RULES, WORKED_LINEAR_EQUATIONS, type BookItem, type Side } from "../contract";
import { rect } from "../page-geometry";
import { expressionHolds, fullWidthMathPlaces } from "./expression-places";
import { frame } from "./page-frame";
import type { PageTemplate, TokenPlace } from "./template-types";
import { WORKSHEET_MATH_GAP, WORKSHEET_MATH_ROW_BASELINE, worksheetAnswerGap, worksheetMathText, worksheetMathWidth } from "./worksheet-math-ink";
import { REFERENCE_LABEL_GAP } from "./reference-label-gap";

const ROWS = 4;
const PROMPT_HEIGHT = 88;
const EQUATION_BASELINE = 19;
const ANSWER_TOP = 37;
const ANSWER_LABEL_SUFFIX = ", x";
// Admission uses a loose character budget. The place checks the complete prompt in points.
const PROMPT_CHARACTERS = Math.ceil(CONTENT_WIDTH / worksheetMathWidth("0")) + ANSWER_LABEL_SUFFIX.length;

export function linearWorkingPlaces(side: Side, count: number): TokenPlace[] {
  return fullWidthMathPlaces(side, count, PROMPT_HEIGHT).map(place => ({ ...place, linearWork: true }));
}

export function linearWorkingTemplate(): PageTemplate<TokenPlace> {
  const side = (side: Side) => ({ frame: frame(side), places: linearWorkingPlaces(side, ROWS) });
  return {
    id: WORKED_LINEAR_EQUATIONS, faces: ["equation"], holds: { ...expressionHolds("thousandths".length), "characters in a number": PROMPT_CHARACTERS },
    sides: { front: side("front"), back: side("back") },
  };
}

/** Put the complete equality above its x box so a long grouped equation can use the whole row at worksheet type size. */
export function placeLinearWork(place: TokenPlace, { face, answer: key, number }: Pick<BookItem, "face" | "answer" | "number">) {
  if (face.kind !== "equation" || face.tokens.length !== 3 || key.parts.length !== 1 || key.parts[0].name !== "x") return null;
  const [prompt, equals, blank] = face.tokens;
  if (!("text" in prompt) || !prompt.text.endsWith(ANSWER_LABEL_SUFFIX) || !("text" in equals) || equals.text !== "=" ||
      !("blank" in blank) || blank.blank !== "x") return null;
  const base = place.forms[0]?.at(-1)?.area;
  const { slot, work } = place;
  if (!base || !work) return null;
  const equation = prompt.text.slice(0, -ANSWER_LABEL_SUFFIX.length);
  const label = worksheetMathText(`(${number})`, slot.x, slot.y + EQUATION_BASELINE);
  const labelEnd = label.rect.x + label.rect.w;
  const left = labelEnd + (place.leftAnchored ? REFERENCE_LABEL_GAP.equation : WORKSHEET_MATH_GAP);
  const limit = slot.x + slot.w - WORKSHEET_MATH_GAP - worksheetMathWidth(equation);
  if (limit < left) return null;
  const x = place.leftAnchored ? left : limit;
  const answer = { ...base.answer, y: slot.y + ANSWER_TOP };
  const reach = rect(
    answer.x - WORKSHEET_MATH_GAP, answer.y - PRINT_RULES.reach.top,
    answer.w + WORKSHEET_MATH_GAP + PRINT_RULES.reach.right, answer.h + PRINT_RULES.reach.top + PRINT_RULES.reach.bottom,
  );
  const equalsLeft = answer.x - worksheetAnswerGap("=") - worksheetMathWidth("=");
  const axis = answer.y + answer.h / 2 + WORKSHEET_MATH_ROW_BASELINE;
  const ink = [
    worksheetMathText(equation, x, slot.y + EQUATION_BASELINE),
    worksheetMathText("x", equalsLeft - WORKSHEET_MATH_GAP - worksheetMathWidth("x"), axis),
    worksheetMathText("=", equalsLeft, axis),
  ];
  const question = rect(left, slot.y, slot.x + slot.w - left, PROMPT_HEIGHT);
  return { label, ink, area: { answer, reach }, question, work };
}
