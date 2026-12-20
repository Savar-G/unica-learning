import { levelNinePresentation, levelNinePrintedInk, longGeometryPrompt } from "./level-nine-style";
import { fieldMathPrompt } from "./field-math-prompt";
import { proofDrawing } from "./area-proof";
import { storyPairTokens } from "./story-pair-working";
import { systemDrawing } from "./system-working";
import { fixedMathWidth, worksheetMathText } from "./worksheet-math-ink";
import { MIXED_DIVISION_TEMPLATE, isMixedBookDivision } from "../contract";
import { placeRewrite, type RewritePlace } from "./fraction-rewrite-place";
import type { PairStack, SnapshotSheet } from "../bank/snapshot";
import { AREA_PROOF_TEMPLATE, PROOF_SHAPE, BRACKET_SIGN, PAPER, partRegionName, PRINT_RULES, TIME_FIELD, timeLogCapture, wordToken, type BookItem, type Capture, type FaceToken, type FlowToken, type Ink, type PageModel, type Rect, type Region, type RegionRole, type Side } from "../contract";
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
import { practiceInk } from "./practice-ink";
import { graphInk } from "./graph-ink";
import { roleTextWidth } from "./text-width";
import { placeLinearWork } from "./linear-working";
import { runCells } from "./text-run";
import { mixedDivisionInstruction } from "./division-review";
import { divisionReviewHeading, divisionReviewInstruction, isDivisionReviewTemplate } from "./division-continuations";
import { bookGuidedColumn, bookGuidedPlace } from "./book-guided-fraction";
import { guidedFinalColumn, guidedFractionPlace, type GuidedFractionPlace } from "./guided-fraction";

export interface PlannedSheet {
  sheet: SnapshotSheet;
  levelName: string;
  attempt: number;
  qr: Record<Side, string>;
  items: readonly BookItem[];
  startsDay?: boolean;
  frameOnly?: true;
  printedFrontPage?: number;
}

export interface PageFailure { problem: string; sheet: string; page: number; slot: string }
export type PagesResult = { ok: true; pages: PageModel[] } | { ok: false; problems: string[]; failures: PageFailure[] };

const SIDES: readonly Side[] = ["front", "back"];
const BLACK = "black";

const text = (rect: Rect, value: string, role: TypeRoleName, align: "left" | "center" | "right"): Ink => ({ kind: "text", rect, role, text: value, align });
const fill = (rect: Rect): Ink => ({ kind: "fill", rect, color: BLACK });

function digitsInk(cells: readonly Rect[], digits: string, trailing = 0): Ink[] {
  const ones = cells[cells.length - 1];
  const center = ones.x + ones.w / 2;
  return [...digits].map((digit, i) => text({
    ...ones, x: center - (digits.length + trailing - i - 0.5) * STACK_DIGIT_PITCH, w: STACK_DIGIT_PITCH,
  }, digit, ROLE.stack, "center"));
}

export type LaidOut = Pick<BookItem, "id" | "number" | "face" | "answer"> & Partial<Pick<BookItem, "shape" | "question">>;

type MakeRegion = ((role: RegionRole, rect: Rect, ink?: Ink[], part?: string | null) => Region) & { boxed?: boolean };

const areaRegions = (make: MakeRegion, { answer, reach }: AnswerArea, part: string): Region[] => [
  make("answer", answer, make.boxed === false ? [] : [{ kind: "outline", rect: answer, color: BLACK, width: PRINT_RULES.answer.outline, radius: PRINT_RULES.answer.radius }], part),
  make("reach", reach, [], part),
];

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
        : longGeometryPrompt(token.text)
          ? levelNinePrintedInk(text(rect, token.text, tokenRole(token.text), align))
          : text(rect, token.text, tokenRole(token.text), align));
    }
  });
  return { ink, areas };
}

function tokenRegions(make: MakeRegion, place: TokenPlace | GraphPlace, { face }: LaidOut): Region[] {
  const tokens = tokensOf(face);
  const row = "graph" in place ? { ...place.slot, h: place.graph.y - place.slot.y }
    : place.practice ? { ...place.slot, h: place.practice.rect.y - place.slot.y }
    : place.work ? { ...place.slot, h: place.work.y - place.slot.y } : place.slot;
  const mathRoom = face.kind === "equation" && tokens.some((token) => "notation" in token) ? row : undefined;
  const cells = cellsFor(place, tokens) ?? [];
  const line = "run" in place && place.run ? runCells(cells, tokens) : null;
  const { ink, areas } = tokenInk(make, line && "cells" in line ? line.cells : cells, tokens, mathRoom);
  const question = mathRoom ? { ...place.question, y: mathRoom.y, h: mathRoom.h } : place.question;
  return [make("question", question, [...(place.rule ? [fill(place.rule)] : []), ...ink]), ...areas,
    ...(place.work ? [make("work", place.work)] : [])];
}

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
      ...(face.mathPrompt ? fieldMathPrompt(place.prompt, face.mathPrompt) :
        [text(place.prompt, face.prompt, ROLE.fieldsPrompt, "left")]),
      ...rows.map(({ row, label }) => text(label, row.label, ROLE.fieldsLabel, "right")),
    ]),
    ...rows.flatMap(({ row, area }) => areaRegions(make, area, row.blank)),
  ];
}

const FIGURE = PRINT_RULES.figure;
const outline = (rect: Rect, width: number): Ink => ({ kind: "outline", rect, color: BLACK, width });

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

const STORY_UNIT_WORD = /^(?:(?:kilo|centi|deci)?met(?:re|er)s?|lit(?:re|er)s?|dollars?|hours?|minutes?|seconds?|kilograms?)\p{P}?$/iu;

function storyUnitJoins(tokens: readonly FlowToken[]): number[] {
  return tokens.flatMap((token, index) => {
    const word = token.pieces.join("");
    const next = tokens[index + 1]?.pieces.join("") ?? "";
    return index > 0 && (STORY_UNIT_WORD.test(word) || word === "square" && STORY_UNIT_WORD.test(next))
      ? [index]
      : [];
  });
}

function storyRegions(make: MakeRegion, place: StoryPlace, { face }: LaidOut): Region[] {
  if (face.kind !== "story") throw new Error("a word problem has flow text");
  return [
    make("question", place.question, [
      { kind: "flow", rect: place.flow, role: ROLE.story, tokens: face.tokens,
        ...(place.keepStoryUnits ? { keepWithPrevious: storyUnitJoins(face.tokens) } : {}) },
      ...(face.unit === undefined ? [] : [text(place.unit, face.unit, ROLE.unit, "left")]),
    ]),
    ...areaRegions(make, place, face.blank),
    make("work", place.work),
  ];
}

function faceRegions(make: MakeRegion, place: Exclude<ItemPlace, RewritePlace | GuidedFractionPlace>, item: LaidOut): Region[] {
  if ("flow" in place) return storyRegions(make, place, item);
  if ("frame" in place) return figureRegions(make, place, item);
  if ("fields" in place) return fieldsRegions(make, place, item);
  if ("forms" in place) return tokenRegions(make, place, item);
  return "above" in place ? bracketRegions(make, place, item) : columnRegions(make, place, item);
}

export const labelText = (number: number): string => `(${number})`;

export function itemRegions(basePlace: ItemPlace, item: LaidOut, at: (name: string) => string, boxed = true, answerRail?: number, fitNumberLine = false): Region[] {
  const { number } = item;
  const place = placeForFace(basePlace, item.face);
  const make: MakeRegion = Object.assign((role: RegionRole, rect: Rect, ink: Ink[] = [], part: string | null = null): Region => ({ id: at(partRegionName(role, number, part)), role, rect, item: item.id, part, ink }), { boxed });
  if (item.face.kind === "fields" && item.answer.parts.some(part => part.kind === "proof-reason")) {
    const proof = proofDrawing(place.slot, item.face, item.answer);
    if (!proof) throw new Error("the area proof does not fit");
    return [
      make("slot", place.slot), make("label", proof.label, [text(proof.label, labelText(number), ROLE.number, "left")]),
      make("question", proof.question, proof.ink),
      ...proof.parts.flatMap(({ name, choice, area }) => choice
        ? [{ ...make("answer", area.answer, [], name), response: "choice" as const },
          { ...make("reach", area.reach, [], name), response: "choice" as const }]
        : areaRegions(make, area, name)),
    ];
  }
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
  const practice = place.practice;
  const drawing = practice && practiceInk(practice.kind, practice.rect, item, fitNumberLine);
  return [
    make("slot", place.slot),
    make("label", labelInk.rect, [labelInk]),
    ...faceRegions(make, place, item),
    ...(graphPlace && graph ? [make("graph", graphPlace, graphInk(graphPlace, graph))] : []),
    ...(practice && drawing ? [make("graph", practice.rect, drawing)] : []),
  ];
}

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
const exampleRole = TYPE_ROLES[ROLE.exampleMaths];
const PAIR_PITCH = 0.6 * exampleRole.size + (exampleRole.digitTracking ?? exampleRole.tracking);
const PAIR_DIGIT_H = 20;
const PAIR_EQUALS = 76;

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

function around(ink: readonly Ink[]): Rect {
  const rects = ink.map((i) => i.rect);
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

function buildPage({ sheet, levelName, attempt, qr, items, startsDay = false, printedFrontPage, frameOnly }: PlannedSheet, side: Side): PageModel | PageFailure {
  const { template, instruction, note, method, rowFit, authoredExample, printSymbols } = sheet[side];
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
  const onSide = items.filter((item) => item.side === side);
  if (template.id === AREA_PROOF_TEMPLATE && !frameOnly && !onSide.some(item => item.shape === PROOF_SHAPE)) {
    return fail("page", "the mixed proof side needs an area proof");
  }
  if (onSide.length > fullPlaces.length) return fail("page", `${onSide.length} questions do not fit the template "${template.id}", which has ${fullPlaces.length} places`);
  if (onSide.length > 0 && isMixedBookDivision(template.id) && (rowFit !== "balanced" || onSide.length !== fullPlaces.length || (mixedBack && side !== "back"))) {
    return fail("page", "mixed division needs all assigned places and a balanced side");
  }
  const laid = sidePlaces(template, side, onSide.length, note, onSide.map((item) => item.face));
  if (typeof laid.note === "string") return fail("note", laid.note);
  const { places } = laid;
  for (const [i, { number, face, answer, shape, question }] of onSide.entries()) {
    if (template.id === AREA_PROOF_TEMPLATE && face.kind === "fields" && shape !== PROOF_SHAPE) {
      return fail(`slot-${number}`, "the proof place requires an area proof");
    }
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
  const model = ownCopy<PageModel>({
    id, sheetId: sheet.id, attempt, side, page, levelName, instruction, template: template.id, qr: qr[side],
    topicCode: sheet.topic.code, topicTitle: sheet.topic.title, ...(rowFit && { rowFit }), ...(printSymbols && { printSymbols }),
    ...((printedFrontPage !== undefined || template.leftAnchored) && { leftAnchored: true as const }), size: { ...PAPER },
    regions: [
      region("heading", "heading", headingRect, [text(head.code, sheet.topic.code, ROLE.unitCode, "left"), ...titleInk]),
      region("instruction", "instruction", directionBox, directions.map(line => text(line.rect, line.text, ROLE.instruction, "left"))),
      ...(example ? [region("example", "example", example, exampleInk(example, worked, method, authoredExample, printSymbols))] : []),
      ...(carries.length > 0 ? [region("carry", "carry", around(carries), carries)] : []),
      ...onSide.flatMap((item, i) => {
        const place = places[i];
        const rail = "guidedFraction" in place ? (place.bookFraction ? bookColumn?.left : finalColumn) : rails.get(place.slot.x);
        return itemRegions(place, item, at, !template.open, rail, printSymbols);
      }),
      ...(laid.note && note ? [region("note", "note", laid.note, noteInk(laid.note, note.text, note.pair))] : []),
      region("footer", "footer", footer, [text(footer, pageText(page, attempt), ROLE.footer, side === "front" ? "left" : "right")]),
      region("qr", "qr", frame.qr, squares),
      ...(timeLog ? [timeLog.region] : []),
    ],
    captures: timeLog ? [timeLog.capture] : [],
  });
  return printSymbols ? levelNinePresentation(model, onSide) : model;
}

export const pageText = (page: number, attempt: number): string => `Page ${page}${attempt > 1 ? ` · #${attempt}` : ""}`;

export function buildPages(sheets: readonly PlannedSheet[]): PagesResult {
  const built = sheets.flatMap((sheet) => SIDES.map((side) => buildPage(sheet, side)));
  const failures = built.filter((p): p is PageFailure => "problem" in p);
  return failures.length > 0 ? { ok: false, problems: failures.map((f) => f.problem), failures } : { ok: true, pages: built.filter((p): p is PageModel => !("problem" in p)) };
}
