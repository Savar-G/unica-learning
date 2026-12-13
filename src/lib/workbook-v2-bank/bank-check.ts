// The bank check of the admin tool (architecture spec 11.2, product spec 12.2, UNI-270): the checks of a freeze on one
// sheet, a topic or the whole level of the working copy, before anyone freezes it. It runs the same library code as the
// command line (`npm run workbook:v2:check` runs checkBank) and the freeze (freezeBank and freezeLevel): freezeContent for
// every check that draws nothing, checkBank for the seeds and the drawings, and capacityOf for the capacity report.
//
// A whole level draws hundreds of sheets, too long for one Vercel function, so it runs in steps: the level step (every
// check that draws nothing, on all sheets at once) and then runs of at most MOST_SHEETS_A_STEP sheets of one topic, each
// in its own request. The ladder and the placement test are read only by the freeze itself (freezeLevel), which needs the
// other frozen levels.
import { checkBank, type BankOptions } from "@/lib/workbook-v2/build/check-bank";
import { capacityOf, freezeContent, FULL_LEVEL, type ContentCheck, type SheetCapacity } from "@/lib/workbook-v2/build/freeze-bank";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import type { Renderer } from "@/lib/workbook-v2/renderer";
import { draftFromRows } from "./draft";
import { itemApprovals, storyRegionProblem } from "./reviews";
import { withDisplayCodes } from "./snapshot-items";
import { storyUses, withoutUnused } from "./story-uses";
import type { LevelRows, ReviewRow } from "./types";

type Rec = Record<string, unknown>;
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter((v): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v)) : []);
const ids = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

/** The most sheets that one request checks with drawings: one topic of a full level. */
export const MOST_SHEETS_A_STEP = FULL_LEVEL.sheets;

/** A topic of the level and its sheets, in order. */
export interface CheckTopic { id: string; code: string; title: string; sheets: string[] }

/** One request of a check: the level step, or a run of sheets of one topic. */
export type CheckStep = { kind: "level" } | { kind: "sheets"; topic: string; sheets: string[] };

export interface CheckReport {
  /** Each problem in plain words, with its sheet, side and row. */
  problems: string[];
  /** The capacity of each sheet whose content is valid, with its warnings. */
  capacity: SheetCapacity[];
  /** The sheets drawn with every seed; 0 for the level step and for content that stopped before the drawings. */
  drawnSheets: number;
}

/**
 * The token of the working copy that a check and the freeze read: the SHA-256 of the level's version and every row read
 * (the level row and each row of its tables, retired rows too, in any order). A change of any row changes it, also a
 * direct edit that leaves the level's version (`updated_at`) as it was. Every check step and the freeze compute it the
 * same way and refuse when it is not the token that the page read. Null when there is no such level.
 */
export function copyToken(rows: LevelRows): string | null {
  if (!rows.level || rows.version === null) return null;
  const table = (list: readonly object[]) => list.map(canonicalJson).sort();
  return sha256(canonicalJson({
    version: rows.version, level: rows.level, topics: table(rows.topics), sheets: table(rows.sheets), questions: table(rows.questions),
    scenarios: table(rows.scenarios), regionPacks: table(rows.regionPacks),
  }));
}

/**
 * The working copy of a level as the freeze reads it: its live rows as a draft, with the display codes of the positions,
 * and only the word problems, scenarios and region packs that a live sheet draws on (UNI-404).
 */
export function levelDraft(rows: LevelRows): Rec | null {
  const draft = draftFromRows(rows);
  return draft && rows.level ? withDisplayCodes(withoutUnused(draft, storyUses(rows)), rows.level.display_name) : null;
}

export function topicsOf(draft: Rec): CheckTopic[] {
  return recs(draft.topics).map((topic) => ({ id: String(topic.id), code: String(topic.code), title: String(topic.title), sheets: ids(topic.sheets) }));
}

/** A topic's sheets in runs of at most MOST_SHEETS_A_STEP, in order. */
export function topicSteps(topic: CheckTopic): CheckStep[] {
  const steps: CheckStep[] = [];
  for (let at = 0; at < topic.sheets.length; at += MOST_SHEETS_A_STEP) steps.push({ kind: "sheets", topic: topic.id, sheets: topic.sheets.slice(at, at + MOST_SHEETS_A_STEP) });
  return steps;
}

/** Every step of a whole-level check: the level step first, then each topic in runs. Together they cover every sheet once. */
export const levelSteps = (draft: Rec): CheckStep[] => [{ kind: "level" }, ...topicsOf(draft).flatMap(topicSteps)];

/** The step that checks `sheetIds`, if they are 1 to MOST_SHEETS_A_STEP sheets of one topic in a row, in order; else why not. */
export function sheetStep(draft: Rec, sheetIds: readonly string[]): { ok: true; step: Extract<CheckStep, { kind: "sheets" }> } | { ok: false; problem: string } {
  if (sheetIds.length === 0 || sheetIds.length > MOST_SHEETS_A_STEP) return { ok: false, problem: `A check step takes 1 to ${MOST_SHEETS_A_STEP} sheets.` };
  const topic = topicsOf(draft).find((t) => t.sheets.includes(sheetIds[0]));
  if (!topic) return { ok: false, problem: `The level has no sheet "${sheetIds[0]}".` };
  const start = topic.sheets.indexOf(sheetIds[0]);
  const together = sheetIds.every((id, i) => topic.sheets[start + i] === id);
  return together ? { ok: true, step: { kind: "sheets", topic: topic.id, sheets: [...sheetIds] } } : { ok: false, problem: "A check step takes sheets of one topic, one after another, in order." };
}

/** The draft with only some sheets: the level header and word-problem lists, and each topic that holds one of them. */
export function draftPart(draft: Rec, sheetIds: ReadonlySet<string>): Rec {
  const topics = recs(draft.topics).flatMap((topic) => {
    const sheets = ids(topic.sheets).filter((id) => sheetIds.has(id));
    return sheets.length > 0 ? [{ ...topic, sheets }] : [];
  });
  return { ...draft, topics, sheets: recs(draft.sheets).filter((sheet) => sheetIds.has(String(sheet.id))) };
}

const capacityIn = (checked: ContentCheck): SheetCapacity[] => (checked.bank ? capacityOf(checked.bank.snapshot.sheets, checked.bank.snapshot.stories) : []);

/**
 * checkSheet: every check of a freeze on a sheet, or a run of sheets of one topic (sheetStep): the content (rows that get
 * easier down a side, references, answer kinds, page order), then the seeds and the drawings of checkBank.
 */
export async function checkSheet(draft: Rec, step: Extract<CheckStep, { kind: "sheets" }>, renderer: Renderer, options: BankOptions = {}): Promise<CheckReport> {
  const checked = freezeContent(draftPart(draft, new Set(step.sheets)), options);
  const capacity = capacityIn(checked);
  if (checked.problems.length > 0 || !checked.content) return { problems: checked.problems, capacity, drawnSheets: 0 };
  const report = await checkBank(checked.content, renderer, options);
  return { problems: report.problems, capacity, drawnSheets: report.checked.sheets };
}

/** checkLevel: the level step, every check of a full level that draws nothing, on all its sheets at once, with their capacity. */
export function checkLevel(draft: Rec, options: Omit<BankOptions, "seeds" | "figureSamples"> = {}): CheckReport {
  const checked = freezeContent(draft, { ...options, requireFullLevel: true });
  return { problems: checked.problems, capacity: capacityIn(checked), drawnSheets: 0 };
}

export interface FreezeReadiness {
  /** The sheets, and the questions, scenarios and region packs that a live sheet draws on: what a freeze copies. */
  items: number;
  /** Those approved at their current revision (a question, scenario or region pack through the sheets that draw on it). */
  approved: number;
  /** What stops a freeze before it starts, in plain words, the same sentences that freezeLevel gives. */
  problems: string[];
  /** Every item is approved: the freeze may start (it checks everything again). */
  ready: boolean;
}

/** Whether every item is approved at its current revision, read from bank_reviews as freezeLevel and bank_freeze_level read it. */
export function freezeReadiness(rows: LevelRows, reviews: readonly ReviewRow[]): FreezeReadiness {
  const items = itemApprovals(rows, reviews);
  const region = storyRegionProblem(rows);
  const problems = [...(region ? [region] : []), ...items.flatMap(({ problem }) => (problem ? [problem] : []))];
  const approved = items.filter(({ problem }) => problem === null).length;
  return { items: items.length, approved, problems, ready: rows.level !== null && items.length > 0 && problems.length === 0 };
}
