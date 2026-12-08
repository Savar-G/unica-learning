// The frame of a page of a template: the parts round its questions, in points, from the approved Level 3 sheets.
import { CONTENT_WIDTH, contentLeft, PRINT_RULES, SCAN_LAYOUT_VERSION, SCAN_LAYOUTS, TIME_FIELD, type Rect, type Side } from "../contract";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import type { PageFrame } from "./template-types";

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const { heading: HEADING, instruction: INSTRUCTION, footer: FOOTER } = PRINT_RULES.frame;

/** The frame of a page: its heading line, instruction, footer, QR code and, on a front page, its time field. */
export function frame(side: Side): PageFrame {
  const left = contentLeft(side);
  return {
    heading: rect(left, HEADING.top, CONTENT_WIDTH, HEADING.h),
    instruction: rect(left, INSTRUCTION.top, CONTENT_WIDTH, INSTRUCTION.h),
    footer: rect(side === "front" ? left : left + CONTENT_WIDTH - FOOTER.w, FOOTER.top, FOOTER.w, FOOTER.h),
    qr: SCAN_LAYOUTS[SCAN_LAYOUT_VERSION][side].qr,
    timeLog: side === "front" ? TIME_FIELD : null,
  };
}

/** A rectangle `h` high whose text of `size` points has its letters on `baseline`: a text stands in the middle of its height with its capitals. */
export const onBaseline = (x: number, baseline: number, w: number, h: number, size: number): Rect => rect(x, baseline - 0.355 * size - h / 2, w, h);

/**
 * The unit code and the title of the heading line, on its baseline: the title starts `title.from` right of the code, or
 * `title.gap` after a longer code, and ends at the time field when the page has one. A code is in a font whose digits and
 * signs all have the advance of 0.6 of its size.
 */
export function headingTexts(heading: Rect, code: string, timeLog: boolean): { code: Rect; title: Rect } {
  const { baseline, title } = HEADING;
  const codeSize = TYPE_ROLES[PRINTED_ROLES.unitCode].size;
  const codeWidth = [...code].length * 0.6 * codeSize;
  const titleLeft = heading.x + Math.max(title.from, codeWidth + title.gap);
  const end = timeLog ? TIME_FIELD.rect.x - PRINT_RULES.frame.gap : heading.x + heading.w;
  return {
    code: onBaseline(heading.x, baseline, codeWidth + 1, HEADING.text, codeSize),
    title: onBaseline(titleLeft, baseline, end - titleLeft, HEADING.text, TYPE_ROLES[PRINTED_ROLES.heading].size),
  };
}
