import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import type { PlacementResult } from "@/lib/assessment-v2";
import { validateSnapshot, type Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { levelOrder } from "@/lib/workbook-v2/assemble/position";
import type { ChildBankState } from "@/lib/workbook-v2-results/types";
import { FULL_BOOK_SNAPSHOT } from "./full-book";
import { CHILD, PARENT, REAL_CHILD } from "./publish.fixtures";
import { recordWorkbookStart, startWrite, workbookStart, type ChildHistory, type WorkbookStartStore } from "./workbook-start";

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
  // How many placements read the child's history at the same time: each read waits until all of them have read.
  let together: number;
  let arrived: (() => void)[];
  beforeEach(() => {
    rows = new Map();
    books = new Map();
    liveSnapshot = structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>;
    calls = [];
    together = 1;
    arrived = [];
  });

  const historyOf = (childId: string): ChildHistory => {
    const own = books.get(childId) ?? { v1: 0, v2: 0 };
    return { v1Books: own.v1, v2Books: own.v2, startLevels: [...rows.values()].filter((r) => r.childId === childId).map((r) => r.levelId) };
  };

  const store = (): WorkbookStartStore => ({
    async family(childId) {
      calls.push("family");
      if (childId === CHILD) return { status: "test", parentId: PARENT };
      return childId === REAL_CHILD ? { status: "not-test" } : { status: "unknown-child" };
    },
    async history(childId) {
      calls.push("history");
      const seen = historyOf(childId);
      await new Promise<void>((go) => {
        arrived.push(go);
        if (arrived.length >= together) for (const next of arrived.splice(0)) next();
      });
      return seen;
    },
    // The live snapshot of any level: the invented Level 3 bank under that level's id.
    async snapshot(levelId) {
      calls.push("snapshot");
      if (!liveSnapshot) return { ok: false, problem: "The child's level has no live snapshot." };
      const snapshot = structuredClone(liveSnapshot);
      return { ok: true, snapshot: { ...snapshot, level: { ...(snapshot.level as Record<string, unknown>), id: levelId } } };
    },
    // One step with no await, like record_workbook_start under its child lock: the rule on what the child has now, then the row.
    async insertStart(_parentId, state) {
      calls.push("insert");
      const write = startWrite(historyOf(state.childId), state.levelId);
      if (write === "written") rows.set(`${state.childId} ${state.levelId}`, state);
      return write;
    },
  });

  const at = (levelId: string) => ({ status: "placed" as const, start: { levelId, topicId: "3-7" } });
  const startRow = (levelId: string): ChildBankState => ({ childId: CHILD, levelId, startSheetId: "times-facts", levelTestState: "not-due", pagesRequest: "same" });
  const outcome = (r: Awaited<ReturnType<typeof recordWorkbookStart>>) => (r.status === "written" ? `written ${r.levelId}` : r.status === "skipped" ? r.reason : r.problem);

  // The first start is one atomic step per child. "Meanwhile" happens after every placement read an empty history and
  // before any of them writes; "at once" placements all read the history before any of them writes.
  it.each<[string, (() => void) | null, string[], string[], string[]]>([
    ["empty history", null, [LEVEL], [`written ${LEVEL}`], [`${LEVEL} times-facts-3`]],
    ["a start at the same level written meanwhile (a retry)", () => rows.set(`${CHILD} ${LEVEL}`, startRow(LEVEL)), [LEVEL], ["exists"], [`${LEVEL} times-facts`]],
    ["a start at another level written meanwhile", () => rows.set(`${CHILD} level-4`, startRow("level-4")), [LEVEL], ["has-start"], ["level-4 times-facts"]],
    ["a v2 book made meanwhile", () => books.set(CHILD, { v1: 0, v2: 1 }), [LEVEL], ["has-v2-book"], []],
    ["a v1 book made meanwhile", () => books.set(CHILD, { v1: 1, v2: 0 }), [LEVEL], ["v1-child"], []],
    ["two first placements at different levels at once", null, [LEVEL, "level-4"], [`written ${LEVEL}`, "has-start"], [`${LEVEL} times-facts-3`]],
    ["the same placement twice at once (a retry)", null, [LEVEL, LEVEL], [`written ${LEVEL}`, "exists"], [`${LEVEL} times-facts-3`]],
  ])("writes at most one first start: %s", async (_name, meanwhile, levels, outcomes, stored) => {
    together = levels.length;
    const s = store();
    const read = s.history;
    s.history = async (childId, parentId) => {
      const seen = await read(childId, parentId);
      if (meanwhile) meanwhile();
      return seen;
    };
    const results = await Promise.all(levels.map((levelId) => recordWorkbookStart(s, CHILD, at(levelId))));
    expect(results.map(outcome)).toEqual(outcomes);
    expect([...rows.values()].map((r) => `${r.levelId} ${r.startSheetId}`)).toEqual(stored);
    expect(calls.filter((c) => c === "history")).toHaveLength(levels.length);
  });

  it("never gives a child two open levels, however many first placements run at once", async () => {
    await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom(LEVEL, "level-4", "level-5"), { minLength: 1, maxLength: 5 }), async (levels) => {
      rows.clear();
      together = levels.length;
      const results = await Promise.all(levels.map((levelId) => recordWorkbookStart(store(), CHILD, at(levelId))));
      const written = results.filter((r) => r.status === "written");
      expect(written).toHaveLength(1);
      expect([...rows.values()].map((r) => r.levelId)).toEqual(written.map((r) => r.levelId));
      expect(results.every((r) => r.status === "written" || (r.status === "skipped" && ["exists", "has-start"].includes(r.reason)))).toBe(true);
    }), { numRuns: 25 });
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
