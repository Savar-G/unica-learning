import { STORY_SHAPE_ID } from "@/lib/workbook-v2/shapes/story";
import type { LevelRows, ReviewKind } from "./types";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);
const notRetired = <T extends { status: string }>(rows: readonly T[]): T[] => rows.filter((row) => row.status !== "retired");

export type StoryKind = Exclude<ReviewKind, "sheet">;

export interface StoryUses {
  storySheets: readonly string[];
  sheetsUsing(kind: StoryKind, key: string): readonly string[];
  isUsed(kind: StoryKind, key: string): boolean;
}

const SIDES = ["front", "back"] as const;

export const storyRows = (content: unknown): Rec[] =>
  (isRec(content) ? SIDES.flatMap((side) => recs(isRec(content[side]) ? content[side].rows : undefined)) : []).filter((row) => row.shape === STORY_SHAPE_ID);

export const namedQuestions = (row: Rec): string[] =>
  (isRec(row.limits) && Array.isArray(row.limits.questions) ? row.limits.questions.filter((id): id is string => typeof id === "string") : []);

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

export function withoutUnused(draft: Rec, uses: StoryUses): Rec {
  if (!Object.hasOwn(draft, "defaultRegion")) return draft;
  const kept = Object.fromEntries(LISTS.map(([list, kind]) => [list, recs(draft[list]).filter((one) => uses.isUsed(kind, String(one.id)))]));
  if (LISTS.every(([list]) => (kept[list] as Rec[]).length === 0)) {
    return Object.fromEntries(Object.entries(draft).filter(([key]) => key !== "defaultRegion" && !LISTS.some(([list]) => list === key)));
  }
  return { ...draft, ...kept, scenarios: scenariosFor(kept.scenarios as Rec[], kept.questions as Rec[]) };
}
