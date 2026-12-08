// The working of the worked example on the first page of a topic, as the approved sheet draws it (Carry-final): the caption
// "Solution", the stack of each shown step with its label above it and an arrow between them, and one line of text for each
// step at the right. The question is one more question of the first row of the side, from a seed of the sheet, so every
// child sees the same example, and it is never one of the questions of the page nor shows the answer of one. A carry place and the crossing out of a
// borrow are not drawn here (UNI-250).
import type { SnapshotSheet } from "../bank/snapshot";
import { answerLine, PRINT_RULES, type Answer, type Face, type Ink, type Rect, type Side, type Step } from "../contract";
import { canonicalJson, seedFrom } from "../hash";
import { PRINTED_ROLES as ROLE, TYPE_ROLES, type TypeRoleName } from "../type-roles";
import { onBaseline, questionText } from "./templates";
import { roleTextWidth } from "./text-width";

export interface Worked { face: Face; answer: Answer; steps: Step[] }

/** How many seeds the example tries before a side prints its box with no worked question. */
const EXAMPLE_TRIES = 20;

/**
 * The worked question of a side: one more question of its first row, or null when the row has no plain question to show.
 * It never shows a question of the page, nor the answer of one (`asked`): the box would give that answer away. The first
 * seed is the one of every earlier book; a later seed is tried only when an earlier question is on the page.
 */
export function workedExample(sheet: SnapshotSheet, side: Side, asked: readonly { face: Face; answer: Answer }[] = []): Worked | null {
  const [row] = sheet[side].rows;
  if (!row) return null;
  // An answer is compared as it prints: 4 stored as a fraction and 4 stored as a whole number read the same.
  const faces = new Set(asked.map((a) => canonicalJson(a.face))), answers = new Set(asked.map((a) => answerLine(a.answer)));
  for (let k = 0; k < EXAMPLE_TRIES; k++) {
    try {
      const { question, answer } = row.shape.generate(row.limits, k === 0 ? seedFrom(sheet.id, side, "example") : seedFrom(sheet.id, side, "example", k));
      const face = row.shape.face(question);
      if (face.kind === "story") return null;
      if (faces.has(canonicalJson(face)) || answers.has(answerLine(answer))) continue;
      return { face, answer, steps: row.shape.steps(question) };
    } catch {
      // A row whose questions need more than their limits (a word problem binds its story) has no example question.
      return null;
    }
  }
  return null;
}

const E = PRINT_RULES.example;
const size = (role: TypeRoleName) => TYPE_ROLES[role].size;
const text = (rect: Rect, value: string, role: TypeRoleName, align: "left" | "center" | "right"): Ink => ({ kind: "text", rect, role, text: value, align });
/** The digits of the example stand this far apart, from the ones on the right. */
const PITCH = 14;
const DIGIT_H = 20;
const ARROW = "→";
/** The most lines of text and stacks that the box has room for. */
const MOST_LINES = 3;
const MOST_STACKS = 2;

/** The steps that write a digit of the answer, with their number from 1. */
function writingSteps(steps: readonly Step[]): { step: Step; number: number }[] {
  return steps.flatMap((step, i) => (step.marks.some((m) => m.mark === "write") ? [{ step, number: i + 1 }] : []));
}

/** The first steps and the last one, as many as there is room for. */
const firstAndLast = <T>(list: readonly T[], most: number): T[] => (list.length <= most ? [...list] : [...list.slice(0, most - 1), list[list.length - 1]]);

/** The room for the words of a step line that starts at `x`: from after its number to the right padding of the box. */
const stepRoom = (box: Rect, x: number) => box.x + box.w - E.caption.x - x - E.lines.lead;
/** Whether the words of every line fit their room. A role whose font cannot be measured counts as too wide. */
const linesFit = (box: Rect, x: number, shown: readonly { step: Step }[]) => shown.every(({ step }) => roleTextWidth(step.text, ROLE.exampleStep) <= stepRoom(box, x));

/** The lines of text of the shown steps: "1." in bold, then the words of the step. */
function stepLines(box: Rect, x: number, firstBaseline: number, shown: readonly { step: Step; number: number }[]): Ink[] {
  return shown.flatMap(({ step, number }, i) => {
    const baseline = firstBaseline + i * E.lines.pitch;
    return [
      text(onBaseline(x, baseline, E.lines.lead, 16, size(ROLE.exampleStepLead)), `${number}.`, ROLE.exampleStepLead, "left"),
      text(onBaseline(x + E.lines.lead, baseline, stepRoom(box, x), 16, size(ROLE.exampleStep)), step.text, ROLE.exampleStep, "left"),
    ];
  });
}

/**
 * The stacks of the shown steps, each with the digits written so far, and the lines of the steps right of them. A wide
 * stack leaves less room for the lines: when a line does not fit beside two stacks, the box shows the last stack alone, and
 * when it does not fit beside one, null (the question and its lines across the box, as `lineInk` draws them).
 */
function columnInk(box: Rect, face: Extract<Face, { kind: "column" }>, answer: Answer, steps: readonly Step[]): Ink[] | null {
  const writing = writingSteps(steps);
  if (writing.length === 0) return null;
  const digits = Math.max(face.top.length, face.bottom.length, answer.parts[0]?.value.length ?? 0);
  const width = Math.max(E.step.w, E.step.sign + 12 + digits * PITCH + 2);
  const between = E.step.gap + 0.6 * size(ROLE.exampleConnector) + E.step.gap;
  const lines = firstAndLast(writing, MOST_LINES);
  const linesLeftOf = (stacks: number) => box.x + E.step.left + stacks * width + (stacks - 1) * between + E.lines.gap;
  const stacks = [MOST_STACKS, 1].find((most) => linesFit(box, linesLeftOf(Math.min(most, writing.length)), lines));
  if (stacks === undefined) return null;
  const shown = firstAndLast(writing, stacks);
  const ink: Ink[] = [];
  shown.forEach(({ number }, k) => {
    const x = box.x + E.step.left + k * (width + between);
    const ones = x + width - E.step.ones;
    const at = (place: number, baseline: number, role: TypeRoleName) => onBaseline(ones - place * PITCH - PITCH / 2, baseline, PITCH, DIGIT_H, size(role));
    const row = (value: string, baseline: number, role: TypeRoleName) => [...value].map((digit, i) => text(at(value.length - 1 - i, baseline, role), digit, role, "center"));
    ink.push(text(onBaseline(x, box.y + E.step.label, width, 12, size(ROLE.exampleLabel)), `Step ${number}`, ROLE.exampleLabel, "center"));
    ink.push(...row(face.top, box.y + E.step.top, ROLE.exampleMaths));
    ink.push(text(onBaseline(x + E.step.sign, box.y + E.step.bottom, 12, DIGIT_H, size(ROLE.exampleMaths)), face.sign, ROLE.exampleMaths, "left"));
    ink.push(...row(face.bottom, box.y + E.step.bottom, ROLE.exampleMaths));
    ink.push({ kind: "fill", rect: { x, y: box.y + E.step.rule, w: width, h: PRINT_RULES.line.height }, color: "black" });
    // The digits that the steps up to this one have written, each at its place.
    const written = new Map<number, string>();
    for (const step of steps.slice(0, number)) for (const mark of step.marks) if (mark.mark === "write") written.set(mark.place, mark.digit);
    for (const [place, digit] of [...written].sort((a, b) => b[0] - a[0])) {
      // A digit of two figures is the last column written whole: its tens stand one place further left.
      [...digit].reverse().forEach((figure, i) => ink.push(text(at(place + i, box.y + E.step.result, ROLE.exampleResult), figure, ROLE.exampleResult, "center")));
    }
    if (k < shown.length - 1) {
      const arrowLeft = x + width + E.step.gap;
      ink.push(text(onBaseline(arrowLeft, box.y + E.step.arrow, 0.6 * size(ROLE.exampleConnector), 20, size(ROLE.exampleConnector)), ARROW, ROLE.exampleConnector, "center"));
    }
  });
  ink.push(...stepLines(box, linesLeftOf(shown.length), box.y + E.lines.first, lines));
  return ink;
}

/** A question of another kind: the question with its answer, and its steps below it. */
function lineInk(box: Rect, { face, answer, steps }: Worked): Ink[] {
  const left = box.x + E.step.left;
  const shown = firstAndLast(steps.slice(0, -1).map((step, i) => ({ step, number: i + 1 })), MOST_LINES);
  return [
    text(onBaseline(left, box.y + E.line.question, box.w - 2 * E.step.left, DIGIT_H, size(ROLE.exampleMaths)), questionText(face, answer).replace(/\[([^\]]*)\]/g, "$1"), ROLE.exampleMaths, "left"),
    ...stepLines(box, left, box.y + E.line.first, shown),
  ];
}

/** The box of a worked example: its round border, its caption, and the working of its question when it has one. */
export function exampleInk(box: Rect, worked: Worked | null): Ink[] {
  const ink: Ink[] = [
    { kind: "outline", rect: box, color: "black", width: E.outline, radius: E.radius },
    text(onBaseline(box.x + E.caption.x, box.y + E.caption.baseline, box.w - 2 * E.caption.x, 16, size(ROLE.exampleCaption)), E.caption.text, ROLE.exampleCaption, "left"),
  ];
  if (!worked) return ink;
  const working = worked.face.kind === "column" ? columnInk(box, worked.face, worked.answer, worked.steps) : null;
  return [...ink, ...(working ?? lineInk(box, worked))];
}
