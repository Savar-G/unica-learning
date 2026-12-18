import { PRINT_RULES, type Rect } from "../contract";
import { rect } from "../page-geometry";
import type { AnswerArea } from "./template-types";

export function areaAt(answer: Rect, right: number = PRINT_RULES.reach.right, top: number = PRINT_RULES.reach.top, left: number = PRINT_RULES.reach.left): AnswerArea {
  const { reach } = PRINT_RULES;
  return { answer, reach: rect(answer.x - left, answer.y - top, answer.w + left + right, answer.h + top + reach.bottom) };
}
