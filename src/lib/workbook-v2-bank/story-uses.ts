// What each live sheet of the working copy draws on (UNI-404): the word problems (questions) that its story rows name,
// the scenarios of the kinds of those questions (a book picks the scenario of its theme, or the default one, of that
// kind), and every region pack (each story row must work for every region pack: themes/bind.ts). A word problem,
// scenario or region pack counts as approved when every live sheet that draws on it has a current approval
// (reviews.ts), and one that no live sheet draws on is left out of the freeze: it never blocks it and never reaches the
// snapshot, so no book is made from it. Story rows sit only on the front and the back of a sheet (a supplemental face
// must use arithmetic rows: bank/snapshot.ts), the same rows whose word problems the inputs hash of a sheet covers
// (sheet-inputs.ts). A scenario that is kept keeps only the limits of the slots of the questions kept (scenariosFor).
// bank_freeze_level_v2 computes the same uses and limits in SQL.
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
export const storyRows = (content: unknown): Rec[] =>
  (isRec(content) ? SIDES.flatMap((side) => recs(isRec(content[side]) ? content[side].rows : undefined)) : []).filter((row) => row.shape === STORY_SHAPE_ID);

/** The question ids that a story row names. */
export const namedQuestions = (row: Rec): string[] =>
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
 * The scenarios of the kinds of these questions (draft or snapshot form), each with only the quantity limits of the slots
 * that the questions of its kind have. A book reads a scenario's limit only for a slot of the question it binds
 * (themes/ranges.ts rangesOf), so the limits left out never print, and the word-problem check refuses a limit that no
 * question of its kind has (themes/bank.ts crossCheck): without this, leaving out an unused question would refuse the
 * scenario that it shared with a used one.
 */
export function scenariosFor(scenarios: readonly Rec[], questions: readonly Rec[]): Rec[] {
  const slots = new Map<string, Set<string>>();
  for (const question of questions) {
    const kind = String(question.scenarioKind);
    const names = slots.get(kind) ?? new Set<string>();
    slots.set(kind, names);
    if (isRec(question.slots)) for (const name of Object.keys(question.slots)) names.add(name);
  }
  return scenarios.filter((scenario) => slots.has(String(scenario.kind))).map((scenario) => {
    const names = slots.get(String(scenario.kind))!;
    return isRec(scenario.quantityLimits)
      ? { ...scenario, quantityLimits: Object.fromEntries(Object.entries(scenario.quantityLimits).filter(([name]) => names.has(name))) }
      : scenario;
  });
}

/**
 * The draft (or snapshot) with only the word problems, scenarios and region packs that a live sheet draws on, in their
 * order, each scenario with only the limits of the slots of the questions kept (scenariosFor). With none drawn on, it
 * holds no word-problem list and no default region, as a level with no word problem does.
 */
export function withoutUnused(draft: Rec, uses: StoryUses): Rec {
  if (!Object.hasOwn(draft, "defaultRegion")) return draft;
  const kept = Object.fromEntries(LISTS.map(([list, kind]) => [list, recs(draft[list]).filter((one) => uses.isUsed(kind, String(one.id)))]));
  if (LISTS.every(([list]) => (kept[list] as Rec[]).length === 0)) {
    return Object.fromEntries(Object.entries(draft).filter(([key]) => key !== "defaultRegion" && !LISTS.some(([list]) => list === key)));
  }
  return { ...draft, ...kept, scenarios: scenariosFor(kept.scenarios as Rec[], kept.questions as Rec[]) };
}
