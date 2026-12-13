// The page templates: rectangles in points. A template writes both sides out from the same numbers: the spine zone is on
// the left of a front page and on the right of a back page, and everything moves with it. The frame, the stacks, the
// practice facts, the worked example, the notes and the word problems follow the approved Level 3 sheets (FigJam section
// 09, 2026-12-01); the other layouts keep their own grids inside the same content edges.
import { systemPlaces, systemTemplate } from "./system-working";
import { storyPairPlaces, storyPairTemplate } from "./story-pair-working";
import { WORKED_STORY_PAIRS, WORKING_MIXED, isSystemTemplate, WORKED_SYSTEMS, SYSTEM_REVIEW, SYSTEM_EXAMPLE, PRACTICE_FACTS, CONTENT_WIDTH, contentLeft, EXAMPLE_WORKING_MATH, EXAMPLE_WORKING_STORIES, FULL_WIDTH_MATH, FULL_WIDTH_WIDE_ANSWER, isFullWidthMath, isWorkingMath, PRINT_RULES, WORKED_LINEAR_EQUATIONS, type Face, type Rect, type Side } from "../contract";
import { PRINTED_ROLES, STACK_DIGIT_PITCH, TYPE_ROLES } from "../type-roles";
import { GRAPH_SHAPES, LINE_GRAPH_TEMPLATE } from "../line-graph";
import { linearWorkingTemplate, linearWorkingPlaces } from "./linear-working";
import { bookMathLayouts } from "./book-math-layout";
import { divisionReview, mixedBookDivisionLayouts } from "./division-review";
import { deepFrozen } from "./copies";
import { divisionContinuationTemplates, divisionReviewPlaces } from "./division-continuations";
import { fractionPlaces } from "./fraction-places";
import { rewriteLayouts, rewriteTerms } from "./fraction-rewrite-place";
import { guidedFractionSlots, guidedFractions, isBookFractionTemplate, isCompactBookFraction, LEVEL_FIVE_DENSE_GUIDED_EXAMPLE } from "./guided-fraction";
import type { AnswerArea, ColumnPlace, EndBlankLayout, FieldsPlace, FigurePlace, GraphPlace, BracketPlace, ItemPlace, PageTemplate, StoryPlace, TokenCell, TokenPlace } from "./template-types";
import { areaAt } from "./answer-area";
import { EXPRESSION_GRID as LINE, EXPRESSION, expressionHolds, expressionPlace, expressions, fullWidthMath, fullWidthMathPlaces } from "./expression-places";
import { frame, onBaseline } from "./page-frame";
import { exampleBox, movedDown, openVariant, withExample } from "./variants";
import { WIDE_FACTS_ID, wideFactPlaces, wideFacts } from "./wide-facts";
import { mixedWorkingPlaces, mixedWorkingTemplate } from "./mixed-working";
import { workingMathPlaces, workingMathTemplate } from "./working-math";
import { storyPlaces } from "./story-unit";
import { BOOK_FRACTION_STORY_TEMPLATE, BOOK_STORY_TEMPLATE, FRACTION_STORY_TEMPLATE, NARROW_ANSWER_STORY_TEMPLATE, storiesTemplate } from "./story-place";
import { RATIONAL_STORY_SEVEN_TEMPLATE, RATIONAL_STORY_TEMPLATE, rationalStoriesTemplate } from "./rational-story-place";
import { besideFrame, ROWS_BOTTOM } from "./beside-frame";

export { needsOf, type Needs } from "./template-needs";
export { headingTexts, onBaseline } from "./page-frame";
export type * from "./template-types";
export { cellsFor, fitProblem, placeProblem, questionText, tokensOf } from "./template-fit";

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const LIVE = CONTENT_WIDTH;
const liveLeft = contentLeft;
/** Where the questions of a grid start, and the line that they end above: the QR code and the footer stand below it. */
const ROWS_TOP = LINE.top;
const { cell: CELL, line: PRINTED_LINE, textHeight: TEXT_HEIGHT } = PRINT_RULES;
/** The number of a question: "(16)" fits. */
const LABEL_WIDTH = PRINT_RULES.label.w;
const LABEL_SIZE = TYPE_ROLES[PRINTED_ROLES.number].size;
const labelOn = (x: number, baseline: number, h = 18): Rect => onBaseline(x, baseline, LABEL_WIDTH, h, LABEL_SIZE);

// The stacks of the approved sheets: two columns, the number of a question at the left, the stack beside it with its
// sign at the left and its digits at the right, a rule under the lower number and the answer box under the rule. A row
// is placed by the top of its answer box: the other parts stand at fixed distances above it.
const STACK_SIZE = TYPE_ROLES[PRINTED_ROLES.stack].size;
const STACK = {
  columns: 2, pitchX: 228, slotW: 214, label: 4, block: 36,
  /** The narrowest stack, the room of its sign and the room right of its ones digit. */
  w: 74, signRoom: 21.6, signInset: 6, rightRoom: 5.8, ones: 14.6,
  box: PRINT_RULES.answer.minHeight, rule: 6, bottomLine: 11.75, topLine: 38, labelLine: 44.3, digitH: 24,
  slotTop: 60, slotH: 130, workGap: 2,
};
/** The rows of a page of stacks (Intro-final) and of the stacks below a worked example (Carry-final): the top of the first answer box and the pitch. */
const STACK_ROWS = { top: 173, pitch: 140, rows: 4 };
export const STACK_TOP_LINE = STACK.topLine; // the top line of a stack, above the top of its answer box (carry-place.ts)
const EXAMPLE_STACK_ROWS = { top: 324, pitch: 144, rows: 3 };

/** The width of a stack of `digits` places: as narrow as the approved one, or wide enough for its sign and digits. */
const stackWidth = (digits: number) => Math.max(STACK.w, STACK.signRoom + digits * STACK_DIGIT_PITCH + STACK.rightRoom);

function place(side: Side, digits: number, column: number, boxTop: number): ColumnPlace {
  const x = liveLeft(side) + column * STACK.pitchX;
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
const bothSides = <P extends ItemPlace>(count: number, place: (side: Side, index: number) => P, noteSpan?: (side: Side) => { x: number; w: number }): PageTemplate<P>["sides"] => {
  const side = (s: Side) => ({ frame: frame(s), places: Array.from({ length: count }, (_, i) => place(s, i)), ...(noteSpan ? { noteSpan: noteSpan(s) } : {}) });
  return { front: side("front"), back: side("back") };
};

/** A note on a page of stacks stands across their answer boxes, from the left edge of the first column to the right edge of the last. */
const stackNoteSpan = (digits: number) => (side: Side) => {
  const x = liveLeft(side) + STACK.block;
  return { x, w: (STACK.columns - 1) * STACK.pitchX + stackWidth(digits) };
};

/** Column stacks on a side: two across, and `rows.rows` down. */
const stacks = (id: string, digits: number, rows = STACK_ROWS): PageTemplate<ColumnPlace> => ({
  id, faces: ["column"], holds: { "digit places": digits },
  sides: bothSides(rows.rows * STACK.columns, (s, i) => place(s, digits, i % STACK.columns, rows.top + Math.floor(i / STACK.columns) * rows.pitch), stackNoteSpan(digits)),
});

export const columns2x4 = stacks("columns-2x4", 3);
const columns2x4Wide = stacks("columns-2x4-wide", 5);
// Keep the first and last answer lines of the four-row worksheet.
const columnsWide2x3 = stacks("columns-2x3-wide", 5, { top: STACK_ROWS.top, pitch: STACK_ROWS.pitch * 1.5, rows: 3 });
const decimalStacks = { ...columnsWide2x3, id: "decimal-stacks-2x3", holds: { ...columnsWide2x3.holds, "characters in a stack answer": 7 } };

// The templates of tokens. A row is as high as the smallest answer area with its reach, so ten rows are the most that
// stand between the instruction and the QR code. The questions run down a column, then down the next one.

const AREA = { w: PRINT_RULES.answer.minWidth, h: PRINT_RULES.answer.minHeight };
/** An answer area of the smallest size with its reach. */
const CLEAR_WIDTH = PRINT_RULES.reach.left + AREA.w + PRINT_RULES.reach.right;
/** The number of a question, and the space after it. */
const LABEL = LABEL_WIDTH + 2;
const TWO = { w: 216, pitch: 226 };
/** The characters that the smallest answer area has room for. */
const AREA_CHARACTERS = Math.floor((AREA.w - PRINT_RULES.answer.extra) / PRINT_RULES.answer.perCharacter);

/** The cells of one line, one after the other: a width of text, or "area". */
function lineCells(x: number, y: number, cells: readonly (number | "area")[], pitch = LINE.pitch): TokenCell[] {
  let left = x;
  return cells.map((cell) => {
    const at = left;
    left += cell === "area" ? CLEAR_WIDTH : cell;
    if (cell === "area") return { text: null, area: areaAt(rect(at + PRINT_RULES.reach.left, y + (pitch - AREA.h) / 2, AREA.w, AREA.h)) };
    return { text: rect(at, y + (pitch - TEXT_HEIGHT) / 2, cell, TEXT_HEIGHT), area: null };
  });
}

const labelAt = (x: number, y: number): Rect => rect(x, y + (LINE.pitch - TEXT_HEIGHT) / 2, LABEL_WIDTH, TEXT_HEIGHT);
const rowTop = (row: number) => LINE.top + row * LINE.pitch;

/** A number and the sign after it. */
const FACT = { number: 30, sign: 13 };
const SUM = { number: 21, sign: 11 };
const SUM_NUMBERS = 9;
/** Any number of three digits fits its cell, and so does each sign. */
const FACT_LINE = [FACT.number, FACT.sign, FACT.number, FACT.sign];
const FACT_GAP = TWO.w - LABEL - CLEAR_WIDTH - FACT_LINE.reduce((sum, cell) => sum + cell, 0);
const SUM_LINE = Array.from({ length: SUM_NUMBERS }, () => [SUM.number, SUM.sign]).flat();

/** One equation ending in its answer box. `gap` is the space before the box's reach. */
function endBlankPlace({ texts, gap, width, rows, area: wide, label = 0, run }: EndBlankLayout, x: number, y: number): TokenPlace {
  const pitch = rows?.pitch ?? LINE.pitch;
  const [areaWidth, areaHeight] = wide ? [wide.w, wide.h] : [AREA.w, AREA.h];
  const reachLeft = wide ? x + wide.x - PRINT_RULES.reach.left : x + width - CLEAR_WIDTH;
  const middle = y + pitch / 2;
  const cells = (from: number) => {
    let left = from;
    return texts.map((w): TokenCell => {
      const at = left;
      left += w;
      return { text: rect(at, middle - TEXT_HEIGHT / 2, w, TEXT_HEIGHT), area: null };
    });
  };
  const answer = rect(reachLeft + PRINT_RULES.reach.left, middle - areaHeight / 2, areaWidth, areaHeight);
  const form = [...cells(reachLeft - gap - texts.reduce((sum, cell) => sum + cell, 0)), { text: null, area: areaAt(answer) }];
  const [first] = form;
  const textLeft = first.text?.x ?? x;
  return {
    slot: rect(x, y, width, pitch), label: rect(x + label, middle - TEXT_HEIGHT / 2, LABEL_WIDTH, TEXT_HEIGHT), forms: [form], from: "last", rule: null,
    question: rect(textLeft, middle - TEXT_HEIGHT / 2, reachLeft - textLeft, TEXT_HEIGHT), ...(run ? { run } : {}),
  };
}

function endBlank(id: string, columns: 1 | 2, texts: readonly number[], gap: number, width: number, characters: number): PageTemplate<TokenPlace> {
  const endBlankLayout = { columns, texts, gap, width };
  return {
    id, faces: ["equation"], holds: { "places in its line": texts.length + 1, "characters in a number": characters },
    sides: bothSides(columns * LINE.rows, (side, i) => endBlankPlace(endBlankLayout, liveLeft(side) + Math.floor(i / LINE.rows) * TWO.pitch, rowTop(i % LINE.rows))),
    endBlankLayout,
  };
}

/**
 * The practice facts of the approved sheets (Practice-final): 16 on a side, eight rows in two columns, down the left
 * column first. Each row holds the number of its question, the fact and an answer box of 83.5 by 51 points; the texts
 * have their capitals in the middle of the box. A number of a fact has two digits at most. A slot ends at the right of the
 * reach of its box, so the reach of the right column of a back page stands in the spine zone, as the approved sheet has it.
 */
const PRACTICE = { pitchX: 230, slotW: 229.5, label: PRACTICE_FACTS.label, box: { x: 128, w: 83.5, h: 51 }, top: 113.5, pitch: 73, rows: 8, above: 11, gap: 1 };
const PRACTICE_LINE = [20, 19.5, 20, 19.5];

function practiceFacts(id: string): PageTemplate<TokenPlace> {
  const layout: EndBlankLayout = {
    columns: 2, texts: PRACTICE_LINE, gap: PRACTICE.gap, width: PRACTICE.slotW,
    rows: { top: PRACTICE.top - PRACTICE.above, pitch: PRACTICE.pitch, count: PRACTICE.rows },
    area: { w: PRACTICE.box.w, h: PRACTICE.box.h, x: PRACTICE.box.x }, label: PRACTICE.label, run: true,
  };
  return {
    id, faces: ["equation"], holds: { "places in its line": PRACTICE_LINE.length + 1, "characters in a number": 2 },
    sides: bothSides(2 * PRACTICE.rows, (side, i) => practicePlace(layout, side, Math.floor(i / PRACTICE.rows), i % PRACTICE.rows)),
    endBlankLayout: layout,
  };
}

/** The slot of a practice row is a pitch high, with its box in the middle: `above` below the top of the slot. */
const practicePlace = (layout: EndBlankLayout, side: Side, column: number, row: number): TokenPlace => {
  const rows = layout.rows!;
  return endBlankPlace(layout, liveLeft(side) + column * PRACTICE.pitchX, rows.top + row * rows.pitch);
};

/**
 * The places of a side with `count` questions. A note that comes after a row moves the rows below it down; a note after the
 * last row moves nothing. `note` is where the note stands, or a problem when the rows and the note do not fit the page.
 */
export interface SidePlaces { places: readonly ItemPlace[]; note: Rect | null | string }

type NotePlace = { afterRow?: number; pair?: unknown } | null; // the row it follows, and a worked pair that makes it tall

export function placesForPage(template: PageTemplate, side: Side, count: number, note?: NotePlace): readonly ItemPlace[] {
  return sidePlaces(template, side, count, note).places;
}

/** The places of a side and of its note. `faces`, in order: a wide unit of a word problem moves the boxes left (story-unit.ts). */
export function sidePlaces(template: PageTemplate, side: Side, count: number, note?: NotePlace, faces: readonly Face[] = []): SidePlaces {
  const base = template.id === WORKING_MIXED && faces.length
    ? mixedWorkingPlaces(template.sides[side].places, faces) : basePlaces(template, side, count);
  const shaped = isBookFractionTemplate(template.id) ? base.map((place, i): ItemPlace => {
    const terms = faces[i] && rewriteTerms(faces[i]);
    return terms ? { slot: place.slot, label: place.label, question: place.slot, rewrite: terms.length === 2 ? "pair" : "stack", pairedOnLine: true } : place;
  }) : base;
  const aligned = template.leftAnchored ? shaped.map(place => {
    if (("run" in place && (place.run === "book" || place.run === "book-work")) || ("linearWork" in place && place.linearWork)) {
      return { ...place, fixedMathCells: undefined, leftAnchored: true as const };
    }
    if ("rewrite" in place && place.maxNumeratorDigits === 3) return { ...place, leftAnchored: true as const };
    return place;
  }) : shaped;
  const places = storyPlaces(aligned, faces);
  // (A side with fewer questions than places uses the first of them: the others print nothing and do not count.)
  const used = places.slice(0, count);
  // A side with no questions has no rows to place a note by, so it prints none: the frame check of a planned book lays
  // out its pages with no items.
  if (!note || used.length === 0) return { places, note: null };
  const rows = [...new Set(used.map((p) => p.slot.y))].sort((a, b) => a - b);
  const span = template.sides[side].noteSpan ?? { x: liveLeft(side), w: LIVE };
  const lowest = (from: readonly ItemPlace[]) => Math.max(...from.map((p) => ("answer" in p ? bottom(p.answer) : areasOf(p).reduce((most, a) => Math.max(most, bottom(a.answer)), bottom(p.question)))));
  const { after, shift, bottom: under } = { ...PRINT_RULES.note, bottom: PRINT_RULES.frame.qr.middle.y - 21.75 };
  const h = note.pair ? PRINT_RULES.note.pair.h : PRINT_RULES.note.h;
  const afterRow = note.afterRow ?? rows.length;
  // A row that the side does not have is a mistake of the bank: the note is not moved to another row.
  if (afterRow > rows.length) return { places, note: `the note comes after row ${afterRow}, and the side has ${rows.length} ${rows.length === 1 ? "row" : "rows"} of questions` };
  if (afterRow === rows.length) {
    const top = Math.max(lowest(used), ...used.map((p) => bottom(p.slot)));
    const y = top + (under - top - h) / 2;
    return y < top ? { places, note: `the note does not fit between the last row of questions and the QR code` } : { places, note: rect(span.x, y, span.w, h) };
  }
  const cut = rows[afterRow - 1];
  const above = used.filter((p) => p.slot.y <= cut);
  const lowered = places.map((p) => (p.slot.y > cut ? movedDown(p, h + shift) : p));
  const fitted = lowered.slice(0, count).map((p) => besideFrame(p, side)); // a moved row may run beside the QR code
  const moved = [...fitted.map((f, i) => ("place" in f ? f.place : lowered[i])), ...lowered.slice(count)];
  // Below the answers of the rows above it by its room, and never over a slot of theirs (the slot of a stack reaches below its box).
  const noteRect = rect(span.x, Math.max(lowest(above) + after, ...above.map((p) => bottom(p.slot))), span.w, h);
  const stuck = fitted.findIndex((f) => "problem" in f);
  if (stuck >= 0) return { places: moved, note: `the note after row ${afterRow} moves question ${stuck + 1}, which ${(fitted[stuck] as { problem: string }).problem}` };
  // The shift is a fixed print rule: when the rows of the two columns stand at other heights (an end-blank side), a
  // question below the cut can still stand in the note after it moves. Such a note is refused, and no row moves further.
  const underNote = moved.slice(0, count).filter((p) => p.slot.y > cut + h + shift - 1e-6).some((p) => rectsOf(p).some((r) => overlapsRect(r, noteRect)));
  return underNote ? { places: moved, note: `the note after row ${afterRow} stands over a question that it moves below it` } : { places: moved, note: noteRect };
}

/** Every rectangle of a place: its slot, label, question, answer areas, reaches and cells. */
function rectsOf(value: unknown): Rect[] {
  if (Array.isArray(value)) return value.flatMap(rectsOf);
  if (value === null || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  if (typeof record.x === "number" && typeof record.y === "number" && typeof record.w === "number" && typeof record.h === "number") return [record as unknown as Rect];
  return Object.values(record).flatMap(rectsOf);
}
const overlapsRect = (a: Rect, b: Rect) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;

const bottom = (r: Rect) => r.y + r.h;
const areasOf = (p: ItemPlace): AnswerArea[] => ("forms" in p ? p.forms.flat().flatMap((c) => (c.area ? [c.area] : [])) : "fields" in p ? p.fields.map((f) => f.area) : "above" in p ? p.above.flatMap((c) => (c.area ? [c.area] : [])) : []);

function basePlaces(template: PageTemplate, side: Side, count: number): readonly ItemPlace[] {
  const { places } = template.sides[side];
  if (count > 0 && isBookFractionTemplate(template.id)) {
    // Allow room for all eight guide reaches in the provisional rows. The
    // measured fitter compacts the printed rows around their actual bounds.
    const end = template.id === LEVEL_FIVE_DENSE_GUIDED_EXAMPLE ? 726 : undefined;
    return guidedFractionSlots(side, count, places[0].slot.y, true, isCompactBookFraction(template.id), end);
  }
  if (count > 0 && count < places.length) {
    if (template.id === WORKED_STORY_PAIRS) return storyPairPlaces(side, count);
    if (isSystemTemplate(template.id)) return systemPlaces(side, count, places[0].slot.y, template.id !== WORKED_SYSTEMS);
    if (isFullWidthMath(template.id)) return fullWidthMathPlaces(side, count, undefined, template.id === FULL_WIDTH_WIDE_ANSWER);
    if (template.id === WORKED_LINEAR_EQUATIONS) return linearWorkingPlaces(side, count);
    if (isWorkingMath(template.id)) return workingMathPlaces(side, count, template.id === EXAMPLE_WORKING_MATH);
    if (template.id === guidedFractions.id) return guidedFractionSlots(side, count);
    if (template.id === WIDE_FACTS_ID) return wideFactPlaces(side, count, endBlankPlace);
    if (template.fractionLayout) return fractionSidePlaces(side, count, Math.min(...places.map(({ slot }) => slot.y)), Math.max(...places.map(({ slot }) => slot.y + slot.h)));
  }
  const layout = template.endBlankLayout;
  if (!layout || count >= places.length) return places;
  // A reader finishes the left column before starting the right, as on a full facts page. The questions spread over the
  // rows of the side: all of them, or on an example sheet the rows below the worked example. Rows of the approved
  // practice grid keep their pitch: the questions fill the rows from the top.
  const leftCount = Math.ceil(count / layout.columns);
  const left = liveLeft(side);
  const top = Math.min(...places.map((p) => p.slot.y));
  const sideRows = places.length / layout.columns;
  if (layout.rows) return places.filter((_, i) => Math.floor(i / sideRows) === 0 ? i < leftCount : i - sideRows < count - leftCount);
  return Array.from({ length: count }, (_, index) => {
    const onRight = index >= leftCount;
    const rows = onRight ? count - leftCount : leftCount;
    const pitch = LINE.pitch * sideRows / rows;
    const row = onRight ? index - leftCount : index;
    const x = count === 1 ? left + (LIVE - layout.width) / 2 : left + (onRight ? TWO.pitch : 0);
    // Center the question crop in its row without enlarging the scan region.
    return endBlankPlace(layout, x, top + row * pitch + (pitch - LINE.pitch) / 2);
  });
}

/** Equations with one blank in the place of the first or the second number. The answer areas are in one column. */
function innerBlank(id: string): PageTemplate<TokenPlace> {
  const { number, sign } = FACT;
  const place = (s: Side, i: number): TokenPlace => {
    const x = liveLeft(s);
    const y = rowTop(i);
    const areaLeft = x + LABEL + number + sign;
    return {
      slot: rect(x, y, LIVE, LINE.pitch), label: labelAt(x, y), from: "first", rule: null,
      question: rect(x + LABEL, y, 4 * (number + sign) + CLEAR_WIDTH, LINE.pitch),
      forms: [lineCells(areaLeft, y, ["area", sign, number, sign, number]), lineCells(x + LABEL, y, [number, sign, "area", sign, number])],
    };
  };
  return { id, faces: ["equation"], holds: { "places in its line": 5, "characters in a number": 3 }, sides: bothSides(LINE.rows, place) };
}

/** The terms of a sequence: as close as the reaches of two answer areas allow, so that a line fits between two sequences. */
const LADDER = { top: ROWS_TOP, pitch: PRINT_RULES.reach.top + AREA.h + PRINT_RULES.reach.bottom, gap: 5.4 };

/** Sequences that go down the page, so that the blanks of a side are in two columns. Each cell holds a term or a blank. */
function ladders(id: string, terms: number, down: number): PageTemplate<TokenPlace> {
  const height = terms * LADDER.pitch;
  const place = (s: Side, i: number): TokenPlace => {
    const x = liveLeft(s) + Math.floor(i / down) * TWO.pitch;
    const left = x + LABEL;
    const y = LADDER.top + (i % down) * (height + LADDER.gap);
    // The line and the room below it belong to the lower sequence.
    const above = i % down > 0 ? LADDER.gap / 2 : 0;
    const form = Array.from({ length: terms }, (_, t): TokenCell => {
      const top = y + t * LADDER.pitch;
      const area = areaAt(rect(left + PRINT_RULES.reach.left, top + PRINT_RULES.reach.top, AREA.w, AREA.h));
      return { area, text: rect(area.answer.x, top + (LADDER.pitch - TEXT_HEIGHT) / 2, AREA.w, TEXT_HEIGHT) };
    });
    return {
      slot: rect(x, y - above, TWO.w, height + above), label: rect(x, y + (LADDER.pitch - TEXT_HEIGHT) / 2, PRINT_RULES.label.w, TEXT_HEIGHT),
      question: rect(left, y - above, CLEAR_WIDTH, height + above), forms: [form], from: "first",
      rule: above > 0 ? rect(left, y - above, CLEAR_WIDTH, PRINTED_LINE.height) : null,
    };
  };
  return { id, faces: ["sequence"], holds: { terms, "characters in a number": AREA_CHARACTERS }, sides: bothSides(2 * down, place) };
}

/** Equations that end in two blanks with a text between them. The answer areas are in two columns. */
function twoBlanks(id: string): PageTemplate<TokenPlace> {
  const { number, sign } = { number: 42, sign: 18 };
  const place = (s: Side, i: number): TokenPlace => {
    const [x, y] = [liveLeft(s), rowTop(i)];
    const form = lineCells(x + LABEL, y, [number, sign, number, sign, "area", sign, "area"]);
    const width = 2 * (number + sign) + 2 * CLEAR_WIDTH + sign;
    return { slot: rect(x, y, LIVE, LINE.pitch), label: labelAt(x, y), question: rect(x + LABEL, y, width, LINE.pitch), forms: [form], from: "last", rule: null };
  };
  return { id, faces: ["equation"], holds: { "places in its line": 7, "characters in a number": 3 }, sides: bothSides(LINE.rows, place) };
}

function fractionSidePlaces(side: Side, count: number, top = LINE.top, bottom = LINE.top + LINE.pitch * LINE.rows): TokenPlace[] {
  return fractionPlaces(rect(liveLeft(side), top, LIVE, bottom - top), count, (slot, align) => expressionPlace(slot, EXPRESSION.characters, align));
}

/** Use the existing template IDs so saved draft rows pick up the updated geometry. */
function fractionResponses(rows: number): PageTemplate<TokenPlace> {
  const side = (s: Side) => ({ frame: frame(s), places: fractionSidePlaces(s, rows) });
  return { id: `fractions-1x${rows}`, faces: ["equation"], holds: expressionHolds(EXPRESSION.characters), fractionLayout: true, sides: { front: side("front"), back: side("back") } };
}

/** Three graphs end above the QR code. */
const GRAPH_PITCH = 202;
function graphTemplate(): PageTemplate<GraphPlace> {
  const expression = expressions(LINE_GRAPH_TEMPLATE);
  return { ...expression, sides: bothSides(3, (side, i) => {
    const base = expression.sides[side].places[0], y = i * GRAPH_PITCH;
    const move = (r: Rect): Rect => ({ ...r, y: r.y + y });
    return {
      ...base, slot: { ...move(base.slot), h: GRAPH_PITCH }, label: move(base.label), question: move(base.question),
      forms: base.forms.map(form => form.map(({ text, area }) => ({
        text: text && move(text), area: area && { answer: move(area.answer), reach: move(area.reach) },
      }))),
      graph: rect(base.question.x, base.slot.y + y + LINE.pitch, 370, GRAPH_PITCH - LINE.pitch),
    };
  }) };
}

/** The brackets of a side: where they start, the room for a text between two areas, and the room above the work. */
const BRACKET = { ...PRINT_RULES.bracket, top: ROWS_TOP, height: ROWS_BOTTOM - ROWS_TOP, between: 16, gap: 2 };
const CLEAR_HEIGHT = PRINT_RULES.reach.top + AREA.h + PRINT_RULES.reach.bottom;
const INSIDE = Math.floor(AREA.w / CELL.w);

/**
 * Brackets with the answer area above, so that a digit stands over each digit inside, and a work area below. With a text
 * and a second area above, the areas of one question are the two columns of the side.
 */
function brackets(id: string, columns: 1 | 2, rows: number): PageTemplate<BracketPlace> {
  const height = BRACKET.height / rows;
  const numberTop = CLEAR_HEIGHT + PRINTED_LINE.height + PRINTED_LINE.gap;
  const workTop = numberTop + CELL.h + BRACKET.gap;
  const workLines = Math.floor((height - workTop) / PRINT_RULES.workLine);
  const place = (s: Side, i: number): BracketPlace => {
    const x = liveLeft(s) + (i % columns) * TWO.pitch;
    const y = BRACKET.top + Math.floor(i / columns) * height;
    const width = columns === 1 ? LIVE : TWO.w;
    const outside = x + LABEL;
    const sign = outside + BRACKET.outside;
    const number = sign + BRACKET.sign;
    const above = lineCells(number - PRINT_RULES.reach.left, y, columns === 1 ? ["area", BRACKET.between, "area"] : ["area"], CLEAR_HEIGHT);
    const last = above[above.length - 1].area?.reach ?? rect(x, y, 0, 0);
    return {
      slot: rect(x, y, width, height), label: rect(x, y + numberTop, PRINT_RULES.label.w, CELL.h), above,
      question: rect(outside, y, last.x + last.w - outside, numberTop + CELL.h),
      outside: rect(outside, y + numberTop, BRACKET.outside, CELL.h), sign: rect(sign, y + CLEAR_HEIGHT + PRINTED_LINE.height, BRACKET.sign, PRINTED_LINE.gap + CELL.h),
      inside: Array.from({ length: INSIDE }, (_, c) => rect(number + c * CELL.w, y + numberTop, CELL.w, CELL.h)),
      line: rect(sign, y + CLEAR_HEIGHT, BRACKET.sign + AREA.w, PRINTED_LINE.height),
      work: workLines > 0 ? rect(x, y + workTop, width, height - workTop) : null,
    };
  };
  const holds = { "characters outside": 2, "characters inside": INSIDE, "characters in an answer": AREA_CHARACTERS, "lines of work": workLines };
  return { id, faces: ["bracket"], holds, sides: bothSides(columns * rows, place) };
}

/** Where the questions of fields start, their height together, the room above a prompt, and the size of the texts. */
const FIELDS = { top: ROWS_TOP, height: ROWS_BOTTOM - ROWS_TOP, above: 8, labelCharacters: 9, promptCharacters: 4 };

/**
 * Questions of fields in two columns, `down` of them in each: the prompt, then a row for each field, as high as an answer
 * area with its reach. The answer areas are at the right end of each column, so that a side has two columns of them.
 */
function fieldsTemplate(id: string, down: number): PageTemplate<FieldsPlace> {
  const height = FIELDS.height / down;
  const first = FIELDS.above + TEXT_HEIGHT;
  const rows = Math.floor((height - first) / CLEAR_HEIGHT);
  const place = (s: Side, i: number): FieldsPlace => {
    const x = liveLeft(s) + (i % 2) * TWO.pitch;
    const y = FIELDS.top + Math.floor(i / 2) * height;
    const left = x + LABEL;
    const reach = x + TWO.w - CLEAR_WIDTH;
    const fields = Array.from({ length: rows }, (_, r) => {
      const top = y + first + r * CLEAR_HEIGHT;
      return { label: rect(left, top + (CLEAR_HEIGHT - TEXT_HEIGHT) / 2, reach - left, TEXT_HEIGHT), area: areaAt(rect(reach + PRINT_RULES.reach.left, top + PRINT_RULES.reach.top, AREA.w, AREA.h)) };
    });
    return {
      slot: rect(x, y, TWO.w, height), label: rect(x, y + FIELDS.above, LABEL - 2, TEXT_HEIGHT),
      question: rect(left, y, TWO.w - LABEL, first + rows * CLEAR_HEIGHT), prompt: rect(left, y + FIELDS.above, TWO.w - LABEL, TEXT_HEIGHT),
      fields, rule: i >= 2 ? rect(left, y, TWO.w - LABEL, PRINTED_LINE.height) : null,
    };
  };
  const holds = { rows, "characters in the prompt": FIELDS.promptCharacters, "characters in a label": FIELDS.labelCharacters, "characters in an answer": AREA_CHARACTERS };
  return { id, faces: ["fields"], holds, sides: bothSides(2 * down, place) };
}

/** Where the figures start, their height together, and the room above the frame of the bars. */
const FIGURES = { top: ROWS_TOP, height: ROWS_BOTTOM - ROWS_TOP, above: 12 };
const FIGURE = PRINT_RULES.figure;

/**
 * Figures down the page, one in each row: the bars at the top, the bracket below them, and in the line below that the label
 * of the total under the middle of the bars, the prompt and the answer area at the right end, so that a side has one column
 * of areas. The bars stand in a line of their own, so that no text of them is read with the line of the answer.
 */
function figuresTemplate(id: string, rows: number): PageTemplate<FigurePlace> {
  const height = FIGURES.height / rows;
  const place = (s: Side, i: number): FigurePlace => {
    const x = liveLeft(s);
    const y = FIGURES.top + i * height;
    const left = x + LABEL;
    const frame = rect(left, y + FIGURES.above, FIGURE.width, FIGURE.bar);
    const bracket = rect(left, frame.y + FIGURE.bar + FIGURE.gap, FIGURE.width, FIGURE.tick);
    const area = areaAt(rect(x + LIVE - CLEAR_WIDTH + PRINT_RULES.reach.left, bracket.y + FIGURE.tick + FIGURE.gap, AREA.w, AREA.h));
    const line = area.answer.y + (AREA.h - TEXT_HEIGHT) / 2;
    const totalLabel = rect(left + (FIGURE.width - FIGURE.totalLabel) / 2, line, FIGURE.totalLabel, TEXT_HEIGHT);
    const promptLeft = totalLabel.x + totalLabel.w;
    return {
      slot: rect(x, y, LIVE, height), label: rect(x, frame.y + (FIGURE.bar - TEXT_HEIGHT) / 2, PRINT_RULES.label.w, TEXT_HEIGHT),
      question: rect(left, y, LIVE - LABEL, height), frame, bracket, totalLabel, prompt: rect(promptLeft, line, area.reach.x - promptLeft, TEXT_HEIGHT), ...area,
    };
  };
  return { id, faces: ["figure"], holds: { bars: 6 }, sides: bothSides(rows, place) };
}

/** Every template of the bank before the example sheets, in the order the shape harness tries them. */
function bookFractionRows(id: string, top: number, rows: number, worked = false): PageTemplate {
  const side = (s: Side) => {
    const example = worked ? exampleBox(s, "fraction") : undefined;
    return { frame: frame(s), places: guidedFractionSlots(s, rows, top, true), ...(example && { example }) };
  };
  return { id, faces: ["equation"], holds: { ...guidedFractions.holds, "characters in an answer": 9 }, sides: { front: side("front"), back: side("back") } };
}

const BASE: readonly PageTemplate[] = [
  columns2x4, columns2x4Wide,
  endBlank("facts-2x10", 2, FACT_LINE, FACT_GAP, TWO.w, 3),
  practiceFacts("facts-2x8"),
  endBlank("sums-1x10", 1, SUM_LINE, 0, LIVE, 2),
  innerBlank("blanks-1x10"),
  ladders("sequences-2x2", 5, 2),
  ladders("sequences-2x1", 10, 1),
  twoBlanks("remainders-1x10"),
  expressions("expressions-1x10"),
  expressions("expressions-wide-1x10", "thousandths".length),
  fractionResponses(4), fractionResponses(6), fractionResponses(8),
  graphTemplate(),
  brackets("brackets-2x6", 2, 6), brackets("brackets-2x4", 2, 4), brackets("brackets-2x3", 2, 3),
  brackets("brackets-1x4", 1, 4), brackets("brackets-1x3", 1, 3),
  divisionReview(), fieldsTemplate("places-2x2", 2), fieldsTemplate("places-2x3", 3),
  figuresTemplate("figures-1x4", 4),
  storiesTemplate("stories-1x3"), storiesTemplate(FRACTION_STORY_TEMPLATE), storiesTemplate(BOOK_STORY_TEMPLATE), storiesTemplate(BOOK_FRACTION_STORY_TEMPLATE), rationalStoriesTemplate(RATIONAL_STORY_TEMPLATE), rationalStoriesTemplate(RATIONAL_STORY_SEVEN_TEMPLATE),
  columnsWide2x3, decimalStacks,
];
const baseTemplate = (id: string): PageTemplate => {
  const found = BASE.find((t) => t.id === id);
  if (!found) throw new Error(`there is no template "${id}"`);
  return found;
};

/**
 * The example sheet of each Level 3 layout that opens a topic: the worked example on top, then the questions (product spec
 * 16.3: a worked example in columns and 6 stacks).
 */
const LEVEL_3_EXAMPLES: readonly PageTemplate[] = [
  // The stacks below a worked example stand in the rows of the approved sheet (Carry-final).
  withExample(stacks("columns-2x4", 3, EXAMPLE_STACK_ROWS), "example-columns-2x3"),
  withExample(stacks("columns-2x4-wide", 5, EXAMPLE_STACK_ROWS), "example-columns-wide-2x3"),
  ...([
    ["facts-2x10", "example-facts-2x7"], ["facts-2x8", "example-facts-2x6"],
    ["sums-1x10", "example-sums-1x7"], ["blanks-1x10", "example-blanks-1x7"], ["sequences-2x2", "example-sequences-2x1"],
    ["remainders-1x10", "example-remainders-1x7"], ["brackets-2x4", "example-brackets-2x3"], ["brackets-1x4", "example-brackets-1x3"],
    ["figures-1x4", "example-figures-1x3"],
  ] as const).map(([base, id]) => withExample(baseTemplate(base), id)),
];

/**
 * The layouts of Level 3 (UNI-249): the fact grid, column arithmetic, chains, missing numbers, division on a line and in a
 * bracket, bar figures, word problems with a work box and a unit, and the example sheets. Each has a variant with no answer
 * boxes until the answer-box test decides.
 */
export const LEVEL_3_LAYOUTS: readonly string[] = [
  "columns-2x4", "columns-2x4-wide", "facts-2x10", "facts-2x8", "sums-1x10", "blanks-1x10", "sequences-2x2", "sequences-2x1", "remainders-1x10",
  "brackets-2x6", "brackets-2x4", "brackets-2x3", "brackets-1x4", "brackets-1x3", "figures-1x4", "stories-1x3",
  ...LEVEL_3_EXAMPLES.map((t) => t.id),
];

const mixedDivisionReview = divisionReviewPlaces(bothSides, (x, y, answerOffset) => endBlankPlace({
  columns: 1, texts: [30, 13, 30, 13], gap: PRINT_RULES.equationGap,
  width: answerOffset + CLEAR_WIDTH - PRINT_RULES.reach.left,
}, x, y));
const BOOK_FRACTION_ROWS = [
  bookFractionRows("book-guided-fractions", 98, 8),
  bookFractionRows("example-book-guided-fractions", 163, 7, true),
  bookFractionRows("example-book-fractions-1x8", 158, 8, true),
];
function storyOpener(): PageTemplate<StoryPlace> {
  const base = storiesTemplate(BOOK_STORY_TEMPLATE);
  const side = (s: Side) => {
    const { frame: pageFrame, places } = base.sides[s];
    const example = exampleBox(s, "fraction");
    const top = example.y + example.h + PRINT_RULES.frame.gap;
    const pitch = (ROWS_BOTTOM - top) / places.length;
    return { frame: pageFrame, example, places: places.map((place, i) => movedDown(place, top + i * pitch - place.slot.y)) };
  };
  return { ...base, id: EXAMPLE_WORKING_STORIES, sides: { front: side("front"), back: side("back") } };
}

const WITH_EXAMPLES = [...BASE, withExample({ ...stacks("decimal-stacks-2x3", 5, EXAMPLE_STACK_ROWS), holds: decimalStacks.holds }, "example-decimal-stacks-2x3"), storyPairTemplate(), systemTemplate(), systemTemplate(SYSTEM_REVIEW), systemTemplate(SYSTEM_EXAMPLE), fullWidthMath(FULL_WIDTH_MATH), fullWidthMath(FULL_WIDTH_WIDE_ANSWER), mixedWorkingTemplate(columnsWide2x3, rewriteLayouts, workingMathTemplate(false)), workingMathTemplate(false), workingMathTemplate(true), linearWorkingTemplate(), storyOpener(), storiesTemplate(NARROW_ANSWER_STORY_TEMPLATE), ...BOOK_FRACTION_ROWS, ...mixedBookDivisionLayouts(TWO.pitch, endBlankPlace, movedDown), mixedDivisionReview, ...divisionContinuationTemplates(bothSides), ...rewriteLayouts, ...bookMathLayouts(TWO.pitch, endBlankPlace), wideFacts(endBlankPlace), ...LEVEL_3_EXAMPLES];
const ALL: readonly PageTemplate[] = [
  ...WITH_EXAMPLES, guidedFractions,
  ...LEVEL_3_LAYOUTS.map((id) => openVariant(WITH_EXAMPLES.find((t) => t.id === id) ?? baseTemplate(id))),
];
export const TEMPLATES: ReadonlyMap<string, PageTemplate> = new Map(ALL.map((t) => [t.id, deepFrozen(t)]));
/** The room of a line of the words of a note on a side of a template: its panel less the padding at each side. */
export const noteRoom = (template: PageTemplate, side: Side): number => (template.sides[side].noteSpan?.w ?? LIVE) - 2 * PRINT_RULES.note.pad;
/** Stock templates for shape checks. Guided fraction sheets opt in to their dedicated layout. */
export const LAYOUTS: ReadonlyMap<string, PageTemplate> = new Map(BASE.map((t) => [t.id, t]));
export const supportsGraphTemplate = (template: PageTemplate, shape: string): boolean => template.id !== LINE_GRAPH_TEMPLATE || GRAPH_SHAPES.has(shape);
