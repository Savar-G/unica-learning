// The inputs of the pages of one working-copy sheet (UNI-268): the one-sheet snapshot that the sheet review draws, and
// the hash of what its pages show. A sheet with a word problem row draws from the level's questions, scenarios and
// region packs, which have revisions of their own: an edit of one of them changes the pages and keeps the sheet's
// revision. So a decision on the review page keeps this hash (bank_sheet_decisions), reviewItem refuses a hash that is
// not the current one, and the freeze refuses an approval whose hash is not the current one (reviews.ts). The page
// number and the topic code come from the sheet's place in the level, not from its content, so they stay out of the
// hash: a sheet added before this one does not undo its approval.
//
// The word problems in the hash (UNI-404): the hash covers only what the sheet's story rows draw on, the questions they
// name, the scenarios of those questions' kinds (with the limits of those questions' slots: story-uses.ts scenariosFor),
// every region pack and the default region. So an edit of a word problem, scenario or region pack makes every sheet that
// draws on it stale and no other sheet, and the hash of a frozen sheet (whose snapshot holds only the items in use) is
// the hash of the same sheet in the working copy. The hashes recorded before UNI-404 covered every word problem of the
// level (legacySnapshotSheetInputs); such a hash still counts while it is the hash of the current rows
// (acceptedInputsOf), since then nothing the pages draw on has changed. New decisions record the current hash.
import { STORY_FIELDS } from "@/lib/workbook-v2/themes/bank";
import { frozenSnapshot, hashOf } from "./snapshot-items";
import { namedQuestions, scenariosFor, storyRows } from "./story-uses";
import type { LevelRows } from "./types";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);
const without = (rec: Rec, key: string): Rec => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));

/** The snapshot id of every one-sheet snapshot. The hash covers the content, so one id serves every sheet. */
export const SHEET_SNAPSHOT_ID = "sheet-review";
/** The form of an inputs hash: SHA-256 in lower-case hex. */
export const INPUTS_HASH = /^[0-9a-f]{64}$/;

const hasStoryRow = (sheet: Rec): boolean => storyRows(sheet).length > 0;

const storyFields = (whole: Rec): Rec => Object.fromEntries(STORY_FIELDS.filter((key) => Object.hasOwn(whole, key)).map((key) => [key, whole[key]]));

/**
 * The word problems that the pages of `sheet` draw on, from a level snapshot that has them: the default region, every
 * region pack, the questions that its story rows name and the scenarios of their kinds (story-uses.ts scenariosFor).
 */
function sheetStory(whole: Rec, sheet: Rec): Rec {
  const named = new Set(storyRows(sheet).flatMap(namedQuestions));
  const questions = recs(whole.questions).filter((question) => named.has(String(question.id)));
  return { ...storyFields(whole), questions, scenarios: scenariosFor(recs(whole.scenarios), questions) };
}

/** The one-sheet snapshot of `sheetId` in a level snapshot (see sheetSnapshot), or null when it has no such sheet. */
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

/**
 * The snapshot of one live sheet: its level's name and id, its topic with its display code and only this sheet, the
 * sheet at its display page, and the word problems only when the sheet has a word problem row. Null when the level has
 * no such live sheet. Other sheets, test rows and links stay out, so a problem elsewhere in the level never hides it.
 */
export function sheetSnapshot(rows: LevelRows, sheetId: string): Rec | null {
  const whole = frozenSnapshot(rows, SHEET_SNAPSHOT_ID);
  return whole ? oneSheet(whole, sheetId) : null;
}

/** The hash of the inputs of one sheet, with the hash of the word problems that it covers (none for a sheet with no story row). */
const inputsHash = (one: Rec, story: string | null): string =>
  hashOf({ format: one.format, level: one.level, topic: without(recs(one.topics)[0], "code"), sheet: without(recs(one.sheets)[0], "firstPage"), story });

/** The same preview identity, computed from a level snapshot whose contents have already been checked. */
export function snapshotSheetInputs(whole: Rec): (sheetId: string) => string | null {
  return (sheetId) => {
    const one = oneSheet(whole, sheetId);
    if (!one) return null;
    const story = STORY_FIELDS.some((key) => Object.hasOwn(one, key)) ? hashOf(sheetStory(whole, recs(one.sheets)[0])) : null;
    return inputsHash(one, story);
  };
}

/**
 * The hash that a decision recorded before UNI-404: the same, with every word problem of the level in it. It is never
 * recorded again, and it counts only while it is the hash of the current rows (acceptedInputsOf).
 */
export function legacySnapshotSheetInputs(whole: Rec): (sheetId: string) => string | null {
  let stories: string | undefined;
  return (sheetId) => {
    const one = oneSheet(whole, sheetId);
    if (!one) return null;
    const story = STORY_FIELDS.some((key) => Object.hasOwn(one, key)) ? (stories ??= hashOf(storyFields(whole))) : null;
    return inputsHash(one, story);
  };
}

/** The level snapshot of the working copy, read once, and an answer for each sheet from it. */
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

/** The inputs hash of each live sheet, the one that a decision records, or null when the level or sheet gives no snapshot. */
export function sheetInputsOf(rows: LevelRows): (sheetId: string) => string | null {
  return fromWorkingCopy(rows, null, snapshotSheetInputs);
}

/**
 * The hashes that show that an approval was made on the current pages of each live sheet: its inputs hash, and the hash
 * that a decision recorded before UNI-404 while it is still the hash of these rows (legacySnapshotSheetInputs). None
 * when the level or sheet gives no snapshot. A sheet with no story row has one hash, the same in both.
 */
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
