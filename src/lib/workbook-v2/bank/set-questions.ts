import { rowMembership } from "../checks/membership";
import type { BookItem, Side } from "../contract";
import { canonicalJson } from "../hash";
import { isRecord } from "../shapes/shape";
import { STORY_SHAPE_ID, storyRendering, type StoryLimits } from "../shapes/story";
import { bindStory } from "../themes/bind";
import { DEFAULT_INTEREST, type StoryBank } from "../themes/types";
import type { FieldReader, Fields } from "./fields";
import type { SnapshotRow, SnapshotSheet, SnapshotSide } from "./snapshot";

export interface SetQuestion { rowId: string; question: unknown }

export const SET_QUESTIONS = "setQuestions";
const SIDES: readonly Side[] = ["front", "back"];
const STORY_FIELDS = ["question", "phrasing", "slots"];

export const hasSetQuestions = ({ front, back }: Pick<SnapshotSheet, "front" | "back">): boolean => Boolean(front.setQuestions && back.setQuestions);

function readRowQuestion(row: SnapshotRow, question: unknown, stories: StoryBank | null, has: ReturnType<typeof rowMembership>): unknown {
  if (row.shape.id !== STORY_SHAPE_ID) return has(row, question) === true ? question : null;
  if (!stories || !isRecord(question) || Object.keys(question).sort().join() !== [...STORY_FIELDS].sort().join()) return null;
  const { ids } = row.limits as StoryLimits;
  let canonical: ReturnType<typeof storyRendering> = null;
  for (const region of stories.packs.keys()) {
    const rendered = storyRendering(question, bindStory(ids, stories, { interest: DEFAULT_INTEREST, region }));
    if (!rendered) return null;
    canonical ??= rendered;
  }
  return canonical ? storedQuestion({ shape: STORY_SHAPE_ID, question: canonical }) : null;
}

export function readSetQuestions(r: FieldReader, place: string, fields: Fields, rows: readonly SnapshotRow[], stories: StoryBank | null): SetQuestion[] {
  const has = rowMembership();
  const known = new Map(rows.map(row => [row.id, row]));
  const counts = new Map<string, number>();
  const questions = r.list(place, fields, SET_QUESTIONS).flatMap((raw, i): SetQuestion[] => {
    const at = `${place}, set question ${i + 1}`;
    const entry = r.object(at, raw, ["rowId", "question"]);
    if (!entry) return [];
    const row = typeof entry.rowId === "string" ? known.get(entry.rowId) : undefined;
    const question = row ? readRowQuestion(row, entry.question, stories, has) : null;
    if (!row || question === null) {
      r.problem(at, `it is not a question of the row ${JSON.stringify(entry.rowId)}`);
      return [];
    }
    counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
    return [{ rowId: row.id, question }];
  });
  for (const row of rows) {
    const count = counts.get(row.id) ?? 0;
    if (count !== row.items) r.problem(place, `the row "${row.id}" needs ${row.items} set questions and has ${count}`);
  }
  return questions;
}

export function setItems(sheet: SnapshotSheet, attempt: number): BookItem[] | null {
  if (!hasSetQuestions(sheet)) return null;
  return SIDES.flatMap(side => {
    const rows = new Map(sheet[side].rows.map(row => [row.id, row]));
    return (sheet[side].setQuestions ?? []).filter(({ rowId }) => rows.has(rowId)).map(({ rowId, question: stored }, i): BookItem => {
      const { shape, limits } = rows.get(rowId)!;
      const question = shape.id === STORY_SHAPE_ID ? storyRendering(stored, limits as StoryLimits) : stored;
      if (question === null) throw new Error(`set question ${i + 1} of the ${side} does not fill in this region`);
      return {
        id: `${sheet.id}/${attempt}/${side}/${i + 1}`, number: i + 1, sheetId: sheet.id, side, rowId, shape: shape.id, shapeVersion: shape.version,
        question, answer: shape.answer(question), face: shape.face(question), steps: shape.steps(question), difficulty: shape.difficulty(question),
      };
    });
  });
}

export function storedQuestion(item: Pick<BookItem, "shape" | "question">): unknown {
  return item.shape === STORY_SHAPE_ID && isRecord(item.question)
    ? Object.fromEntries(STORY_FIELDS.map(field => [field, (item.question as Record<string, unknown>)[field]])) : item.question;
}

export function printsSet(set: readonly SetQuestion[], printed: readonly Pick<BookItem, "shape" | "question" | "rowId">[]): boolean {
  return set.length === printed.length && set.every(({ rowId, question }, i) =>
    rowId === printed[i].rowId && canonicalJson(question) === canonicalJson(storedQuestion(printed[i])));
}

export function pinsMatchSet({ setQuestions, rows }: SnapshotSide, pins: readonly SetQuestion[]): boolean {
  if (!setQuestions) return true;
  const shapes = new Map(rows.map(({ id, shape }) => [id, shape.id]));
  return printsSet(setQuestions, pins.map(pin => ({ ...pin, shape: shapes.get(pin.rowId) ?? "" })));
}
