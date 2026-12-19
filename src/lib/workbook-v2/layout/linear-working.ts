import { CONTENT_WIDTH, LEFT_WORKED_LINEAR, PRINT_RULES, WORKED_LINEAR_EQUATIONS, isCheckedLinear, isWorkedPolynomial, isExampleTemplate, faceTokenText, type Ink, type BookItem, type Side } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { rect } from "../page-geometry";
import { expressionHolds, fullWidthMathPlaces } from "./expression-places";
import { frame } from "./page-frame";
import { exampleBox } from "./variants";
import type { PageTemplate, TokenPlace } from "./template-types";
import { WORKSHEET_MATH_GAP, WORKSHEET_MATH_ROW_BASELINE, worksheetAnswerGap, worksheetMathText, worksheetMathWidth } from "./worksheet-math-ink";
import { REFERENCE_LABEL_GAP } from "./reference-label-gap";

const ROWS = 4;
const PROMPT_HEIGHT = 88;
const EQUATION_BASELINE = 19;
const ANSWER_TOP = 37;
const CHECKED_ANSWER_TOP = 32;
const CHECKED_PROMPT_HEIGHT = CHECKED_ANSWER_TOP + PRINT_RULES.answer.minHeight + PRINT_RULES.reach.bottom;
const POLYNOMIAL_TOP = 86;
const POLYNOMIAL_NOTATION_HEIGHT = 39.5;
const POLYNOMIAL_ANSWER_TOP = POLYNOMIAL_NOTATION_HEIGHT + PRINT_RULES.reach.top;
const POLYNOMIAL_PROMPT_HEIGHT = Math.ceil(POLYNOMIAL_ANSWER_TOP + PRINT_RULES.answer.minHeight + PRINT_RULES.reach.bottom);
const LONG_ANSWER_CHARACTERS = 24;
const ANSWER_LABEL_SUFFIX = ", x";
const PROMPT_CHARACTERS = Math.ceil(CONTENT_WIDTH / worksheetMathWidth("0")) + ANSWER_LABEL_SUFFIX.length;

export function linearWorkingPlaces(side: Side, count: number, id = WORKED_LINEAR_EQUATIONS): TokenPlace[] {
  const polynomial = isWorkedPolynomial(id);
  const checked = isCheckedLinear(id);
  const example = isExampleTemplate(id) ? exampleBox(side, checked ? "fraction" : undefined) : undefined;
  const top = example ? example.y + example.h + (checked ? 2 : PRINT_RULES.frame.gap) : polynomial ? POLYNOMIAL_TOP : undefined;
  const places = fullWidthMathPlaces(side, count, polynomial ? POLYNOMIAL_PROMPT_HEIGHT : checked ? CHECKED_PROMPT_HEIGHT : PROMPT_HEIGHT, false, top);
  return places.map(place => ({
    ...place, linearWork: polynomial ? "expression" : checked ? "check" : true,
    ...((id === LEFT_WORKED_LINEAR || checked) && { leftWorking: true }),
  }));
}

export function linearWorkingTemplate(id = WORKED_LINEAR_EQUATIONS): PageTemplate<TokenPlace> {
  const side = (side: Side) => {
    const example = isExampleTemplate(id) ? exampleBox(side, isCheckedLinear(id) ? "fraction" : undefined) : undefined;
    return { frame: frame(side), places: linearWorkingPlaces(side, example && !isCheckedLinear(id) ? 3 : ROWS, id), ...(example && { example }) };
  };
  const width = isWorkedPolynomial(id) ? LONG_ANSWER_CHARACTERS : "thousandths".length;
  return {
    id, ...((id === LEFT_WORKED_LINEAR || isCheckedLinear(id)) && { leftAnchored: true }),
    faces: ["equation"], holds: { ...expressionHolds(width), "characters in a number": PROMPT_CHARACTERS },
    sides: { front: side("front"), back: side("back") },
  };
}

export function placeLinearWork(place: TokenPlace, { face, answer: key, number }: Pick<BookItem, "face" | "answer" | "number">) {
  if (face.kind !== "equation" || face.tokens.length !== 3 || key.parts.length !== 1) return null;
  const expression = place.linearWork === "expression";
  const name = expression ? "answer" : "x";
  if (key.parts[0].name !== name) return null;
  const [prompt, equals, blank] = face.tokens;
  if ("blank" in prompt || !("text" in equals) || equals.text !== "=" || !("blank" in blank) || blank.blank !== name) return null;
  if (!expression && (!("text" in prompt) || !prompt.text.endsWith(ANSWER_LABEL_SUFFIX))) return null;
  const base = place.forms[0]?.at(-1)?.area;
  const { slot, work } = place;
  if (!base || !work) return null;
  const text = faceTokenText(prompt);
  const equation = expression ? text : text.slice(0, -ANSWER_LABEL_SUFFIX.length);
  const label = worksheetMathText(`(${number})`, slot.x, slot.y + EQUATION_BASELINE);
  const labelEnd = label.rect.x + label.rect.w;
  const left = labelEnd + (place.leftAnchored ? REFERENCE_LABEL_GAP.equation : WORKSHEET_MATH_GAP);
  const limit = slot.x + slot.w - WORKSHEET_MATH_GAP - worksheetMathWidth(equation);
  if (limit < left) return null;
  const x = place.leftAnchored ? left : limit;
  const w = expression ? LONG_ANSWER_CHARACTERS * PRINT_RULES.answer.perCharacter + PRINT_RULES.answer.extra : base.answer.w;
  const checked = place.linearWork === "check";
  const answer = place.leftWorking
    ? { ...base.answer, x: slot.x + (checked ? 250 : 72), y: slot.y + (checked ? CHECKED_ANSWER_TOP : ANSWER_TOP),
      w: Math.max(PRINT_RULES.answer.minWidth, PRINT_RULES.answer.extra + PRINT_RULES.answer.perCharacter * key.parts[0].value.length) }
    : { ...base.answer, x: base.answer.x + base.answer.w - w, w, y: slot.y + (expression ? POLYNOMIAL_ANSWER_TOP : ANSWER_TOP) };
  const reach = rect(
    answer.x - WORKSHEET_MATH_GAP, answer.y - PRINT_RULES.reach.top,
    answer.w + WORKSHEET_MATH_GAP + PRINT_RULES.reach.right, answer.h + PRINT_RULES.reach.top + PRINT_RULES.reach.bottom,
  );
  const equalsLeft = answer.x - worksheetAnswerGap("=", place.fullEqualsClearance) - worksheetMathWidth("=");
  const axis = answer.y + answer.h / 2 + WORKSHEET_MATH_ROW_BASELINE;
  const equationInk: Ink = "notation" in prompt
    ? { kind: "math", role: PRINTED_ROLES.tokens, notation: prompt.notation, align: place.leftAnchored ? "left" : "right",
      rect: rect(x, slot.y, worksheetMathWidth(equation), POLYNOMIAL_NOTATION_HEIGHT) }
    : worksheetMathText(equation, x, slot.y + EQUATION_BASELINE);
  const ink = [equationInk,
    ...(expression ? [] : [worksheetMathText("x", equalsLeft - WORKSHEET_MATH_GAP - worksheetMathWidth("x"), axis)]),
    worksheetMathText("=", equalsLeft, axis),
    ...(checked ? [worksheetMathText("Check:", left, axis)] : []),
  ];
  const question = rect(left, slot.y, slot.x + slot.w - left, expression ? POLYNOMIAL_PROMPT_HEIGHT : checked ? CHECKED_PROMPT_HEIGHT : PROMPT_HEIGHT);
  return { label, ink, area: { answer, reach }, question, work, name };
}
