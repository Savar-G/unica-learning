import { CONTENT_WIDTH, contentLeft, EXAMPLE_WORKING_MATH, EXAMPLE_LEFT_WORKING_MATH, LEFT_WORKING_MATH, PRINT_RULES, WORKING_MATH, type Side } from "../contract";
import { rect } from "../page-geometry";
import { ROWS_BOTTOM } from "./beside-frame";
import { EXPRESSION_GRID, expressionHolds, expressionPlace } from "./expression-places";
import { frame } from "./page-frame";
import type { PageTemplate, TokenPlace } from "./template-types";
import { exampleBox } from "./variants";

const ROWS = 6;
const ANSWER_CHARACTERS = "thousandths".length;
const PROMPT_HEIGHT = 50;

export function workingMathPlaces(side: Side, count: number, worked: boolean, left = false): TokenPlace[] {
  const panel = worked ? exampleBox(side, "fraction") : null;
  const top = panel ? panel.y + panel.h + PRINT_RULES.frame.gap : EXPRESSION_GRID.top;
  const pitch = (ROWS_BOTTOM - top) / count;
  const x = contentLeft(side);
  const promptHeight = PROMPT_HEIGHT;
  return Array.from({ length: count }, (_, i): TokenPlace => {
    const y = top + i * pitch;
    const place = expressionPlace(rect(x, y, CONTENT_WIDTH, promptHeight), ANSWER_CHARACTERS, "right");
    const workLeft = place.label.x + place.label.w;
    return {
      ...place, run: "book-work", ...(left && { leftAnchored: true, leftWorking: true }), slot: rect(x, y, CONTENT_WIDTH, pitch),
      work: rect(workLeft, y + promptHeight, x + CONTENT_WIDTH - workLeft, pitch - promptHeight),
    };
  });
}

export function workingMathTemplate(worked: boolean, left = false): PageTemplate<TokenPlace> {
  const side = (s: Side) => ({
    frame: frame(s), places: workingMathPlaces(s, ROWS, worked, left), ...(worked && { example: exampleBox(s, "fraction") }),
  });
  return {
    id: left ? worked ? EXAMPLE_LEFT_WORKING_MATH : LEFT_WORKING_MATH : worked ? EXAMPLE_WORKING_MATH : WORKING_MATH,
    ...(left && { leftAnchored: true }),
    faces: ["equation"], holds: expressionHolds(ANSWER_CHARACTERS), sides: { front: side("front"), back: side("back") },
  };
}
