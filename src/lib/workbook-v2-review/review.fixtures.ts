// The synthetic topic of the sheet review (fixtures/synthetic-review-topic.json: an invented level "99" with three
// invented sheets, one of columns, one of bar models and one of word problems), imported into the memory bank, with
// the memory comment store, the memory render cache, the fake renderer and a stepping clock: every seam of the page.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EXAMPLE_WORKING_STORIES } from "@/lib/workbook-v2/contract";
import { fakeRenderer, type FakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { memoryBankStore, type MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import type { BankStore, QuestionRow } from "@/lib/workbook-v2-bank/types";
import { memoryCommentStore } from "./comments";
import type { SheetReviewDeps } from "./load";
import { memoryRenderCache } from "./render-cache";

export const SYNTH_LEVEL = "synth-sheet-review";
export const SYNTH_SHEETS = { columns: "synth-review-columns", bars: "synth-review-bars", stories: "synth-review-stories" } as const;

export function syntheticTopic(): Record<string, unknown> {
  const draft = JSON.parse(readFileSync(join(process.cwd(), "src/lib/workbook-v2-review/fixtures/synthetic-review-topic.json"), "utf8"));
  const story = draft.sheets.find((sheet: { id: string }) => sheet.id === SYNTH_SHEETS.stories);
  // Shared workbook rules (2026-12-13): the first story page has room to work a distinct story above practice.
  Object.assign(story.front, { template: EXAMPLE_WORKING_STORIES,
    authoredExample: { equation: "28 × 1/2 = 14", explanation: "Multiply the whole amount by the fraction." } });
  return draft;
}

export type ReviewWorld = SheetReviewDeps & {
  bank: MemoryBankStore;
  comments: ReturnType<typeof memoryCommentStore>;
  cache: ReturnType<typeof memoryRenderCache>;
  drawn: FakeRenderer;
  opened: number;
};

/** A fresh world with the synthetic topic imported. The clock moves 1 ms each time it is read. */
export async function reviewWorld(): Promise<ReviewWorld> {
  const bank = memoryBankStore();
  const imported = await importDraft(syntheticTopic(), bank);
  if (!imported.ok) throw new Error(`synthetic topic: ${imported.problems.join("; ")}`);
  let ms = 0;
  const sheetOf = (sheetId: string) => {
    const row = [...bank.tables.sheets.values()].find((s) => s.sheet_id === sheetId);
    return row ? { level_id: row.level_id, revision: row.revision, status: row.status } : null;
  };
  const drawn = fakeRenderer();
  const world: ReviewWorld = {
    bank, drawn, opened: 0,
    comments: memoryCommentStore(sheetOf, () => new Date(Date.UTC(2026, 11, 5, 12, 0, ms)).toISOString()),
    cache: memoryRenderCache(),
    renderer: async () => { world.opened += 1; return drawn; },
    now: () => ms++,
  };
  return world;
}

/**
 * Changes every word problem of the synthetic level as a new revision of each question only: the sheets that draw them
 * keep their revision, as after an edit of the draft and an import.
 */
export async function editQuestions(store: BankStore, change: (question: QuestionRow) => void): Promise<void> {
  const rows = await store.readLevel(SYNTH_LEVEL);
  if (!rows.level) throw new Error(`no level ${SYNTH_LEVEL}`);
  const questions = rows.questions.map((question) => {
    const edited = structuredClone(question);
    change(edited);
    return { ...edited, revision: question.revision + 1, status: "draft" as const };
  });
  const written = await store.writeLevel({ expected: rows.version, level: rows.level, topics: [], sheets: [], scenarios: [], regionPacks: [], questions });
  if (!written.ok) throw new Error(written.problem);
}

/** Adds "Today" before the first phrasing of a question, as the reviewer of round 1 did. */
export const addToday = (question: QuestionRow): void => {
  (question.phrasings[0] as { tokens: { word: string }[] }).tokens.unshift({ word: "Today" });
};
