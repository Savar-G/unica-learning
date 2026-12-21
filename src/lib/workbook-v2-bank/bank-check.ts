import { issuedPageLayout } from "@/lib/workbook-v2-publish/page-layout";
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

export const MOST_SHEETS_A_STEP = FULL_LEVEL.sheets;

export interface CheckTopic { id: string; code: string; title: string; sheets: string[] }

export type CheckStep = { kind: "level" } | { kind: "sheets"; topic: string; sheets: string[] };

export interface CheckReport {
  problems: string[];
  capacity: SheetCapacity[];
  drawnSheets: number;
}

export function copyToken(rows: LevelRows): string | null {
  if (!rows.level || rows.version === null) return null;
  const table = (list: readonly object[]) => list.map(canonicalJson).sort();
  return sha256(canonicalJson({
    version: rows.version, level: rows.level, topics: table(rows.topics), sheets: table(rows.sheets), questions: table(rows.questions),
    scenarios: table(rows.scenarios), regionPacks: table(rows.regionPacks),
  }));
}

export function levelDraft(rows: LevelRows): Rec | null {
  const draft = draftFromRows(rows);
  return draft && rows.level ? withDisplayCodes(withoutUnused(draft, storyUses(rows)), rows.level.display_name) : null;
}

export function topicsOf(draft: Rec): CheckTopic[] {
  return recs(draft.topics).map((topic) => ({ id: String(topic.id), code: String(topic.code), title: String(topic.title), sheets: ids(topic.sheets) }));
}

export function topicSteps(topic: CheckTopic): CheckStep[] {
  const steps: CheckStep[] = [];
  for (let at = 0; at < topic.sheets.length; at += MOST_SHEETS_A_STEP) steps.push({ kind: "sheets", topic: topic.id, sheets: topic.sheets.slice(at, at + MOST_SHEETS_A_STEP) });
  return steps;
}

export const levelSteps = (draft: Rec): CheckStep[] => [{ kind: "level" }, ...topicsOf(draft).flatMap(topicSteps)];

export function sheetStep(draft: Rec, sheetIds: readonly string[]): { ok: true; step: Extract<CheckStep, { kind: "sheets" }> } | { ok: false; problem: string } {
  if (sheetIds.length === 0 || sheetIds.length > MOST_SHEETS_A_STEP) return { ok: false, problem: `A check step takes 1 to ${MOST_SHEETS_A_STEP} sheets.` };
  const topic = topicsOf(draft).find((t) => t.sheets.includes(sheetIds[0]));
  if (!topic) return { ok: false, problem: `The level has no sheet "${sheetIds[0]}".` };
  const start = topic.sheets.indexOf(sheetIds[0]);
  const together = sheetIds.every((id, i) => topic.sheets[start + i] === id);
  return together ? { ok: true, step: { kind: "sheets", topic: topic.id, sheets: [...sheetIds] } } : { ok: false, problem: "A check step takes sheets of one topic, one after another, in order." };
}

export function draftPart(draft: Rec, sheetIds: ReadonlySet<string>): Rec {
  const topics = recs(draft.topics).flatMap((topic) => {
    const sheets = ids(topic.sheets).filter((id) => sheetIds.has(id));
    return sheets.length > 0 ? [{ ...topic, sheets }] : [];
  });
  return { ...draft, topics, sheets: recs(draft.sheets).filter((sheet) => sheetIds.has(String(sheet.id))) };
}

const capacityIn = (checked: ContentCheck): SheetCapacity[] => (checked.bank ? capacityOf(checked.bank.snapshot.sheets, checked.bank.snapshot.stories) : []);

export async function checkSheet(draft: Rec, step: Extract<CheckStep, { kind: "sheets" }>, renderer: Renderer, options: BankOptions = {}): Promise<CheckReport> {
  const checked = freezeContent(draftPart(draft, new Set(step.sheets)), options);
  const capacity = capacityIn(checked);
  if (checked.problems.length > 0 || !checked.content || !checked.bank) return { problems: checked.problems, capacity, drawnSheets: 0 };
  const report = await checkBank(checked.content, renderer, { ...options, pageLayout: issuedPageLayout(checked.bank.snapshot.level.name) });
  return { problems: report.problems, capacity, drawnSheets: report.checked.sheets };
}

export function checkLevel(draft: Rec, options: Omit<BankOptions, "seeds" | "figureSamples"> = {}): CheckReport {
  const checked = freezeContent(draft, { ...options, requireFullLevel: true });
  return { problems: checked.problems, capacity: capacityIn(checked), drawnSheets: 0 };
}

export interface FreezeReadiness {
  items: number;
  approved: number;
  problems: string[];
  ready: boolean;
}

export function freezeReadiness(rows: LevelRows, reviews: readonly ReviewRow[]): FreezeReadiness {
  const items = itemApprovals(rows, reviews);
  const region = storyRegionProblem(rows);
  const problems = [...(region ? [region] : []), ...items.flatMap(({ problem }) => (problem ? [problem] : []))];
  const approved = items.filter(({ problem }) => problem === null).length;
  return { items: items.length, approved, problems, ready: rows.level !== null && items.length > 0 && problems.length === 0 };
}
