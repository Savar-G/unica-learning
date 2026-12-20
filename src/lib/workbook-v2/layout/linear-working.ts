import { CONTENT_WIDTH, PRINT_RULES, POLYNOMIAL_EXAMPLE_FOUR, WORKED_LINEAR_EQUATIONS, isWorkedPolynomial, isExampleTemplate, faceTokenText, type Ink, type BookItem, type Side } from "../contract";
import { notationText } from "../notation";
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
const POLYNOMIAL_TOP = 86;
const POLYNOMIAL_NOTATION_HEIGHT = 39.5;
const POLYNOMIAL_ANSWER_TOP = POLYNOMIAL_NOTATION_HEIGHT + PRINT_RULES.reach.top;
const POLYNOMIAL_PROMPT_HEIGHT = Math.ceil(POLYNOMIAL_ANSWER_TOP + PRINT_RULES.answer.minHeight + PRINT_RULES.reach.bottom);
const LONG_ANSWER_CHARACTERS = 24;
const ANSWER_LABEL_SUFFIX = ", x";
const PROMPT_CHARACTERS = Math.ceil(CONTENT_WIDTH / worksheetMathWidth("0")) + ANSWER_LABEL_SUFFIX.length;

export function linearWorkingPlaces(side: Side, count: number, id = WORKED_LINEAR_EQUATIONS): TokenPlace[] {
  const polynomial = isWorkedPolynomial(id);
  const example = isExampleTemplate(id) ? exampleBox(side) : undefined;
  const top = example ? example.y + example.h + PRINT_RULES.frame.gap : polynomial ? POLYNOMIAL_TOP : undefined;
  const places = fullWidthMathPlaces(side, count, polynomial ? POLYNOMIAL_PROMPT_HEIGHT : PROMPT_HEIGHT, false, top);
  if (id === POLYNOMIAL_EXAMPLE_FOUR) {
    return places.map(place => ({
      ...place,
      linearWork: "expression",
      work: { ...place.work!, x: place.slot.x + CONTENT_WIDTH * 0.61, y: place.slot.y,
        w: CONTENT_WIDTH * 0.39, h: 3 * PRINT_RULES.workLine },
    }));
  }
  return places.map(place => ({
    ...place, linearWork: polynomial ? "expression" : true,
  }));
}

export function linearWorkingTemplate(id = WORKED_LINEAR_EQUATIONS): PageTemplate<TokenPlace> {
  const side = (side: Side) => {
    const example = isExampleTemplate(id) ? exampleBox(side) : undefined;
    return { frame: frame(side), places: linearWorkingPlaces(side, example && id !== POLYNOMIAL_EXAMPLE_FOUR ? 3 : ROWS, id), ...(example && { example }) };
  };
  const width = isWorkedPolynomial(id) ? LONG_ANSWER_CHARACTERS : "thousandths".length;
  return {
    id, faces: ["equation"], ...(id === POLYNOMIAL_EXAMPLE_FOUR && { leftAnchored: true as const }), holds: { ...expressionHolds(width), "characters in a number": PROMPT_CHARACTERS },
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
  const { slot, work, compactReview } = place;
  if (!base || !work) return null;
  const text = faceTokenText(prompt);
  const equation = expression ? text : text.slice(0, -ANSWER_LABEL_SUFFIX.length);
  const label = worksheetMathText(`(${number})`, slot.x, slot.y + EQUATION_BASELINE);
  const labelEnd = label.rect.x + label.rect.w;
  const left = labelEnd + (place.leftAnchored ? REFERENCE_LABEL_GAP.equation : WORKSHEET_MATH_GAP);
  const besideWork = expression && work.y === slot.y;
  const promptRight = (besideWork ? work.x : compactReview?.work.x ?? slot.x + slot.w) - WORKSHEET_MATH_GAP;
  const promptWidth = worksheetMathWidth(besideWork && "notation" in prompt
    ? equation.replace(/\s+|\^/g, "") : equation);
  const limit = promptRight - promptWidth;
  if (limit < left) return null;
  const x = place.leftAnchored ? left : limit;
  const w = expression ? LONG_ANSWER_CHARACTERS * PRINT_RULES.answer.perCharacter + PRINT_RULES.answer.extra : base.answer.w;
  const answer = { ...base.answer,
    x: compactReview?.answer.x ?? base.answer.x + base.answer.w - w,
    w: compactReview?.answer.w ?? w, y: slot.y + (besideWork ? work.h + PRINT_RULES.reach.top : expression ? POLYNOMIAL_ANSWER_TOP : ANSWER_TOP) };
  const reach = rect(
    answer.x - WORKSHEET_MATH_GAP, answer.y - PRINT_RULES.reach.top,
    answer.w + WORKSHEET_MATH_GAP + PRINT_RULES.reach.right, answer.h + PRINT_RULES.reach.top + PRINT_RULES.reach.bottom,
  );
  const equalsLeft = answer.x - worksheetAnswerGap("=", place.fullAdvanceClearance) - worksheetMathWidth("=");
  const axis = answer.y + answer.h / 2 + WORKSHEET_MATH_ROW_BASELINE;
  const equationInk: Ink = "notation" in prompt
    ? { kind: "math", role: PRINTED_ROLES.tokens, notation: prompt.notation, align: place.leftAnchored ? "left" : "right",
      ...(expression && notationText(prompt.notation).includes("⁄") && { compactDelimiters: true as const }),
      rect: rect(x, slot.y, place.fullAdvanceClearance && place.leftAnchored ? promptRight - x : promptWidth, POLYNOMIAL_NOTATION_HEIGHT) }
    : worksheetMathText(equation, x, slot.y + EQUATION_BASELINE);
  const ink = expression && place.leftAnchored ? [equationInk] : [equationInk,
    ...(expression ? [] : [worksheetMathText("x", equalsLeft - WORKSHEET_MATH_GAP - worksheetMathWidth("x"), axis)]),
    worksheetMathText("=", equalsLeft, axis),
  ];
  const question = rect(left, slot.y, (besideWork ? work.x : compactReview?.work.x ?? slot.x + slot.w) - left,
    besideWork ? Math.ceil(POLYNOMIAL_NOTATION_HEIGHT) : expression ? POLYNOMIAL_PROMPT_HEIGHT : PROMPT_HEIGHT);
  return { label, ink, area: { answer, reach }, question, work: compactReview?.work ?? work, name };
}
