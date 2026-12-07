// A bank snapshot: the frozen content of one level, as a file. `validateSnapshot` is the only way to get one, so every
// other module can trust its ids, references, limits and item counts.
import { PRINT_RULES, type Side } from "../contract";
import { canonicalJson, sha256 } from "../hash";
import { deepFrozen, ownCopy } from "../layout/copies";
import { oversizedEquationAnswer } from "../layout/template-needs";
import { fitProblem, questionText, supportsGraphTemplate, TEMPLATES, type PageTemplate } from "../layout/templates";
import { SHAPES, type Shape, type ShapeLibrary } from "../shapes";
import { formsOf, isRecord } from "../shapes/shape";
import { STORY_SHAPE_ID, storyShape, type StoryLimits } from "../shapes/story";
import { readStoryBank, STORY_FIELDS } from "../themes/bank";
import { bindStory, isStoryRow, readStoryRow, storyForms } from "../themes/bind";
import { DEFAULT_INTEREST, type StoryBank } from "../themes/types";
import { FieldReader, isId, type Fields } from "./fields";
import { plainCopy } from "./plain";
import { readTestRows, type TestRow } from "./test-rows";

export const SNAPSHOT_FORMAT = 1;

export interface SnapshotRow { id: string; shape: Shape; limits: unknown; items: number }
/**
 * A note of a side: its words, printed after the bold "Note:" in a grey panel, after the row of questions `afterRow` (a
 * number from 1), or after the last row when it has none. A side with no note prints no panel.
 */
export interface SnapshotNote { text: string; afterRow?: number }
export interface SnapshotSide { instruction: string; template: PageTemplate; rows: SnapshotRow[]; rowOrder?: "authored"; note?: SnapshotNote }
/**
 * `buildsOn` names up to two topics earlier in the ladder that the topic builds on, by their codes ("3-4", "2-18"). The
 * bank freeze checks where they point (src/lib/workbook-v2-bank/ladder.ts); this file reads only their form. `test`
 * holds the rows of the placement test (test-rows.ts), and `tested` whether the freeze found enough checked questions
 * in them for the test to use the topic (src/lib/workbook-v2-bank/test-topics.ts).
 */
export interface SnapshotTopic { id: string; code: string; title: string; buildsOn?: readonly string[]; test?: readonly TestRow[]; tested?: boolean }
/** A group of topics in a row: from the topic after the key topic of the group before, to its own key topic (a number from 1). */
export interface SnapshotGroup { keyTopic: number }
export interface SnapshotSheet { id: string; topic: SnapshotTopic; firstPage: number; front: SnapshotSide; back: SnapshotSide }
/** `stories` holds the word problems that story rows name, or null for a snapshot with none. */
export interface Snapshot { id: string; level: { id: string; name: string; groups?: readonly SnapshotGroup[] }; sheets: ReadonlyMap<string, SnapshotSheet>; stories: StoryBank | null }

export type TemplateLibrary = ReadonlyMap<string, PageTemplate>;
/**
 * The library that a snapshot is read with. A supplied one is copied and the copy frozen, so that the plan and the checks
 * that judge its pages read the same templates, and a later change by the caller changes neither; the built-in one is frozen.
 */
const frozenLibrary = (templates: TemplateLibrary): TemplateLibrary =>
  templates === TEMPLATES ? templates : new Map([...templates].map(([id, template]) => [id, deepFrozen(ownCopy(template))]));
/** What the rows and the sides of a snapshot name. `stories` is undefined when the word problems have a problem of their own. */
interface Libraries { shapes: ShapeLibrary; templates: TemplateLibrary; stories: StoryBank | null | undefined }

export type SnapshotResult = { ok: true; snapshot: Snapshot; hash: string } | { ok: false; problems: string[] };

/**
 * The form of a level name: a number from 1 to 99, or a word and a digit, such as "Calc 1". The bank freeze says which
 * names are levels and where each stands in the ladder (src/lib/workbook-v2-bank/level-names.ts); this file reads the form.
 */
const LEVEL_LABEL = /^(?:[1-9]\d?|[A-Z][a-z]{1,5} [1-9])$/;
/** The code of a topic anywhere in the ladder: a level name, a dash and the place of the topic, such as 2-18 or Calc 1-20. */
const TOPIC_CODE = /^(?:[1-9]\d?|[A-Z][a-z]{1,5} [1-9])-[1-9]\d?$/;
/** The longest topic code: a level name of 8 characters, a dash and a two-digit place. */
export const TOPIC_CODE_LENGTH = 12;
const SIDES: readonly Side[] = ["front", "back"];
const sheetPlace = (id: string) => `Sheet "${id}"`;

/** How a problem names an entry of a list: by its id when that is readable, else by its place in the list. */
const nameOf = (what: string, raw: unknown, index: number) => (isRecord(raw) && isId(raw.id) ? `${what} "${raw.id}"` : `${what} ${index + 1}`);

/** A shape that throws is a fault in its code, and no problem of the file. The message says which row met it. */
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
  const fields = r.object(at, raw, ["id", "shape", "items", "limits"]);
  if (!fields) return null;
  const id = r.id(at, fields);
  const items = r.count(at, fields, "items");
  if (isStoryRow(fields)) {
    // Word problems with a problem of their own are told once, where they are.
    const limits = stories === undefined ? null : readStoryRow(r, at, fields.limits, items, stories);
    return limits && id !== null && items !== null ? { id, shape: storyShape as Shape, limits, items } : null;
  }
  const shape = typeof fields.shape === "string" ? shapes.get(fields.shape) : undefined;
  if (!shape) {
    r.problem(at, `there is no shape ${JSON.stringify(fields.shape)}`);
    return null;
  }
  const limits = ofShape(at, () => shape.readLimits(fields.limits));
  if (!limits.ok) {
    r.problem(at, limits.problem);
    return null;
  }
  if (id === null || items === null) return null;
  const possible = ofShape(at, () => shape.count(limits.limits));
  if (possible < items) r.problem(at, `the row asks for ${items} different questions and its limits allow ${possible}`);
  return { id, shape, limits: limits.limits, items };
}

/** A row may not have an easier end than the row of the same shape above it (for story rows, in every region pack). */
function checkRowsRise(r: FieldReader, place: string, rows: readonly SnapshotRow[], stories: StoryBank | null | undefined): void {
  rows.forEach((row, i) => {
    const above = rows[i - 1];
    if (!above || above.shape !== row.shape) return;
    const at = `${place}, row "${row.id}"`;
    if (row.shape.id === STORY_SHAPE_ID && stories) {
      for (const region of stories.packs.keys()) {
        const [now, before] = [row, above].map(({ shape, limits }) => ofShape(at, () => shape.difficultyRange(bindStory((limits as StoryLimits).ids, stories, { interest: DEFAULT_INTEREST, region }))));
        if (now.easiest < before.easiest || now.hardest < before.hardest) {
          r.problem(at, "this row is easier than the row above it");
          return;
        }
      }
      return;
    }
    const [now, before] = [row, above].map(({ shape, limits }) => ofShape(at, () => shape.difficultyRange(limits)));
    if (now.easiest < before.easiest || now.hardest < before.hardest) r.problem(at, "this row is easier than the row above it");
  });
}

function checkFit(r: FieldReader, place: string, side: Side, template: PageTemplate, rows: readonly SnapshotRow[], stories: StoryBank | null | undefined): void {
  const asked = rows.reduce((sum, row) => sum + row.items, 0);
  const places = template.sides[side].places.length;
  if (asked > places) r.problem(place, `${asked} questions do not fit the template "${template.id}", which has ${places} places`);
  for (const row of rows) {
    const at = `${place}, row "${row.id}"`;
    if (!supportsGraphTemplate(template, row.shape.id)) {
      r.problem(at, "the graph template requires a supported line shape");
      continue;
    }
    const forms = ofShape(at, () => (row.shape.id === STORY_SHAPE_ID && stories ? storyForms((row.limits as StoryLimits).ids, stories) : formsOf(row.shape, row.limits)));
    if (forms.length === 0) r.problem(at, "the shape gives no form of its questions, so their size is not known");
    const oversized = ofShape(at, () => oversizedEquationAnswer(template, row.shape, row.limits));
    for (const { question, answer } of oversized ? [...forms, oversized] : forms) {
      const face = ofShape(at, () => row.shape.face(question));
      const problem = fitProblem(template, face, answer);
      if (problem) r.problem(at, template.faces.includes(face.kind) ? `the widest question, ${questionText(face, answer)}, ${problem}` : `the template "${template.id}" has no place for ${face.kind === "equation" ? "an" : "a"} ${face.kind} question`);
      // One form says what is wrong: a template that is too small is too small for many of them.
      if (problem) break;
    }
  }
}

function readSide(r: FieldReader, sheet: string, side: Side, raw: unknown, libraries: Libraries): SnapshotSide | null {
  const { templates, stories } = libraries;
  const place = `${sheet}, ${side} side`;
  const fields = r.object(place, raw, ["instruction", "template", "rows"], ["rowOrder", "note"]);
  if (!fields) return null;
  const note = Object.hasOwn(fields, "note") ? readNote(r, `${place}, note`, fields.note) : undefined;
  const rowOrder = fields.rowOrder === "authored" ? "authored" : undefined;
  if (Object.hasOwn(fields, "rowOrder") && !rowOrder) r.problem(place, 'rowOrder must be "authored"');
  const instruction = r.text(place, fields, "instruction", PRINT_RULES.maxInstructionCharacters);
  const template = typeof fields.template === "string" ? templates.get(fields.template) : undefined;
  if (!template) r.problem(place, `there is no template ${JSON.stringify(fields.template)}`);
  const rows = r.list(place, fields, "rows").map((row, i) => readRow(r, place, row, i, libraries)).filter((row) => row !== null);
  if (!rowOrder) checkRowsRise(r, place, rows, stories);
  if (template) checkFit(r, place, side, template, rows, stories);
  return instruction !== null && template && note !== null ? { instruction, template, rows, ...(rowOrder && { rowOrder }), ...(note && { note }) } : null;
}

/** The longest note: two lines of the note role across the narrowest panel. */
export const MAX_NOTE_CHARACTERS = 120;

function readNote(r: FieldReader, place: string, raw: unknown): SnapshotNote | null {
  const fields = r.object(place, raw, ["text"], ["afterRow"]);
  if (!fields) return null;
  const text = r.text(place, fields, "text", MAX_NOTE_CHARACTERS);
  const afterRow = Object.hasOwn(fields, "afterRow") ? r.count(place, fields, "afterRow") : undefined;
  return text === null || afterRow === null ? null : { text, ...(afterRow !== undefined && { afterRow }) };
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
  const [front, back] = SIDES.map((side) => readSide(r, place, side, fields[side], libraries));
  r.unique("row id", [...(front?.rows ?? []), ...(back?.rows ?? [])].map((row) => row.id), place);
  return id !== null && firstPage !== null && front && back ? { id, firstPage, front, back } : null;
}

type ReadTopic = SnapshotTopic & { sheets: string[] };

function readTopic(r: FieldReader, raw: unknown, index: number, levelName: string, shapes: ShapeLibrary): ReadTopic | null {
  const name = nameOf("Topic", raw, index);
  const fields = r.object(name, raw, ["id", "code", "title", "sheets"], ["buildsOn", "test", "tested"]);
  if (!fields) return null;
  const id = r.id(name, fields);
  const title = r.text(name, fields, "title", PRINT_RULES.maxTitleCharacters);
  const code = r.text(name, fields, "code", TOPIC_CODE_LENGTH);
  const [label, number, ...more] = (code ?? "").split("-");
  const codeIsGood = code !== null && label === levelName && /^[1-9]\d?$/.test(number ?? "") && more.length === 0;
  if (code !== null && !codeIsGood) r.problem(name, `the code "${code}" must be the level name, a dash and a number, such as ${levelName}-1`);
  const sheets: string[] = [];
  for (const sheet of r.list(name, fields, "sheets")) {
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

function readLevel(r: FieldReader, fields: Fields): Snapshot["level"] | null {
  const level = r.object("The level", fields.level, ["id", "name"], ["groups"]);
  if (!level) return null;
  const id = r.id("The level", level);
  const name = r.text("The level", level, "name", 8);
  if (name !== null && !LEVEL_LABEL.test(name)) r.problem("The level", `name must be a number from 1 to 99, or a word and a digit such as Calc 1, and it is "${name}"`);
  const groups = Object.hasOwn(level, "groups") ? readGroups(r, level) : undefined;
  return id !== null && name !== null && groups !== null ? { id, name, ...(groups ? { groups } : {}) } : null;
}

/** Joins each sheet to its topic, in the order of the topics and of each topic's sheets. Every sheet is in exactly one. */
function joinTopics(r: FieldReader, topics: readonly ReadTopic[], sheets: readonly ReadSheet[], knownSheets: ReadonlySet<string>): Map<string, SnapshotSheet> {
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
  const joined = new Map<string, SnapshotSheet>();
  for (const { sheets: ids, ...topic } of topics) {
    for (const id of ids) {
      const sheet = byId.get(id);
      if (sheet && owners.get(id)?.length === 1) joined.set(id, { ...sheet, topic });
    }
  }
  return joined;
}

export function validateSnapshot(given: unknown, shapes: ShapeLibrary = SHAPES, templates: TemplateLibrary = TEMPLATES): SnapshotResult {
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
  const rawSheets = r.list(place, fields, "sheets");
  const topics = level ? r.list(place, fields, "topics").map((t, i) => readTopic(r, t, i, level.name, shapes)).filter((t) => t !== null) : [];
  const sheets = rawSheets.map((s, i) => readSheet(r, s, i, { shapes, templates: library, stories })).filter((s) => s !== null);
  r.unique("topic id", topics.map((t) => t.id));
  r.unique("topic code", topics.map((t) => t.code));
  r.unique("sheet id", sheets.map((s) => s.id));
  r.unique("page number", sheets.map((s) => s.firstPage));
  const known = new Set(rawSheets.filter(isRecord).map((s) => s.id).filter((s) => typeof s === "string"));
  const joined = joinTopics(r, topics, sheets, known);
  if (r.problems.length > 0 || id === null || level === null || stories === undefined) return { ok: false, problems: r.problems };
  return { ok: true, snapshot: { id, level, sheets: joined, stories }, hash: sha256(canonicalJson(plain.value)) };
}
