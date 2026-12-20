import { CONTENT_WIDTH, contentLeft, PRINT_RULES, SYSTEM_COMPARISON, SYSTEM_EXAMPLE, FOUR_SYSTEM_EXAMPLE, isCompactSystemTemplate, SYSTEM_REVIEW, WORKED_SYSTEMS, type FieldsFace, type Ink, type Rect, type Side } from "../contract";
import { rect } from "../page-geometry";
import { PRINTED_ROLES } from "../type-roles";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame } from "./page-frame";
import type { FieldsPlace, PageTemplate } from "./template-types";
import { exampleBox } from "./variants";
import { WORKSHEET_MATH_GAP, worksheetAnswerGap, worksheetMathWidth } from "./worksheet-math-ink";

const ROWS = 2;
const TOP = 90;
const EQUATIONS = 4;
const PITCH = 21;
const PROMPT_TOP = 4;
const ANSWER_CHARACTERS = 8;
const REVIEW_CHARACTERS = 5;
const ANSWER_TOP = EQUATIONS * PITCH + 16;
const LABEL_WIDTH = worksheetMathWidth("x=");
const FIELDS_PITCH = Math.ceil(PRINT_RULES.answer.minHeight + PRINT_RULES.reach.top + PRINT_RULES.reach.bottom) + 4;
const GUIDE_WIDTH = 30;
const STIX_REVIEW_LABEL_EXTRA = 6.5;
const STIX_LABEL_EXTRA = 10;

export function systemPlace(slot: Rect, fields = EQUATIONS, guides = 0, compact = false, comparison = false, fullAdvanceClearance = false, stix = false): FieldsPlace {
  const { x, y, w, h } = slot;
  const first = x + PRINT_RULES.label.w + WORKSHEET_MATH_GAP;
  const columns = compact ? 3 : 2;
  const cellWidth = (x + w - first) / columns;
  const characters = comparison ? 8 : compact ? REVIEW_CHARACTERS : ANSWER_CHARACTERS;
  const width = PRINT_RULES.answer.extra + characters * PRINT_RULES.answer.perCharacter;
  const lineCount = comparison ? 3 + guides : Math.max(compact ? EQUATIONS + 1 : EQUATIONS, fields + guides);
  const guideGap = fullAdvanceClearance && guides > 1 ? 4 : 0;
  const labelExtra = stix ? (compact ? STIX_REVIEW_LABEL_EXTRA : STIX_LABEL_EXTRA) : 0;
  const labelWidth = (comparison ? worksheetMathWidth("A x=") : LABEL_WIDTH) + labelExtra;
  const lines = Array.from({ length: lineCount }, (_, i) => rect(first, y + PROMPT_TOP + i * PITCH + guideGap * Math.max(0, i - fields), x + w - first, PITCH));
  const answers = Array.from({ length: fields }, (_, i) => {
    const ax = first + (i % columns + 1) * cellWidth - PRINT_RULES.reach.right - width;
    const ay = y + ANSWER_TOP + (lineCount - EQUATIONS) * PITCH + Math.floor(i / columns) * FIELDS_PITCH + guideGap * Math.max(0, guides - 1);
    const answer = rect(ax, ay, width, PRINT_RULES.answer.minHeight);
    const { reach } = PRINT_RULES;
    const area = { answer, reach: rect(ax - WORKSHEET_MATH_GAP, ay - reach.top,
      answer.w + WORKSHEET_MATH_GAP + reach.right, answer.h + reach.top + reach.bottom) };
    const label = rect(ax - worksheetAnswerGap("=", fullAdvanceClearance) - labelWidth, ay + (answer.h - PRINT_RULES.textHeight) / 2, labelWidth, PRINT_RULES.textHeight);
    return { label, area };
  });
  const last = answers[answers.length - 1].area.reach;
  const workTop = last.y + last.h + WORKSHEET_MATH_GAP;
  return {
    slot, label: rect(x, y + PROMPT_TOP + (PITCH - PRINT_RULES.textHeight) / 2, PRINT_RULES.label.w, PRINT_RULES.textHeight),
    question: rect(first, y, x + w - first, last.y + last.h - y), prompt: lines[0],
    fields: answers, system: { lines, work: rect(first, workTop, x + w - first, y + h - workTop), compact },
    rule: null,
  };
}

export function systemPlaces(side: Side, count: number, top = TOP, compact = false): FieldsPlace[] {
  const pitch = (ROWS_BOTTOM - top) / count;
  return Array.from({ length: count }, (_, i) => systemPlace(rect(contentLeft(side), top + i * pitch, CONTENT_WIDTH, pitch), compact ? 3 : EQUATIONS, 0, compact));
}

export function systemTemplate(id = WORKED_SYSTEMS): PageTemplate<FieldsPlace> {
  const review = id === SYSTEM_REVIEW;
  const comparison = id === SYSTEM_COMPARISON;
  const compact = isCompactSystemTemplate(id);
  const side = (s: Side) => {
    const example = id === SYSTEM_EXAMPLE || id === FOUR_SYSTEM_EXAMPLE ? exampleBox(s) : undefined;
    const top = example && example.y + example.h + PRINT_RULES.frame.gap;
    const places = comparison ? [systemPlace(rect(contentLeft(s), TOP, CONTENT_WIDTH, ROWS_BOTTOM - TOP), 6, 1, false, true)]
      : systemPlaces(s, review ? 3 : id === FOUR_SYSTEM_EXAMPLE ? 1 : ROWS, top, compact);
    return { frame: frame(s), places, ...(example && { example }) };
  };
  return {
    id, faces: ["fields"],
    holds: { rows: comparison ? 6 : compact ? 3 : EQUATIONS, "characters in the prompt": 120,
      "characters in a label": comparison ? 4 : 2, "characters in an answer": comparison ? 8 : compact ? REVIEW_CHARACTERS : ANSWER_CHARACTERS },
    sides: { front: side("front"), back: side("back") },
  };
}

export function systemLines(face: FieldsFace): string[] | null {
  const lines = face.prompt.split(";");
  if (face.systemComparison) {
    const order = ["before-x", "before-y", "before-z", "after-x", "after-y", "after-z"];
    return lines.length === 3 && face.rows.length === order.length &&
      face.rows.every((row, i) => row.blank === order[i]) ? lines : null;
  }
  if (lines.length < 2 || lines.length !== face.rows.length) return null;
  if (new Set(face.rows.map(row => row.blank)).size !== lines.length ||
      !face.rows.every(row => /^[a-z]$/.test(row.blank) && row.label === `${row.blank}=`)) return null;
  return lines;
}

export function systemDrawing(slot: Rect, face: FieldsFace, compact: boolean, fullAdvanceClearance = false, stix = false) {
  const lines = systemLines(face);
  if (!lines) return null;
  const guides = face.systemGuide ?? [];
  const place = systemPlace(slot, face.rows.length, guides.length, compact && !face.systemComparison, face.systemComparison, fullAdvanceClearance, stix);
  const drawing = place.system;
  if (!drawing || drawing.work.h < PRINT_RULES.workLine) return null;
  const inkOf = (text: string, box: Rect): Ink => ({ kind: "text", text, rect: box, role: PRINTED_ROLES.tokens, align: "left" });
  const ink = lines.map((line, i) => inkOf(line, drawing.lines[i]));
  for (const [i, guide] of guides.entries()) {
    const row = drawing.lines[lines.length + i];
    let left = row.x;
    for (const [j, piece] of guide.entries()) {
      if (piece) {
        const cueAllowance = stix && j === 0 && guide.length === 2 && guide[1] === "" && /:\s/.test(piece)
          ? worksheetMathWidth("=") : 0;
        const width = stix && guide.length === 1 ? row.w : worksheetMathWidth(piece) + cueAllowance;
        ink.push(inkOf(piece, rect(left, row.y, width, row.h)));
        left += width;
      }
      if (j + 1 < guide.length) {
        const ending = stix ? piece.trimEnd() : piece;
        left += fullAdvanceClearance && ending.endsWith("=") ? worksheetAnswerGap("=", true) : WORKSHEET_MATH_GAP;
        ink.push({ kind: "outline", color: "black", width: PRINT_RULES.answer.outline,
          rect: rect(left, row.y + 1, GUIDE_WIDTH, row.h - 2) });
        left += GUIDE_WIDTH + WORKSHEET_MATH_GAP;
      }
    }
    if (left > row.x + row.w) return null;
  }
  ink.push(...face.rows.map(({ label }, i): Ink => ({
    kind: "text", text: label, rect: place.fields[i].label, role: PRINTED_ROLES.tokens, align: stix ? "right" : "left",
  })));
  return { place, work: drawing.work, ink };
}
