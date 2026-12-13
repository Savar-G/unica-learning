import { ALGEBRA_BRACKETS_TEMPLATE, PRINT_RULES, contentLeft, type Rect, type Side } from "../contract";
import { rect } from "../page-geometry";
import { PRINTED_ROLES, STACK_DIGIT_PITCH, TYPE_ROLES } from "../type-roles";
import { areaAt } from "./answer-area";
import { linearWorkingPlaces, linearWorkingTemplate } from "./linear-working";
import { frame, onBaseline } from "./page-frame";
import type { ColumnPlace, PageTemplate, TokenPlace } from "./template-types";

const LABEL_WIDTH = PRINT_RULES.label.w;
const PRINTED_LINE = PRINT_RULES.line;
const LABEL_SIZE = TYPE_ROLES[PRINTED_ROLES.number].size;
const labelOn = (x: number, baseline: number, h = 18): Rect => onBaseline(x, baseline, LABEL_WIDTH, h, LABEL_SIZE);

// The stacks of the approved sheets: two columns, the number of a question at the left, the stack beside it with its
// sign at the left and its digits at the right, a rule under the lower number and the answer box under the rule. A row
// is placed by the top of its answer box: the other parts stand at fixed distances above it.
const STACK_SIZE = TYPE_ROLES[PRINTED_ROLES.stack].size;
export const STACK = {
  columns: 2, pitchX: 228, slotW: 214, label: 4, block: 36,
  /** The narrowest stack, the room of its sign and the room right of its ones digit. */
  w: 74, signRoom: 21.6, signInset: 6, rightRoom: 5.8, ones: 14.6,
  box: PRINT_RULES.answer.minHeight, rule: 6, bottomLine: 11.75, topLine: 38, labelLine: 44.3, digitH: 24,
  slotTop: 60, slotH: 130, workGap: 2,
};
/** The rows of a page of stacks (Intro-final) and of the stacks below a worked example (Carry-final): the top of the first answer box and the pitch. */
export const STACK_ROWS = { top: 173, pitch: 140, rows: 4 };
export const STACK_TOP_LINE = STACK.topLine; // the top line of a stack, above the top of its answer box (carry-place.ts)
export const EXAMPLE_STACK_ROWS = { top: 324, pitch: 144, rows: 3 };

/** The width of a stack of `digits` places: as narrow as the approved one, or wide enough for its sign and digits. */
export const stackWidth = (digits: number) => Math.max(STACK.w, STACK.signRoom + digits * STACK_DIGIT_PITCH + STACK.rightRoom);

export function columnPlace(side: Side, digits: number, column: number, boxTop: number): ColumnPlace {
  const x = contentLeft(side) + column * STACK.pitchX;
  const block = x + STACK.block;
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
    work: rect(work, slot.y, slot.x + slot.w - work, slot.h),
  };
}

const right = (r: Rect) => r.x + r.w;

const ALGEBRA_STACK_PLACES = 10;
export function algebraBracketPlaces(side: Side, count: number): TokenPlace[] {
  return linearWorkingPlaces(side, count, ALGEBRA_BRACKETS_TEMPLATE).map(row => {
    const { slot } = row;
    const stack = columnPlace(side, ALGEBRA_STACK_PLACES, 0, slot.y + STACK.slotTop);
    const workLeft = right(stack.reach) + STACK.workGap;
    const work = rect(workLeft, slot.y, right(slot) - workLeft, slot.h);
    return { ...row, columnVariant: { ...stack, slot, work } };
  });
}
export function algebraBracketTemplate(): PageTemplate<TokenPlace> {
  const base = linearWorkingTemplate(ALGEBRA_BRACKETS_TEMPLATE);
  const side = (s: Side) => ({ frame: frame(s), places: algebraBracketPlaces(s, base.sides[s].places.length) });
  return { ...base, faces: ["column", "equation"], holds: { ...base.holds, "digit places": ALGEBRA_STACK_PLACES },
    sides: { front: side("front"), back: side("back") } };
}
