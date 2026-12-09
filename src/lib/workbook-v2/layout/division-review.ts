import { CONTENT_WIDTH, DIVISION_REVIEW, PRINT_RULES, contentLeft, type Rect, type Side } from "../contract";
import { PRINTED_ROLES, tokenRole } from "../type-roles";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame } from "./page-frame";
import type { AnswerArea, BracketPlace, PageTemplate } from "./template-types";
import { roleTextWidth } from "./text-width";

const TOP = 90;
const COLUMN_GAP = 10;
const COLUMN_WIDTH = (CONTENT_WIDTH - COLUMN_GAP) / 2;
const { bracket, cell: CELL, line: PRINTED_LINE, reach, textHeight: TEXT_HEIGHT } = PRINT_RULES;
const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const right = (r: Rect) => r.x + r.w;

function areaAt(answer: Rect, rightClear: number): AnswerArea {
  const leftClear = DIVISION_REVIEW.gap;
  return {
    answer,
    reach: rect(answer.x - leftClear, answer.y - reach.top, answer.w + leftClear + rightClear, answer.h + reach.top + reach.bottom),
  };
}

/** Three pairs of long divisions. The two answer areas share a centre line with the remainder marker. */
export function divisionReview(): PageTemplate<BracketPlace> {
  const { template: id, gap, quotient, remainder, workLines } = DIVISION_REVIEW;
  const workHeight = workLines * PRINT_RULES.workLine;
  const body = quotient.h + reach.top + reach.bottom + PRINTED_LINE.height + PRINTED_LINE.gap + CELL.h;
  const pitch = (ROWS_BOTTOM - TOP - body - workHeight) / 2;
  const rWidth = roleTextWidth("R", tokenRole("R"));
  const labelWidth = roleTextWidth("(6)", PRINTED_ROLES.number);
  const place = (side: Side, index: number): BracketPlace => {
    const x = contentLeft(side) + (index % 2) * (COLUMN_WIDTH + COLUMN_GAP);
    const top = TOP + Math.floor(index / 2) * pitch;
    const height = index < 4 ? pitch : body + workHeight;
    const qLeft = x + bracket.outside + bracket.sign;
    const qTop = top + reach.top;
    const center = qTop + quotient.h / 2;
    const q = areaAt(rect(qLeft, qTop, quotient.w, quotient.h), gap);
    const rLeft = right(q.reach) + rWidth + gap;
    const r = areaAt(rect(rLeft, center - remainder.h / 2, remainder.w, remainder.h), reach.right);
    const bar = qTop + quotient.h + reach.bottom;
    const digits = bar + PRINTED_LINE.height + PRINTED_LINE.gap;
    const sign = qLeft - bracket.sign;
    const inside = Array.from({ length: Math.floor(quotient.w / CELL.w) }, (_, i) => rect(qLeft + i * CELL.w, digits, CELL.w, CELL.h));
    return {
      slot: rect(x, top, COLUMN_WIDTH, height),
      label: rect(qLeft - gap - labelWidth, center - CELL.h / 2, labelWidth, CELL.h),
      question: rect(x, top, right(r.reach) - x, body),
      above: [
        { area: q, text: null },
        { area: null, text: rect(right(q.reach), center - TEXT_HEIGHT / 2, rWidth, TEXT_HEIGHT) },
        { area: r, text: null },
      ],
      outside: rect(x, digits, bracket.outside, CELL.h),
      sign: rect(sign, bar + PRINTED_LINE.height, bracket.sign, PRINTED_LINE.gap + CELL.h),
      inside,
      line: rect(sign, bar, bracket.sign + quotient.w, PRINTED_LINE.height),
      work: rect(x, top + body, COLUMN_WIDTH, height - body),
    };
  };
  const layout = (side: Side) => ({ frame: frame(side), places: Array.from({ length: 6 }, (_, i) => place(side, i)) });
  return { id, faces: ["bracket"], sides: { front: layout("front"), back: layout("back") }, holds: {
    "characters outside": 1, "characters inside": Math.floor(quotient.w / CELL.w),
    "characters in an answer": 3, "lines of work": workLines,
  } };
}
