import { keepPrintedUnits } from "./printed-maths";
import { expressionTokens } from "../shapes/rational-expression";
import type { AuthoredExample } from "../bank/authored-example";
import { worksheetMathText, worksheetMathWidth, WORKSHEET_MATH_GAP } from "./worksheet-math-ink";
import type { SnapshotRow, SnapshotSheet } from "../bank/snapshot";
import { answerLine, tokenText, PRINT_RULES, supplementalPreviewId, type Answer, type Face, type FieldsFace, type Ink, type Rect, type Side, type Step, type StoryFace } from "../contract";
import { canonicalJson, seedFrom } from "../hash";
import { PRINTED_ROLES as ROLE, TYPE_ROLES, type TypeRoleName } from "../type-roles";
import { onBaseline, questionText } from "./templates";
import { roleTextWidth } from "./text-width";
import { DENSE_FRACTION_PANEL_HEIGHT } from "./variants";

interface ExampleQuestion { face: Face; answer: Answer; steps: Step[]; question?: unknown; compactQuestion?: true; numberedEquations?: true }

export interface Worked extends ExampleQuestion { second?: ExampleQuestion }

const EXAMPLE_TRIES = 20;

export function workedExample(sheet: SnapshotSheet, side: Side, asked: readonly { face: Face; answer: Answer }[] = [], { allowSharedAnswer = false, exampleRow = sheet[side].exampleRow, forCompactAuthoring = false }: {
  allowSharedAnswer?: boolean;
  exampleRow?: SnapshotRow;
  forCompactAuthoring?: boolean;
} = {}): Worked | null {
  const { exampleSource = { sheetId: sheet.id, side }, rows } = sheet[side];
  const row = exampleRow ?? rows[0];
  const { sheetId, supplementalFaceId } = exampleSource;
  const seedId = supplementalFaceId === undefined ? sheetId : supplementalPreviewId(sheetId, supplementalFaceId);
  const seed = [seedId, exampleSource.side, "example"] as const;
  if (!row) return null;
  const faces = new Set(asked.map((a) => canonicalJson(a.face))), answers = new Set(asked.map((a) => answerLine(a.answer)));
  for (let k = 0; k < EXAMPLE_TRIES; k++) {
    try {
      const { question, answer } = row.shape.generate(row.limits, k === 0 ? seedFrom(...seed) : seedFrom(...seed, k));
      const face = row.shape.face(question);
      if (face.kind === "story" && !exampleRow) return null;
      if (faces.has(canonicalJson(face)) || (!allowSharedAnswer && answers.has(answerLine(answer)))) continue;
      const box = sheet[side].template.sides[side].example;
      const compactQuestion = exampleRow && box && face.kind === "equation" &&
        roleTextWidth(questionLine(face, answer), ROLE.exampleMaths) > box.w - 2 * E.step.left;
      const steps = (exampleRow ? row.shape.workedSteps?.(question, row.limits, sheet[side].mathStyle) : undefined) ?? row.shape.steps(question);
      const worked = { face, answer, steps, question,
        ...(sheet[side].mathStyle === "stix" && face.kind === "fields" && /^[^;]+=[^;]+;/.test(face.prompt) && { numberedEquations: true as const }),
        ...(compactQuestion && { compactQuestion: true as const }) };
      if (box && !questionFits(box, worked, forCompactAuthoring)) continue;
      return worked;
    } catch {
      return null;
    }
  }
  return null;
}

export function fixedWorkedExample(sheet: SnapshotSheet, side: Side): Worked | null {
  const face = sheet[side];
  if ((!face.fixedExample && !face.exampleRow) || face.authoredExample) return null;
  const first = workedExample(sheet, side);
  if (!first || !face.secondExampleRow) return first;
  const second = workedExample(sheet, side, [first], { exampleRow: face.secondExampleRow });
  const box = face.template.sides[side].example;
  return box && second && pairedExampleInk(box, first, second) ? { ...first, second } : null;
}

const E = PRINT_RULES.example;
const size = (role: TypeRoleName) => TYPE_ROLES[role].size;
const text = (rect: Rect, value: string, role: TypeRoleName, align: "left" | "center" | "right"): Ink => ({ kind: "text", rect, role, text: value, align });
const PITCH = 14;
const DIGIT_H = 20;
const ARROW = "→";
const MOST_LINES = 3;
const MOST_STACKS = 2;

function writingSteps(steps: readonly Step[]): { step: Step; number: number }[] {
  return steps.flatMap((step, i) => (step.marks.some((m) => m.mark === "write") ? [{ step, number: i + 1 }] : []));
}

const firstAndLast = <T>(list: readonly T[], most: number): T[] => (list.length <= most ? [...list] : [...list.slice(0, most - 1), list[list.length - 1]]);

const PLACE_NAMES = ["Ones", "Tens", "Hundreds", "Thousands"];
const writtenPlace = (step: Step): number | null => {
  const places = step.marks.flatMap((m) => (m.mark === "write" ? [m.place] : []));
  return places.length === 0 ? null : Math.min(...places);
};
function leadOf(step: Step, number: number, named: boolean): string {
  const place = named ? writtenPlace(step) : null;
  const name = place === null ? undefined : PLACE_NAMES[place];
  return name ? `${number}. ${name}:` : `${number}.`;
}
const linesOfStep = (step: Step): string[] => step.text.split("\n").map((line) => line.replaceAll("−", "-").trim()).filter(Boolean);

type Shown = { step: Step; number: number };

function lineLayout(x: number, shown: readonly Shown[], named: boolean, compact = false) {
  const space = roleTextWidth(" ", ROLE.exampleStep);
  const leads = shown.map(({ step, number }) => leadOf(step, number, named));
  const words = x + Math.max(E.lines.lead, ...leads.map((lead) => roleTextWidth(lead, ROLE.exampleStepLead) + space));
  const first = compact ? 72 : E.lines.first;
  const pitch = compact ? 15 : E.lines.pitch;
  let baseline = first - pitch;
  const placed = shown.map(({ step }, i) => {
    baseline += pitch;
    const lines = linesOfStep(step).map((line, k) => ({ line, baseline: baseline + k * E.lines.wrap }));
    baseline = lines[lines.length - 1]?.baseline ?? baseline;
    return { lead: leads[i], first: lines[0]?.baseline ?? baseline, lines };
  });
  return { words, placed, last: baseline };
}

const wordsRoom = (box: Rect, words: number) => box.x + box.w - E.caption.x - words;
function linesFit(box: Rect, x: number, shown: readonly Shown[], named: boolean): boolean {
  const { words, placed, last } = lineLayout(x, shown, named);
  return last <= E.h - E.lines.last && placed.every(({ lines }) => lines.length > 0 && lines.every(({ line }) => roleTextWidth(line, ROLE.exampleStep) <= wordsRoom(box, words)));
}

const LINE_H = Math.min(16, E.lines.wrap);

function stepLines(box: Rect, x: number, shown: readonly Shown[], named: boolean): Ink[] {
  const { words, placed } = lineLayout(x, shown, named);
  return placed.flatMap(({ lead, first, lines }) => [
    text(onBaseline(x, box.y + first, words - x, LINE_H, size(ROLE.exampleStepLead)), lead, ROLE.exampleStepLead, "left"),
    ...lines.map(({ line, baseline }) => text(onBaseline(words, box.y + baseline, wordsRoom(box, words), LINE_H, size(ROLE.exampleStep)), line, ROLE.exampleStep, "left")),
  ]);
}


function carryOf(steps: readonly Step[], number: number): { place: number; text: string; adds: boolean } | null {
  const step = steps[number - 1];
  const start = writtenPlace(step);
  const before = number > 1 ? steps[number - 2].marks.find((m) => m.mark === "carry" && m.place === start) : undefined;
  if (before) return { place: before.place, text: `+${before.digit}`, adds: true };
  const made = step.marks.find((m) => m.mark === "carry");
  return made ? { place: made.place, text: made.digit, adds: false } : null;
}

function carryBox(box: Rect, center: number, { text: value, adds }: { text: string; adds: boolean }): Ink[] {
  const { w, h, top, outline, dash } = E.carry;
  const rect = { x: center - w / 2 + outline / 2, y: box.y + top + outline / 2, w: w - outline, h: h - outline };
  const inside = { x: rect.x + outline / 2, y: rect.y + outline / 2, w: rect.w - outline, h: rect.h - outline };
  return [
    ...(adds ? [{ kind: "fill" as const, rect, color: "note-grey", radius: E.radius }] : []),
    adds ? { kind: "outline", rect, color: "rule-grey", width: outline, radius: E.radius } : { kind: "outline", rect, color: "black", width: outline, radius: E.radius, dash },
    text(inside, value, ROLE.exampleCarry, "center"),
  ];
}

function algebraColumnInk(box: Rect, face: Extract<Face, { kind: "column" }>, answer: Answer): Ink[] | null {
  const top = /^\(([-\d]*x)([+-]\d+)\)$/.exec(face.top);
  const bottom = /^\(([-\d]*x)([+-]\d+)\)$/.exec(face.bottom);
  if (!top || !bottom) return null;
  const left = box.x + E.step.left;
  const column = (value: string, x: number, y: number, width: number, role: TypeRoleName = ROLE.exampleMaths) =>
    text(onBaseline(left + x, box.y + y, width, DIGIT_H, size(role)), value, role, "right");
  return [
    column(top[1], 28, 50, 38), column(top[2], 70, 50, 38),
    column(face.sign, 0, 76, 24), column(bottom[1], 28, 76, 38), column(bottom[2], 70, 76, 38),
    { kind: "fill", rect: { x: left, y: box.y + 84, w: 112, h: PRINT_RULES.line.height }, color: "black" },
    column(answerLine(answer), 24, 108, 84, ROLE.exampleResult),
  ];
}

function columnInk(box: Rect, face: Extract<Face, { kind: "column" }>, answer: Answer, steps: readonly Step[]): Ink[] | null {
  const algebra = algebraColumnInk(box, face, answer);
  if (algebra) return algebra;
  const writing = writingSteps(steps);
  if (writing.length === 0) return null;
  const onesRoom = E.step.ones + PITCH / 2;
  const digitsRow = Math.max(face.top.length, answer.parts[0]?.value.length ?? 0);
  const width = Math.max(E.step.w, onesRoom + (digitsRow - 1) * PITCH + 2, E.step.sign + 12 + onesRoom + (face.bottom.length - 1) * PITCH);
  const between = E.step.gap + 0.6 * size(ROLE.exampleConnector) + E.step.gap;
  const linesLeftOf = (stacks: number) => box.x + E.step.left + stacks * width + (stacks - 1) * between + E.lines.gap;
  const choices = Array.from({ length: MOST_LINES }, (_, i) => MOST_LINES - i).flatMap((most) => [MOST_STACKS, 1].map((stacks) => ({ stacks, lines: firstAndLast(writing, most) })));
  const fits = choices.find(({ stacks, lines }) => linesFit(box, linesLeftOf(Math.min(stacks, writing.length)), lines, true));
  if (!fits) return null;
  const { stacks, lines } = fits;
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
    const written = new Map<number, string>();
    for (const step of steps.slice(0, number)) for (const mark of step.marks) if (mark.mark === "write") written.set(mark.place, mark.digit);
    for (const [place, digit] of [...written].sort((a, b) => b[0] - a[0])) {
      [...digit].reverse().forEach((figure, i) => ink.push(text(at(place + i, box.y + E.step.result, ROLE.exampleResult), figure, ROLE.exampleResult, "center")));
    }
    const carry = carryOf(steps, number);
    if (carry) ink.push(...carryBox(box, ones - carry.place * PITCH, carry));
    if (k < shown.length - 1) {
      const arrowLeft = x + width + E.step.gap;
      ink.push(text(onBaseline(arrowLeft, box.y + E.step.arrow, 0.6 * size(ROLE.exampleConnector), 20, size(ROLE.exampleConnector)), ARROW, ROLE.exampleConnector, "center"));
    }
  });
  ink.push(...stepLines(box, linesLeftOf(shown.length), lines, true));
  return ink;
}

const questionLine = (face: Face, answer: Answer) => questionText(face, answer).replace(/\[([^\]]*)\]/g, "$1")
  .replaceAll("−", "-").replaceAll("⁄", "/");

const FIELD_EXAMPLE = { first: 37, pitch: 13, bottom: 9 };

function wrapExampleText(value: string, width: number): string[] {
  const rows: string[] = [];
  let line = "";
  for (const word of keepPrintedUnits(value.replaceAll("−", "-")).trim().split(/ +/)) {
    const joined = line ? `${line} ${word}` : word;
    if (line && roleTextWidth(joined, ROLE.exampleStep) > width) {
      rows.push(line);
      line = word;
    } else {
      line = joined;
    }
  }
  if (line) rows.push(line);
  return rows;
}

function fieldExampleInk(box: Rect, face: FieldsFace, answer: Answer, steps: readonly Step[], numberedEquations = false): Ink[] | null {
  const left = box.x + E.step.left;
  const width = box.w - 2 * E.step.left;
  const first = FIELD_EXAMPLE.first;
  const capacity = Math.floor((box.h - first - FIELD_EXAMPLE.bottom) / FIELD_EXAMPLE.pitch) + 1;
  const prompt = wrapExampleText(numberedEquations
    ? face.prompt.split(";").map((equation, i) => `(${i + 1}) ${equation}`).join("; ")
    : face.prompt.replaceAll(";", ", "), width);
  const completeStory = !face.systemGuide && /^(?:Let x (?:be|count)|Let x and y|Let x, y and z)/.test(steps[0]?.text ?? "") &&
    /^(?:There (?:are|were)|The weights|The tens digit|They spend)/.test(steps.at(-1)?.text ?? "");
  const result = wrapExampleText(completeStory ? steps.at(-1)!.text : answer.parts.map(({ value }, i) =>
    `${face.rows[i].label.replace(/=$/, "")} = ${value}`).join(", "), width);
  const working = steps.slice(0, -1).flatMap(step => linesOfStep(step).flatMap(line => wrapExampleText(line, width)));
  if (face.rows.length === 4 && face.systemGuide && working.length >= 2) {
    const paired = working.slice(-2).join(face.systemGuide?.[0]?.[0]?.startsWith("Add all four") ? "; " : "    ");
    if (roleTextWidth(paired, ROLE.exampleStep) <= width) working.splice(-2, 2, paired);
  }
  const room = capacity - prompt.length - result.length;
  if (room < 1 || working.length === 0) return null;
  if (completeStory && working.length > room) return null;
  if (working.length === room + 1 && working.at(-2)?.startsWith("Subtract:") && working.at(-1)?.startsWith("Substitute ")) {
    const combined = working.slice(-2).join(". ");
    if (roleTextWidth(combined, ROLE.exampleStep) <= width) working.splice(-2, 2, combined);
  }
  if (working.length > room) return null;
  const lines = [...prompt, ...working, ...result];
  if (lines.some(line => roleTextWidth(line, ROLE.exampleStep) > width)) return null;
  return lines.map((line, i) => text(
    onBaseline(left, box.y + first + i * FIELD_EXAMPLE.pitch, width, FIELD_EXAMPLE.pitch, size(ROLE.exampleStep)),
    line, ROLE.exampleStep, "left",
  ));
}

function pairedExampleInk(box: Rect, first: ExampleQuestion, second: ExampleQuestion): Ink[] | null {
  if (first.face.kind !== "fields" || second.face.kind !== "fields") return null;
  const width = box.w / 2;
  const left = fieldExampleInk({ ...box, w: width }, first.face, first.answer, first.steps);
  const right = fieldExampleInk({ ...box, x: box.x + width, w: width }, second.face, second.answer, second.steps);
  return left && right ? [...left, ...right] : null;
}

function storyExampleInk(box: Rect, face: StoryFace, answer: Answer, steps: readonly Step[]): Ink[] | null {
  const left = box.x + E.step.left;
  const width = box.w - 2 * E.step.left;
  const capacity = Math.floor((box.h - FIELD_EXAMPLE.first - FIELD_EXAMPLE.bottom) / FIELD_EXAMPLE.pitch) + 1;
  const prompt = wrapExampleText(face.tokens.map(tokenText).join(" "), width);
  const ending = steps.at(-1)?.text;
  const result = wrapExampleText(ending && /^The .+\.$/.test(ending) ? ending : answerLine(answer), width);
  const working = steps.slice(0, -1).flatMap(step => linesOfStep(step).flatMap(line => wrapExampleText(line, width)));
  const room = capacity - prompt.length - result.length;
  if (room < 1 || working.length === 0) return null;
  if (working.length > room) return null;
  const lines = [...prompt, ...working, ...result];
  if (lines.some(line => roleTextWidth(line, ROLE.exampleStep) > width)) return null;
  return lines.map((line, i) => text(
    onBaseline(left, box.y + FIELD_EXAMPLE.first + i * FIELD_EXAMPLE.pitch, width, FIELD_EXAMPLE.pitch, size(ROLE.exampleStep)),
    line, ROLE.exampleStep, "left",
  ));
}

function questionFits(box: Rect, { face, answer, steps, compactQuestion, numberedEquations }: Worked, forCompactAuthoring: boolean): boolean {
  if (face.kind === "column" && columnInk(box, face, answer, steps) !== null) return true;
  if (face.kind === "fields") return fieldExampleInk(box, face, answer, steps, numberedEquations) !== null;
  if (face.kind === "story") return storyExampleInk(box, face, answer, steps) !== null;
  const role = compactQuestion ? ROLE.exampleStep : ROLE.exampleMaths;
  const fitsHeadline = roleTextWidth(questionLine(face, answer), role) <= box.w - 2 * E.step.left;
  if (!fitsHeadline || forCompactAuthoring) return fitsHeadline;
  const shown = steps.slice(0, -1).map((step, i) => ({ step, number: i + 1 }));
  const compact = shown.length > MOST_LINES;
  const { words, placed, last } = lineLayout(box.x + E.step.left, shown, false, compact);
  const first = placed[0]?.first ?? 0;
  return (compact ? last <= box.h - 10 : box.h - 10 - last + first >= E.line.question + 8) &&
    placed.every(({ lines }) => lines.every(({ line }) => roleTextWidth(line, ROLE.exampleStep) <= wordsRoom(box, words)));
}

function lineInk(box: Rect, { face, answer, steps, compactQuestion }: Worked): Ink[] {
  const questionRole = compactQuestion ? ROLE.exampleStep : ROLE.exampleMaths;
  const left = box.x + E.step.left;
  const shown = steps.slice(0, -1).map((step, i) => ({ step, number: i + 1 }));
  const compact = shown.length > MOST_LINES;
  const { words, placed, last } = lineLayout(left, shown, false, compact);
  const lineHeight = compact ? 14 : 16;
  const down = compact ? 0 : Math.min(E.line.first - E.lines.first, box.h - 10 - last);
  return [
    text(onBaseline(left, box.y + E.line.question, box.w - 2 * E.step.left, DIGIT_H, size(questionRole)), questionLine(face, answer), questionRole, "left"),
    ...placed.flatMap(({ lead, first, lines }) => [
      text(onBaseline(left, box.y + down + first, words - left, lineHeight, size(ROLE.exampleStepLead)), lead, ROLE.exampleStepLead, "left"),
      ...lines.map(({ line, baseline }) => text(onBaseline(words, box.y + down + baseline, wordsRoom(box, words), lineHeight, size(ROLE.exampleStep)), line, ROLE.exampleStep, "left")),
    ]),
  ];
}

export const compactCaption = { x: 10, baseline: 13 } as const;

function authoredEquationInk(equation: string, left: number, baseline: number): Ink[] {
  const ink: Ink[] = [];
  let x = left;
  if (equation.includes("/")) {
    const terms = equation.replaceAll("−", "-").split(" = ").map(expressionTokens);
    const words = terms.every(tokens => tokens !== null)
      ? terms.flatMap((tokens, index) => [...(index ? ["="] : []), ...(tokens ?? [])].flatMap(token => token.split(" ")))
      : equation.split(" ");
    for (const word of words) {
      const fraction = /^(\d+)\/(\d+)$/.exec(word);
      if (!fraction) {
        ink.push(worksheetMathText(word === "−" ? "-" : word, x, baseline + 4));
        x += worksheetMathWidth(word) + WORKSHEET_MATH_GAP + 1;
        continue;
      }
      const [, top, bottom] = fraction;
      const w = Math.max(worksheetMathWidth(top), worksheetMathWidth(bottom)) + WORKSHEET_MATH_GAP;
      ink.push(
        worksheetMathText(top, x, baseline - 6, w, "center"),
        { kind: "fill", rect: { x, y: baseline - 1 - PRINT_RULES.line.height / 2, w, h: PRINT_RULES.line.height }, color: "black" },
        worksheetMathText(bottom, x, baseline + 14, w, "center"),
      );
      x += w + WORKSHEET_MATH_GAP + 1;
    }
  } else {
    ink.push(worksheetMathText(equation.replaceAll("−", "-"), left, baseline));
  }
  return ink;
}

export function authoredEquationFits(equation: string, box: Rect): boolean {
  const room = box.w - 2 * compactCaption.x;
  return authoredEquationInk(equation, 0, 0).every(({ rect }) => rect.x + rect.w <= room);
}

function authoredInk(box: Rect, example: AuthoredExample): Ink[] {
  const left = box.x + compactCaption.x;
  if (example.prompt) {
    const role = ROLE.exampleStep;
    const width = box.w - 2 * compactCaption.x;
    const lines = wrapExampleText(example.prompt, width);
    return [
      ...lines.map((line, i) => text(onBaseline(left, box.y + 45 + 17 * i, width, LINE_H, size(role)), line, role, "left")),
      ...authoredEquationInk(example.equation, left, box.y + 64 + 13 * lines.length),
      text(onBaseline(left, box.y + 87 + 13 * lines.length, width, LINE_H, size(role)), example.explanation, role, "left"),
    ];
  }
  if (box.h === DENSE_FRACTION_PANEL_HEIGHT) {
    const role = ROLE.exampleStep;
    const width = roleTextWidth(example.explanation, role) + 8;
    const gap = Math.max(72, width);
    return [
      ...authoredEquationInk(example.equation, left + gap, box.y + 27),
      text(onBaseline(left, box.y + 37, gap - 4, 13, size(role)), example.explanation, role, "left"),
    ];
  }
  const standard = box.h >= E.h;
  const tall = box.h > 60;
  const baseline = box.y + (standard ? 48 : tall ? 35 : 33);
  const ink = authoredEquationInk(example.equation, left, baseline);
  const role = ROLE.exampleStep;
  const explanationBaseline = box.y + (standard ? 76 : tall ? 62 : 51);
  const h = standard ? LINE_H : box.y + box.h - explanationBaseline + 2 * 0.355 * size(role);
  return [...ink, text(onBaseline(left, explanationBaseline, box.w - 2 * compactCaption.x, h, size(role)), example.explanation, role, "left")];
}

export function exampleInk(box: Rect, worked: Worked | null, caption: string = E.caption.text, authored?: AuthoredExample): Ink[] {
  const captionPlace = box.h < E.h ? compactCaption : E.caption;
  const captionWidth = box.h === DENSE_FRACTION_PANEL_HEIGHT
    ? roleTextWidth(caption, ROLE.exampleCaption) + 1 : box.w - 2 * captionPlace.x;
  const ink: Ink[] = [
    { kind: "outline", rect: box, color: "black", width: E.outline, radius: E.radius },
    text(onBaseline(box.x + captionPlace.x, box.y + captionPlace.baseline, captionWidth, box.h < E.h ? 12 : 16, size(ROLE.exampleCaption)), caption, ROLE.exampleCaption, "left"),
  ];
  if (authored) return [...ink, ...authoredInk(box, authored)];
  if (!worked) return ink;
  if (worked.second) return [...ink, ...(pairedExampleInk(box, worked, worked.second) ?? [])];
  const { face, answer, steps } = worked;
  const working = face.kind === "column" ? columnInk(box, face, answer, steps)
    : face.kind === "fields" ? fieldExampleInk(box, face, answer, steps, worked.numberedEquations)
    : face.kind === "story" ? storyExampleInk(box, face, answer, steps) : null;
  return [...ink, ...(working ?? lineInk(box, worked))];
}
