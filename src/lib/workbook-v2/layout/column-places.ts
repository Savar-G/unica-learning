import { ALGEBRA_BRACKETS_TEMPLATE, ALGEBRA_BRACKETS_EXAMPLE, POLYNOMIAL_EXAMPLE, PRINT_RULES, contentLeft, type Rect, type Side } from "../contract";
import { rect } from "../page-geometry";
import { PRINTED_ROLES, STACK_DIGIT_PITCH, TYPE_ROLES } from "../type-roles";
import { WORKSHEET_MATH_GAP } from "./worksheet-math-ink";
import { areaAt } from "./answer-area";
import { linearWorkingPlaces, linearWorkingTemplate } from "./linear-working";
import { frame, onBaseline } from "./page-frame";
import type { ColumnPlace, PageTemplate, TokenPlace } from "./template-types";

const LABEL_WIDTH = PRINT_RULES.label.w;
const PRINTED_LINE = PRINT_RULES.line;
const LABEL_SIZE = TYPE_ROLES[PRINTED_ROLES.number].size;
const labelOn = (x: number, baseline: number, h = 18): Rect => onBaseline(x, baseline, LABEL_WIDTH, h, LABEL_SIZE);

const STACK_SIZE = TYPE_ROLES[PRINTED_ROLES.stack].size;
export const STACK = {
  columns: 2, pitchX: 228, slotW: 214, label: 4, block: 36,
  w: 74, signRoom: 21.6, signInset: 6, rightRoom: 5.8, ones: 14.6,
  box: PRINT_RULES.answer.minHeight, rule: 6, bottomLine: 11.75, topLine: 38, labelLine: 44.3, digitH: 24,
  slotTop: 60, slotH: 130, workGap: 2,
};
export const STACK_ROWS = { top: 173, pitch: 140, rows: 4 };
export const STACK_TOP_LINE = STACK.topLine;
export const EXAMPLE_STACK_ROWS = { top: 324, pitch: 144, rows: 3 };

export const stackWidth = (digits: number) => Math.max(STACK.w, STACK.signRoom + digits * STACK_DIGIT_PITCH + STACK.rightRoom);

export function columnPlace(side: Side, digits: number, column: number, boxTop: number, answerOffset = STACK.block): ColumnPlace {
  const x = contentLeft(side) + column * STACK.pitchX;
  const block = x + answerOffset;
  const width = stackWidth(digits);
  const ones = block + width - STACK.ones;
  const line = (baseline: number) => Array.from({ length: digits }, (_, i) => onBaseline(ones - (digits - i - 0.5) * STACK_DIGIT_PITCH, baseline, STACK_DIGIT_PITCH, STACK.digitH, STACK_SIZE));
  const [topCells, bottomCells] = [line(boxTop - STACK.topLine), line(boxTop - STACK.bottomLine)];
  const rule = rect(block, boxTop - STACK.rule, width, PRINTED_LINE.height);
  const slot = rect(x, boxTop - STACK.slotTop, STACK.slotW, STACK.slotH);
  const area = areaAt(rect(block, boxTop, width, STACK.box), PRINT_RULES.reach.right, PRINT_RULES.reach.stackTop);
  const work = right(area.reach) + STACK.workGap;
  return {
    slot, label: labelOn(x + STACK.label, boxTop - STACK.labelLine),
    question: rect(block, topCells[0].y, width, rule.y + rule.h - topCells[0].y),
    topCells, bottomCells, sign: { ...bottomCells[0], x: block + STACK.signInset }, rule,
    ...area,
    work: answerOffset === STACK.block ? rect(work, slot.y, slot.x + slot.w - work, slot.h)
      : rect(x + STACK.block, slot.y, area.reach.x - STACK.workGap - x - STACK.block, slot.h),
  };
}

const right = (r: Rect) => r.x + r.w;

const ALGEBRA_STACK_PLACES = 10;
export function algebraBracketPlaces(side: Side, count: number, compactReview = false, id = ALGEBRA_BRACKETS_TEMPLATE): TokenPlace[] {
  return linearWorkingPlaces(side, count, id === ALGEBRA_BRACKETS_EXAMPLE ? POLYNOMIAL_EXAMPLE : id).map((row, index) => {
    const { slot } = row;
    const stack = columnPlace(side, ALGEBRA_STACK_PLACES, 0, slot.y + STACK.slotTop);
    const workLeft = right(stack.reach) + STACK.workGap;
    const work = rect(workLeft, slot.y, right(slot) - workLeft, slot.h);
    if (!compactReview || index !== 0) return { ...row, columnVariant: { ...stack, slot, work } };
    const reviewX = right(stack.reach) + WORKSHEET_MATH_GAP;
    const reviewWork = rect(reviewX, slot.y, right(slot) - reviewX, 3 * PRINT_RULES.workLine);
    return {
      ...row, compactReview: { answer: stack.answer, work: reviewWork },
      columnVariant: { ...stack, slot, work: reviewWork },
    };
  });
}
export function algebraBracketTemplate(id = ALGEBRA_BRACKETS_TEMPLATE): PageTemplate<TokenPlace> {
  const base = linearWorkingTemplate(id === ALGEBRA_BRACKETS_EXAMPLE ? POLYNOMIAL_EXAMPLE : id);
  const side = (s: Side) => ({ ...base.sides[s], frame: frame(s), places: algebraBracketPlaces(s, base.sides[s].places.length, false, id) });
  return { ...base, id, faces: ["column", "equation"], holds: { ...base.holds, "digit places": ALGEBRA_STACK_PLACES },
    sides: { front: side("front"), back: side("back") } };
}
