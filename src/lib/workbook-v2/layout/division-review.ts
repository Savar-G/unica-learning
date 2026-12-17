import { MIXED_DIVISION_REACH, MIXED_DIVISION_TEMPLATE, MIXED_REVIEW_TEMPLATES, isMixedReview, CONTENT_WIDTH, DIVISION_REVIEW, PRINT_RULES, contentLeft, type Rect, type Side } from "../contract";
import { PRINTED_ROLES, tokenRole } from "../type-roles";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame } from "./page-frame";
import type { AnswerArea, BracketPlace, EndBlankLayout, PageTemplate, TokenPlace } from "./template-types";
import { fixedMathWidth } from "./worksheet-math-ink";
import { roleTextWidth } from "./text-width";

// Fit the two-line instruction of the balanced four-fact back at its approved pitch.
export const MIXED_DIVISION_INSTRUCTION_MAX = 88;
export function mixedDivisionInstruction(instruction: string, box: Rect) {
  const at = instruction.lastIndexOf(" ", 74);
  if (at <= 0 || instruction.length <= 74) return [{ text: instruction, rect: box }];
  return [instruction.slice(0, at), instruction.slice(at + 1)].map((text, i) => ({
    text, rect: { ...box, y: box.y + 2.5 + i * 17.75, h: 13 },
  }));
}

const TOP = 90;
const COLUMN_GAP = 10;
const COLUMN_WIDTH = (CONTENT_WIDTH - COLUMN_GAP) / 2;
const { bracket, cell: CELL, line: PRINTED_LINE, reach, textHeight: TEXT_HEIGHT } = PRINT_RULES;
const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const right = (r: Rect) => r.x + r.w;

function areaAt(answer: Rect, rightClear: number, vertical: { top: number; bottom: number }): AnswerArea {
  const leftClear = DIVISION_REVIEW.gap;
  return {
    answer,
    reach: rect(answer.x - leftClear, answer.y - vertical.top, answer.w + leftClear + rightClear, answer.h + vertical.top + vertical.bottom),
  };
}

/**
 * Three pairs of long divisions. The two answer areas share a centre line with the remainder marker. Below a Solution the
 * rows start at `firstRow`, with `rowGap` between the writing space of one row and the next row.
 */
export function divisionReview(mixed = false, firstRow = TOP, rowGap = 0): PageTemplate<BracketPlace> {
  const { template: id, gap, quotient, remainder, workLines } = DIVISION_REVIEW;
  const workHeight = workLines * PRINT_RULES.workLine;
  const vertical = mixed ? MIXED_DIVISION_REACH : reach;
  const body = quotient.h + vertical.top + vertical.bottom + PRINTED_LINE.height + PRINTED_LINE.gap + CELL.h;
  const pitch = (ROWS_BOTTOM - firstRow - body - workHeight) / 2;
  const rWidth = roleTextWidth("R", tokenRole("R"));
  const labelWidth = roleTextWidth("(6)", PRINTED_ROLES.number);
  const place = (side: Side, index: number): BracketPlace => {
    const x = contentLeft(side) + (index % 2) * (COLUMN_WIDTH + COLUMN_GAP);
    const top = firstRow + Math.floor(index / 2) * pitch;
    const height = index < 4 ? pitch : body + workHeight;
    const qLeft = x + (mixed ? Math.max(bracket.outside + bracket.sign, fixedMathWidth("(10)") + gap) : bracket.outside + bracket.sign);
    const qTop = top + vertical.top;
    const center = qTop + quotient.h / 2;
    const q = areaAt(rect(qLeft, qTop, quotient.w, quotient.h), gap, vertical);
    const rLeft = right(q.reach) + rWidth + gap;
    const r = areaAt(rect(rLeft, center - remainder.h / 2, remainder.w, remainder.h), reach.right, vertical);
    const bar = qTop + quotient.h + vertical.bottom;
    const digits = bar + PRINTED_LINE.height + PRINTED_LINE.gap;
    const sign = qLeft - bracket.sign;
    const inside = Array.from({ length: Math.floor(quotient.w / CELL.w) }, (_, i) => rect(qLeft + i * CELL.w, digits, CELL.w, CELL.h));
    return {
      ...(mixed && { mono: true }),
      slot: rect(x, top, COLUMN_WIDTH, height),
      label: rect(qLeft - gap - labelWidth, center - CELL.h / 2, labelWidth, CELL.h),
      question: rect(x, top, right(r.reach) - x, body),
      above: [
        { area: q, text: null },
        { area: null, text: rect(right(q.reach), center - TEXT_HEIGHT / 2, rWidth, TEXT_HEIGHT) },
        { area: r, text: null },
      ],
      outside: rect(sign - bracket.outside, digits, bracket.outside, CELL.h),
      sign: rect(sign, bar + PRINTED_LINE.height, bracket.sign, PRINTED_LINE.gap + CELL.h),
      inside,
      line: rect(sign, bar, bracket.sign + quotient.w, PRINTED_LINE.height),
      work: mixed ? rect(sign, top + body, bracket.sign + quotient.w, workHeight) : rect(x, top + body, COLUMN_WIDTH, height - body - (index < 4 ? rowGap : 0)),
    };
  };
  const layout = (side: Side) => ({ frame: frame(side), places: Array.from({ length: 6 }, (_, i) => place(side, i)) });
  return { id, faces: ["bracket"], sides: { front: layout("front"), back: layout("back") }, holds: {
    "characters outside": 1, "characters inside": Math.floor(quotient.w / CELL.w),
    "characters in an answer": 3, "lines of work": workLines,
  } };
}

type EndBlankPlace = (layout: EndBlankLayout, x: number, y: number) => TokenPlace;
type MovePlace = <T>(place: T, dy: number) => T;

function mixedInlinePlaces(side: Side, top: number, pitch: number, count: number, fixed: boolean, columnPitch: number, endBlankPlace: EndBlankPlace): TokenPlace[] {
  const width = columnPitch - 3;
  const layout: EndBlankLayout = { columns: 2, texts: [33, 13, 36, 13], gap: 0, width,
    rows: { top, pitch, count: count / 2 }, area: { x: 130, w: 72, h: 40 }, run: "book" };
  return Array.from({ length: count }, (_, i) => ({
    ...endBlankPlace(layout, contentLeft(side) + (i % 2) * (columnPitch - (side === "back" ? 3 : 0)), top + Math.floor(i / 2) * pitch),
    ...(fixed && { fixedMathCells: true }),
  }));
}

/** Inline pairs first, then complete bracket pairs with a separate work area. */
function mixedBookDivision(id: string, columnPitch: number, endBlankPlace: EndBlankPlace, movedDown: MovePlace): PageTemplate {
  const base = divisionReview(true);
  const review = isMixedReview(id) ? MIXED_REVIEW_TEMPLATES[id] : undefined;
  const { inline, bracket } = review ?? { inline: 4, bracket: 4 };
  const top = 104;
  const factPitch = 62;
  const side = (s: Side) => {
    const inlinePlaces = mixedInlinePlaces(s, top, factPitch, inline, !review, columnPitch, endBlankPlace);
    let y = top + inline / 2 * factPitch + 12;
    const bracketPlaces = base.sides[s].places.slice(0, bracket).map((place, i) => {
      const work = place.work!;
      const height = 3 * PRINT_RULES.workLine;
      const shifted = movedDown({ ...place, work: { ...work, h: height }, slot: { ...place.slot, h: work.y - place.slot.y + height } }, y - place.slot.y);
      if (i % 2 === 1) y = shifted.slot.y + shifted.slot.h + 4;
      return shifted;
    });
    return { frame: frame(s), places: [...inlinePlaces, ...bracketPlaces] };
  };
  return {
    id, faces: ["equation", "bracket"],
    holds: {
      ...base.holds, "places in its line": review?.inline === 6 ? 7 : 5, "characters in a number": 9,
      ...(review && { "characters in an inline answer": 4 }),
    },
    sides: { front: side("front"), back: side("back") },
  };
}

export function mixedBookDivisionLayouts(columnPitch: number, endBlankPlace: EndBlankPlace, movedDown: MovePlace): PageTemplate[] {
  return [MIXED_DIVISION_TEMPLATE, ...Object.keys(MIXED_REVIEW_TEMPLATES)]
    .map(id => mixedBookDivision(id, columnPitch, endBlankPlace, movedDown));
}
