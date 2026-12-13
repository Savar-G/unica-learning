// What each live sheet of the working copy draws on (UNI-404): the word problems (questions) that its story rows name,
// the scenarios of the kinds of those questions (a book picks the scenario of its theme, or the default one, of that
// kind), and every region pack (each story row must work for every region pack: themes/bind.ts). A word problem,
// scenario or region pack counts as approved when every live sheet that draws on it has a current approval
// (reviews.ts), and one that no live sheet draws on is left out of the freeze: it never blocks it and never reaches the
// snapshot, so no book is made from it. Story rows sit only on the front and the back of a sheet (a supplemental face
// must use arithmetic rows: bank/snapshot.ts), the same rows whose word problems the inputs hash of a sheet covers
// (sheet-inputs.ts). bank_freeze_level computes the same uses in SQL.
import { STORY_SHAPE_ID } from "@/lib/workbook-v2/shapes/story";
import type { LevelRows, ReviewKind } from "./types";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);
const notRetired = <T extends { status: string }>(rows: readonly T[]): T[] => rows.filter((row) => row.status !== "retired");

/** A word-problem item: what a sheet draws on. */
export type StoryKind = Exclude<ReviewKind, "sheet">;

export interface StoryUses {
  /** The live sheets with a story row, in the order of the rows. */
  storySheets: readonly string[];
  /** The live sheets that draw on a live item, in the order of the rows; none for an item that no live sheet draws on. */
  sheetsUsing(kind: StoryKind, key: string): readonly string[];
  /** Whether a live sheet draws on the item. */
  isUsed(kind: StoryKind, key: string): boolean;
}

const SIDES = ["front", "back"] as const;

/** The story rows of a sheet's content: the rows of its front and its back with the story shape. */
const storyRows = (content: unknown): Rec[] =>
  (isRec(content) ? SIDES.flatMap((side) => recs(isRec(content[side]) ? content[side].rows : undefined)) : []).filter((row) => row.shape === STORY_SHAPE_ID);

/** The question ids that a story row names. */
const namedQuestions = (row: Rec): string[] =>
  (isRec(row.limits) && Array.isArray(row.limits.questions) ? row.limits.questions.filter((id): id is string => typeof id === "string") : []);

/** The uses of the word problems, scenarios and region packs by the live sheets of the rows. */
export function storyUses(rows: LevelRows): StoryUses {
  const questions = new Map(notRetired(rows.questions).map((q) => [q.id, q.scenario_kind]));
  const scenarios = notRetired(rows.scenarios);
  const packs = notRetired(rows.regionPacks);
  const users = new Map<string, string[]>();
  const add = (kind: StoryKind, key: string, sheetId: string) => {
    const list = users.get(`${kind}/${key}`);
    if (!list) users.set(`${kind}/${key}`, [sheetId]);
    else if (list[list.length - 1] !== sheetId) list.push(sheetId);
  };
  const storySheets: string[] = [];
  for (const sheet of notRetired(rows.sheets)) {
    const story = storyRows(sheet.content);
    if (story.length === 0) continue;
    storySheets.push(sheet.sheet_id);
    const named = [...new Set(story.flatMap(namedQuestions))].filter((id) => questions.has(id));
    for (const id of named) add("question", id, sheet.sheet_id);
    const kinds = new Set(named.map((id) => questions.get(id)));
    for (const scenario of scenarios) if (kinds.has(scenario.kind)) add("scenario", scenario.id, sheet.sheet_id);
    for (const pack of packs) add("region_pack", pack.id, sheet.sheet_id);
  }
  const sheetsUsing = (kind: StoryKind, key: string) => users.get(`${kind}/${key}`) ?? [];
  return { storySheets, sheetsUsing, isUsed: (kind, key) => sheetsUsing(kind, key).length > 0 };
}

const LISTS: readonly [string, StoryKind][] = [["questions", "question"], ["scenarios", "scenario"], ["regionPacks", "region_pack"]];

/**
 * The draft (or snapshot) with only the word problems, scenarios and region packs that a live sheet draws on, in their
 * order. With none drawn on, it holds no word-problem list and no default region, as a level with no word problem does.
 */
export function withoutUnused(draft: Rec, uses: StoryUses): Rec {
  if (!Object.hasOwn(draft, "defaultRegion")) return draft;
  const kept = Object.fromEntries(LISTS.map(([list, kind]) => [list, recs(draft[list]).filter((one) => uses.isUsed(kind, String(one.id)))]));
  if (LISTS.every(([list]) => (kept[list] as Rec[]).length === 0)) {
    return Object.fromEntries(Object.entries(draft).filter(([key]) => key !== "defaultRegion" && !LISTS.some(([list]) => list === key)));
  }
  return { ...draft, ...kept };
}
