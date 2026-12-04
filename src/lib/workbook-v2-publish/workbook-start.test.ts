import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import type { PlacementResult } from "@/lib/assessment-v2";
import { validateSnapshot, type Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { levelOrder } from "@/lib/workbook-v2/assemble/position";
import type { ChildBankState } from "@/lib/workbook-v2-results/types";
import { FULL_BOOK_SNAPSHOT } from "./full-book";
import { CHILD, PARENT, REAL_CHILD } from "./publish.fixtures";
import { recordWorkbookStart, workbookStart, type ChildHistory, type WorkbookStartStore } from "./workbook-start";

// Workbook 1 starts at the test's start topic (UNI-325): the first placement of a child with no workbook writes the first
// sheet of the start topic; a later test, a child on v1 books and a Clear write nothing. All data is invented.
const read = validateSnapshot(structuredClone(FULL_BOOK_SNAPSHOT));
if (!read.ok) throw new Error(read.problems.join("\n"));
const SNAPSHOT: Snapshot = read.snapshot;
const LEVEL = SNAPSHOT.level.id;
const NEW_CHILD: ChildHistory = { v1Books: 0, v2Books: 0, startLevels: [] };
const placed = (topicId: string, status: PlacementResult["status"] = "placed") => ({ status, start: { levelId: LEVEL, topicId } });
const CLEAR = { status: "clear" as const, start: null };
const firstSheetOf = (code: string) => levelOrder(SNAPSHOT).find((sheet) => sheet.topic.code === code)!.id;

describe("workbookStart", () => {
  it("starts a new child at the first sheet of the start topic, in the start topic's level", () => {
    expect(workbookStart(CHILD, placed("3-7"), NEW_CHILD, SNAPSHOT)).toEqual({
      write: true, state: { childId: CHILD, levelId: LEVEL, startSheetId: "times-facts-3", levelTestState: "not-due", pagesRequest: "same" },
    });
  });

  it("writes the start of an early sign too", () => {
    expect(workbookStart(CHILD, placed("3-2", "early-sign"), NEW_CHILD, SNAPSHOT)).toMatchObject({ write: true, state: { startSheetId: firstSheetOf("3-2") } });
  });

  it.each<[string, ChildHistory | null, Pick<PlacementResult, "status" | "start">]>([
    ["clear", NEW_CHILD, CLEAR],
    ["has-v2-book", { ...NEW_CHILD, v2Books: 1 }, placed("3-7")],
    ["has-start", { ...NEW_CHILD, startLevels: [LEVEL] }, placed("3-7")],
    ["has-start", { v1Books: 3, v2Books: 0, startLevels: ["level-4"] }, placed("3-7")],
    ["v1-child", { ...NEW_CHILD, v1Books: 2 }, placed("3-7")],
    ["no-topic", NEW_CHILD, placed("3-99")],
    ["no-topic", NEW_CHILD, { status: "placed", start: { levelId: "level-5", topicId: "3-7" } }],
  ])("writes no start: %s", (reason, history, result) => {
    expect(workbookStart(CHILD, result, history ?? NEW_CHILD, SNAPSHOT)).toEqual({ write: false, reason });
  });

  it("always names the first sheet of the start topic, in level order", () => {
    const codes = [...new Set(levelOrder(SNAPSHOT).map((sheet) => sheet.topic.code))];
    fc.assert(fc.property(fc.constantFrom(...codes), (code) => {
      const decision = workbookStart(CHILD, placed(code), NEW_CHILD, SNAPSHOT);
      if (!decision.write) throw new Error(`no start for ${code}`);
      const order = levelOrder(SNAPSHOT);
      const at = order.findIndex((sheet) => sheet.id === decision.state.startSheetId);
      expect(order[at].topic.code).toBe(code);
      expect(order.slice(0, at).some((sheet) => sheet.topic.code === code)).toBe(false);
    }));
  });
});

describe("recordWorkbookStart", () => {
  let rows: Map<string, ChildBankState>;
  let books: Map<string, { v1: number; v2: number }>;
  let liveSnapshot: Record<string, unknown> | null;
  let calls: string[];
  beforeEach(() => {
    rows = new Map();
    books = new Map();
    liveSnapshot = structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>;
    calls = [];
  });

  const store = (): WorkbookStartStore => ({
    async family(childId) {
      calls.push("family");
      if (childId === CHILD) return { status: "test", parentId: PARENT };
      return childId === REAL_CHILD ? { status: "not-test" } : { status: "unknown-child" };
    },
    async history(childId) {
      calls.push("history");
      const own = books.get(childId) ?? { v1: 0, v2: 0 };
      return { v1Books: own.v1, v2Books: own.v2, startLevels: [...rows.values()].filter((r) => r.childId === childId).map((r) => r.levelId) };
    },
    async snapshot() {
      calls.push("snapshot");
      return liveSnapshot ? { ok: true, snapshot: structuredClone(liveSnapshot) } : { ok: false, problem: "The child's level has no live snapshot." };
    },
    async insertStart(_parentId, state) {
      calls.push("insert");
      const key = `${state.childId} ${state.levelId}`;
      if (rows.has(key)) return "exists";
      rows.set(key, state);
      return "written";
    },
  });

  it("writes the first placement of a new test child", async () => {
    expect(await recordWorkbookStart(store(), CHILD, placed("3-7"))).toEqual({ status: "written", levelId: LEVEL, startSheetId: "times-facts-3" });
    expect([...rows.values()]).toEqual([{ childId: CHILD, levelId: LEVEL, startSheetId: "times-facts-3", levelTestState: "not-due", pagesRequest: "same" }]);
  });

  it("keeps the first start when a second test places the child elsewhere, before and after Workbook 1", async () => {
    await recordWorkbookStart(store(), CHILD, placed("3-7"));
    expect(await recordWorkbookStart(store(), CHILD, placed("3-2"))).toEqual({ status: "skipped", reason: "has-start" });
    books.set(CHILD, { v1: 0, v2: 1 });
    expect(await recordWorkbookStart(store(), CHILD, placed("3-14"))).toEqual({ status: "skipped", reason: "has-v2-book" });
    expect([...rows.values()].map((r) => r.startSheetId)).toEqual(["times-facts-3"]);
  });

  it("leaves a start written meanwhile as it is", async () => {
    const racing = store();
    racing.history = async () => NEW_CHILD;
    rows.set(`${CHILD} ${LEVEL}`, { childId: CHILD, levelId: LEVEL, startSheetId: "times-facts", levelTestState: "not-due", pagesRequest: "same" });
    expect(await recordWorkbookStart(racing, CHILD, placed("3-7"))).toEqual({ status: "skipped", reason: "exists" });
    expect(rows.get(`${CHILD} ${LEVEL}`)?.startSheetId).toBe("times-facts");
  });

  it("never replaces the legacy start of a child on v1 books, and gives none to a v1 child with no start yet", async () => {
    books.set(CHILD, { v1: 4, v2: 0 });
    rows.set(`${CHILD} level-4`, { childId: CHILD, levelId: "level-4", startSheetId: "legacy-sheet", levelTestState: "not-due", pagesRequest: "same" });
    expect(await recordWorkbookStart(store(), CHILD, placed("3-7"))).toEqual({ status: "skipped", reason: "has-start" });
    rows.clear();
    expect(await recordWorkbookStart(store(), CHILD, placed("3-7"))).toEqual({ status: "skipped", reason: "v1-child" });
    expect(rows.size).toBe(0);
  });

  it("writes nothing for a Clear and reads nothing", async () => {
    expect(await recordWorkbookStart(store(), CHILD, CLEAR)).toEqual({ status: "skipped", reason: "clear" });
    expect(calls).toEqual([]);
  });

  it.each([[REAL_CHILD, "not-test-family"], ["99999999-9999-4999-8999-999999999999", "unknown-child"]])("writes nothing for %s (%s)", async (childId, reason) => {
    expect(await recordWorkbookStart(store(), childId, placed("3-7"))).toEqual({ status: "skipped", reason });
    expect(calls).toEqual(["family"]);
  });

  it("refuses a start topic the live snapshot does not hold, or a level with no live snapshot", async () => {
    expect(await recordWorkbookStart(store(), CHILD, placed("3-99"))).toMatchObject({ status: "refused", problem: expect.stringContaining("3-99") });
    liveSnapshot = null;
    expect(await recordWorkbookStart(store(), CHILD, placed("3-7"))).toEqual({ status: "refused", problem: "The child's level has no live snapshot." });
    expect(calls).not.toContain("insert");
  });
});
