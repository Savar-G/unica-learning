import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rushDuringReportRollout } from "@/lib/assessment-v2-attempt/rush-rollout";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import { readReportRetake } from "@/lib/assessment-v2-report/rush-server";
import type { Database } from "@/lib/database";
import { storedResult } from "@/lib/lower-placement";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { levelOrder } from "@/lib/workbook-v2/assemble/position";
import { topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import type { ChildLevel, CheckedStart, StartCheck } from "./make-book";
import { allRows, childBooks, childrenWithReservedBook, orderPrepareAttempts, prepareAttempt, PREPARE_ATTEMPT_LIMIT } from "./prepare-reads";
import { startStop, type GuardTest, type UsedStart } from "./start-guard";
import { placementStart, prepareTest, startSheetOf, type ChildAttempt, type LiveSnapshot, type WorkbookStartStore } from "./workbook-start";

type Db = SupabaseClient<Database>;
interface Finished { id: string; result: unknown; start_outcome: string | null; committed_start: boolean | null; retake_of: string | null }

async function waitsForRetake(db: Db, parentId: string, test: Finished): Promise<boolean> {
  if (test.retake_of !== null) return false;
  const stored = await supabaseAssessmentV2Store(db).readAttempt(test.id);
  if (!stored) throw new Error("start guard: test read");
  if (!await rushDuringReportRollout(db)(stored)) return false;
  const retake = await readReportRetake(db, parentId, test.id);
  if (!retake) throw new Error("start guard: retake read");
  return retake.available;
}

async function guardTest(db: Db, test: Finished): Promise<GuardTest & { levelId?: string }> {
  const { start } = storedResult(test.result);
  if (!start) return { id: test.id, start: null };
  const { data, error } = await db.from("bank_levels").select("status").eq("id", start.levelId).maybeSingle();
  if (error) throw new Error("start guard: level read");
  return { id: test.id, levelId: start.levelId, start: { code: start.topicId, levelName: topicCodeParts(start.topicId)!.levelName, open: data?.status === "live" } };
}

function finishedTests(db: Db, childId: string, parentId: string) {
  return db.from("assessment_v2_attempts").select("id, result, start_outcome, committed_start, retake_of")
    .eq("child_id", childId).eq("parent_id", parentId).eq("status", "completed");
}

export async function newestEligibleTestId(db: Db, childId: string, parentId: string): Promise<string | null> {
  for (let from = 0; ; from += PREPARE_ATTEMPT_LIMIT) {
    const { data, error } = await finishedTests(db, childId, parentId)
      .order("completed_at", { ascending: false }).order("id", { ascending: false }).range(from, from + PREPARE_ATTEMPT_LIMIT - 1);
    if (error || !data) throw new Error("start guard: tests read");
    for (const test of data) if (!await waitsForRetake(db, parentId, test)) return test.id;
    if (data.length < PREPARE_ATTEMPT_LIMIT) return null;
  }
}

function checkedStart(read: LiveSnapshot, levelId: string, sheet: (bank: CheckedStart["bank"]) => string | null): CheckedStart {
  if (!read.ok) throw new Error(read.problem);
  const checked = validateSnapshot(read.snapshot);
  if (!checked.ok || checked.snapshot.level.id !== levelId) throw new Error("start guard: snapshot");
  const sheetId = sheet(checked.snapshot);
  if (!sheetId || !checked.snapshot.sheets.has(sheetId)) throw new Error("start guard: sheet");
  return { levelId, sheetId, snapshot: read.snapshot, bank: checked.snapshot };
}

export async function readStartStop(db: Db, store: WorkbookStartStore, levels: readonly ChildLevel[], childId: string,
  parentId: string): Promise<StartCheck | null> {
  if ((await childrenWithReservedBook(db, [childId])).size > 0) return null;
  const booksRead = levels.length === 0 ? await childBooks(db, childId, parentId) : null;
  if (booksRead?.v1 && !booksRead.v2) return null;
  const tests = await allRows((from, to) => orderPrepareAttempts(finishedTests(db, childId, parentId)).range(from, to));
  const waiting = new Map<string, Promise<boolean>>();
  const waits = (test: Finished) => {
    let read = waiting.get(test.id);
    if (!read) {
      read = waitsForRetake(db, parentId, test);
      waiting.set(test.id, read);
    }
    return read;
  };
  let at = tests.length - 1;
  while (at >= 0 && await waits(tests[at])) at--;
  const newest = tests[at];
  const gate = { newestTestId: newest?.id ?? null };
  const result = newest ? await guardTest(db, newest) : null;
  const stop = startStop(result, null);
  if (stop) return stop;

  if (levels.length > 0) {
    const open = levels.filter((level) => level.levelTestState !== "passed");
    if (open.length > 1) throw new Error("start guard: open levels");
    if (!result?.start || open.length === 0) return gate;
    const [saved] = open;
    const read = await store.liveSnapshot(saved.levelId);
    const start = checkedStart(read, saved.levelId, (bank) => saved.startSheetId ?? levelOrder(bank)[0]?.id ?? null);
    const used: UsedStart = { from: tests.some((test) => test.committed_start === true) ? "test" : "staff",
      code: start.bank.sheets.get(start.sheetId)!.topic.code };
    const refused = startStop(result, used);
    if (refused) return refused;
    if (result.levelId !== saved.levelId) throw new Error("start guard: saved level");
    return { ...gate, start };
  }

  const books = () => Promise.resolve(booksRead!);
  const eligible: ChildAttempt[] = [];
  for (const test of tests.slice(0, Math.min(at + 1, PREPARE_ATTEMPT_LIMIT))) {
    if (!await waits(test)) eligible.push(...prepareAttempt(test));
  }
  const found = await prepareTest(eligible, books);
  if (!("test" in found)) return { ...gate, place: () => placementStart(store, eligible, books) };
  const proposed = found.test.result.start;
  if (!proposed || !result) throw new Error("start guard: placement");
  const refused = startStop(result, { from: "test", code: proposed.topicId });
  if (refused) return refused;
  if (result.levelId !== proposed.levelId) throw new Error("start guard: placement level");
  const read = await store.liveSnapshot(proposed.levelId);
  const start = checkedStart(read, proposed.levelId, (bank) => startSheetOf(bank, proposed));
  const pinned = { ...store, liveSnapshot: async (levelId: string) => {
    if (levelId !== start.levelId) throw new Error("start guard: placement level");
    return read;
  } };
  return { ...gate, start, place: () => placementStart(pinned, eligible, books) };
}
