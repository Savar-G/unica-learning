import { expressionTokens } from "../shapes/rational-expression";
import { numberLineMoves, writtenSubstitution, type AuthoredExample } from "../bank/authored-example";
import { worksheetMathText, worksheetMathWidth, WORKSHEET_MATH_GAP } from "./worksheet-math-ink";
import type { SnapshotSheet } from "../bank/snapshot";
import { answerLine, PRINT_RULES, supplementalPreviewId, type Answer, type Face, type FieldsFace, type Ink, type Rect, type Side, type Step } from "../contract";
import { canonicalJson, seedFrom } from "../hash";
import { PRINTED_ROLES as ROLE, TYPE_ROLES, type TypeRoleName } from "../type-roles";
import { onBaseline, questionText } from "./templates";
import { roleTextWidth } from "./text-width";
import { DENSE_FRACTION_PANEL_HEIGHT } from "./variants";

export interface Worked { face: Face; answer: Answer; steps: Step[] }

const EXAMPLE_TRIES = 20;

export function workedExample(sheet: SnapshotSheet, side: Side, asked: readonly { face: Face; answer: Answer }[] = [], { allowSharedAnswer = false } = {}): Worked | null {
  const { exampleSource = { sheetId: sheet.id, side }, rows: [row] } = sheet[side];
  const { sheetId, supplementalFaceId } = exampleSource;
  const seedId = supplementalFaceId === undefined ? sheetId : supplementalPreviewId(sheetId, supplementalFaceId);
  const seed = [seedId, exampleSource.side, "example"] as const;
  if (!row) return null;
  const faces = new Set(asked.map((a) => canonicalJson(a.face))), answers = new Set(asked.map((a) => answerLine(a.answer)));
  for (let k = 0; k < EXAMPLE_TRIES; k++) {
    try {
      const { question, answer } = row.shape.generate(row.limits, k === 0 ? seedFrom(...seed) : seedFrom(...seed, k));
      const face = row.shape.face(question);
      if (face.kind === "story") return null;
      if (faces.has(canonicalJson(face)) || (!allowSharedAnswer && answers.has(answerLine(answer)))) continue;
      const worked = { face, answer, steps: row.shape.steps(question) };
      const box = sheet[side].template.sides[side].example;
      if (box && !questionFits(box, worked)) continue;
      return worked;
    } catch {
      return null;
    }
  }
  return null;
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

function lineLayout(x: number, shown: readonly Shown[], named: boolean) {
  const space = roleTextWidth(" ", ROLE.exampleStep);
  const leads = shown.map(({ step, number }) => leadOf(step, number, named));
  const words = x + Math.max(E.lines.lead, ...leads.map((lead) => roleTextWidth(lead, ROLE.exampleStepLead) + space));
  let baseline = E.lines.first - E.lines.pitch;
  const placed = shown.map(({ step }, i) => {
    baseline += E.lines.pitch;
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

function columnInk(box: Rect, face: Extract<Face, { kind: "column" }>, answer: Answer, steps: readonly Step[]): Ink[] | null {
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

const questionLine = (face: Face, answer: Answer) => questionText(face, answer).replace(/\[([^\]]*)\]/g, "$1").replaceAll("−", "-");

const FIELD_EXAMPLE = { first: 37, pitch: 13, bottom: 9 };

function wrapExampleText(value: string, width: number): string[] {
  const rows: string[] = [];
  let line = "";
  for (const word of value.replaceAll("−", "-").trim().split(/\s+/)) {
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

function fieldExampleInk(box: Rect, face: FieldsFace, answer: Answer, steps: readonly Step[]): Ink[] | null {
  const left = box.x + E.step.left;
  const width = box.w - 2 * E.step.left;
  const capacity = Math.floor((box.h - FIELD_EXAMPLE.first - FIELD_EXAMPLE.bottom) / FIELD_EXAMPLE.pitch) + 1;
  const prompt = wrapExampleText(face.prompt.replaceAll(";", ", "), width);
  const result = wrapExampleText(answer.parts.map(({ value }, i) =>
    `${face.rows[i].label.replace(/=$/, "")} = ${value}`).join(", "), width);
  const working = steps.slice(0, -1).flatMap(step => linesOfStep(step).flatMap(line => wrapExampleText(line, width)));
  const room = capacity - prompt.length - result.length;
  if (room < 1 || working.length === 0) return null;
  const lines = [...prompt, ...firstAndLast(working, room), ...result];
  if (lines.some(line => roleTextWidth(line, ROLE.exampleStep) > width)) return null;
  return lines.map((line, i) => text(
    onBaseline(left, box.y + FIELD_EXAMPLE.first + i * FIELD_EXAMPLE.pitch, width, FIELD_EXAMPLE.pitch, size(ROLE.exampleStep)),
    line, ROLE.exampleStep, "left",
  ));
}

function questionFits(box: Rect, { face, answer, steps }: Worked): boolean {
  if (face.kind === "column" && columnInk(box, face, answer, steps) !== null) return true;
  if (face.kind === "fields") return fieldExampleInk(box, face, answer, steps) !== null;
  return roleTextWidth(questionLine(face, answer), ROLE.exampleMaths) <= box.w - 2 * E.step.left;
}

function lineInk(box: Rect, { face, answer, steps }: Worked): Ink[] {
  const left = box.x + E.step.left;
  const shown = firstAndLast(steps.slice(0, -1).map((step, i) => ({ step, number: i + 1 })), MOST_LINES);
  const { words, placed } = lineLayout(left, shown, false);
  const down = E.line.first - E.lines.first;
  return [
    text(onBaseline(left, box.y + E.line.question, box.w - 2 * E.step.left, DIGIT_H, size(ROLE.exampleMaths)), questionLine(face, answer), ROLE.exampleMaths, "left"),
    ...placed.flatMap(({ lead, first, lines }) => [
      text(onBaseline(left, box.y + down + first, words - left, 16, size(ROLE.exampleStepLead)), lead, ROLE.exampleStepLead, "left"),
      ...lines.map(({ line, baseline }) => text(onBaseline(words, box.y + down + baseline, wordsRoom(box, words), 16, size(ROLE.exampleStep)), line, ROLE.exampleStep, "left")),
    ]),
  ];
}

export const compactCaption = { x: 10, baseline: 13 } as const;

function solutionEquationText(equation: string, left: number, baseline: number): Ink {
  return text(onBaseline(left, baseline, worksheetMathWidth(equation), 16.5, size(ROLE.tokens)), equation, ROLE.tokens, "left");
}

function authoredEquationInk(equation: string, left: number, baseline: number, consistentFractionRoom?: number): Ink[] {
  const ink: Ink[] = [];
  let x = left;
  if (equation.includes("/")) {
    const terms = equation.replaceAll("−", "-").split(" = ").map(expressionTokens);
    const words = terms.every(tokens => tokens !== null)
      ? terms.flatMap((tokens, index) => [...(index ? ["="] : []), ...(tokens ?? [])].flatMap(token => token.split(" ")))
      : equation.split(" ");
    const stacked = /^\d+\/\d+$/;
    const mixedNotation = words.some(word => word.includes("/") && !stacked.test(word)) && words.some(word => stacked.test(word));
    if (consistentFractionRoom !== undefined && mixedNotation) {
      return solutionEquationLines(equation, left, baseline, consistentFractionRoom);
    }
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
  if (consistentFractionRoom !== undefined && ink.some(mark => mark.rect.x + mark.rect.w > left + consistentFractionRoom)) {
    return solutionEquationLines(equation, left, baseline, consistentFractionRoom);
  }
  return ink;
}

function solutionEquationLines(equation: string, left: number, baseline: number, room: number): Ink[] {
  const notation = equation.replaceAll("−", "-");
  if (worksheetMathWidth(notation) <= room) return [worksheetMathText(notation, left, baseline)];
  const lines: string[] = [];
  for (const term of notation.split(" = ")) {
    const line = lines.at(-1);
    const next = line === undefined ? term : `${line} = ${term}`;
    if (line === undefined || worksheetMathWidth(next) > room) {
      lines.push(line === undefined ? term : `= ${term}`);
    } else {
      lines[lines.length - 1] = next;
    }
  }
  return lines.map((line, index) => solutionEquationText(line, left,
    baseline + 12 + SOLUTION_LEADING * (index - lines.length + 1)));
}

export function authoredEquationFits(equation: string, box: Rect, standardMath = false): boolean {
  const room = box.w - 2 * compactCaption.x;
  const ink = authoredEquationInk(equation, 0, 0, standardMath ? room : undefined);
  return ink.every(({ rect }) => rect.x + rect.w <= room) &&
    (!standardMath || Math.max(...ink.map(({ rect }) => rect.y + rect.h)) - Math.min(...ink.map(({ rect }) => rect.y)) <= SOLUTION_LEADING * 2);
}

const SOLUTION_LEADING = 17.5;

const SOLVING = { compact: { baseline: 26, pitch: 11.25 }, full: { baseline: 35, pitch: 14 } };

function solvingColumns(example: AuthoredExample, width: number, standardMath: boolean) {
  const { equation, explanation, solving } = example;
  if (!solving) return [];
  const equations = [equation, ...solving.steps];
  const math = standardMath ? ROLE.tokens : ROLE.exampleStep;
  const notes = solving.check
    ? [...(standardMath ? [explanation] : []), writtenSubstitution(equation, solving.steps.at(-1)!.slice(4))]
    : [explanation];
  const equationLines = equations.map(line => ({ line, role: math }));
  const occupied = (rows: typeof equationLines) => Math.max(...rows.map(({ line }) => roleTextWidth(line, math))) + 12;
  const first = standardMath ? equationLines.slice(0, 3) : equationLines;
  const rest = equationLines.slice(first.length);
  const secondX = occupied(first);
  const split = secondX + (rest.length ? occupied(rest) : 0);
  const noteLines = (room: number) => notes.flatMap(note => wrapExampleText(note, room).map(line => ({ line, role: ROLE.exampleStep })));
  if (!rest.length && width - split < 120) {
    return [{ x: 0, width, baselineOffset: 0, lines: [...equationLines, ...noteLines(width)] }];
  }
  return [
    { x: 0, width: secondX - 5, baselineOffset: 0, lines: first },
    ...(rest.length ? [{ x: secondX, width: split - secondX - 5, baselineOffset: 0, lines: rest }] : []),
    { x: split, width: width - split, baselineOffset: standardMath ? -14.25 : 0, lines: noteLines(width - split) },
  ];
}

function solvingLineBox(box: Rect, standardMath: boolean, role: TypeRoleName, x: number, width: number, offset: number, index: number) {
  const legacy = box.h < E.h ? SOLVING.compact : SOLVING.full;
  const metrics = standardMath
    ? role === ROLE.tokens ? { baseline: 29.25, pitch: 16.75, height: 16 } : { baseline: 29.25, pitch: 12, height: 11.5 }
    : { ...legacy, height: legacy.pitch };
  return onBaseline(box.x + E.step.left + x, box.y + metrics.baseline + offset + index * metrics.pitch, width, metrics.height, size(role));
}

export function authoredSolvingFits(example: AuthoredExample, box: Rect, standardMath = false): boolean {
  return solvingColumns(example, box.w - 2 * E.step.left, standardMath).every(({ x, width, baselineOffset, lines }) =>
    lines.every(({ line, role }, i) => {
      if (!standardMath) {
        const { baseline, pitch } = box.h < E.h ? SOLVING.compact : SOLVING.full;
        return baseline + i * pitch + 4 < box.h && roleTextWidth(line, role) <= width;
      }
      const place = solvingLineBox(box, standardMath, role, x, width, baselineOffset, i);
      return place.y >= box.y && place.y + place.h < box.y + box.h && roleTextWidth(line, role) <= width;
    }));
}

export function authoredStoryFits(story: string, box: Rect): boolean {
  const width = box.w - 2 * compactCaption.x;
  const lines = wrapExampleText(story, width);
  return lines.length <= 2 && lines.every(line => roleTextWidth(line, ROLE.exampleStep) <= width);
}

function numberLineInk(box: Rect, example: AuthoredExample): Ink[] {
  const moves = numberLineMoves(example.equation);
  if (!moves) return [];
  const halves = (box.w - 2 * compactCaption.x) / 2;
  const floor = Math.min(0, ...moves.flatMap(({ start, end }) => [start, end]));
  const ceil = Math.max(0, ...moves.flatMap(({ start, end }) => [start, end]));
  const role = ROLE.exampleStep;
  const caption = (label: string, x: number, y: number, align: "left" | "center" = "center") => {
    const width = roleTextWidth(label, role) + 2 + (label.match(/-/g)?.length ?? 0);
    return text(onBaseline(align === "center" ? x - width / 2 : x, box.y + y, width, 12, size(role)), label, role, align);
  };
  const rule = (x: number, y: number, w: number, h: number): Ink =>
    ({ kind: "fill", rect: { x, y: box.y + y, w, h }, color: "black" });
  const left = box.x + compactCaption.x;
  return [
    ...moves.flatMap(({ start, end }, index) => {
      const x = left + index * halves;
      const pitch = (halves - 36) / (ceil - floor);
      const at = (n: number) => x + 18 + (n - floor) * pitch;
      return [
        caption(example.equation.split(", ")[index], x + halves / 2, 18),
        rule(at(floor), 35, at(ceil) - at(floor), PRINT_RULES.line.height),
        ...Array.from({ length: ceil - floor + 1 }, (_, i) =>
          rule(at(floor + i), 34, PRINT_RULES.line.height, 3)),
        ...(Math.abs(at(start) - at(end)) > 10
          ? [rule(end > start ? at(start) : at(end) + 10, 28, Math.abs(at(start) - at(end)) - 10, PRINT_RULES.line.height)] : []),
        caption(end > start ? "→" : "←", at(end), 31),
        ...[...new Set([start, end, 0])].map(n => caption(String(n), at(n), 47)),
      ];
    }),
    caption(example.explanation, left, 59, "left"),
  ];
}

function authoredInk(box: Rect, example: AuthoredExample, consistentFractions: boolean, standardMath: boolean): Ink[] {
  const left = box.x + compactCaption.x;
  if (example.numberLine) return numberLineInk(box, example);
  if (example.solving) {
    return solvingColumns(example, box.w - 2 * E.step.left, standardMath).flatMap(({ x, width, baselineOffset, lines }) => lines.map(({ line, role }, i) => text(
      solvingLineBox(box, standardMath, role, x, width, baselineOffset, i), line, role, "left",
    )));
  }
  if (example.story) {
    const width = box.w - 2 * compactCaption.x;
    const role = ROLE.exampleStep;
    const line = (words: string, baseline: number) =>
      text(onBaseline(left, box.y + baseline, width, 11, size(role)), words, role, "left");
    return [
      ...wrapExampleText(example.story, width).map((words, i) => line(words, 29 + i * 13)),
      ...authoredEquationInk(example.equation, left, box.y + 70, consistentFractions ? width : undefined),
      line(example.explanation, 101),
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
  const bindings = standardMath && example.at
    ? Object.entries(example.at).map(([variable, value]) => `${variable} = ${value}`).join(", ")
    : "";
  const baseline = box.y + (standard ? 48 : tall ? 35 : 33);
  const role = ROLE.exampleStep;
  const width = box.w - 2 * compactCaption.x;
  const ink = example.separateEquations
    ? example.equation.split(", ").map((equation, i) => consistentFractions
      ? solutionEquationText(equation, left, box.y + 29.5 + SOLUTION_LEADING * i)
      : text(onBaseline(left, box.y + 28 + 14 * i, width, 12, size(role)), equation, role, "left"))
    : authoredEquationInk(example.equation, left, baseline, consistentFractions ? width : undefined);
  const hasFractionRule = ink.some(mark => mark.kind === "fill");
  const roomy = tall && !standard && example.compactPadding === "roomy" && !example.separateEquations &&
    !(consistentFractions && hasFractionRule);
  const normalBaseline = box.y + (standard ? 76 : tall ? 62 : 51);
  const explanationBaseline = roomy ? normalBaseline - 2.4 : normalBaseline;
  const h = standard ? LINE_H : box.y + box.h - normalBaseline + 2 * 0.355 * size(role) - (roomy ? 1.25 : 0);
  return [
    ...(bindings ? [text(onBaseline(left + 70, box.y + compactCaption.baseline, width - 70, 11, size(role)),
      `At ${bindings}`, role, "left")] : []),
    ...ink,
    text(onBaseline(left, explanationBaseline, width, h, size(role)), example.explanation, role, "left"),
  ];
}

export function exampleInk(box: Rect, worked: Worked | null, caption: string = E.caption.text, authored?: AuthoredExample, consistentFractions = false): Ink[] {
  const standardMath = authored?.mathStyle === "standard";
  const captionPlace = box.h < E.h ? compactCaption : E.caption;
  const captionWidth = box.h === DENSE_FRACTION_PANEL_HEIGHT || authored?.numberLine || (standardMath && (authored?.solving || (authored?.at && !authored.story)))
    ? roleTextWidth(caption, ROLE.exampleCaption) + 1 : box.w - 2 * captionPlace.x;
  const ink: Ink[] = [
    { kind: "outline", rect: box, color: "black", width: E.outline, radius: E.radius },
    text(onBaseline(box.x + captionPlace.x, box.y + captionPlace.baseline, captionWidth, box.h < E.h ? 12 : 16, size(ROLE.exampleCaption)), caption, ROLE.exampleCaption, "left"),
  ];
  if (authored) return [...ink, ...authoredInk(box, authored, consistentFractions, standardMath)];
  if (!worked) return ink;
  const { face, answer, steps } = worked;
  const working = face.kind === "column" ? columnInk(box, face, answer, steps)
    : face.kind === "fields" ? fieldExampleInk(box, face, answer, steps) : null;
  return [...ink, ...(working ?? lineInk(box, worked))];
}
