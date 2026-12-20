import { systemPlaces, systemTemplate } from "./system-working";
import { storyPairPlaces, storyPairTemplate } from "./story-pair-working";
import { AREA_PROOF_TEMPLATE, WORKING_MIXED, isStoryPairTemplate, isSystemTemplate, WORKED_SYSTEMS, SYSTEM_REVIEW, SYSTEM_EXAMPLE, isWorkedLinearEquation, isWorkedPolynomial, ALGEBRA_BRACKETS_TEMPLATE, FACTORING_GUIDE_EXAMPLE, FACTORING_GUIDE_TEMPLATE, LINEAR_EQUATION_EXAMPLE, POLYNOMIAL_EXAMPLE, PRACTICE_FACTS, CONTENT_WIDTH, contentLeft, EXAMPLE_WORKING_MATH, EXAMPLE_WORKING_STORIES, FULL_WIDTH_MATH, FULL_WIDTH_WIDE_ANSWER, isFullWidthMath, isWorkingMath, PRINT_RULES, WORKED_POLYNOMIALS, type Face, type Rect, type Side } from "../contract";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { GEOMETRY_PRACTICE, GRID_EXTRA_FIELDS_PRACTICE, GRID_FIELDS_PRACTICE, GRID_PRACTICE, MIXED_GRAPH_FIELDS_TEMPLATE, NUMBER_LINE_PRACTICE, SIDE_GRAPH_FIELDS_TEMPLATE, SIDE_GRAPH_WIDTH, WORKSHEET_DIAGRAM_TEMPLATE } from "./practice-ink";
import { GRAPH_SHAPES, LINE_GRAPH_TEMPLATE } from "../line-graph";
import { linearWorkingTemplate, linearWorkingPlaces } from "./linear-working";
import { algebraBracketPlaces, algebraBracketTemplate, columnPlace, EXAMPLE_STACK_ROWS, STACK, STACK_ROWS, stackWidth } from "./column-places";
export { STACK_TOP_LINE } from "./column-places";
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
import { BOOK_FRACTION_STORY_TEMPLATE, BOOK_STORY_TEMPLATE, FRACTION_STORY_TEMPLATE, NARROW_ANSWER_STORY_TEMPLATE, WIDE_ANSWER_STORY_TEMPLATE, storiesTemplate } from "./story-place";
import { LONG_RESPONSE_STORY_EXAMPLE, LONG_RESPONSE_STORY_TEMPLATE, RATIONAL_STORY_SEVEN_TEMPLATE, RATIONAL_STORY_TEMPLATE, rationalStoriesTemplate } from "./rational-story-place";
import { besideFrame, ROWS_BOTTOM } from "./beside-frame";

export { needsOf, type Needs } from "./template-needs";
export { headingTexts, onBaseline } from "./page-frame";
export type * from "./template-types";
export { cellsFor, fitProblem, placeProblem, questionText, tokensOf } from "./template-fit";

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const LIVE = CONTENT_WIDTH;
const liveLeft = contentLeft;
const ROWS_TOP = LINE.top;
const { cell: CELL, line: PRINTED_LINE, textHeight: TEXT_HEIGHT } = PRINT_RULES;
const LABEL_WIDTH = PRINT_RULES.label.w;
const bothSides = <P extends ItemPlace>(count: number, place: (side: Side, index: number) => P, noteSpan?: (side: Side) => { x: number; w: number }): PageTemplate<P>["sides"] => {
  const side = (s: Side) => ({ frame: frame(s), places: Array.from({ length: count }, (_, i) => place(s, i)), ...(noteSpan ? { noteSpan: noteSpan(s) } : {}) });
  return { front: side("front"), back: side("back") };
};

const stackNoteSpan = (digits: number) => (side: Side) => {
  const x = liveLeft(side) + STACK.block;
  return { x, w: (STACK.columns - 1) * STACK.pitchX + stackWidth(digits) };
};

const stacks = (id: string, digits: number, rows = STACK_ROWS): PageTemplate<ColumnPlace> => ({
  id, faces: ["column"], holds: { "digit places": digits },
  sides: bothSides(rows.rows * STACK.columns, (s, i) => columnPlace(s, digits, i % STACK.columns, rows.top + Math.floor(i / STACK.columns) * rows.pitch), stackNoteSpan(digits)),
});

export const columns2x4 = stacks("columns-2x4", 3);
const columns2x4Wide = stacks("columns-2x4-wide", 5);
const columnsWide2x3 = stacks("columns-2x3-wide", 5, { top: STACK_ROWS.top, pitch: STACK_ROWS.pitch * 1.5, rows: 3 });
const decimalStacks = { ...columnsWide2x3, id: "decimal-stacks-2x3", holds: { ...columnsWide2x3.holds, "characters in a stack answer": 7 } };

const AREA = { w: PRINT_RULES.answer.minWidth, h: PRINT_RULES.answer.minHeight };
const CLEAR_WIDTH = PRINT_RULES.reach.left + AREA.w + PRINT_RULES.reach.right;
const LABEL = LABEL_WIDTH + 2;
const TWO = { w: 216, pitch: 226 };
const AREA_CHARACTERS = Math.floor((AREA.w - PRINT_RULES.answer.extra) / PRINT_RULES.answer.perCharacter);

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

const FACT = { number: 30, sign: 13 };
const SUM = { number: 21, sign: 11 };
const SUM_NUMBERS = 9;
const FACT_LINE = [FACT.number, FACT.sign, FACT.number, FACT.sign];
const FACT_GAP = TWO.w - LABEL - CLEAR_WIDTH - FACT_LINE.reduce((sum, cell) => sum + cell, 0);
const SUM_LINE = Array.from({ length: SUM_NUMBERS }, () => [SUM.number, SUM.sign]).flat();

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

const practicePlace = (layout: EndBlankLayout, side: Side, column: number, row: number): TokenPlace => {
  const rows = layout.rows!;
  return endBlankPlace(layout, liveLeft(side) + column * PRACTICE.pitchX, rows.top + row * rows.pitch);
};

export interface SidePlaces { places: readonly ItemPlace[]; note: Rect | null | string }

type NotePlace = { afterRow?: number; pair?: unknown } | null;

export function placesForPage(template: PageTemplate, side: Side, count: number, note?: NotePlace): readonly ItemPlace[] {
  return sidePlaces(template, side, count, note).places;
}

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
  const used = places.slice(0, count);
  if (!note || used.length === 0) return { places, note: null };
  const rows = [...new Set(used.map((p) => p.slot.y))].sort((a, b) => a - b);
  const span = template.sides[side].noteSpan ?? { x: liveLeft(side), w: LIVE };
  const lowest = (from: readonly ItemPlace[]) => Math.max(...from.map((p) => ("answer" in p ? bottom(p.answer) : areasOf(p).reduce((most, a) => Math.max(most, bottom(a.answer)), bottom(p.question)))));
  const { after, shift, bottom: under } = { ...PRINT_RULES.note, bottom: PRINT_RULES.frame.qr.middle.y - 21.75 };
  const h = note.pair ? PRINT_RULES.note.pair.h : PRINT_RULES.note.h;
  const afterRow = note.afterRow ?? rows.length;
  if (afterRow > rows.length) return { places, note: `the note comes after row ${afterRow}, and the side has ${rows.length} ${rows.length === 1 ? "row" : "rows"} of questions` };
  if (afterRow === rows.length) {
    const top = Math.max(lowest(used), ...used.map((p) => bottom(p.slot)));
    const y = top + (under - top - h) / 2;
    return y < top ? { places, note: `the note does not fit between the last row of questions and the QR code` } : { places, note: rect(span.x, y, span.w, h) };
  }
  const cut = rows[afterRow - 1];
  const above = used.filter((p) => p.slot.y <= cut);
  const lowered = places.map((p) => (p.slot.y > cut ? movedDown(p, h + shift) : p));
  const fitted = lowered.slice(0, count).map((p) => besideFrame(p, side));
  const moved = [...fitted.map((f, i) => ("place" in f ? f.place : lowered[i])), ...lowered.slice(count)];
  const noteRect = rect(span.x, Math.max(lowest(above) + after, ...above.map((p) => bottom(p.slot))), span.w, h);
  const stuck = fitted.findIndex((f) => "problem" in f);
  if (stuck >= 0) return { places: moved, note: `the note after row ${afterRow} moves question ${stuck + 1}, which ${(fitted[stuck] as { problem: string }).problem}` };
  const underNote = moved.slice(0, count).filter((p) => p.slot.y > cut + h + shift - 1e-6).some((p) => rectsOf(p).some((r) => overlapsRect(r, noteRect)));
  return underNote ? { places: moved, note: `the note after row ${afterRow} stands over a question that it moves below it` } : { places: moved, note: noteRect };
}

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
    const end = template.id === LEVEL_FIVE_DENSE_GUIDED_EXAMPLE ? 726 : undefined;
    return guidedFractionSlots(side, count, places[0].slot.y, true, isCompactBookFraction(template.id), end);
  }
  if (count > 0 && count < places.length) {
    if (isStoryPairTemplate(template.id)) return storyPairPlaces(side, count, template.id);
    if (isSystemTemplate(template.id)) return systemPlaces(side, count, places[0].slot.y, template.id !== WORKED_SYSTEMS);
    if (isFullWidthMath(template.id)) return fullWidthMathPlaces(side, count, undefined, template.id === FULL_WIDTH_WIDE_ANSWER);
    if (template.id === ALGEBRA_BRACKETS_TEMPLATE) return algebraBracketPlaces(side, count);
    if (isWorkedLinearEquation(template.id) || isWorkedPolynomial(template.id)) return linearWorkingPlaces(side, count, template.id);
    if (isWorkingMath(template.id)) return workingMathPlaces(side, count, template.id === EXAMPLE_WORKING_MATH);
    if (template.id === guidedFractions.id) return guidedFractionSlots(side, count);
    if (template.id === WIDE_FACTS_ID) return wideFactPlaces(side, count, endBlankPlace);
    if (template.fractionLayout) return fractionSidePlaces(side, count, Math.min(...places.map(({ slot }) => slot.y)), Math.max(...places.map(({ slot }) => slot.y + slot.h)));
  }
  const layout = template.endBlankLayout;
  if (!layout || count >= places.length) return places;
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
    return endBlankPlace(layout, x, top + row * pitch + (pitch - LINE.pitch) / 2);
  });
}

function innerBlank(id: string): PageTemplate<TokenPlace> {
  const { number, sign } = FACT;
  const place = (s: Side, i: number): TokenPlace => {
    const x = liveLeft(s);
    const y = rowTop(i);
    const areaLeft = x + LABEL + number + sign;
    const row = { slot: rect(x, y, LIVE, LINE.pitch), label: labelAt(x, y), from: "first", rule: null } as const;
    const pairNumber = (LIVE - LABEL - number - sign - 2 * CLEAR_WIDTH - 5 * sign) / 4;
    return {
      ...row, question: rect(x + LABEL, y, 4 * (number + sign) + CLEAR_WIDTH, LINE.pitch),
      forms: [lineCells(areaLeft, y, ["area", sign, number, sign, number]), lineCells(x + LABEL, y, [number, sign, "area", sign, number])],
      linkedFact: {
        ...row, question: rect(areaLeft, y, x + LIVE - areaLeft, LINE.pitch),
        forms: [lineCells(areaLeft, y, ["area", sign, pairNumber, sign, pairNumber, sign, pairNumber, sign, pairNumber, sign, "area"])],
      },
    };
  };
  return { id, faces: ["equation"], holds: { "places in its line": 11, "characters in a number": 3 }, sides: bothSides(LINE.rows, place) };
}

const LADDER = { top: ROWS_TOP, pitch: PRINT_RULES.reach.top + AREA.h + PRINT_RULES.reach.bottom, gap: 5.4 };

function ladders(id: string, terms: number, down: number): PageTemplate<TokenPlace> {
  const height = terms * LADDER.pitch;
  const place = (s: Side, i: number): TokenPlace => {
    const x = liveLeft(s) + Math.floor(i / down) * TWO.pitch;
    const left = x + LABEL;
    const y = LADDER.top + (i % down) * (height + LADDER.gap);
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

function fractionResponses(rows: number): PageTemplate<TokenPlace> {
  const side = (s: Side) => ({ frame: frame(s), places: fractionSidePlaces(s, rows) });
  return { id: `fractions-1x${rows}`, faces: ["equation"], holds: expressionHolds(EXPRESSION.characters), fractionLayout: true, sides: { front: side("front"), back: side("back") } };
}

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

function practiceTemplate(id: string, kind: NonNullable<TokenPlace["practice"]>["kind"], pitch: number, count: number, answerCharacters = 16): PageTemplate<TokenPlace> {
  return {
    id, faces: ["equation"], holds: { ...expressionHolds(answerCharacters), "characters in a number": 68 },
    sides: bothSides(count, (side, i) => {
      const y = LINE.top + i * pitch;
      const base = expressionPlace(rect(liveLeft(side), y, LIVE, LINE.pitch), answerCharacters);
      return {
        ...base, slot: { ...base.slot, h: pitch },
        practice: { kind, rect: rect(base.question.x, y + LINE.pitch, LIVE - (base.question.x - base.slot.x), pitch - LINE.pitch) },
      };
    }),
  };
}

const BRACKET = { ...PRINT_RULES.bracket, top: ROWS_TOP, height: ROWS_BOTTOM - ROWS_TOP, between: 16, gap: 2 };
const CLEAR_HEIGHT = PRINT_RULES.reach.top + AREA.h + PRINT_RULES.reach.bottom;
const INSIDE = Math.floor(AREA.w / CELL.w);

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

const FIELDS = { top: ROWS_TOP, height: ROWS_BOTTOM - ROWS_TOP, above: 8, labelCharacters: 9, promptCharacters: 4 };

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

function gridFieldsTemplate(id: string, rows: number, slots: number, graph = true, beside: false | "grid" | "diagram" = false): PageTemplate<FieldsPlace> {
  const pitch = slots === 1 ? 398 : 300;
  const answerCharacters = beside === "diagram" ? 11 : beside ? 10 : 16;
  const answerWidth = answerCharacters * PRINT_RULES.answer.perCharacter + PRINT_RULES.answer.extra;
  const gridWidth = beside === "diagram" ? 145 : beside ? SIDE_GRAPH_WIDTH : 0;
  const place = (side: Side, i: number): FieldsPlace => {
    const x = liveLeft(side), y = LINE.top + i * pitch, left = x + LABEL;
    const reach = x + LIVE - gridWidth - PRINT_RULES.reach.right - PRINT_RULES.reach.left - answerWidth;
    const fields = Array.from({ length: rows }, (_, j) => {
      const top = y + FIELDS.above + TEXT_HEIGHT + j * CLEAR_HEIGHT;
      return {
        label: rect(left, top + (CLEAR_HEIGHT - TEXT_HEIGHT) / 2, reach - left, TEXT_HEIGHT),
        area: areaAt(rect(reach + PRINT_RULES.reach.left, top + PRINT_RULES.reach.top, answerWidth, AREA.h)),
      };
    });
    const promptHeight = FIELDS.above + TEXT_HEIGHT + rows * CLEAR_HEIGHT;
    return {
      slot: rect(x, y, LIVE, pitch), label: rect(x, y + FIELDS.above, LABEL - 2, TEXT_HEIGHT),
      question: rect(left, y, LIVE - LABEL - gridWidth, promptHeight),
      prompt: rect(left, y + FIELDS.above, LIVE - LABEL - gridWidth, TEXT_HEIGHT), fields,
      rule: i > 0 ? rect(left, y, LIVE - LABEL - gridWidth, PRINTED_LINE.height) : null,
      ...(graph && { practice: { kind: beside === "diagram" ? "worksheet-diagram" as const : beside ? "side-grid" as const : "grid" as const, rect: beside
        ? rect(x + LIVE - gridWidth, y + FIELDS.above + TEXT_HEIGHT, gridWidth, pitch - FIELDS.above - TEXT_HEIGHT)
        : rect(left, y + promptHeight, LIVE - LABEL, pitch - promptHeight) } }),
    };
  };
  return { id, faces: ["fields"], holds: {
    rows, "characters in the prompt": 68, "characters in a label": 30, "characters in an answer": answerCharacters,
  }, sides: bothSides(slots, place) };
}

const FIGURES = { top: ROWS_TOP, height: ROWS_BOTTOM - ROWS_TOP, above: 12 };
const FIGURE = PRINT_RULES.figure;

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

function bookFractionRows(id: string, top: number, rows: number, worked = false): PageTemplate {
  const side = (s: Side) => {
    const example = worked ? exampleBox(s, "fraction") : undefined;
    return { frame: frame(s), places: guidedFractionSlots(s, rows, top, true), ...(example && { example }) };
  };
  return { id, faces: ["equation"], holds: { ...guidedFractions.holds, "characters in an answer": 9 }, sides: { front: side("front"), back: side("back") } };
}

function mixedProducts(rows = STACK_ROWS): PageTemplate<TokenPlace> {
  const offset = STACK.slotW - stackWidth(3) - PRINT_RULES.reach.right;
  const layout = { columns: 2, texts: [22, 14, 22, 14], gap: PRINT_RULES.equationGap, width: offset + AREA.w + PRINT_RULES.reach.right } as const;
  return {
    id: "mixed-products-2x4", faces: ["column", "equation"],
    holds: { "digit places": 3, "places in its line": 5, "characters in a number": 2, "characters in an inline answer": 3 },
    sides: bothSides(rows.rows * STACK.columns, (side, index) => {
      const boxTop = rows.top + Math.floor(index / STACK.columns) * rows.pitch;
      const columnVariant = columnPlace(side, 3, index % STACK.columns, boxTop, offset);
      const { slot } = columnVariant;
      const line = endBlankPlace(layout, slot.x, slot.y + (slot.h - LINE.pitch) / 2);
      return { ...line, slot, columnVariant };
    }),
  };
}

const BASE: readonly PageTemplate[] = [
  columns2x4, columns2x4Wide, mixedProducts(),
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
  storiesTemplate("stories-1x3"), storiesTemplate(FRACTION_STORY_TEMPLATE), storiesTemplate(BOOK_STORY_TEMPLATE), storiesTemplate(BOOK_FRACTION_STORY_TEMPLATE), rationalStoriesTemplate(RATIONAL_STORY_TEMPLATE), rationalStoriesTemplate(RATIONAL_STORY_SEVEN_TEMPLATE), rationalStoriesTemplate(LONG_RESPONSE_STORY_TEMPLATE),
  columnsWide2x3, decimalStacks,
];
const baseTemplate = (id: string): PageTemplate => {
  const found = BASE.find((t) => t.id === id);
  if (!found) throw new Error(`there is no template "${id}"`);
  return found;
};

const LEVEL_3_EXAMPLES: readonly PageTemplate[] = [
  withExample(mixedProducts(EXAMPLE_STACK_ROWS), "example-mixed-products-2x3"),
  withExample(stacks("columns-2x4", 3, EXAMPLE_STACK_ROWS), "example-columns-2x3"),
  withExample(stacks("columns-2x4-wide", 5, EXAMPLE_STACK_ROWS), "example-columns-wide-2x3"),
  ...([
    ["facts-2x10", "example-facts-2x7"], ["facts-2x8", "example-facts-2x6"],
    ["sums-1x10", "example-sums-1x7"], ["blanks-1x10", "example-blanks-1x7"], ["sequences-2x2", "example-sequences-2x1"],
    ["remainders-1x10", "example-remainders-1x7"], ["brackets-2x4", "example-brackets-2x3"], ["brackets-1x4", "example-brackets-1x3"],
    ["figures-1x4", "example-figures-1x3"],
  ] as const).map(([base, id]) => withExample(baseTemplate(base), id)),
];

export const LEVEL_3_LAYOUTS: readonly string[] = [
  "columns-2x4", "columns-2x4-wide", "mixed-products-2x4", "facts-2x10", "facts-2x8", "sums-1x10", "blanks-1x10", "sequences-2x2", "sequences-2x1", "remainders-1x10",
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
function storyOpener(id = EXAMPLE_WORKING_STORIES, base = storiesTemplate(BOOK_STORY_TEMPLATE)): PageTemplate<StoryPlace> {
  const side = (s: Side) => {
    const { frame: pageFrame, places } = base.sides[s];
    const example = exampleBox(s, "fraction");
    const top = example.y + example.h + PRINT_RULES.frame.gap;
    const pitch = (ROWS_BOTTOM - top) / places.length;
    return { frame: pageFrame, example, places: places.map((place, i) => movedDown(place, top + i * pitch - place.slot.y)) };
  };
  return { ...base, id, sides: { front: side("front"), back: side("back") } };
}

const WITH_EXAMPLES = [
  ...BASE, withExample({ ...stacks("decimal-stacks-2x3", 5, EXAMPLE_STACK_ROWS), holds: decimalStacks.holds }, "example-decimal-stacks-2x3"), storyPairTemplate(), storyPairTemplate(FACTORING_GUIDE_TEMPLATE), storyPairTemplate(FACTORING_GUIDE_EXAMPLE),
  systemTemplate(), systemTemplate(SYSTEM_REVIEW), systemTemplate(SYSTEM_EXAMPLE),
  algebraBracketTemplate(), linearWorkingTemplate(POLYNOMIAL_EXAMPLE), linearWorkingTemplate(LINEAR_EQUATION_EXAMPLE), fullWidthMath(FULL_WIDTH_MATH), fullWidthMath(FULL_WIDTH_WIDE_ANSWER), mixedWorkingTemplate(columnsWide2x3, rewriteLayouts, workingMathTemplate(false)), workingMathTemplate(false), workingMathTemplate(true), linearWorkingTemplate(), linearWorkingTemplate(WORKED_POLYNOMIALS), storyOpener(), storyOpener(LONG_RESPONSE_STORY_EXAMPLE, rationalStoriesTemplate(LONG_RESPONSE_STORY_EXAMPLE)), storiesTemplate(NARROW_ANSWER_STORY_TEMPLATE), ...BOOK_FRACTION_ROWS, ...mixedBookDivisionLayouts(TWO.pitch, endBlankPlace, movedDown), mixedDivisionReview, ...divisionContinuationTemplates(bothSides), ...rewriteLayouts, ...bookMathLayouts(TWO.pitch, endBlankPlace), wideFacts(endBlankPlace), ...LEVEL_3_EXAMPLES];
const practiceGrids = practiceTemplate(GRID_PRACTICE, "grid", 202, 3);
const practiceGraphFields = gridFieldsTemplate(GRID_FIELDS_PRACTICE, 2, 2);
const practiceExtraFields = gridFieldsTemplate(GRID_EXTRA_FIELDS_PRACTICE, 3, 1);
export const WRITTEN_FIELDS_TEMPLATE = "mixed-written-fields-1x2";
export { MIXED_GRAPH_FIELDS_TEMPLATE } from "./practice-ink";
function mixedFields(id: string, rows: number, graph: boolean, beside: false | "grid" | "diagram" = false): PageTemplate<TokenPlace> {
  const fields = gridFieldsTemplate(id, rows, 2, graph, beside);
  const inlineAnswerCharacters = 9;
  return {
    id, faces: ["equation", "fields"],
    holds: { ...expressionHolds(inlineAnswerCharacters), ...fields.holds, "characters in an inline answer": inlineAnswerCharacters },
    sides: bothSides(2, (side, i) => {
      const fieldsVariant = fields.sides[side].places[i];
      const place = expressionPlace({ ...fieldsVariant.slot, h: LINE.pitch }, inlineAnswerCharacters);
      const practice = graph && beside !== "grid" ? {
        kind: beside === "diagram" ? "worksheet-diagram" as const : "fields-grid" as const,
        rect: rect(place.question.x, place.slot.y + LINE.pitch, fieldsVariant.slot.w - (place.question.x - place.slot.x), fieldsVariant.slot.h - LINE.pitch),
      } : undefined;
      return { ...place, slot: fieldsVariant.slot, fieldsVariant, ...(practice && { practice }) };
    }),
  };
}
const mixedWrittenFields = mixedFields(WRITTEN_FIELDS_TEMPLATE, 4, false);
const mixedGraphFields = mixedFields(MIXED_GRAPH_FIELDS_TEMPLATE, 2, true);
const sideGraphFields = mixedFields(SIDE_GRAPH_FIELDS_TEMPLATE, 4, true, "grid");
const worksheetDiagram = mixedFields(WORKSHEET_DIAGRAM_TEMPLATE, 2, true, "diagram");
const compactPractice = [
  practiceTemplate(GRID_PRACTICE + "-compact-answer", "grid", 202, 3, 11),
  practiceTemplate(NUMBER_LINE_PRACTICE + "-compact-answer", "number-line", 120, 5, 11),
  practiceTemplate(GEOMETRY_PRACTICE + "-compact-answer", "geometry", 202, 3, 11),
  practiceTemplate(GEOMETRY_PRACTICE + "-short-answer", "geometry", 202, 3, 9),
];
const practiceGeometry = practiceTemplate(GEOMETRY_PRACTICE, "geometry", 202, 3);
const areaProofTemplate: PageTemplate<TokenPlace> = {
  id: AREA_PROOF_TEMPLATE, faces: ["fields", "equation"],
  holds: { ...expressionHolds(11), "characters in a number": 68 },
  sides: bothSides(2, (side, i) => {
    const y = LINE.top + 305 * i;
    const base = expressionPlace(rect(liveLeft(side), y, LIVE, LINE.pitch), 11);
    return { ...base, slot: { ...base.slot, h: 305 } };
  }),
};
const ALL: readonly PageTemplate[] = [
  ...WITH_EXAMPLES, guidedFractions,
  practiceGrids, withExample(practiceGrids, "example-" + GRID_PRACTICE),
  practiceGraphFields, withExample(practiceGraphFields, "example-" + GRID_FIELDS_PRACTICE), practiceExtraFields, mixedGraphFields,
  sideGraphFields, withExample(sideGraphFields, "example-" + SIDE_GRAPH_FIELDS_TEMPLATE),
  worksheetDiagram, withExample(worksheetDiagram, "example-" + WORKSHEET_DIAGRAM_TEMPLATE),
  practiceTemplate(NUMBER_LINE_PRACTICE, "number-line", 120, 5),
  practiceGeometry, withExample(practiceGeometry, "example-" + GEOMETRY_PRACTICE),
  storiesTemplate(WIDE_ANSWER_STORY_TEMPLATE),
  areaProofTemplate, mixedWrittenFields, ...compactPractice,
  withExample({ ...algebraBracketTemplate(), faces: ["column"] }, "example-algebra-brackets-1x3"),
  ...compactPractice.filter(template => !template.id.startsWith(NUMBER_LINE_PRACTICE))
    .map(template => withExample(template, "example-" + template.id)),
  ...LEVEL_3_LAYOUTS.map((id) => openVariant(WITH_EXAMPLES.find((t) => t.id === id) ?? baseTemplate(id))),
];
export const TEMPLATES: ReadonlyMap<string, PageTemplate> = new Map(ALL.map((t) => [t.id, deepFrozen(t)]));
export const noteRoom = (template: PageTemplate, side: Side): number => (template.sides[side].noteSpan?.w ?? LIVE) - 2 * PRINT_RULES.note.pad;
export const LAYOUTS: ReadonlyMap<string, PageTemplate> = new Map(BASE.map((t) => [t.id, t]));
export const supportsGraphTemplate = (template: PageTemplate, shape: string): boolean => template.id !== LINE_GRAPH_TEMPLATE || GRAPH_SHAPES.has(shape);
