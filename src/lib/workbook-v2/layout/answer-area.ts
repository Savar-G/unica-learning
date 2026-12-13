import { PRINT_RULES, type Rect } from "../contract";
import { rect } from "../page-geometry";
import type { AnswerArea } from "./template-types";

/** An answer area with exactly the clear space that the print rules want, or a narrower reach on its right. */
export function areaAt(answer: Rect, right: number = PRINT_RULES.reach.right, top: number = PRINT_RULES.reach.top): AnswerArea {
  const { reach } = PRINT_RULES;
  return { answer, reach: rect(answer.x - reach.left, answer.y - top, answer.w + reach.left + right, answer.h + top + reach.bottom) };
}
