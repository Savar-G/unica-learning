import { STORY_FIELDS } from "@/lib/workbook-v2/themes/bank";
import { frozenSnapshot, hashOf } from "./snapshot-items";
import { namedQuestions, scenariosFor, storyRows } from "./story-uses";
import type { LevelRows } from "./types";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);
const without = (rec: Rec, key: string): Rec => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));

export const SHEET_SNAPSHOT_ID = "sheet-review";
export const INPUTS_HASH = /^[0-9a-f]{64}$/;

const hasStoryRow = (sheet: Rec): boolean => storyRows(sheet).length > 0;

const storyFields = (whole: Rec): Rec => Object.fromEntries(STORY_FIELDS.filter((key) => Object.hasOwn(whole, key)).map((key) => [key, whole[key]]));

function sheetStory(whole: Rec, sheet: Rec): Rec {
  const named = new Set(storyRows(sheet).flatMap(namedQuestions));
  const questions = recs(whole.questions).filter((question) => named.has(String(question.id)));
  return { ...storyFields(whole), questions, scenarios: scenariosFor(recs(whole.scenarios), questions) };
}

function oneSheet(whole: Rec, sheetId: string): Rec | null {
  const sheet = recs(whole.sheets).find((one) => one.id === sheetId);
  const topic = recs(whole.topics).find((one) => Array.isArray(one.sheets) && one.sheets.includes(sheetId));
  if (!sheet || !topic) return null;
  const level = whole.level as Rec;
  return {
    format: whole.format, id: SHEET_SNAPSHOT_ID, level: { id: level.id, name: level.name }, ...(hasStoryRow(sheet) ? storyFields(whole) : {}),
    topics: [{ id: topic.id, code: topic.code, title: topic.title, sheets: [sheetId] }], sheets: [sheet],
  };
}

export function sheetSnapshot(rows: LevelRows, sheetId: string): Rec | null {
  const whole = frozenSnapshot(rows, SHEET_SNAPSHOT_ID);
  return whole ? oneSheet(whole, sheetId) : null;
}

const inputsHash = (one: Rec, story: string | null): string =>
  hashOf({ format: one.format, level: one.level, topic: without(recs(one.topics)[0], "code"), sheet: without(recs(one.sheets)[0], "firstPage"), story });

export function snapshotSheetInputs(whole: Rec): (sheetId: string) => string | null {
  return (sheetId) => {
    const one = oneSheet(whole, sheetId);
    if (!one) return null;
    const story = STORY_FIELDS.some((key) => Object.hasOwn(one, key)) ? hashOf(sheetStory(whole, recs(one.sheets)[0])) : null;
    return inputsHash(one, story);
  };
}

export function legacySnapshotSheetInputs(whole: Rec): (sheetId: string) => string | null {
  let stories: string | undefined;
  return (sheetId) => {
    const one = oneSheet(whole, sheetId);
    if (!one) return null;
    const story = STORY_FIELDS.some((key) => Object.hasOwn(one, key)) ? (stories ??= hashOf(storyFields(whole))) : null;
    return inputsHash(one, story);
  };
}

function fromWorkingCopy<T>(rows: LevelRows, none: T, read: (whole: Rec) => (sheetId: string) => T): (sheetId: string) => T {
  let answer: ((sheetId: string) => T) | undefined;
  return (sheetId) => {
    if (answer === undefined) {
      const whole = frozenSnapshot(rows, SHEET_SNAPSHOT_ID);
      answer = whole ? read(whole) : () => none;
    }
    return answer(sheetId);
  };
}

export function sheetSnapshotsOf(rows: LevelRows): (sheetId: string) => Rec | null {
  return fromWorkingCopy(rows, null, (whole) => (sheetId) => oneSheet(whole, sheetId));
}

export function sheetInputsOf(rows: LevelRows): (sheetId: string) => string | null {
  return fromWorkingCopy(rows, null, snapshotSheetInputs);
}

export function acceptedInputsOf(rows: LevelRows): (sheetId: string) => readonly string[] {
  return fromWorkingCopy(rows, [] as readonly string[], (whole) => {
    const current = snapshotSheetInputs(whole);
    const legacy = legacySnapshotSheetInputs(whole);
    const bySheet = new Map<string, readonly string[]>();
    return (sheetId) => {
      const cached = bySheet.get(sheetId);
      if (cached) return cached;
      const hashes = [...new Set([current(sheetId), legacy(sheetId)].filter((hash): hash is string => hash !== null))];
      bySheet.set(sheetId, hashes);
      return hashes;
    };
  });
}
