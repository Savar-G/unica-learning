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
import { allRows, childBooks, childrenWithReservedBook, prepareAttempt } from "./prepare-reads";
import { startStop, type GuardTest, type StartStop, type UsedStart } from "./start-guard";
import { prepareTest, type LiveSnapshot } from "./workbook-start";

type Db = SupabaseClient<Database>;
interface Finished { id: string; result: unknown; start_outcome: string | null; committed_start: boolean | null; completed_at: string | null; retake_of: string | null }

async function waitsForRetake(db: Db, parentId: string, test: Finished): Promise<boolean> {
  if (test.retake_of !== null) return false;
  const stored = await supabaseAssessmentV2Store(db).readAttempt(test.id);
  if (!stored) throw new Error("start guard: test read");
  if (!await rushDuringReportRollout(db)(stored)) return false;
  const retake = await readReportRetake(db, parentId, test.id);
  if (!retake) throw new Error("start guard: retake read");
  return retake.available;
}

async function guardTest(db: Db, test: Finished): Promise<GuardTest> {
  const { start } = storedResult(test.result);
  if (!start) return { id: test.id, start: null };
  const { data, error } = await db.from("bank_levels").select("status").eq("id", start.levelId).maybeSingle();
  if (error) throw new Error("start guard: level read");
  return { id: test.id, start: { code: start.topicId, levelName: topicCodeParts(start.topicId)!.levelName, open: data?.status === "live" } };
}

function topicOfSheet(live: LiveSnapshot, sheetId: string | null): string | null {
  const bank = live.ok ? validateSnapshot(live.snapshot) : null;
  if (!bank?.ok) return null;
  const sheets = levelOrder(bank.snapshot);
  return (sheetId === null ? sheets[0] : sheets.find((sheet) => sheet.id === sheetId))?.topic.code ?? null;
}

export async function readStartStop(db: Db, liveSnapshot: (levelId: string) => Promise<LiveSnapshot>, childId: string, parentId: string): Promise<StartStop | null> {
  if ((await childrenWithReservedBook(db, [childId])).size > 0) return null;
  const [tests, starts] = await Promise.all([
    allRows<Finished>((from, to) => db.from("assessment_v2_attempts").select("id, result, start_outcome, committed_start, completed_at, retake_of")
      .eq("child_id", childId).eq("parent_id", parentId).eq("status", "completed").order("completed_at").order("id").range(from, to)),
    db.from("child_bank_state").select("level_id, start_sheet_id, level_test_state, created_at").eq("child_id", childId).eq("parent_id", parentId),
  ]);
  if (starts.error || !starts.data) throw new Error("start guard: start read");
  const books = () => childBooks(db, childId, parentId);
  if (starts.data.length === 0) {
    const now = await books();
    if (now.v1 && !now.v2) return null;
  }

  let at = tests.length - 1;
  while (at >= 0 && await waitsForRetake(db, parentId, tests[at])) at--;
  if (at < 0) return null;
  const newest = tests[at];
  const [saved] = starts.data.filter((start) => start.level_test_state !== "passed");

  let used: UsedStart | null = null;
  const fromTest = (test: Finished | undefined): UsedStart | null => {
    if (!test || tests.indexOf(test) > at) return null;
    const { start } = storedResult(test.result);
    return start && { from: "test", code: start.topicId };
  };
  const set = tests.find((test) => test.committed_start === true);
  if (set) used = fromTest(set);
  else if (saved) {
    if (newest.completed_at === null) throw new Error("start guard: test time");
    if (Date.parse(saved.created_at) > Date.parse(newest.completed_at)) return null;
    const code = topicOfSheet(await liveSnapshot(saved.level_id), saved.start_sheet_id);
    used = code === null ? null : { from: "staff", code };
  } else {
    const found = await prepareTest(tests.flatMap(prepareAttempt), books);
    used = "test" in found ? fromTest(tests.find((test) => test.id === found.test.id)) : null;
  }
  return startStop(await guardTest(db, newest), used);
}
