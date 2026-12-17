import { expressionTokens } from "../shapes/rational-expression";
// The working of the worked example on the first page of a topic, as the approved sheet draws it (Carry-final): the method
// of the side as its caption (or "Solution"), the stack of each shown step with its label above it and an arrow between
// them, the carry that a stack makes or adds in a small box above its place, and the lines of each step at the right, each
// after its number and place in bold. The question is one more question of the first row of the side, from a seed of the
// sheet, so every child sees the same example, and it is never one of the questions of the page nor shows the answer of
// one. The crossing out of a borrow is not drawn here (UNI-250).
import { isWorkedStory, type AuthoredExample, type WorkedStory } from "../bank/authored-example";
import { worksheetMathText, worksheetMathWidth, WORKSHEET_MATH_GAP } from "./worksheet-math-ink";
import type { SnapshotSheet } from "../bank/snapshot";
import { answerLine, PRINT_RULES, supplementalPreviewId, type Answer, type Face, type FieldsFace, type Ink, type Rect, type Side, type Step } from "../contract";
import { canonicalJson, seedFrom } from "../hash";
import { PRINTED_ROLES as ROLE, TYPE_ROLES, type TypeRoleName } from "../type-roles";
import { onBaseline, questionText } from "./templates";
import { roleTextWidth } from "./text-width";
import { DENSE_FRACTION_PANEL_HEIGHT } from "./variants";
import { divisionExampleInk } from "./division-example-ink";
import { barModelInk } from "./bar-model-ink";

export interface Worked { face: Face; answer: Answer; steps: Step[] }

/** How many seeds the example tries before a side prints its box with no worked question. */
const EXAMPLE_TRIES = 20;

export const printedAnswerKey = (text: string): string => text.trim().replaceAll("⁄", "/").replaceAll("−", "-")
  .replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ");

/**
 * The worked question of a side: one more question of its first row, or null when the row has no plain question to show.
 * It never shows a question of the page, nor the answer of one (`asked`): the box would give that answer away. The first
 * seed is the one of every earlier book; a later seed is tried only when an earlier question is on the page.
 */
export function workedExample(sheet: SnapshotSheet, side: Side, asked: readonly { face: Face; answer: Answer }[] = [], { allowSharedAnswer = false, accept = () => true, tries = EXAMPLE_TRIES }: { allowSharedAnswer?: boolean; accept?: (worked: Worked) => boolean; tries?: number } = {}): Worked | null {
  const { exampleSource = { sheetId: sheet.id, side }, rows: [row] } = sheet[side];
  const { sheetId, supplementalFaceId } = exampleSource;
  const seedId = supplementalFaceId === undefined ? sheetId : supplementalPreviewId(sheetId, supplementalFaceId);
  const seed = [seedId, exampleSource.side, "example"] as const;
  if (!row) return null;
  // An answer is compared as it prints: 4 stored as a fraction and 4 stored as a whole number read the same.
  const faces = new Set(asked.map((a) => canonicalJson(a.face)));
  const answers = new Set(asked.map((a) => printedAnswerKey(answerLine(a.answer))));
  for (let k = 0; k < tries; k++) {
    try {
      const { question, answer } = row.shape.generate(row.limits, k === 0 ? seedFrom(...seed) : seedFrom(...seed, k));
      const face = row.shape.face(question);
      if (face.kind === "story") return null;
      if (faces.has(canonicalJson(face)) || (!allowSharedAnswer && answers.has(printedAnswerKey(answerLine(answer))))) continue;
      const worked = { face, answer, steps: row.shape.steps(question) };
      // A question whose line is wider than the panel cannot print: try the next seed, as for a question of the page.
      const box = sheet[side].template.sides[side].example;
      if ((box && !questionFits(box, worked)) || !accept(worked)) continue;
      return worked;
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

/** The names of the places of a stack, from the ones. A step line names the lowest place that its step writes. */
const PLACE_NAMES = ["Ones", "Tens", "Hundreds", "Thousands"];
/** The lowest place that a step writes a digit in, or null when it writes none. */
const writtenPlace = (step: Step): number | null => {
  const places = step.marks.flatMap((m) => (m.mark === "write" ? [m.place] : []));
  return places.length === 0 ? null : Math.min(...places);
};
/** The bold start of a step line: "1. Ones:" when the step writes in a named place, else "1.". It is never empty. */
function leadOf(step: Step, number: number, named: boolean): string {
  const place = named ? writtenPlace(step) : null;
  const name = place === null ? undefined : PLACE_NAMES[place];
  return name ? `${number}. ${name}:` : `${number}.`;
}
/** The lines that a step prints: its text, broken where it has a line break. */
const linesOfStep = (step: Step): string[] => step.text.split("\n").map((line) => line.replaceAll("−", "-").trim()).filter(Boolean);

type Shown = { step: Step; number: number };

/**
 * Where the words of the step lines start, right of the widest bold start, and the baseline of each line: a step starts
 * `pitch` below the step before it, and a broken line goes on `wrap` below.
 */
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

/** The room for the words of a step line from `words` to the right padding of the box. */
const wordsRoom = (box: Rect, words: number) => box.x + box.w - E.caption.x - words;
/**
 * Whether the lines of the shown steps fit the box: each line in its room (a role whose font cannot be measured counts
 * as too wide), and the last line `last` above the bottom of the box.
 */
function linesFit(box: Rect, x: number, shown: readonly Shown[], named: boolean): boolean {
  const { words, placed, last } = lineLayout(x, shown, named);
  return last <= E.h - E.lines.last && placed.every(({ lines }) => lines.length > 0 && lines.every(({ line }) => roleTextWidth(line, ROLE.exampleStep) <= wordsRoom(box, words)));
}

/** The lines of text of the shown steps: the number and place in bold, then the words of the step, one line or more. */
/** The height of the box of a step line: no more than the pitch of a wrapped line, so the boxes of two lines never meet. */
const LINE_H = Math.min(16, E.lines.wrap);

function stepLines(box: Rect, x: number, shown: readonly Shown[], named: boolean): Ink[] {
  const { words, placed } = lineLayout(x, shown, named);
  return placed.flatMap(({ lead, first, lines }) => [
    text(onBaseline(x, box.y + first, words - x, LINE_H, size(ROLE.exampleStepLead)), lead, ROLE.exampleStepLead, "left"),
    ...lines.map(({ line, baseline }) => text(onBaseline(words, box.y + baseline, wordsRoom(box, words), LINE_H, size(ROLE.exampleStep)), line, ROLE.exampleStep, "left")),
  ]);
}


/**
 * The carry box of the stack of a step: the carry that the step adds, from the step before it into the place it starts
 * at, as "+4" in a grey box; or else the carry that the step makes, as "4" in a white box. A stack shows one at most.
 */
function carryOf(steps: readonly Step[], number: number): { place: number; text: string; adds: boolean } | null {
  const step = steps[number - 1];
  const start = writtenPlace(step);
  const before = number > 1 ? steps[number - 2].marks.find((m) => m.mark === "carry" && m.place === start) : undefined;
  if (before) return { place: before.place, text: `+${before.digit}`, adds: true };
  const made = step.marks.find((m) => m.mark === "carry");
  return made ? { place: made.place, text: made.digit, adds: false } : null;
}

/**
 * A carry box over the place whose middle is `center`, with its digit in the middle. The print rules give the outer edge
 * of its border, as the frame measures it; the border is drawn on the line half its width inside that edge, so that it
 * stays clear of the step label above it.
 */
function carryBox(box: Rect, center: number, { text: value, adds }: { text: string; adds: boolean }): Ink[] {
  const { w, h, top, outline, dash } = E.carry;
  const rect = { x: center - w / 2 + outline / 2, y: box.y + top + outline / 2, w: w - outline, h: h - outline };
  const inside = { x: rect.x + outline / 2, y: rect.y + outline / 2, w: rect.w - outline, h: rect.h - outline };
  return [
    ...(adds ? [{ kind: "fill" as const, rect, color: "note-grey", radius: E.radius }] : []),
    // The carry that a step makes is in a white box with a dashed border; the carry that a step adds has a solid one.
    adds ? { kind: "outline", rect, color: "rule-grey", width: outline, radius: E.radius } : { kind: "outline", rect, color: "black", width: outline, radius: E.radius, dash },
    text(inside, value, ROLE.exampleCarry, "center"),
  ];
}

/**
 * The stacks of the shown steps, each with the digits written so far, and the lines of the steps right of them. A wide
 * stack leaves less room for the lines: when a line does not fit beside two stacks, the box shows the last stack alone, and
 * when it does not fit beside one, null (the question and its lines across the box, as `lineInk` draws them).
 */
function columnInk(box: Rect, face: Extract<Face, { kind: "column" }>, answer: Answer, steps: readonly Step[]): Ink[] | null {
  const writing = writingSteps(steps);
  if (writing.length === 0) return null;
  // A stack is as wide as its widest row: the sign shares its row with the lower number only, so a long answer does not
  // make room for the sign as well (Carry-final: a two-digit number times one digit, with three digits in its product, in a stack of 54 points).
  const onesRoom = E.step.ones + PITCH / 2;
  const digitsRow = Math.max(face.top.length, answer.parts[0]?.value.length ?? 0);
  const width = Math.max(E.step.w, onesRoom + (digitsRow - 1) * PITCH + 2, E.step.sign + 12 + onesRoom + (face.bottom.length - 1) * PITCH);
  const between = E.step.gap + 0.6 * size(ROLE.exampleConnector) + E.step.gap;
  const linesLeftOf = (stacks: number) => box.x + E.step.left + stacks * width + (stacks - 1) * between + E.lines.gap;
  // The most lines first (the first steps and the last one), beside two stacks or else one; then fewer lines.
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
    // The digits that the steps up to this one have written, each at its place.
    const written = new Map<number, string>();
    for (const step of steps.slice(0, number)) for (const mark of step.marks) if (mark.mark === "write") written.set(mark.place, mark.digit);
    for (const [place, digit] of [...written].sort((a, b) => b[0] - a[0])) {
      // A digit of two figures is the last column written whole: its tens stand one place further left.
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

/** The question line of a worked question as `lineInk` prints it. */
function questionLine(face: Face, answer: Answer): string {
  // The bundled fonts hold neither the minus sign nor the fraction slash of typed notation.
  const text = questionText(face, answer).replace(/\[([^\]]*)\]/g, "$1").replaceAll("−", "-").replaceAll("⁄", "/");
  return face.kind === "equation" ? solutionEquations(text).join(TEXT_EQUATION_SEPARATOR) : text;
}

const FIELD_EXAMPLE = { first: 37, pitch: 13, bottom: 9 };
const TEXT_EQUATION_SEPARATOR = "  ·  ";
/** Holds a separator together while a line wraps. The bundled fonts do not hold this space, so no line prints it. */
const UNBROKEN_SPACE = "\u00a0";
const unbroken = (line: string) => line.replaceAll(TEXT_EQUATION_SEPARATOR, TEXT_EQUATION_SEPARATOR.replaceAll(" ", UNBROKEN_SPACE));

function wrapExampleText(value: string, width: number): string[] {
  const rows: string[] = [];
  let line = "";
  for (const part of unbroken(value).replaceAll("−", "-").trim().split(/[ \t\r\n]+/)) {
    const word = part.replaceAll(UNBROKEN_SPACE, " ");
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

/** These spaces are kept together by the text wrapper, which prints them as plain spaces. */
export function separatedFieldEquations(line: string): string {
  const equations = solutionEquations(line);
  return equations.length > 1 ? unbroken(equations.join(TEXT_EQUATION_SEPARATOR)) : line.replaceAll(";", ", ");
}

/** A labelled worksheet may need several lines for its givens and its solution. */
function fieldExampleInk(box: Rect, face: FieldsFace, answer: Answer, steps: readonly Step[]): Ink[] | null {
  const left = box.x + E.step.left;
  const width = box.w - 2 * E.step.left;
  const capacity = Math.floor((box.h - FIELD_EXAMPLE.first - FIELD_EXAMPLE.bottom) / FIELD_EXAMPLE.pitch) + 1;
  const prompt = wrapExampleText(separatedFieldEquations(face.prompt), width);
  const result = wrapExampleText(answer.parts.map(({ value }, i) =>
    `${face.rows[i].label.replace(/=$/, "")} = ${value}`).join(TEXT_EQUATION_SEPARATOR), width);
  const working = steps.slice(0, -1).flatMap(step => linesOfStep(step)
    .flatMap(line => wrapExampleText(solutionEquations(line).join(TEXT_EQUATION_SEPARATOR), width)));
  const room = capacity - prompt.length - result.length;
  if (room < 1 || working.length === 0) return null;
  const lines = [...prompt, ...firstAndLast(working, room), ...result];
  if (lines.some(line => roleTextWidth(line, ROLE.exampleStep) > width)) return null;
  return lines.map((line, i) => text(
    onBaseline(left, box.y + FIELD_EXAMPLE.first + i * FIELD_EXAMPLE.pitch, width, FIELD_EXAMPLE.pitch, size(ROLE.exampleStep)),
    line, ROLE.exampleStep, "left",
  ));
}

/**
 * Whether a worked question prints in its panel: a column question beside its stacks has no question line, and any other
 * question has its line, which must fit across the panel.
 */
function questionFits(box: Rect, { face, answer, steps }: Worked): boolean {
  if (face.kind === "column" && columnInk(box, face, answer, steps) !== null) return true;
  if (face.kind === "fields") return fieldExampleInk(box, face, answer, steps) !== null;
  return roleTextWidth(questionLine(face, answer), ROLE.exampleMaths) <= box.w - 2 * E.step.left;
}

/** A question of another kind: the question with its answer, and its steps below it, each on its own line. */
function lineInk(box: Rect, { face, answer, steps }: Worked): Ink[] {
  const left = box.x + E.step.left;
  const shown = firstAndLast(steps.slice(0, -1).map((step, i) => ({ step, number: i + 1 })), MOST_LINES);
  const { words, placed } = lineLayout(left, shown, false);
  const down = E.line.first - E.lines.first;
  return [
    text(onBaseline(left, box.y + E.line.question, box.w - 2 * E.step.left, DIGIT_H, size(ROLE.exampleMaths)), questionLine(face, answer), ROLE.exampleMaths, "left"),
    ...placed.flatMap(({ lead, first, lines }) => [
      text(onBaseline(left, box.y + down + first, words - left, 16, size(ROLE.exampleStepLead)), lead, ROLE.exampleStepLead, "left"),
      ...lines.map(({ line, baseline }) => text(onBaseline(words, box.y + down + baseline, wordsRoom(box, words), 16, size(ROLE.exampleStep)),
        solutionEquations(line).join(TEXT_EQUATION_SEPARATOR), ROLE.exampleStep, "left")),
    ]),
  ];
}

/**
 * The box of a worked example: its round border, its caption (the method of the side, or "Solution"), and the working of
 * its question when it has one.
 */
export const compactCaption = { x: 10, baseline: 13 } as const;
/** The least room that a dense panel keeps for its title and method. */
const DENSE_METHOD_WIDTH = 72;

const EQUATION_GAP = 12;
const EQUATION_SEPARATOR = "·";
const rewriteEquality = /-?\d+\s*[/⁄]\s*\d+\s*=\s*-?\d+\s*[/⁄]\s*\d+/g;

/** Separate independent equalities while leaving the equals signs of a calculation chain together. */
function solutionEquations(equation: string): string[] {
  const separator = /\b(?!LCM\b)[a-z]{2,}\b/i.test(equation)
    ? /\s*[;·]\s*|\r?\n/
    : /\s*[;·]\s*|,\s+(?![^()]*\))|\r?\n/;
  const explicit = equation.split(separator).map(part => part.trim());
  if (explicit.length > 1 && explicit.every(part => part.includes("="))) return explicit;
  const rewrites = equation.match(rewriteEquality);
  if (rewrites && rewrites.length > 1 && !equation.replace(rewriteEquality, "").trim()) return rewrites;
  return [equation];
}

function singleEquationInk(equation: string, left: number, baseline: number): Ink[] {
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

function authoredEquationInk(equation: string, left: number, baseline: number): Ink[] {
  const equations = solutionEquations(equation);
  if (equations.length === 1) return singleEquationInk(equation, left, baseline);
  const ink: Ink[] = [];
  let x = left;
  for (const [index, part] of equations.entries()) {
    if (index > 0) {
      const separator = worksheetMathText(EQUATION_SEPARATOR, x + EQUATION_GAP, baseline + 4);
      ink.push(separator);
      x = separator.rect.x + separator.rect.w + EQUATION_GAP;
    }
    const words = singleEquationInk(part.replace(/\s*[/⁄]\s*/g, "/").replace(/\s*=\s*/g, " = "), x, baseline);
    ink.push(...words);
    x = Math.max(...words.map(mark => mark.rect.x + mark.rect.w));
  }
  return ink;
}

/** Measure the same ink rectangles the panel draws, including the space between stacked fractions. */
export function authoredEquationFits(equation: string, box: Rect): boolean {
  const room = box.w - 2 * compactCaption.x;
  return authoredEquationInk(equation, 0, 0).every(({ rect }) => rect.x + rect.w <= room);
}

function companionPlaces(box: Rect) {
  const left = box.x + compactCaption.x;
  const half = (box.w - 2 * compactCaption.x) / 2;
  const captionWidth = roleTextWidth("Solution", ROLE.exampleCaption) + 12;
  const betweenEquations = 2 * EQUATION_GAP + worksheetMathWidth(EQUATION_SEPARATOR);
  return [
    { left, equationWidth: half - betweenEquations, captionX: left + captionWidth, captionWidth: half - captionWidth - 8 },
    { left: left + half, equationWidth: half, captionX: left + half, captionWidth: half },
  ];
}

export function companionExamplesFit(box: Rect, examples: readonly AuthoredExample[]): boolean {
  return examples.every(({ equation, explanation }, index) => {
    const place = companionPlaces(box)[index];
    return authoredEquationInk(equation, 0, 0).every(({ rect }) => rect.x + rect.w <= place.equationWidth)
      && roleTextWidth(explanation, ROLE.exampleStep) <= place.captionWidth;
  });
}

/** The method of a dense panel stands under its title. Two short lines leave more room for the worked equation beside them. */
function denseMethodLines(explanation: string): string[] {
  const width = (line: string) => roleTextWidth(line, ROLE.exampleStep);
  const sentences = explanation.split(/(?<=\.) /);
  const breaks = sentences.slice(1).map((_, index) => [sentences.slice(0, index + 1).join(" "), sentences.slice(index + 1).join(" ")]);
  const widest = (lines: readonly string[]) => Math.max(...lines.map(width));
  return width(explanation) + 8 <= DENSE_METHOD_WIDTH || !breaks.length ? [explanation]
    : breaks.reduce((best, lines) => widest(lines) < widest(best) ? lines : best);
}

const methodWidth = (lines: readonly string[]) => Math.max(DENSE_METHOD_WIDTH, ...lines.map(line => roleTextWidth(line, ROLE.exampleStep) + 8));

/** The room that a split method takes from its worked equation. */
export const denseMethodWidth = (explanation: string): number => methodWidth(denseMethodLines(explanation));

/** Whether every line of an authored example ends inside its panel. */
export function authoredExampleFits(box: Rect, example: AuthoredExample): boolean {
  const room = box.x + box.w - compactCaption.x;
  return (!isWorkedStory(example) || wrapExampleText(example.story, box.w - 2 * compactCaption.x).length <= STORY_LINES.length) &&
    authoredInk(box, example).every(({ rect }) => rect.x + rect.w <= room + 0.01);
}

const exampleLine = (x: number, baseline: number, value: string): Ink => {
  const role = ROLE.exampleStep;
  return text(onBaseline(x, baseline, roleTextWidth(value, role) + 1, 13, size(role)), value, role, "left");
};
const inkRight = (ink: readonly Ink[]): number => Math.max(...ink.map(({ rect }) => rect.x + rect.w));

const STORY_LINES = [26, 39];
/** A story of one line stands lower, with the same space below it. */
const SHORT_STORY_LINE = 31;
/** A story, why it becomes its sum, then the finished sum with the answer as a sentence. */
function workedStoryInk(box: Rect, left: number, { story, explanation, equation, result }: WorkedStory): Ink[] {
  const lines = wrapExampleText(story, box.w - 2 * compactCaption.x);
  const stacked = equation.includes("/");
  const baseline = box.y + (stacked ? 77 : 80);
  const working = authoredEquationInk(equation, left, baseline);
  return [
    ...lines.map((line, i) => exampleLine(left, box.y + (lines.length === 1 ? SHORT_STORY_LINE : STORY_LINES[i] ?? STORY_LINES[1]), line)),
    exampleLine(left, box.y + (lines.length === 1 ? 49 : 52.5), explanation),
    ...working,
    exampleLine(inkRight(working) + 14, baseline + (stacked ? 4 : 0), result),
  ];
}

const METHOD_LINES = [20, 35];
/** A whole-number method in the low panel: the finished sum first, then its steps in one line or two. */
function lowMethodInk(box: Rect, left: number, { equation, explanation }: AuthoredExample): Ink[] {
  const sum = authoredEquationInk(equation, left, box.y + 34);
  const start = inkRight(sum) + 18;
  const steps = explanation.split(/(?<=\.) /);
  const room = box.x + box.w - compactCaption.x - start;
  const lines = roleTextWidth(explanation, ROLE.exampleStep) + 1 <= room ? [explanation]
    : [steps.slice(0, -1).join(" "), steps[steps.length - 1]];
  return [...sum, ...lines.map((line, i) => exampleLine(start, box.y + (lines.length === 1 ? 33 : METHOD_LINES[i]), line))];
}

function authoredInk(box: Rect, example: AuthoredExample): Ink[] {
  if (example.bracketDivision) return divisionExampleInk(box, example.bracketDivision);
  const left = box.x + compactCaption.x;
  if (isWorkedStory(example)) return workedStoryInk(box, left, example);
  if (box.h === DENSE_FRACTION_PANEL_HEIGHT && !example.splitMethod && !example.equation.includes("/")) return lowMethodInk(box, left, example);
  if (example.barModel) {
    const { parts, total } = example.barModel;
    const frame = { x: left, y: box.y + 17, w: 168, h: PRINT_RULES.textHeight + 2 };
    const bracket = { ...frame, y: frame.y + frame.h + 2, h: 3 };
    const workLeft = frame.x + frame.w + 14;
    const workWidth = box.x + box.w - compactCaption.x - workLeft;
    const role = ROLE.exampleStep;
    return [
      ...barModelInk(parts, frame, bracket),
      text({ ...frame, y: bracket.y + bracket.h + 1, h: 12 }, total, role, "center"),
      text(onBaseline(workLeft, box.y + 32, workWidth, 13, size(role)), example.explanation, role, "left"),
      text(onBaseline(workLeft, box.y + 53, workWidth, 15, size(role)), example.equation, role, "left"),
    ];
  }
  if (example.companion) {
    const places = companionPlaces(box);
    const baseline = box.y + 31.5;
    const companion = example.companion;
    const separatorX = places[1].left - EQUATION_GAP - worksheetMathWidth(EQUATION_SEPARATOR);
    return [
      worksheetMathText(EQUATION_SEPARATOR, separatorX, baseline + 4),
      ...places.flatMap(({ left, captionX, captionWidth }, index) => {
        const { equation, explanation } = index === 0 ? example : companion;
        const role = ROLE.exampleStep;
        return [
          ...authoredEquationInk(equation, left, baseline),
          text(onBaseline(captionX, box.y + 10.75, captionWidth, 11.5, size(role)), explanation, role, "left"),
        ];
      }),
    ];
  }
  if (box.h === DENSE_FRACTION_PANEL_HEIGHT) {
    const role = ROLE.exampleStep;
    const lines = example.splitMethod ? denseMethodLines(example.explanation) : [example.explanation];
    const gap = methodWidth(lines);
    return [
      ...authoredEquationInk(example.equation, left + gap, box.y + 27),
      ...lines.map((line, index) =>
        text(onBaseline(left, box.y + (lines.length === 1 ? 37 : 28.5 + 11 * index), gap - 4, lines.length === 1 ? 13 : 11, size(role)), line, role, "left")),
    ];
  }
  const standard = box.h >= E.h;
  const tall = box.h > 60;
  const baseline = box.y + (standard ? 48 : tall ? 35 : 33);
  const ink = authoredEquationInk(example.equation, left, baseline);
  const role = ROLE.exampleStep;
  const explanationBaseline = box.y + (standard ? 76 : tall ? 62 : 51);
  const h = standard ? LINE_H : box.y + box.h - explanationBaseline + 2 * 0.355 * size(role);
  const words = text(onBaseline(left, explanationBaseline, box.w - 2 * compactCaption.x, h, size(role)), example.explanation, role, "left");
  if (!example.storyPrompt) return [...ink, words];
  const prompt: Ink = { kind: "flow", rect: { x: left, y: box.y + 16, w: box.w - 2 * compactCaption.x, h: 18 },
    role, tokens: [...example.storyPrompt] };
  const calculation = text(onBaseline(left, box.y + 46, box.w - 2 * compactCaption.x, 12, size(role)),
    example.equation, role, "left");
  return [prompt, calculation, words];
}

export function exampleInk(box: Rect, worked: Worked | null, caption: string = E.caption.text, authored?: AuthoredExample): Ink[] {
  const captionPlace = box.h < E.h ? compactCaption : E.caption;
  const captionWidth = box.h === DENSE_FRACTION_PANEL_HEIGHT || authored?.bracketDivision || authored?.barModel || authored?.companion
    ? roleTextWidth(caption, ROLE.exampleCaption) + 1 : box.w - 2 * captionPlace.x;
  const ink: Ink[] = [
    { kind: "outline", rect: box, color: "black", width: E.outline, radius: E.radius },
    text(onBaseline(box.x + captionPlace.x, box.y + captionPlace.baseline, captionWidth, box.h < E.h ? 12 : 16, size(ROLE.exampleCaption)), caption, ROLE.exampleCaption, "left"),
  ];
  if (authored) return [...ink, ...authoredInk(box, authored)];
  if (!worked) return ink;
  const { face, answer, steps } = worked;
  const working = face.kind === "column" ? columnInk(box, face, answer, steps)
    : face.kind === "fields" ? fieldExampleInk(box, face, answer, steps) : null;
  return [...ink, ...(working ?? lineInk(box, worked))];
}
