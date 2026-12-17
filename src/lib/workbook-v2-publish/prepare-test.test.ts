import { expect, it } from "vitest";
import type { PlacementResult } from "@/lib/assessment-v2";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { levelOrder } from "@/lib/workbook-v2/assemble/position";
import { FULL_BOOK_SNAPSHOT } from "./full-book";
import { CHILD, PARENT } from "./publish.fixtures";
import { memoryWorkbookStartStore } from "./workbook-start-memory";
import { placementStart, prepareTest, recordWorkbookStart, startSheetOf, type ChildAttempt } from "./workbook-start";

// Which of a child's finished tests Prepare saves the start from (UNI-383). All data is invented.
it("saves the start of the older of two tests finished before the family joined the v2 group, and choosing saves nothing", async () => {
  const read = validateSnapshot(structuredClone(FULL_BOOK_SNAPSHOT));
  if (!read.ok) throw new Error(read.problems.join("\n"));
  const levelId = read.snapshot.level.id, db = memoryWorkbookStartStore();
  expect(db.freeze(levelId, structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>)).toEqual({ ok: true });
  db.setStatus(levelId, "live");
  const [one, two] = [...new Set(levelOrder(read.snapshot).map((sheet) => sheet.topic.code))];
  const finished = async (id: string, topicId: string): Promise<ChildAttempt> => {
    const result: Pick<PlacementResult, "status" | "start"> = { status: "placed", start: { levelId, topicId } };
    db.attempts.set(id, { completed: true, childId: CHILD, parentId: PARENT, result, decision: null });
    await recordWorkbookStart(db, { id, result });
    return { id, result, outcome: db.attempts.get(id)?.decision?.outcome ?? null };
  };
  const tests = [await finished("older", two), await finished("newer", one)], noBooks = async () => ({ v1: false, v2: false });
  expect(tests.map((test) => test.outcome)).toEqual(["not-test-family", "not-test-family"]);
  db.testFamilies.add(PARENT);

  expect(await prepareTest(tests, noBooks)).toEqual({ test: tests[0] });
  expect(db.rows).toEqual([]);
  expect(db.attempts.get("older")?.decision?.outcome).toBe("not-test-family");

  expect(await placementStart(db, tests, noBooks)).toEqual({ status: "started" });
  expect(db.rows.map((row) => row.startSheetId)).toEqual([startSheetOf(read.snapshot, { levelId, topicId: two })]);
  expect(["older", "newer"].map((id) => db.attempts.get(id)?.decision?.outcome)).toEqual(["written", "not-test-family"]);
});
