import { readPinnedQuestions, type PinnedQuestion } from "../build/pinned-questions";
import { PRACTICE_RULES, type PracticeRule } from "../checks/practice-quality";
import { practicePool } from "./practice-pool";
import { readAuthoredExample, type AuthoredExample } from "./authored-example";
import { CHECKED_LINEAR_EXAMPLE, CONTENT_WIDTH, DIVISION_REVIEW, MIXED_DIVISION_TEMPLATE, MIXED_REVIEW_TEMPLATES, MIXED_REWRITE_TEMPLATE, PRINT_RULES, isCheckedLinear, isMixedReview, isWorkingMath, supplementalPreviewId, type Side } from "../contract";
import { canonicalJson, sha256 } from "../hash";
import { deepFrozen, ownCopy } from "../layout/copies";
import { assignedFractionSlots, fractionRowPlaces } from "../layout/authored-fraction-slots";
import { isBookFractionTemplate } from "../layout/guided-fraction";
import { STORY_PANEL_HEIGHT } from "../layout/variants";
import { authoredEquationFits, authoredSolvingFits, authoredStoryFits } from "../layout/example";
import { MIXED_REWRITE_ROWS } from "../layout/mixed-rewrite-review";
import { isStackedRewriteFront } from "../layout/fraction-rewrite-place";
import { DIVISION_CONTINUATIONS, DIVISION_REVIEW as CONTINUATION_LAYOUT, isDivisionReviewTemplate } from "../layout/division-continuations";
import { MIXED_DIVISION_INSTRUCTION_MAX, mixedDivisionInstruction } from "../layout/division-review";
import { frame } from "../layout/page-frame";
import { oversizedColumnItem, oversizedEquationAnswer } from "../layout/template-needs";
import { fitProblem, noteRoom, placeProblem, questionText, supportsGraphTemplate, TEMPLATES, type PageTemplate } from "../layout/templates";
import { roleTextWidth } from "../layout/text-width";
import { PRINTED_ROLES } from "../type-roles";
import { SHAPES, shapeAtVersion, type Shape, type ShapeLibrary } from "../shapes";
import { formsOf, isRecord } from "../shapes/shape";
import { STORY_SHAPE_ID, storyShape, type StoryLimits } from "../shapes/story";
import { readStoryBank, STORY_FIELDS } from "../themes/bank";
import { bindStory, isStoryRow, readStoryRow, storyForms } from "../themes/bind";
import { DEFAULT_INTEREST, type StoryBank } from "../themes/types";
import { FieldReader, isId, type Fields } from "./fields";
import { plainCopy } from "./plain";
import { readTestRows, type TestRow } from "./test-rows";

export const SNAPSHOT_FORMAT = 1;

export interface SnapshotRow { id: string; shape: Shape; limits: unknown; items: number; practiceRules?: readonly PracticeRule[] }
export interface PairStack { caption: string; top: string; sign: PairSign; bottom: string; result: string }
export type PairSign = (typeof PAIR_SIGNS)[number];
export const PAIR_SIGNS = ["+", "×"] as const;
export interface SnapshotNote { text: string; afterRow?: number; pair?: readonly [PairStack, PairStack] }
export interface ExampleSource { sheetId: string; side: Side; supplementalFaceId?: string }
export interface SnapshotSide { fixedPractice?: Readonly<Record<string, readonly PinnedQuestion[]>>; exampleSource?: ExampleSource; authoredExample?: AuthoredExample; instruction: string; template: PageTemplate; rows: SnapshotRow[]; rowOrder?: "authored"; variedPractice?: true | "all-pairs"; mathSymbols?: "true-minus"; rowFit?: "balanced"; answerLine?: "folded"; proofOnly?: true; note?: SnapshotNote; method?: string }
export interface SnapshotTopic { id: string; code: string; title: string; buildsOn?: readonly string[]; test?: readonly TestRow[]; tested?: boolean }
export interface SnapshotGroup { keyTopic: number }
export interface SupplementalFace { id: string; side: SnapshotSide }
export interface SnapshotSheet {
  id: string;
  topic: SnapshotTopic;
  firstPage: number;
  front: SnapshotSide;
  back: SnapshotSide;
  supplementalFaces?: readonly SupplementalFace[];
}
export interface Snapshot { id: string; level: { id: string; name: string; groups?: readonly SnapshotGroup[] }; sheets: ReadonlyMap<string, SnapshotSheet>; stories: StoryBank | null }

export type TemplateLibrary = ReadonlyMap<string, PageTemplate>;
const frozenLibrary = (templates: TemplateLibrary): TemplateLibrary =>
  templates === TEMPLATES ? templates : new Map([...templates].map(([id, template]) => [id, deepFrozen(ownCopy(template))]));
interface Libraries { shapes: ShapeLibrary; templates: TemplateLibrary; stories: StoryBank | null | undefined; sealedProofSides: boolean; climbRead?: Map<string, boolean> }

export type SnapshotResult = { ok: true; snapshot: Snapshot; hash: string } | { ok: false; problems: string[] };

const LEVEL_LABEL = /^(?:[1-9]\d?|[A-Z][a-z]{1,5} [1-9])$/;
const TOPIC_CODE = /^(?:[1-9]\d?|[A-Z][a-z]{1,5} [1-9])-[1-9]\d?$/;
export const TOPIC_CODE_LENGTH = 12;
const sheetPlace = (id: string) => `Sheet "${id}"`;

export const nameOf = (what: string, raw: unknown, index: number) => (isRecord(raw) && isId(raw.id) ? `${what} "${raw.id}"` : `${what} ${index + 1}`);

export class ShapeFault extends Error {}

function ofShape<T>(at: string, step: () => T): T {
  try {
    return step();
  } catch (cause) {
    throw new ShapeFault(`${at}: the shape fails (${cause instanceof Error ? cause.message : String(cause)})`, { cause });
  }
}

function readRow(r: FieldReader, place: string, raw: unknown, index: number, { shapes, stories }: Libraries): SnapshotRow | null {
  const at = `${place}, ${nameOf("row", raw, index)}`;
  const fields = r.object(at, raw, ["id", "shape", "items", "limits"], ["practiceRules", "shapeVersion"]);
  if (!fields) return null;
  const id = r.id(at, fields);
  const items = r.count(at, fields, "items");
  const rules = Object.hasOwn(fields, "practiceRules") ? r.list(at, fields, "practiceRules") : [];
  const practiceRules = rules.filter((rule): rule is PracticeRule => PRACTICE_RULES.includes(rule as PracticeRule));
  if (practiceRules.length !== rules.length || new Set(rules).size !== rules.length) r.problem(at, "use distinct known practice rules");
  const version = fields.shapeVersion;
  if (isStoryRow(fields)) {
    if (Object.hasOwn(fields, "shapeVersion")) r.problem(at, "a scenario story cannot specify a shape version");
    if (practiceRules.some(rule => rule !== "bounded-denominators" && rule !== "level-seven-answer")) r.problem(at, "a scenario story can only use the denominator and answer-form rules");
    const limits = stories === undefined ? null : readStoryRow(r, at, fields.limits, items, stories);
    return limits && id !== null && items !== null
      ? { id, shape: storyShape as Shape, limits, items, ...(practiceRules.length && { practiceRules }) } : null;
  }
  const explicitVersion = Object.hasOwn(fields, "shapeVersion");
  const shape = typeof fields.shape !== "string" || fields.shape.includes("@") ? undefined
    : !explicitVersion ? shapes.get(fields.shape)
    : typeof version === "number" ? shapeAtVersion(shapes, fields.shape, version) : undefined;
  if (!shape) {
    r.problem(at, `there is no shape ${JSON.stringify(fields.shape)}${explicitVersion ? ` at version ${JSON.stringify(version)}` : ""}`);
    return null;
  }
  const limits = ofShape(at, () => shape.readLimits(fields.limits));
  if (!limits.ok) {
    r.problem(at, limits.problem);
    return null;
  }
  if (id === null || items === null) return null;
  const selected = practiceRules.length ? ofShape(at, () => practicePool(shape, limits.limits, practiceRules)) : shape;
  if (!selected) {
    r.problem(at, "no enumerable questions meet the practice rules");
    return null;
  }
  const possible = ofShape(at, () => selected.count(limits.limits));
  if (shape.id === "alg.collect-terms" && shape.version === 2 &&
      !selected.orderedRuns?.(limits.limits, items)?.length) r.problem(at, "the row must use a complete practice set");
  if (possible < items) r.problem(at, `the row asks for ${items} different questions and its limits allow ${possible}`);
  return { id, shape: selected, limits: limits.limits, items, ...(practiceRules.length && { practiceRules }) };
}

export const ROW_EASIER = "this row is easier than the row above it";

function checkRowsRise(r: FieldReader, place: string, rows: readonly SnapshotRow[], stories: StoryBank | null | undefined): void {
  rows.forEach((row, i) => {
    const above = rows[i - 1];
    if (!above || above.shape !== row.shape) return;
    const at = `${place}, row "${row.id}"`;
    if (row.shape.id === STORY_SHAPE_ID && stories) {
      for (const region of stories.packs.keys()) {
        const [now, before] = [row, above].map(({ shape, limits }) => ofShape(at, () => shape.difficultyRange(bindStory((limits as StoryLimits).ids, stories, { interest: DEFAULT_INTEREST, region }))));
        if (now.easiest < before.easiest || now.hardest < before.hardest) {
          r.problem(at, ROW_EASIER);
          return;
        }
      }
      return;
    }
    const [now, before] = [row, above].map(({ shape, limits }) => ofShape(at, () => shape.difficultyRange(limits)));
    if (now.easiest < before.easiest || now.hardest < before.hardest) r.problem(at, ROW_EASIER);
  });
}

function checkFit(r: FieldReader, place: string, side: Side, { template, rows, rowOrder, note }: Pick<SnapshotSide, "template" | "rows" | "rowOrder"> & { note?: SnapshotNote | null }, stories: StoryBank | null | undefined): void {
  const asked = rows.reduce((sum, row) => sum + row.items, 0);
  const places = template.sides[side].places;
  if (template.id === DIVISION_REVIEW.template && asked % 2 !== 0) r.problem(place, "long-division review questions must come in pairs");
  if (asked > places.length) r.problem(place, `${asked} questions do not fit the template "${template.id}", which has ${places.length} places`);
  const divisionReview = isDivisionReviewTemplate(template.id);
  if (divisionReview && template.id !== DIVISION_CONTINUATIONS.brackets && asked < places.length) {
    r.problem(place, `the template "${template.id}" requires all ${places.length} places`);
  }
  const mixed = template.id === MIXED_REWRITE_TEMPLATE;
  if (mixed && (rows.length !== MIXED_REWRITE_ROWS.length || MIXED_REWRITE_ROWS.some(({ shape, count }, i) =>
    rows[i].shape.id !== shape || rows[i].items !== count))) {
    r.problem(place, "the mixed rewrite template needs two LCM questions followed by six paired rewrites");
    return;
  }
  const mixedBack = template.id === MIXED_DIVISION_TEMPLATE;
  const review = isMixedReview(template.id) ? MIXED_REVIEW_TEMPLATES[template.id] : undefined;
  if (mixedBack && (rows.length !== 2 || rows[0].shape.id !== "div.fact" || rows[0].items !== 4 ||
      rows[1].shape.id !== "div.mental-bracket" || rows[1].items !== 4)) {
    r.problem(place, "the mixed division back needs four inline division facts followed by four mental bracket questions");
    return;
  }
  if (review) {
    const shapes = rows.flatMap(row => Array<string>(row.items).fill(row.shape.id));
    const inline = shapes.slice(0, review.inline);
    const recaps = inline.filter(shape => shape === "div.check").length;
    if (asked !== places.length || (recaps !== 0 && (review.inline !== 6 || recaps !== 2)) ||
        inline.some((shape, i) => shape !== (i < recaps ? "div.check" : "mul.line")) ||
        shapes.slice(review.inline).some(shape => shape !== "div.mental-bracket")) {
      r.problem(place, `the mixed review needs ${review.inline} inline questions followed by ${review.bracket} mental bracket questions`);
      return;
    }
  }
  let start = 0;
  for (const [rowIndex, row] of rows.entries()) {
    const rowPlaces = mixed || mixedBack || review || divisionReview || isStackedRewriteFront(template.id, side) ? places.slice(start, start + row.items) : undefined;
    start += row.items;
    const at = `${place}, row "${row.id}"`;
    if (!supportsGraphTemplate(template, row.shape.id)) {
      r.problem(at, "the graph template requires a supported line shape");
      continue;
    }
    const forms = ofShape(at, () => (row.shape.id === STORY_SHAPE_ID && stories ? storyForms((row.limits as StoryLimits).ids, stories) : formsOf(row.shape, row.limits)));
    if (forms.length === 0) r.problem(at, "the shape gives no form of its questions, so their size is not known");
    const oversized = ofShape(at, () => oversizedEquationAnswer(template, row.shape, row.limits) ??
      oversizedColumnItem(template, row.shape, row.limits));
    const slots = assignedFractionSlots(side, { template, rows, rowOrder, note }, rowIndex);
    for (const { question, answer } of oversized ? [...forms, oversized] : forms) {
      const face = ofShape(at, () => row.shape.face(question));
      const problem = slots ? fractionRowPlaces(template, face, slots)
        .map(({ place, number }) => placeProblem(template, place, face, answer, number)).find(Boolean) : fitProblem(template, face, answer, rowPlaces);
      if (problem) r.problem(at, template.faces.includes(face.kind) ? `the widest question, ${questionText(face, answer)}, ${problem}` : `the template "${template.id}" has no place for ${face.kind === "equation" ? "an" : "a"} ${face.kind} question`);
      if (problem) break;
    }
  }
}

export function readExampleSource(r: FieldReader, place: string, raw: unknown): ExampleSource | null {
  const fields = r.object(`${place}, example source`, raw, ["sheetId", "side"], ["supplementalFaceId"]);
  if (!fields) return null;
  const id = fields.sheetId;
  if (!isId(id)) {
    r.problem(place, "the example source needs a sheet ID");
    return null;
  }
  if (fields.side !== "front" && fields.side !== "back") {
    r.problem(place, "the example source side must be front or back");
    return null;
  }
  const { supplementalFaceId } = fields;
  if (Object.hasOwn(fields, "supplementalFaceId") && !isId(supplementalFaceId)) {
    r.problem(place, "the example source needs a supplemental face ID");
    return null;
  }
  return { sheetId: id, side: fields.side, ...(typeof supplementalFaceId === "string" && { supplementalFaceId }) };
}

export const SIDE_FIELDS = ["instruction", "template", "rows"] as const;
export const SIDE_OPTIONAL = ["rowOrder", "rowFit", "note", "method", "exampleSource", "authoredExample", "variedPractice", "mathSymbols", "fixedPractice", "answerLine"] as const;
export const SEALED_SIDE_FIELDS = ["proofOnly", "presentationRecipeId"] as const;

function readSide(r: FieldReader, sheet: string, side: Side, raw: unknown, libraries: Libraries): SnapshotSide | null {
  const { templates, stories, sealedProofSides } = libraries;
  const place = `${sheet}, ${side} side`;
  const fields = r.object(place, raw, SIDE_FIELDS, sealedProofSides ? [...SIDE_OPTIONAL, ...SEALED_SIDE_FIELDS] : SIDE_OPTIONAL);
  if (!fields) return null;
  const exampleSource = Object.hasOwn(fields, "exampleSource") ? readExampleSource(r, place, fields.exampleSource) : undefined;
  const note = Object.hasOwn(fields, "note") ? readNote(r, `${place}, note`, fields.note) : undefined;
  const method = Object.hasOwn(fields, "method") ? r.text(place, fields, "method", MAX_METHOD_CHARACTERS) : undefined;
  const rowOrder = fields.rowOrder === "authored" ? "authored" : undefined;
  if (Object.hasOwn(fields, "rowOrder") && !rowOrder) r.problem(place, 'rowOrder must be "authored"');
  const proofOnly = fields.proofOnly === true ? true : undefined;
  if (Object.hasOwn(fields, "proofOnly") && !proofOnly) r.problem(place, "proofOnly must be true");
  if (Object.hasOwn(fields, "presentationRecipeId") && (!proofOnly || !isRecipeId(fields.presentationRecipeId))) {
    r.problem(place, "a presentation recipe ID must be a SHA-256 in lower-case hex on a proof-only side");
  }
  const fixedPractice = Object.hasOwn(fields, "fixedPractice")
    ? readFixedPractice(r, `${place}, fixed practice`, fields.fixedPractice, stories)
    : undefined;
  const variedPractice = fields.variedPractice === true || fields.variedPractice === "all-pairs" ? fields.variedPractice : undefined;
  if (Object.hasOwn(fields, "variedPractice") && !variedPractice) r.problem(place, 'variedPractice must be true or "all-pairs"');
  const mathSymbols = fields.mathSymbols === "true-minus" ? "true-minus" : undefined;
  if (Object.hasOwn(fields, "mathSymbols") && !mathSymbols) r.problem(place, 'mathSymbols must be "true-minus"');
  const rowFit = fields.rowFit === "balanced" ? "balanced" : undefined;
  if (Object.hasOwn(fields, "rowFit") && !rowFit) r.problem(place, 'rowFit must be "balanced"');
  if (rowFit && note) r.problem(place, "balanced rows cannot move the panel of a note");
  const templateId = sealedProofSides && proofOnly && fields.template === "book-lcm-rewrite-1x8"
    ? MIXED_REWRITE_TEMPLATE : fields.template;
  const template = typeof templateId === "string" ? templates.get(templateId) : undefined;
  const answerLine = fields.answerLine === "folded" ? "folded" : undefined;
  if (Object.hasOwn(fields, "answerLine") && (!answerLine || !template || !isWorkingMath(template.id))) {
    r.problem(place, 'answerLine must be "folded" on a working-maths template');
  }
  if (template?.id === MIXED_DIVISION_TEMPLATE && (side !== "back" || !rowOrder || !rowFit)) {
    r.problem(place, "the mixed division template needs a back with authored, balanced rows");
  }
  if (template && isMixedReview(template.id) && (!rowOrder || !rowFit)) {
    r.problem(place, "the mixed review needs authored, balanced rows");
  }
  const mixedBack = template?.id === MIXED_DIVISION_TEMPLATE;
  const maxInstruction = mixedBack ? MIXED_DIVISION_INSTRUCTION_MAX
    : template && isDivisionReviewTemplate(template.id) ? CONTINUATION_LAYOUT.maxInstructionCharacters : PRINT_RULES.maxInstructionCharacters;
  const instruction = r.text(place, fields, "instruction", maxInstruction);
  if (mixedBack && instruction !== null && mixedDivisionInstruction(instruction, frame(side).instruction)
    .some(line => roleTextWidth(line.text, PRINTED_ROLES.instruction) > CONTENT_WIDTH)) {
    r.problem(place, "the instruction does not fit on two lines of the content");
  }
  if (maxInstruction === PRINT_RULES.maxInstructionCharacters && instruction !== null && roleTextWidth(instruction, PRINTED_ROLES.instruction) > CONTENT_WIDTH) r.problem(place, "the instruction does not fit on one line of the content");
  if (!template) r.problem(place, `there is no template ${JSON.stringify(fields.template)}`);
  const authoredExample = Object.hasOwn(fields, "authoredExample") ? readAuthoredExample(r, place, fields.authoredExample) : undefined;
  const panel = template?.sides[side].example;
  if (panel && panel.h < PRINT_RULES.example.h && !Object.hasOwn(fields, "authoredExample")) {
    r.problem(place, "a compact Solution panel requires an authored example");
  }
  if (panel?.h === STORY_PANEL_HEIGHT && !authoredExample?.story) r.problem(place, "the compact story Solution needs an authored story");
  if (authoredExample?.story && (panel?.h !== STORY_PANEL_HEIGHT || !authoredStoryFits(authoredExample.story, panel))) {
    r.problem(place, "the authored story must fit on two lines of a story Solution");
  }
  if (authoredExample && !panel) r.problem(place, "an authored example needs a worksheet with a Solution panel");
  if (authoredExample?.numberLine && panel && panel.h < 67) {
    r.problem(place, "the two number line moves need a Solution panel at least 67 points high");
  }
  if (authoredExample && panel) {
    const standardMath = authoredExample.mathStyle === "standard";
    if (authoredExample.solving && !authoredSolvingFits(authoredExample, panel, standardMath)) {
      r.problem(place, "the solving steps do not fit in the Solution panel");
    } else if (!authoredExample.solving && (authoredExample.separateEquations ? authoredExample.equation.split(", ") : [authoredExample.equation]).some(equation => !authoredEquationFits(equation, panel, standardMath))) {
      r.problem(place, "the authored equation is too wide for the Solution panel");
    }
  }
  if (template && isCheckedLinear(template.id) &&
      (!instruction || !/check.+substitut/i.test(instruction) ||
        (template.id === CHECKED_LINEAR_EXAMPLE && !authoredExample?.solving?.check))) {
    r.problem(place, "the checked equation template must ask for substitution and any Solution must show it");
  }
  if (authoredExample && roleTextWidth(authoredExample.explanation, PRINTED_ROLES.exampleStep) > METHOD_ROOM) {
    r.problem(place, "the authored explanation does not fit across the Solution panel");
  }
  const rawRows = r.list(place, fields, "rows");
  const rows = rawRows.map((row, i) => readRow(r, place, row, i, libraries)).filter((row) => row !== null);
  libraries.climbRead?.set(place, !rowOrder && rawRows.length > 0 && rows.length === rawRows.length);
  if (!rowOrder) checkRowsRise(r, place, rows, stories);
  if (template && isBookFractionTemplate(template.id) && (!rowOrder || note)) {
    r.problem(place, "the compact guided fraction template requires authored rows and no note panel");
  }
  if (template && !proofOnly) checkFit(r, place, side, { template, rows, rowOrder, note }, stories);
  if (method && template && !template.sides[side].example) r.problem(place, `the method is the caption of a worked example, and the ${side} of the template "${template.id}" has none`);
  if (method && roleTextWidth(method, PRINTED_ROLES.exampleCaption) > METHOD_ROOM) r.problem(place, "the method does not fit on one line of the example box");
  if (note && !note.pair && template && noteLines(note.text, noteRoom(template, side)) > NOTE_LINES) r.problem(`${place}, note`, `the words take more than ${NOTE_LINES} lines of the note panel of the template "${template.id}"`);
  if (note?.pair && template && noteLines(note.text, noteRoom(template, side)) > 1) r.problem(`${place}, note`, `the words of a note with a worked pair must fit on one line of the note panel of the template "${template.id}"`);
  return instruction !== null && template && note !== null && method !== null
    ? { instruction, template, rows, ...(exampleSource && { exampleSource }), ...(authoredExample && { authoredExample }), ...(rowOrder && { rowOrder }), ...(variedPractice && { variedPractice }), ...(fixedPractice && { fixedPractice }), ...(mathSymbols && { mathSymbols }), ...(rowFit && { rowFit }), ...(answerLine && { answerLine }), ...(proofOnly && { proofOnly }), ...(note && { note }), ...(method && { method }) }
    : null;
}

function readFixedPractice(r: FieldReader, place: string, raw: unknown, stories: Libraries["stories"]): SnapshotSide["fixedPractice"] {
  const packs = stories ? [...stories.packs.keys()] : ["default"];
  const fields = r.object(place, raw, packs);
  if (!fields) return undefined;
  return Object.fromEntries(packs.map(region => [region, readPinnedQuestions(r, `${place}, ${region}`, fields, region)]));
}

export const isRecipeId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

export const MAX_METHOD_CHARACTERS = 90;
const METHOD_ROOM = CONTENT_WIDTH - PRINT_RULES.example.outline - 2 * PRINT_RULES.example.caption.x;
const PAIR_NUMBER = /^(?:0|[1-9]\d{0,3})$/;
const PAIR_CAPTION_CHARACTERS = 20;

const pairValue = (top: number, sign: PairSign, bottom: number): number => (sign === "+" ? top + bottom : top * bottom);

function readPairStack(r: FieldReader, place: string, raw: unknown): PairStack | null {
  const fields = r.object(place, raw, ["caption", "top", "sign", "bottom", "result"]);
  if (!fields) return null;
  const caption = r.text(place, fields, "caption", PAIR_CAPTION_CHARACTERS);
  const numbers = (["top", "bottom", "result"] as const).map((name) => {
    const value = fields[name];
    if (typeof value === "string" && PAIR_NUMBER.test(value)) return value;
    r.problem(place, `${name} must be a whole number of one to four digits, as text`);
    return null;
  });
  const sign = PAIR_SIGNS.find((one) => one === fields.sign);
  if (!sign) r.problem(place, `sign must be one of ${PAIR_SIGNS.map((one) => `"${one}"`).join(", ")}`);
  const [top, bottom, result] = numbers;
  if (caption === null || top === null || bottom === null || result === null || !sign) return null;
  if (pairValue(Number(top), sign, Number(bottom)) !== Number(result)) {
    r.problem(place, `${top} ${sign} ${bottom} is not ${result}`);
    return null;
  }
  return { caption, top, sign, bottom, result };
}

function readPair(r: FieldReader, place: string, fields: Fields): readonly [PairStack, PairStack] | null {
  const list = Array.isArray(fields.pair) ? fields.pair : null;
  if (!list || list.length !== 2) {
    r.problem(place, "pair must be a list of two stacks");
    return null;
  }
  const [left, right] = list.map((raw, i) => readPairStack(r, `${place}, pair stack ${i + 1}`, raw));
  if (!left || !right) return null;
  if (left.result !== right.result) {
    r.problem(place, `the two stacks of the pair must have one result, and they have ${left.result} and ${right.result}`);
    return null;
  }
  return [left, right];
}

export const MAX_NOTE_CHARACTERS = 200;
const NOTE_LINES = 2;

function noteLines(words: string, room: number): number {
  const space = roleTextWidth(" ", PRINTED_ROLES.note);
  let lines = 1, used = roleTextWidth(PRINT_RULES.note.lead, PRINTED_ROLES.noteLead);
  for (const word of words.split(/\s+/).filter(Boolean)) {
    const width = roleTextWidth(word, PRINTED_ROLES.note);
    if (width > room) return Infinity;
    if (used + space + width <= room) used += space + width;
    else { lines++; used = width; }
  }
  return lines;
}

function readNote(r: FieldReader, place: string, raw: unknown): SnapshotNote | null {
  const fields = r.object(place, raw, ["text"], ["afterRow", "pair"]);
  if (!fields) return null;
  const text = r.text(place, fields, "text", MAX_NOTE_CHARACTERS);
  const afterRow = Object.hasOwn(fields, "afterRow") ? r.count(place, fields, "afterRow") : undefined;
  const pair = Object.hasOwn(fields, "pair") ? readPair(r, place, fields) : undefined;
  if (pair && afterRow !== undefined) r.problem(place, "a note with a worked pair stands after the last row and has no afterRow");
  return text === null || afterRow === null || pair === null || (pair && afterRow !== undefined) ? null : { text, ...(afterRow !== undefined && { afterRow }), ...(pair && { pair }) };
}

const MAX_SUPPLEMENTAL_FACES = 4;

function readSupplementalFaces(r: FieldReader, place: string, front: Fields, libraries: Libraries): SupplementalFace[] {
  const list = r.list(place, front, "supplementalFaces");
  if (list.length > MAX_SUPPLEMENTAL_FACES) {
    r.problem(place, `a sheet may have up to ${MAX_SUPPLEMENTAL_FACES} supplemental faces`);
    return [];
  }
  const faces = list.flatMap((value, i): SupplementalFace[] => {
    const index = `${place}, supplemental face ${i + 1}`;
    if (!isRecord(value)) {
      r.problem(index, "this must be an object");
      return [];
    }
    const { id, ...face } = value;
    const name = r.id(index, { id });
    const at = name ? `${place}, supplemental face "${name}"` : index;
    if (name === "front" || name === "back") r.problem(at, "front and back name the regular faces");
    const frontReader = new FieldReader();
    const backReader = new FieldReader();
    const a = readSide(frontReader, at, "front", face, libraries);
    const b = readSide(backReader, at, "back", face, libraries);
    const fromFront = new Map(frontReader.problems.map((line) => [line.slice(at.length + ", front side".length), line]));
    const fromBack = new Map(backReader.problems.map((line) => [line.slice(at.length + ", back side".length), line]));
    for (const [reason, line] of fromFront) r.problems.push(fromBack.has(reason) ? at + reason : line);
    for (const [reason, line] of fromBack) if (!fromFront.has(reason)) r.problems.push(line);
    if (a?.rows.some((row) => row.shape.id === STORY_SHAPE_ID)) {
      r.problem(at, "a supplemental face must use arithmetic rows. Word problems belong on regular faces");
    }
    return name && a && b ? [{ id: name, side: a }] : [];
  });
  r.unique("supplemental face id", faces.map((face) => face.id), place);
  return faces;
}

export function supplementalPreviewSheet({ id, topic, firstPage }: SnapshotSheet, face: SupplementalFace): SnapshotSheet {
  return { id: supplementalPreviewId(id, face.id), topic, firstPage, front: face.side, back: face.side };
}

type ReadSheet = Omit<SnapshotSheet, "topic">;

function readSheet(r: FieldReader, raw: unknown, index: number, libraries: Libraries): ReadSheet | null {
  const place = nameOf("Sheet", raw, index);
  const fields = r.object(place, raw, ["id", "firstPage", "front", "back"]);
  if (!fields) return null;
  const id = r.id(place, fields);
  const firstPage = r.count(place, fields, "firstPage");
  if (firstPage !== null && firstPage % 2 === 0) r.problem(place, "firstPage must be odd, because the front of a sheet is a right-hand page");
  if (firstPage !== null && !Number.isSafeInteger(firstPage + 1)) r.problem(place, "firstPage leaves no page number for the back");
  const rawFront = fields.front;
  const hasSupplemental = isRecord(rawFront) && Object.hasOwn(rawFront, "supplementalFaces");
  const supplementalFaces = hasSupplemental ? readSupplementalFaces(r, place, rawFront, libraries) : undefined;
  const regularFront = hasSupplemental ? Object.fromEntries(Object.entries(rawFront).filter(([key]) => key !== "supplementalFaces")) : rawFront;
  const front = readSide(r, place, "front", regularFront, libraries);
  const back = readSide(r, place, "back", fields.back, libraries);
  const composed = id !== null && /^composed-[0-9a-f]{24}$/.test(id);
  if (front && back && (composed ? !front.exampleSource || !back.exampleSource : front.exampleSource || back.exampleSource)) {
    r.problem(place, "only composed sheets have source faces, one for each side");
  }
  if (Boolean(front?.fixedPractice) !== Boolean(back?.fixedPractice)) r.problem(place, "both sides must have fixed practice");
  const rows = [...(front?.rows ?? []), ...(back?.rows ?? []), ...(supplementalFaces ?? []).flatMap((face) => face.side.rows)];
  r.unique("row id", rows.map((row) => row.id), place);
  return id !== null && firstPage !== null && front && back
    ? { id, firstPage, front, back, ...(supplementalFaces ? { supplementalFaces } : {}) }
    : null;
}

export type ReadTopic = SnapshotTopic & { sheets: string[] };

export function readTopic(r: FieldReader, raw: unknown, index: number, levelName: string, shapes: ShapeLibrary, allowEmptySheets: boolean): ReadTopic | null {
  const name = nameOf("Topic", raw, index);
  const fields = r.object(name, raw, ["id", "code", "title", "sheets"], ["buildsOn", "test", "tested", "titleFit"]);
  if (!fields) return null;
  const id = r.id(name, fields);
  const { titleFit } = fields;
  if (titleFit !== undefined && titleFit !== "wrap") r.problem(name, 'titleFit must be "wrap" when provided');
  const titleLimit = titleFit === "wrap" ? PRINT_RULES.maxWrappedTitleCharacters : PRINT_RULES.maxTitleCharacters;
  const title = r.text(name, fields, "title", titleLimit);
  const code = r.text(name, fields, "code", TOPIC_CODE_LENGTH);
  const [label, number, ...more] = (code ?? "").split("-");
  const codeIsGood = code !== null && label === levelName && /^[1-9]\d?$/.test(number ?? "") && more.length === 0;
  if (code !== null && !codeIsGood) r.problem(name, `the code "${code}" must be the level name, a dash and a number, such as ${levelName}-1`);
  const sheets: string[] = [];
  for (const sheet of r.list(name, fields, "sheets", { allowEmpty: allowEmptySheets })) {
    if (typeof sheet === "string") sheets.push(sheet);
    else r.problem(name, "sheets must hold the ids of sheets");
  }
  const buildsOn = Object.hasOwn(fields, "buildsOn") ? readLinks(r, name, fields) : undefined;
  const test = Object.hasOwn(fields, "test") ? readTestRows(r, name, fields.test, shapes) : undefined;
  const tested = fields.tested;
  if (Object.hasOwn(fields, "tested") && typeof tested !== "boolean") r.problem(name, "tested must be true or false");
  if (id === null || title === null || !codeIsGood || buildsOn === null || test === null || (tested !== undefined && typeof tested !== "boolean")) return null;
  return { id, code, title, sheets, ...(buildsOn ? { buildsOn } : {}), ...(test ? { test } : {}), ...(typeof tested === "boolean" ? { tested } : {}) };
}

function readLinks(r: FieldReader, place: string, fields: Fields): string[] | null {
  const links = r.list(place, fields, "buildsOn");
  const bad = links.filter((link) => typeof link !== "string" || !TOPIC_CODE.test(link));
  for (const link of bad) r.problem(place, `buildsOn must hold topic codes, a level name, a dash and a number, such as 2-18 or Calc 1-4, and it holds ${JSON.stringify(link)}`);
  return links.length > 0 && bad.length === 0 ? (links as string[]) : null;
}

function readGroups(r: FieldReader, fields: Fields): SnapshotGroup[] | null {
  const groups = r.list("The level", fields, "groups").map((raw, i) => {
    const place = `The level, group ${i + 1}`;
    const group = r.object(place, raw, ["keyTopic"]);
    const keyTopic = group ? r.count(place, group, "keyTopic") : null;
    return keyTopic === null ? null : { keyTopic };
  });
  return groups.length > 0 && groups.every((group) => group !== null) ? groups as SnapshotGroup[] : null;
}

export function readLevel(r: FieldReader, fields: Fields): Snapshot["level"] | null {
  const level = r.object("The level", fields.level, ["id", "name"], ["groups"]);
  if (!level) return null;
  const id = r.id("The level", level);
  const name = r.text("The level", level, "name", 8);
  if (name !== null && !LEVEL_LABEL.test(name)) r.problem("The level", `name must be a number from 1 to 99, or a word and a digit such as Calc 1, and it is "${name}"`);
  const groups = Object.hasOwn(level, "groups") ? readGroups(r, level) : undefined;
  return id !== null && name !== null && groups !== null ? { id, name, ...(groups ? { groups } : {}) } : null;
}

export function joinTopics<S extends { id: string }>(r: FieldReader, topics: readonly ReadTopic[], sheets: readonly S[], knownSheets: ReadonlySet<string>): Map<string, S & { topic: SnapshotTopic }> {
  const owners = new Map<string, SnapshotTopic[]>();
  for (const { sheets: ids, ...topic } of topics) {
    for (const id of ids) {
      if (!knownSheets.has(id)) r.problem(`Topic "${topic.id}"`, `there is no sheet "${id}"`);
      owners.set(id, [...(owners.get(id) ?? []), topic]);
    }
  }
  const byId = new Map(sheets.map((sheet) => [sheet.id, sheet]));
  for (const sheet of sheets) {
    const [topic, second] = owners.get(sheet.id) ?? [];
    if (!topic) r.problem(sheetPlace(sheet.id), "no topic names this sheet");
    else if (second) r.problem(sheetPlace(sheet.id), "more than one topic names this sheet");
  }
  const joined = new Map<string, S & { topic: SnapshotTopic }>();
  for (const { sheets: ids, ...topic } of topics) {
    for (const id of ids) {
      const sheet = byId.get(id);
      if (sheet && owners.get(id)?.length === 1) joined.set(id, { ...sheet, topic });
    }
  }
  return joined;
}

export interface SnapshotOptions { allowEmptySheets?: boolean; sealedProofSides?: boolean; climbRead?: Map<string, boolean> }

export function validateSnapshotSide(
  raw: unknown,
  side: Side,
  { shapes = SHAPES, templates = TEMPLATES, stories = null }: { shapes?: ShapeLibrary; templates?: TemplateLibrary; stories?: StoryBank | null } = {},
): string[] {
  const r = new FieldReader();
  readSide(r, "The sheet", side, raw, { shapes, templates: frozenLibrary(templates), stories, sealedProofSides: false });
  return r.problems;
}

export function validateSnapshot(given: unknown, shapes: ShapeLibrary = SHAPES, templates: TemplateLibrary = TEMPLATES, { allowEmptySheets = false, sealedProofSides = false, climbRead }: SnapshotOptions = {}): SnapshotResult {
  if (!isRecord(given)) return { ok: false, problems: ["The snapshot must be an object."] };
  const place = "The snapshot";
  const plain = plainCopy(place, given);
  if (!plain.ok) return plain;
  const library = frozenLibrary(templates);
  const r = new FieldReader();
  const fields = r.object(place, plain.value, ["format", "id", "level", "topics", "sheets"], STORY_FIELDS);
  if (!fields) return { ok: false, problems: r.problems };
  const stories = readStoryBank(r, fields);
  if (fields.format !== SNAPSHOT_FORMAT) r.problem(place, `format must be ${SNAPSHOT_FORMAT}`);
  const id = r.id(place, fields);
  const level = readLevel(r, fields);
  const rawSheets = r.list(place, fields, "sheets", { allowEmpty: allowEmptySheets });
  const topics = level ? r.list(place, fields, "topics").map((t, i) => readTopic(r, t, i, level.name, shapes, allowEmptySheets)).filter((t) => t !== null) : [];
  const sheets = rawSheets.map((s, i) => readSheet(r, s, i, { shapes, templates: library, stories, sealedProofSides, climbRead })).filter((s) => s !== null);
  r.unique("topic id", topics.map((t) => t.id));
  r.unique("topic code", topics.map((t) => t.code));
  r.unique("sheet id", sheets.map((s) => s.id));
  r.unique("page number", sheets.map((s) => s.firstPage));
  const known = new Set(rawSheets.filter(isRecord).map((s) => s.id).filter((s) => typeof s === "string"));
  const joined = joinTopics(r, topics, sheets, known);
  if (sheets.some(sheet => sheet.front.fixedPractice) && sheets.some(sheet => !sheet.front.fixedPractice)) {
    r.problem(place, "every sheet in a fixed practice bank must have fixed practice");
  }
  if (r.problems.length > 0 || id === null || level === null || stories === undefined) return { ok: false, problems: r.problems };
  return { ok: true, snapshot: { id, level, sheets: joined, stories }, hash: sha256(canonicalJson(plain.value)) };
}

