// The inputs of the pages of one working-copy sheet (UNI-268): the one-sheet snapshot that the sheet review draws, and
// the hash of what its pages show. A sheet with a word problem row draws from the level's questions, scenarios and
// region packs, which have revisions of their own: an edit of one of them changes the pages and keeps the sheet's
// revision. So a decision on the review page keeps this hash (bank_sheet_decisions), reviewItem refuses a hash that is
// not the current one, and the freeze refuses an approval whose hash is not the current one (reviews.ts). The page
// number and the topic code come from the sheet's place in the level, not from its content, so they stay out of the
// hash: a sheet added before this one does not undo its approval.
import { STORY_SHAPE_ID } from "@/lib/workbook-v2/shapes/story";
import { STORY_FIELDS } from "@/lib/workbook-v2/themes/bank";
import { frozenSnapshot, hashOf } from "./snapshot-items";
import type { LevelRows } from "./types";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);
const without = (rec: Rec, key: string): Rec => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));

/** The snapshot id of every one-sheet snapshot. The hash covers the content, so one id serves every sheet. */
export const SHEET_SNAPSHOT_ID = "sheet-review";
/** The form of an inputs hash: SHA-256 in lower-case hex. */
export const INPUTS_HASH = /^[0-9a-f]{64}$/;

const hasStoryRow = (sheet: Rec): boolean =>
  (["front", "back"] as const).some((side) => isRec(sheet[side]) && recs((sheet[side] as Rec).rows).some((row) => row.shape === STORY_SHAPE_ID));

const storyFields = (whole: Rec): Rec => Object.fromEntries(STORY_FIELDS.filter((key) => Object.hasOwn(whole, key)).map((key) => [key, whole[key]]));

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

/** sheetSnapshot for many sheets of the same rows: the level snapshot is made once (the admin bank's topic page). */
export function sheetSnapshotsOf(rows: LevelRows): (sheetId: string) => Rec | null {
  let whole: Rec | null | undefined;
  return (sheetId) => {
    if (whole === undefined) whole = frozenSnapshot(rows, SHEET_SNAPSHOT_ID);
    return whole ? oneSheet(whole, sheetId) : null;
  };
}

/**
 * The inputs hash of each live sheet of these rows, or null for a sheet that is not live or a level that gives no
 * snapshot. The level snapshot and the hash of its word problems are made once, so a freeze can hash every sheet.
 */
export function sheetInputsOf(rows: LevelRows): (sheetId: string) => string | null {
  let whole: Rec | null | undefined;
  let stories: string | undefined;
  return (sheetId) => {
    if (whole === undefined) whole = frozenSnapshot(rows, SHEET_SNAPSHOT_ID);
    const one = whole ? oneSheet(whole, sheetId) : null;
    if (!whole || !one) return null;
    const story = STORY_FIELDS.some((key) => Object.hasOwn(one, key)) ? (stories ??= hashOf(storyFields(whole))) : null;
    return hashOf({ format: one.format, level: one.level, topic: without(recs(one.topics)[0], "code"), sheet: without(recs(one.sheets)[0], "firstPage"), story });
  };
}
