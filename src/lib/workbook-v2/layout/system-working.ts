import { CONTENT_WIDTH, contentLeft, PRINT_RULES, WORKED_SYSTEMS, type FieldsFace, type Rect, type Side } from "../contract";
import { rect } from "../page-geometry";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame } from "./page-frame";
import type { FieldsPlace, PageTemplate } from "./template-types";
import { WORKSHEET_MATH_GAP, worksheetAnswerGap, worksheetMathWidth } from "./worksheet-math-ink";

const ROWS = 2;
const TOP = 90;
const EQUATIONS = 4;
const PITCH = 21;
const PROMPT_TOP = 4;
const ANSWER_CHARACTERS = 8;
const ANSWER_WIDTH = PRINT_RULES.answer.extra + ANSWER_CHARACTERS * PRINT_RULES.answer.perCharacter;
const ANSWER_TOP = EQUATIONS * PITCH + 16;
const LABEL_WIDTH = worksheetMathWidth("x=");
const FIELDS_PITCH = Math.ceil(PRINT_RULES.answer.minHeight + PRINT_RULES.reach.top + PRINT_RULES.reach.bottom) + 4;

export function systemPlace(slot: Rect, fields = EQUATIONS): FieldsPlace {
  const { x, y, w, h } = slot;
  const first = x + PRINT_RULES.label.w + WORKSHEET_MATH_GAP;
  const cellWidth = (x + w - first) / 2;
  const lines = Array.from({ length: EQUATIONS }, (_, i) => rect(first, y + PROMPT_TOP + i * PITCH, x + w - first, PITCH));
  const answers = Array.from({ length: fields }, (_, i) => {
    const ax = first + (i % 2 + 1) * cellWidth - PRINT_RULES.reach.right - ANSWER_WIDTH;
    const ay = y + ANSWER_TOP + Math.floor(i / 2) * FIELDS_PITCH;
    const answer = rect(ax, ay, ANSWER_WIDTH, PRINT_RULES.answer.minHeight);
    const { reach } = PRINT_RULES;
    const area = { answer, reach: rect(ax - WORKSHEET_MATH_GAP, ay - reach.top,
      answer.w + WORKSHEET_MATH_GAP + reach.right, answer.h + reach.top + reach.bottom) };
    const label = rect(ax - worksheetAnswerGap("=") - LABEL_WIDTH, ay + (answer.h - PRINT_RULES.textHeight) / 2, LABEL_WIDTH, PRINT_RULES.textHeight);
    return { label, area };
  });
  const last = answers[answers.length - 1].area.reach;
  const workTop = last.y + last.h + WORKSHEET_MATH_GAP;
  return {
    slot, label: rect(x, y + PROMPT_TOP + (PITCH - PRINT_RULES.textHeight) / 2, PRINT_RULES.label.w, PRINT_RULES.textHeight),
    question: rect(first, y, x + w - first, last.y + last.h - y), prompt: lines[0],
    fields: answers, system: { lines, work: rect(first, workTop, x + w - first, y + h - workTop) },
    rule: null,
  };
}

export function systemPlaces(side: Side, count: number): FieldsPlace[] {
  const pitch = (ROWS_BOTTOM - TOP) / count;
  return Array.from({ length: count }, (_, i) => systemPlace(rect(contentLeft(side), TOP + i * pitch, CONTENT_WIDTH, pitch)));
}

export function systemTemplate(): PageTemplate<FieldsPlace> {
  const side = (s: Side) => ({ frame: frame(s), places: systemPlaces(s, ROWS) });
  return {
    id: WORKED_SYSTEMS, faces: ["fields"],
    holds: { rows: EQUATIONS, "characters in the prompt": 120, "characters in a label": 2, "characters in an answer": ANSWER_CHARACTERS },
    sides: { front: side("front"), back: side("back") },
  };
}

export function systemLines(face: FieldsFace): string[] | null {
  const lines = face.prompt.split(";");
  if (lines.length < 2 || lines.length !== face.rows.length) return null;
  if (!face.rows.every((row, i) => row.blank === "xyzw"[i] && row.label === `${row.blank}=`)) return null;
  return lines;
}
