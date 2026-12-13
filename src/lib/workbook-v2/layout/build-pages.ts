import { storyPairTokens } from "./story-pair-working";
import { systemDrawing } from "./system-working";
import { fixedMathWidth, worksheetMathText } from "./worksheet-math-ink";
import { MIXED_DIVISION_TEMPLATE, isMixedBookDivision } from "../contract";
// Puts the content of a sheet into its template rectangles. Type roles set the pitch of stack digits.
import { placeRewrite, type RewritePlace } from "./fraction-rewrite-place";
import type { PairStack, SnapshotSheet } from "../bank/snapshot";
import { BRACKET_SIGN, PAPER, partRegionName, PRINT_RULES, TIME_FIELD, timeLogCapture, wordToken, type BookItem, type Capture, type FaceToken, type Ink, type PageModel, type Rect, type Region, type RegionRole, type Side } from "../contract";
import { PRINTED_ROLES as ROLE, STACK_DIGIT_PITCH, TYPE_ROLES, tokenRole, type TypeRoleName } from "../type-roles";
import { ownCopy } from "./copies";
import { bookEquationOf, bookEquationRails, bookLinePlace } from "./book-equation";
import { exampleInk, workedExample, type Worked } from "./example";
import { dayTitleLines, WRAPPED_DAY_TITLE } from "./page-frame";
import { qrSquares } from "./qr";
import { columnSignInset, columnTrailingPlaces } from "./decimal-stack-positions";
import { carryPlaceOf } from "./carry-place";
import { cellsFor, headingTexts, onBaseline, placeProblem, sidePlaces, tokensOf, type AnswerArea, type BracketPlace, type ColumnPlace, type FieldsPlace, type FigurePlace, type GraphPlace, type ItemPlace, type PageFrame, type StoryPlace, type TokenCell, type TokenPlace } from "./templates";
import { placeForFace } from "./fraction-places";
import { lineGraphOf } from "../line-graph";
import { graphInk } from "./graph-ink";
import { roleTextWidth } from "./text-width";
import { placeLinearWork } from "./linear-working";
import { runCells } from "./text-run";
import { mixedDivisionInstruction } from "./division-review";
import { divisionReviewHeading, divisionReviewInstruction, isDivisionReviewTemplate } from "./division-continuations";
import { bookGuidedColumn, bookGuidedPlace } from "./book-guided-fraction";
import { guidedFinalColumn, guidedFractionPlace, type GuidedFractionPlace } from "./guided-fraction";
import { withReferenceFactGutter } from "./reference-fact-gutter";

export interface PlannedSheet {
  sheet: SnapshotSheet;
  levelName: string;
  attempt: number;
  qr: Record<Side, string>;
  items: readonly BookItem[];
  /** The sheet is the first of a day, so its front page has the time log. */
  startsDay?: boolean;
  printedFrontPage?: number;
}

/** A page that cannot be made: its problem in words, and where it is (its sheet, page and the short name of its slot). */
export interface PageFailure { problem: string; sheet: string; page: number; slot: string }
export type PagesResult = { ok: true; pages: PageModel[] } | { ok: false; problems: string[]; failures: PageFailure[] };

const SIDES: readonly Side[] = ["front", "back"];
const BLACK = "black";

/** A text in its role: the role gives its font, size and ink. */
const text = (rect: Rect, value: string, role: TypeRoleName, align: "left" | "center" | "right"): Ink => ({ kind: "text", rect, role, text: value, align });
const fill = (rect: Rect): Ink => ({ kind: "fill", rect, color: BLACK });

/** The digits of one line, from the ones on the right. */
function digitsInk(cells: readonly Rect[], digits: string, trailing = 0): Ink[] {
  const ones = cells[cells.length - 1];
  const center = ones.x + ones.w / 2;
  return [...digits].map((digit, i) => text({
    ...ones, x: center - (digits.length + trailing - i - 0.5) * STACK_DIGIT_PITCH, w: STACK_DIGIT_PITCH,
  }, digit, ROLE.stack, "center"));
}

/** The parts of a question that decide its rectangles. */
export type LaidOut = Pick<BookItem, "id" | "number" | "face" | "answer"> & Partial<Pick<BookItem, "shape" | "question">>;

/** `boxed` is false on a template whose answer areas print with no box (`open`). */
type MakeRegion = ((role: RegionRole, rect: Rect, ink?: Ink[], part?: string | null) => Region) & { boxed?: boolean };

const areaRegions = (make: MakeRegion, { answer, reach }: AnswerArea, part: string): Region[] => [
  make("answer", answer, make.boxed === false ? [] : [{ kind: "outline", rect: answer, color: BLACK, width: PRINT_RULES.answer.outline, radius: PRINT_RULES.answer.radius }], part),
  make("reach", reach, [], part),
];

/** The sign stands at the left of the stack, in the line of the lower number; the digits stand at the right. */
function columnRegions(make: MakeRegion, place: ColumnPlace, { face, answer }: LaidOut): Region[] {
  if (face.kind !== "column" || answer.parts.length !== 1) throw new Error("a stack has one answer area");
  const [topTrailing, bottomTrailing] = columnTrailingPlaces(face);
  return [
    make("question", place.question, [
      ...digitsInk(place.topCells, face.top, topTrailing),
      text({ ...place.sign, x: place.question.x + columnSignInset(face, place.sign.x - place.question.x) }, face.sign, ROLE.stack, "left"),
      ...digitsInk(place.bottomCells, face.bottom, bottomTrailing),
      fill(place.rule),
    ]),
    ...areaRegions(make, place, answer.parts[0].name),
    make("work", place.work),
  ];
}

/** The texts of tokens, and the areas of their blanks. */
function tokenInk(make: MakeRegion, cells: readonly TokenCell[], tokens: readonly FaceToken[], mathRoom?: Rect): { ink: Ink[]; areas: Region[] } {
  const ink: Ink[] = [];
  const areas: Region[] = [];
  tokens.forEach((token, i) => {
    const { text: rect, area, align = "center" } = cells[i];
    if ("blank" in token) {
      if (area) areas.push(...areaRegions(make, area, token.blank));
    } else if (rect) {
      ink.push("notation" in token
        ? { kind: "math", rect: mathRoom ? { ...rect, y: mathRoom.y, h: mathRoom.h } : rect, role: ROLE.tokens, notation: token.notation, align }
        : text(rect, token.text, tokenRole(token.text), align));
    }
  });
  return { ink, areas };
}

function tokenRegions(make: MakeRegion, place: TokenPlace | GraphPlace, { face }: LaidOut): Region[] {
  const tokens = tokensOf(face);
  // Typst centers the natural math box in this room. The fit check measures it against the row's limit.
  const row = "graph" in place ? { ...place.slot, h: place.graph.y - place.slot.y }
    : place.work ? { ...place.slot, h: place.work.y - place.slot.y } : place.slot;
  const mathRoom = face.kind === "equation" && tokens.some((token) => "notation" in token) ? row : undefined;
  const cells = cellsFor(place, tokens) ?? [];
  const line = "run" in place && place.run ? runCells(cells, tokens) : null;
  const { ink, areas } = tokenInk(make, line && "cells" in line ? line.cells : cells, tokens, mathRoom);
  const question = mathRoom ? { ...place.question, y: mathRoom.y, h: mathRoom.h } : place.question;
  return [make("question", question, [...(place.rule ? [fill(place.rule)] : []), ...ink]), ...areas,
    ...(place.work ? [make("work", place.work)] : [])];
}

/** The texts above, then the bracket, so that the ink is in the order of the face. */
function bracketRegions(make: MakeRegion, place: BracketPlace, { face }: LaidOut): Region[] {
  if (face.kind !== "bracket") throw new Error("a bracket has two numbers");
  const { ink, areas } = tokenInk(make, place.above, face.above);
  return [
    make("question", place.question, [
      ...ink,
      text(place.outside, face.outside, place.mono ? ROLE.tokens : ROLE.bracketNumber, "right"),
      text(place.sign, BRACKET_SIGN, place.mono ? ROLE.tokens : ROLE.bracketSign, "center"),
      ...[...face.inside].map((digit, i) => {
        const { x, y, h } = place.inside[0];
        const quotient = place.alignedQuotient && place.above[0].area?.answer;
        const w = quotient ? quotient.w / face.inside.length : PRINT_RULES.cell.w;
        return text(quotient ? { x: x + i * w, y, w, h } : place.inside[i], digit, place.mono ? ROLE.tokens : ROLE.bracketNumber, "center");
      }),
      fill(place.line),
    ]),
    ...areas,
    ...(place.work ? [make("work", place.work)] : []),
  ];
}

/** The prompt on the left, and each label on the right of its cell, next to its answer area. The rows take the first fields. */
function fieldsRegions(make: MakeRegion, place: FieldsPlace, { face }: LaidOut): Region[] {
  if (face.kind !== "fields" || face.rows.length > place.fields.length) throw new Error("the rows of a question must fit its place");
  if (place.system) {
    const drawing = systemDrawing(place.slot, face, place.system.compact);
    if (!drawing) throw new Error("a system needs its equations, working and labelled answers");
    const { place: fitted, ink, work } = drawing;
    return [
      make("question", fitted.question, ink),
      ...face.rows.flatMap(({ blank }, i) => areaRegions(make, fitted.fields[i].area, blank)),
      make("work", work),
    ];
  }
  const rows = face.rows.map((row, i) => ({ row, ...place.fields[i] }));
  if (place.storyPair) {
    return [
      make("question", place.question, [
        { kind: "flow", rect: place.prompt, role: ROLE.story, tokens: storyPairTokens(face.prompt) },
        ...rows.map(({ row, label }) => text(label, row.label, ROLE.fieldsLabel, "left")),
      ]),
      ...rows.flatMap(({ row, area }) => areaRegions(make, area, row.blank)),
      make("work", place.storyPair.work),
    ];
  }
  return [
    make("question", place.question, [
      ...(place.rule ? [fill(place.rule)] : []),
      text(place.prompt, face.prompt, ROLE.fieldsPrompt, "left"),
      ...rows.map(({ row, label }) => text(label, row.label, ROLE.fieldsLabel, "right")),
    ]),
    ...rows.flatMap(({ row, area }) => areaRegions(make, area, row.blank)),
  ];
}

const FIGURE = PRINT_RULES.figure;
const outline = (rect: Rect, width: number): Ink => ({ kind: "outline", rect, color: BLACK, width });

/**
 * The bars share the frame, each outlined with its part in it, away from its border. Below them the bracket of the total:
 * a tick at each end and a line between them. Then the label of the total, the prompt, and the answer area.
 */
function figureRegions(make: MakeRegion, place: FigurePlace, { face, answer }: LaidOut): Region[] {
  if (face.kind !== "figure" || answer.parts.length !== 1) throw new Error("a figure has one answer area");
  const { frame, bracket } = place;
  const { parts, totalLabel } = face.figure;
  const width = frame.w / parts.length;
  const bars = parts.flatMap((part, i): Ink[] => {
    const bar = { ...frame, x: frame.x + i * width, w: width };
    return [outline(bar, FIGURE.outline), text({ x: bar.x + FIGURE.inset, y: bar.y + (bar.h - PRINT_RULES.textHeight) / 2, w: width - 2 * FIGURE.inset, h: PRINT_RULES.textHeight }, part, ROLE.figure, "center")];
  });
  const line = PRINT_RULES.line.height;
  return [
    make("question", place.question, [
      ...bars,
      fill({ ...bracket, w: line }),
      fill({ ...bracket, x: bracket.x + bracket.w - line, w: line }),
      fill({ ...bracket, y: bracket.y + bracket.h - line, h: line }),
      text(place.totalLabel, totalLabel, ROLE.figure, "center"),
      text(place.prompt, face.prompt, ROLE.figure, "right"),
    ]),
    ...areaRegions(make, place, face.blank),
  ];
}

/** The flow text of a word problem and the unit right of its answer area; the work area below the text is empty. */
function storyRegions(make: MakeRegion, place: StoryPlace, { face }: LaidOut): Region[] {
  if (face.kind !== "story") throw new Error("a word problem has flow text");
  return [
    make("question", place.question, [
      { kind: "flow", rect: place.flow, role: ROLE.story, tokens: face.tokens },
      ...(face.unit === undefined ? [] : [text(place.unit, face.unit, ROLE.unit, "left")]),
    ]),
    ...areaRegions(make, place, face.blank),
    make("work", place.work),
  ];
}

/** The rectangles of a question that the kind of its place decides. */
function faceRegions(make: MakeRegion, place: Exclude<ItemPlace, RewritePlace | GuidedFractionPlace>, item: LaidOut): Region[] {
  if ("flow" in place) return storyRegions(make, place, item);
  if ("frame" in place) return figureRegions(make, place, item);
  if ("fields" in place) return fieldsRegions(make, place, item);
  if ("forms" in place) return tokenRegions(make, place, item);
  return "above" in place ? bracketRegions(make, place, item) : columnRegions(make, place, item);
}

/** The number of a question as it prints: "(1)". */
export const labelText = (number: number): string => `(${number})`;

/** The rectangles of one question that fits its place (`placeProblem`). */
export function itemRegions(basePlace: ItemPlace, item: LaidOut, at: (name: string) => string, boxed = true, answerRail?: number): Region[] {
  const { number } = item;
  const place = placeForFace(basePlace, item.face);
  const make: MakeRegion = Object.assign((role: RegionRole, rect: Rect, ink: Ink[] = [], part: string | null = null): Region => ({ id: at(partRegionName(role, number, part)), role, rect, item: item.id, part, ink }), { boxed });
  if ("linearWork" in place && place.linearWork) {
    const line = placeLinearWork(place, item);
    if (!line) throw new Error("the worked linear equation does not fit");
    return [
      make("slot", place.slot), make("label", line.label.rect, [line.label]), make("question", line.question, line.ink),
      ...areaRegions(make, line.area, line.name), make("work", line.work),
    ];
  }
  if (bookLinePlace(place)) {
    const left = answerRail ?? bookEquationRails([place], [item]).get(place.slot.x);
    const line = left === undefined ? null : bookEquationOf(place, item, left);
    if (!line) throw new Error("the compact equation does not fit");
    return [make("slot", place.slot), make("label", line.label.rect, [line.label]), make("question", line.question, line.ink),
      ...areaRegions(make, line.area, line.name), ...(line.work ? [make("work", line.work)] : [])];
  }
  if ("rewrite" in place) {
    const placed = placeRewrite(place, item.face, item.answer, number);
    if (!placed) throw new Error("the fraction rewrite does not fit");
    return [make("slot", place.slot), make("label", placed.label, [text(placed.label, labelText(number), ROLE.tokens, "left")]),
      make("question", placed.question, placed.ink), ...placed.areas.flatMap((area) => areaRegions(make, area, area.part))];
  }
  if ("guidedFraction" in place) {
    if (item.face.kind !== "equation") throw new Error("guided fraction regions require an equation");
    if (place.bookFraction) {
      const geometry = bookGuidedPlace(place, item.face, item.answer, answerRail === undefined ? undefined : { left: answerRail }, number);
      if (!geometry) throw new Error("the compact stacked fraction does not fit");
      const { label, numberInk, question, ink, areas } = geometry;
      return [make("slot", place.slot), make("label", label, [numberInk]), make("question", question, ink),
        ...areas.flatMap(area => areaRegions(make, area, area.part))];
    }
    const geometry = guidedFractionPlace(place, item.face, item.answer, answerRail);
    if (!geometry) throw new Error("the guided fraction needs more room");
    const { cells, label, question, work } = geometry;
    const { ink, areas } = tokenInk(make, cells, item.face.tokens);
    return [
      make("slot", place.slot),
      make("label", label, [text(label, labelText(number), ROLE.number, "left")]),
      make("question", question, ink), ...areas,
      ...(work ? [make("work", work)] : []),
    ];
  }
  const numberText = labelText(number);
  const quotient = "above" in place && place.mono ? place.above[0].area?.answer : undefined;
  const labelInk = quotient
    ? worksheetMathText(numberText, quotient.x - 4 - fixedMathWidth(numberText), quotient.y + quotient.h / 2 + 4, fixedMathWidth(numberText))
    : text(place.label, numberText, ROLE.number, "left");
  const graphPlace = "graph" in place ? place.graph : null;
  const graph = graphPlace && lineGraphOf(item.shape ?? "", item.question);
  return [
    make("slot", place.slot),
    make("label", labelInk.rect, [labelInk]),
    ...faceRegions(make, place, item),
    ...(graphPlace && graph ? [make("graph", graphPlace, graphInk(graphPlace, graph))] : []),
  ];
}

/**
 * The time field of a front page: "Time", a colon, "to" and a colon on the line of the heading, with the grey rule under them,
 * and the capture that says where a child writes each time: round each colon, above the rule.
 */
function timeLogOf(frame: PageFrame, id: string): { region: Region; capture: Capture } | string {
  const place = frame.timeLog;
  if (!place) return "the template has no place for a time log on this side";
  const ink: Ink[] = [...place.texts.map((t) => text(t.rect, t.text, ROLE.timeLog, t.align)), { kind: "fill", rect: place.rule, color: "rule-grey" }];
  return {
    region: { id, role: "capture", rect: place.rect, item: null, part: null, ink },
    capture: timeLogCapture(place, id),
  };
}

const NOTE = PRINT_RULES.note;
const PAIR = NOTE.pair;
const roleSize = (role: TypeRoleName) => TYPE_ROLES[role].size;
/** The digits of an example stack stand this far apart: the advance of a digit of its role and its digit tracking. */
const exampleRole = TYPE_ROLES[ROLE.exampleMaths];
const PAIR_PITCH = 0.6 * exampleRole.size + (exampleRole.digitTracking ?? exampleRole.tracking);
const PAIR_DIGIT_H = 20;
/** The baseline of the "=" between the stacks of a pair: its bars stand in the middle of the two lines of numbers. */
const PAIR_EQUALS = 76;

/** One stack of a worked pair at `x`: its caption, its numbers with the sign, the rule, and the result in bold. */
function pairStackInk(rect: Rect, x: number, { caption, top, sign, bottom, result }: PairStack): Ink[] {
  const ones = x + PAIR.w - PAIR.ones;
  const line = (value: string, baseline: number, role: TypeRoleName): Ink[] => [...value].map((digit, i) =>
    text(onBaseline(ones - (value.length - 1 - i) * PAIR_PITCH - PAIR_PITCH / 2, rect.y + baseline, PAIR_PITCH, PAIR_DIGIT_H, roleSize(role)), digit, role, "center"));
  const room = PAIR.w + PAIR.between - 4;
  return [
    text(onBaseline(x + PAIR.w / 2 - room / 2, rect.y + PAIR.caption, room, 16, roleSize(ROLE.exampleCaption)), caption, ROLE.exampleCaption, "center"),
    ...line(top, PAIR.top, ROLE.exampleMaths),
    text(onBaseline(x + PAIR.sign, rect.y + PAIR.bottom, 12, PAIR_DIGIT_H, roleSize(ROLE.exampleMaths)), sign, ROLE.exampleMaths, "left"),
    ...line(bottom, PAIR.bottom, ROLE.exampleMaths),
    fill({ x, y: rect.y + PAIR.rule, w: PAIR.w, h: PRINT_RULES.line.height }),
    ...line(result, PAIR.result, ROLE.exampleResult),
  ];
}

/**
 * The grey panel of a note with round corners, and its text: the bold "Note:", then the words, in the middle of its height.
 * A note with a worked pair has its words on one line at its top, and the two stacks under them with "=" between them.
 */
export function noteInk(rect: Rect, words: string, pair?: readonly [PairStack, PairStack]): Ink[] {
  const tokens = [{ ...wordToken(NOTE.lead), role: ROLE.noteLead }, ...words.split(/\s+/).filter(Boolean).map(wordToken)];
  const panel: Ink = { kind: "fill", rect, color: "note-grey", radius: NOTE.radius };
  if (!pair) return [panel, { kind: "flow", rect: { x: rect.x + NOTE.pad, y: rect.y + 2, w: rect.w - 2 * NOTE.pad, h: rect.h - 4 }, role: ROLE.note, tokens, middle: true }];
  const line = TYPE_ROLES[ROLE.note].lineHeight;
  const words1 = onBaseline(rect.x + NOTE.pad, rect.y + PAIR.words, rect.w - 2 * NOTE.pad, line, roleSize(ROLE.note));
  const left = rect.x + (rect.w - 2 * PAIR.w - PAIR.between) / 2;
  const equals = 0.6 * roleSize(ROLE.exampleConnector);
  return [
    panel,
    { kind: "flow", rect: words1, role: ROLE.note, tokens, middle: true },
    ...pairStackInk(rect, left, pair[0]),
    text(onBaseline(left + PAIR.w + PAIR.between / 2 - equals / 2, rect.y + PAIR_EQUALS, equals, 20, roleSize(ROLE.exampleConnector)), "=", ROLE.exampleConnector, "center"),
    ...pairStackInk(rect, left + PAIR.w + PAIR.between, pair[1]),
  ];
}

/**
 * The carry places above the first row of stacks below a worked example that carries (Carry-final): a square of the paper
 * of a carry place with its grey border over the tens of each stack, and the label "← carry" after the first one. A page
 * whose example makes no carry, or that has no stacks, has none.
 */
export function carryInk(worked: Worked | null, places: readonly ItemPlace[]): Ink[] {
  if (worked?.face.kind !== "column" || !worked.steps.some((step) => step.marks.some((m) => m.mark === "carry"))) return [];
  const stacks = places.filter((p): p is ColumnPlace => "topCells" in p);
  if (stacks.length === 0) return [];
  const first = Math.min(...stacks.map((p) => p.slot.y));
  const boxes = stacks.filter((p) => p.slot.y === first).map(carryPlaceOf).filter((box): box is Rect => box !== null);
  const C = PRINT_RULES.carry;
  const label = boxes[0] && { x: boxes[0].x + boxes[0].w + C.gap, y: boxes[0].y + boxes[0].h / 2 - 6, w: roleTextWidth(C.label, ROLE.exampleLabel), h: 12 };
  return [
    ...boxes.flatMap((box): Ink[] => [{ kind: "fill", rect: box, color: "carry-paper" }, { kind: "outline", rect: box, color: "carry-grey", width: C.outline, dash: C.dash }]),
    ...(label ? [text(label, C.label, ROLE.exampleLabel, "left")] : []),
  ];
}

/** The smallest rectangle that holds every ink. */
function around(ink: readonly Ink[]): Rect {
  const rects = ink.map((i) => i.rect);
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

function buildPage({ sheet, levelName, attempt, qr, items, startsDay = false, printedFrontPage }: PlannedSheet, side: Side): PageModel | PageFailure {
  const { template: sourceTemplate, instruction, note, method, rowFit, authoredExample } = sheet[side];
  const onSide = items.filter((item) => item.side === side);
  const template = sourceTemplate.leftAnchored ? withReferenceFactGutter(sourceTemplate, side, onSide) : sourceTemplate;
  const divisionReview = isDivisionReviewTemplate(template.id);
  const mixedBack = template.id === MIXED_DIVISION_TEMPLATE;
  const { frame, places: fullPlaces, example } = template.sides[side];
  const page = (printedFrontPage ?? sheet.firstPage) + (side === "front" ? 0 : 1);
  const id = `${sheet.id}/${attempt}/${side}`;
  const at = (name: string) => `${id}/${name}`;
  const fail = (slot: string, problem: string): PageFailure => ({ problem: `Page ${page}: ${problem}.`, sheet: sheet.id, page, slot });
  const region = (name: string, role: RegionRole, rect: Rect, ink: Ink[]): Region => ({ id: at(name), role, rect, item: null, part: null, ink });
  const squares = qrSquares(frame.qr, qr[side]);
  if (typeof squares === "string") return fail("qr", squares);
  if (onSide.length > fullPlaces.length) return fail("page", `${onSide.length} questions do not fit the template "${template.id}", which has ${fullPlaces.length} places`);
  // The planner checks the empty frame before it draws any questions.
  if (onSide.length > 0 && isMixedBookDivision(template.id) && (rowFit !== "balanced" || onSide.length !== fullPlaces.length || (mixedBack && side !== "back"))) {
    return fail("page", "mixed division needs all assigned places and a balanced side");
  }
  const laid = sidePlaces(template, side, onSide.length, note, onSide.map((item) => item.face));
  if (typeof laid.note === "string") return fail("note", laid.note);
  const { places } = laid;
  for (const [i, { number, face, answer, shape, question }] of onSide.entries()) {
    const problem = placeProblem(template, places[i], face, answer, number);
    if (problem) return fail(`slot-${number}`, `question ${number} ${problem}`);
    if ("graph" in places[i] && !lineGraphOf(shape, question)) return fail(`slot-${number}`, `question ${number} has no supported line drawing`);
  }
  const rails = bookEquationRails(places, onSide);
  const finalColumn = guidedFinalColumn(places, onSide);
  const bookColumn = bookGuidedColumn(places, onSide);
  for (const [i, item] of onSide.entries()) {
    const place = places[i];
    if ("guidedFraction" in place && item.face.kind === "equation" &&
        !(place.bookFraction ? bookGuidedPlace(place, item.face, item.answer, bookColumn, item.number)
          : guidedFractionPlace(place, item.face, item.answer, finalColumn))) {
      return fail(`slot-${item.number}`, `question ${item.number} does not fit the guided final answer column`);
    }
    if (!bookLinePlace(place)) continue;
    const left = rails.get(place.slot.x);
    if (left === undefined || !bookEquationOf(place, item, left)) {
      return fail(`slot-${item.number}`, `question ${item.number} does not fit the compact answer column`);
    }
  }
  const timeLog = startsDay && side === "front" ? timeLogOf(frame, at("time-log")) : null;
  if (typeof timeLog === "string") return fail("time-log", timeLog);
  const { footer } = frame;
  // On the first page of a day the heading line ends before the time field.
  const title = divisionReviewHeading(template.id, timeLog !== null, sheet.topic.title, instruction);
  const heading = timeLog
    ? { ...frame.heading, w: TIME_FIELD.rect.x - PRINT_RULES.frame.gap - frame.heading.x, h: frame.heading.h + title.extra }
    : frame.heading;
  const head = headingTexts(heading, sheet.topic.code, timeLog !== null);
  const lines = title.compact ? title.lines
    : timeLog && !divisionReview ? dayTitleLines(sheet.topic.title, head.title.w) : null;
  const { top, line } = WRAPPED_DAY_TITLE;
  const titleInk = lines
    ? lines.map((title, i) => text({ ...head.title, y: top + i * line, h: line }, title, ROLE.heading, "left"))
    : title.lines.map((line, i) => text({ ...head.title, y: head.title.y + i * title.pitch }, line, ROLE.heading, "left"));
  const headingRect = lines ? { ...heading, y: top, h: 2 * line } : heading;
  const instructionRect = title.extra > 0
    ? { ...frame.instruction, y: frame.instruction.y + title.extra, h: PRINT_RULES.frame.instruction.h }
    : frame.instruction;
  const directions = mixedBack ? mixedDivisionInstruction(instruction, instructionRect)
    : divisionReview ? divisionReviewInstruction(instructionRect, instruction) : [{ rect: instructionRect, text: instruction }];
  const directionBox = mixedBack ? { ...instructionRect, h: Math.max(...directions.map(({ rect }) => rect.y + rect.h)) - instructionRect.y } : instructionRect;
  const worked = example && !authoredExample ? workedExample(sheet, side, onSide) : null;
  const carries = example ? carryInk(worked, places.slice(0, onSide.length)) : [];
  // The rectangles come from the template; the page gets its own copy of each, so that a change to the page is not a
  // change to the template that the checks judge it by.
  return ownCopy<PageModel>({
    id, sheetId: sheet.id, attempt, side, page, levelName, instruction, template: template.id, qr: qr[side],
    topicCode: sheet.topic.code, topicTitle: sheet.topic.title, ...(rowFit && { rowFit }),
    ...((printedFrontPage !== undefined || template.leftAnchored) && { leftAnchored: true as const }), size: { ...PAPER },
    regions: [
      region("heading", "heading", headingRect, [text(head.code, sheet.topic.code, ROLE.unitCode, "left"), ...titleInk]),
      region("instruction", "instruction", directionBox, directions.map(line => text(line.rect, line.text, ROLE.instruction, "left"))),
      ...(example ? [region("example", "example", example, exampleInk(example, worked, method, authoredExample))] : []),
      ...(carries.length > 0 ? [region("carry", "carry", around(carries), carries)] : []),
      ...onSide.flatMap((item, i) => {
        const place = places[i];
        return itemRegions(place, item, at, !template.open, "guidedFraction" in place ? (place.bookFraction ? bookColumn?.left : finalColumn) : rails.get(place.slot.x));
      }),
      ...(laid.note && note ? [region("note", "note", laid.note, noteInk(laid.note, note.text, note.pair))] : []),
      // A repeated sheet says its attempt after the page (#2); the first attempt prints as it always did.
      region("footer", "footer", footer, [text(footer, pageText(page, attempt), ROLE.footer, side === "front" ? "left" : "right")]),
      region("qr", "qr", frame.qr, squares),
      ...(timeLog ? [timeLog.region] : []),
    ],
    captures: timeLog ? [timeLog.capture] : [],
  });
}

/** The footer of a page: its number, and on a repeated sheet its attempt. */
export const pageText = (page: number, attempt: number): string => `Page ${page}${attempt > 1 ? ` · #${attempt}` : ""}`;

export function buildPages(sheets: readonly PlannedSheet[]): PagesResult {
  const built = sheets.flatMap((sheet) => SIDES.map((side) => buildPage(sheet, side)));
  const failures = built.filter((p): p is PageFailure => "problem" in p);
  return failures.length > 0 ? { ok: false, problems: failures.map((f) => f.problem), failures } : { ok: true, pages: built.filter((p): p is PageModel => !("problem" in p)) };
}
