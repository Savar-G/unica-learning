import fc from "fast-check";
import { beforeEach, describe, expect, expectTypeOf, it } from "vitest";
import type { PlacementResult } from "@/lib/assessment-v2";
import { validateSnapshot, type Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { levelOrder } from "@/lib/workbook-v2/assemble/position";
import { FULL_BOOK_SNAPSHOT } from "./full-book";
import { CHILD, PARENT } from "./publish.fixtures";
import { memoryWorkbookStartStore, type MemoryWorkbookStartStore } from "./workbook-start-memory";
import { placementStart, recordWorkbookStart, START_TRIES, startRule, startSheetOf, type ChildAttempt, type StartDecision, type RecordStartResult, type StartFacts, type WorkbookStartStore } from "./workbook-start";

// Where Workbook 1 starts, once per child (UNI-325, UNI-364): the attempt that finishes first writes the first sheet of
// its start topic and records that it did; a later test, a v1 family, a Clear and a family outside the test group write
// nothing. All data is invented.
const read = validateSnapshot(structuredClone(FULL_BOOK_SNAPSHOT));
if (!read.ok) throw new Error(read.problems.join("\n"));
const SNAPSHOT: Snapshot = read.snapshot;
const LEVEL = SNAPSHOT.level.id;
const OTHER_PARENT = "88888888-8888-4888-8888-888888888888";
const firstSheetOf = (code: string) => levelOrder(SNAPSHOT).find((sheet) => sheet.topic.code === code)!.id;
type Result = Pick<PlacementResult, "status" | "start">;
const placed = (topicId: string, levelId = LEVEL, status: PlacementResult["status"] = "placed"): Result => ({ status, start: { levelId, topicId } });
const CLEAR: Result = { status: "clear", start: null };

/** The invented Level 3 bank under another level's id. */
const levelSnapshot = (levelId: string, base: Record<string, unknown> = FULL_BOOK_SNAPSHOT as unknown as Record<string, unknown>): Record<string, unknown> => {
  const snapshot = structuredClone(base);
  return { ...snapshot, level: { ...(snapshot.level as Record<string, unknown>), id: levelId } };
};
/** The same bank frozen again under another snapshot name: another hash, the same sheets. */
const refrozen = (levelId: string) => {
  const snapshot = levelSnapshot(levelId);
  return { ...snapshot, id: `${String(snapshot.id)}-again` };
};

it("only a written start can be committed", () => {
  expectTypeOf<{ outcome: "written"; committed: false }>().not.toExtend<StartDecision>();
  expectTypeOf<{ outcome: "clear"; committed: true }>().not.toExtend<StartDecision>();
});

describe("startSheetOf", () => {
  it("names the first sheet of the start topic, in level order", () => {
    const codes = [...new Set(levelOrder(SNAPSHOT).map((sheet) => sheet.topic.code))];
    fc.assert(fc.property(fc.constantFrom(...codes), (code) => {
      const sheet = startSheetOf(SNAPSHOT, { levelId: LEVEL, topicId: code });
      const order = levelOrder(SNAPSHOT);
      const at = order.findIndex((s) => s.id === sheet);
      expect(order[at].topic.code).toBe(code);
      expect(order.slice(0, at).some((s) => s.topic.code === code)).toBe(false);
    }));
    expect(startSheetOf(SNAPSHOT, { levelId: LEVEL, topicId: "3-7" })).toBe("times-facts-3");
  });

  it("names none for a topic the snapshot lacks or another level", () => {
    expect(startSheetOf(SNAPSHOT, { levelId: LEVEL, topicId: "3-99" })).toBeNull();
    expect(startSheetOf(SNAPSHOT, { levelId: "level-5", topicId: "3-7" })).toBeNull();
  });
});

describe("startRule", () => {
  const NEW: StartFacts = { clear: false, testFamily: true, v2Books: 0, startRows: 0, v1Books: 0, savedCard: false };
  it.each<[string | null, Partial<StartFacts>]>([
    [null, {}],
    ["clear", { clear: true, testFamily: false, v2Books: 1 }],
    ["not-test-family", { testFamily: false, v2Books: 1 }],
    ["has-v2-book", { v2Books: 1, startRows: 1, v1Books: 1, savedCard: true }],
    ["has-start", { startRows: 1, v1Books: 1 }],
    ["v1-child", { v1Books: 2, savedCard: true }],
    ["v1-card", { savedCard: true }],
  ])("%s", (outcome, facts) => {
    expect(startRule({ ...NEW, ...facts })).toBe(outcome);
  });
});

describe("recordWorkbookStart", () => {
  let db: MemoryWorkbookStartStore;
  let reads: number;
  let commits: number;
  let n: number;
  beforeEach(() => {
    db = memoryWorkbookStartStore();
    db.testFamilies.add(PARENT);
    for (const level of [LEVEL, "level-4", "level-5"]) {
      db.snapshots.set(level, [levelSnapshot(level)]);
      db.live.add(level);
    }
    reads = 0;
    commits = 0;
    n = 0;
  });

  /** A finished attempt of the child, claimed by its parent. */
  const attempt = (result: Result, childId = CHILD, parentId = PARENT): { id: string; result: Result } => {
    const id = `attempt-${++n}`;
    db.attempts.set(id, { completed: true, childId, parentId, result, decision: null });
    return { id, result };
  };
  /** The store, counting its snapshot reads and commits; `afterRead` runs after each snapshot read returns. */
  const store = (afterRead?: () => void | Promise<void>): WorkbookStartStore => ({
    decision: (id) => db.decision(id),
    async liveSnapshot(levelId) {
      reads++;
      const got = await db.liveSnapshot(levelId);
      await afterRead?.();
      return got;
    },
    commit(id, sheet) {
      commits++;
      return db.commit(id, sheet);
    },
  });
  const rowsOf = () => db.rows.map((r) => `${r.levelId} ${r.startSheetId}`);
  const outcome = (r: RecordStartResult) => (r.status === "decided" ? `${r.outcome}${r.committed ? " committed" : ""}` : r.status);

  it("writes the first test of a new test child and records on the attempt that it did", async () => {
    const first = attempt(placed("3-7"));
    expect(await recordWorkbookStart(store(), first)).toEqual({ status: "decided", retry: false, committed: true, outcome: "written" });
    expect(db.rows).toEqual([{ childId: CHILD, levelId: LEVEL, startSheetId: "times-facts-3", levelTestState: "not-due", pagesRequest: "same" }]);
    expect(db.attempts.get(first.id)?.decision).toEqual({ committed: true, outcome: "written" });
  });

  it("writes the start of an early sign too", async () => {
    expect(outcome(await recordWorkbookStart(store(), attempt(placed("3-2", LEVEL, "early-sign"))))).toBe("written committed");
    expect(rowsOf()).toEqual([`${LEVEL} ${firstSheetOf("3-2")}`]);
  });

  it("keeps the first start when a second test places the child elsewhere, before and after Workbook 1", async () => {
    await recordWorkbookStart(store(), attempt(placed("3-7")));
    const second = attempt(placed("3-2", "level-4"));
    expect(await recordWorkbookStart(store(), second)).toEqual({ status: "decided", retry: false, committed: false, outcome: "has-start" });
    db.books.set(CHILD, { v1: 0, v2: 1 });
    expect(outcome(await recordWorkbookStart(store(), attempt(placed("3-14"))))).toBe("has-v2-book");
    expect(rowsOf()).toEqual([`${LEVEL} times-facts-3`]);
    expect(db.attempts.get(second.id)?.decision).toEqual({ committed: false, outcome: "has-start" });
  });

  it.each<[string, () => void]>([
    ["has-v2-book", () => db.books.set(CHILD, { v1: 0, v2: 1 })],
    ["v1-child", () => db.books.set(CHILD, { v1: 3, v2: 0 })],
    ["v1-card", () => db.savedCards.add(CHILD)],
    ["has-start", () => db.rows.push({ childId: CHILD, levelId: "level-4", startSheetId: "legacy-sheet", levelTestState: "not-due", pagesRequest: "same" })],
  ])("writes nothing and records it for a child the rule skips: %s", async (reason, given) => {
    given();
    const before = rowsOf();
    expect(outcome(await recordWorkbookStart(store(), attempt(placed("3-7"))))).toBe(reason);
    expect(rowsOf()).toEqual(before);
  });

  it("writes nothing for a family outside the v2 test group", async () => {
    expect(outcome(await recordWorkbookStart(store(), attempt(placed("3-7"), CHILD, OTHER_PARENT)))).toBe("not-test-family");
    expect(db.rows).toEqual([]);
  });

  // UNI-408: a child placed while the family was outside the v2 group is decided again once the family is in it.
  it("decides a stored 'not-test-family' again once the family joins the v2 group, and writes the start", async () => {
    const placedEarly = attempt(placed("3-7"), CHILD, OTHER_PARENT);
    expect(outcome(await recordWorkbookStart(store(), placedEarly))).toBe("not-test-family");
    // Still outside: the stored decision is final, read back as a retry with no commit.
    commits = 0;
    expect(await recordWorkbookStart(store(), placedEarly)).toEqual({ status: "decided", retry: true, committed: false, outcome: "not-test-family" });
    expect(commits).toBe(0);
    db.testFamilies.add(OTHER_PARENT);
    expect(await recordWorkbookStart(store(), placedEarly)).toEqual({ status: "decided", retry: false, committed: true, outcome: "written" });
    expect(rowsOf()).toEqual([`${LEVEL} ${firstSheetOf("3-7")}`]);
    // Now final: a later read is a retry of the written decision.
    expect(await recordWorkbookStart(store(), placedEarly)).toEqual({ status: "decided", retry: true, committed: true, outcome: "written" });
  });

  it.each<[string, () => void]>([
    ["has-v2-book", () => db.books.set(CHILD, { v1: 0, v2: 1 })],
    ["v1-child", () => db.books.set(CHILD, { v1: 2, v2: 0 })],
    ["v1-card", () => db.savedCards.add(CHILD)],
  ])("keeps the %s safeguard when a stored 'not-test-family' is decided again", async (reason, given) => {
    const placedEarly = attempt(placed("3-7"), CHILD, OTHER_PARENT);
    await recordWorkbookStart(store(), placedEarly);
    given();
    db.testFamilies.add(OTHER_PARENT);
    expect(outcome(await recordWorkbookStart(store(), placedEarly))).toBe(reason);
    expect(db.rows).toEqual([]);
  });

  it("decides no other stored decision again when the family joins the v2 group", async () => {
    const clear = attempt(CLEAR, CHILD, OTHER_PARENT);
    await recordWorkbookStart(store(), clear);
    db.testFamilies.add(OTHER_PARENT);
    commits = 0;
    expect(await recordWorkbookStart(store(), clear)).toEqual({ status: "decided", retry: true, committed: false, outcome: "clear" });
    expect(commits).toBe(0);
  });

  it("writes nothing for a Clear and reads no snapshot", async () => {
    expect(outcome(await recordWorkbookStart(store(), attempt(CLEAR)))).toBe("clear");
    expect(reads).toBe(0);
    expect(db.rows).toEqual([]);
  });

  it("decides nothing for an attempt that is not finished or not claimed", async () => {
    const open = attempt(placed("3-7"));
    db.attempts.get(open.id)!.completed = false;
    const unclaimed = attempt(placed("3-7"), CHILD);
    Object.assign(db.attempts.get(unclaimed.id)!, { childId: null, parentId: null });
    for (const a of [open, unclaimed]) expect(await recordWorkbookStart(store(), a)).toEqual({ status: "not-ready" });
    expect(db.rows).toEqual([]);
  });

  it("refuses a start topic the live snapshot lacks, or a corrupt live snapshot, and decides nothing", async () => {
    const missing = attempt(placed("3-99"));
    expect(await recordWorkbookStart(store(), missing)).toMatchObject({ status: "refused", problem: expect.stringContaining("3-99") });
    expect(db.attempts.get(missing.id)?.decision).toBeNull();
    db.snapshots.set(LEVEL, [{ ...levelSnapshot(LEVEL), sheets: "corrupt" }]);
    const corrupt = attempt(placed("3-7"));
    expect(await recordWorkbookStart(store(), corrupt)).toMatchObject({ status: "refused" });
    expect(db.attempts.get(corrupt.id)?.decision).toBeNull();
    expect(db.rows).toEqual([]);
  });

  it("defers the start on a level that is not live yet (frozen for the test only), then writes it once the level is live", async () => {
    db.live.delete(LEVEL);
    const waiting = attempt(placed("3-7"));
    expect(await recordWorkbookStart(store(), waiting)).toEqual({ status: "deferred", reason: "not-live" });
    expect(commits).toBe(1);
    expect(db.attempts.get(waiting.id)?.decision).toBeNull();
    expect(db.rows).toEqual([]);
    // Every try of a later read defers again while the level is not live.
    expect(await recordWorkbookStart(store(), waiting)).toEqual({ status: "deferred", reason: "not-live" });
    // The rules that write nothing still decide at once.
    expect(outcome(await recordWorkbookStart(store(), attempt(placed("3-7"), "other-child", OTHER_PARENT)))).toBe("not-test-family");
    expect(outcome(await recordWorkbookStart(store(), attempt(CLEAR)))).toBe("clear");
    // The full freeze lands and the level goes live: the next read writes the start.
    expect(db.setStatus(LEVEL, "live")).toEqual({ ok: true });
    expect(await recordWorkbookStart(store(), waiting)).toEqual({ status: "decided", retry: false, committed: true, outcome: "written" });
    expect(rowsOf()).toEqual([`${LEVEL} times-facts-3`]);
  });

  it("refuses a level that is not live only when the snapshot store says nothing about it being not live", async () => {
    const quiet: WorkbookStartStore = { ...store(), liveSnapshot: async () => ({ ok: false, problem: "The snapshot could not be read." }) };
    expect(await recordWorkbookStart(quiet, attempt(placed("3-7")))).toEqual({ status: "refused", problem: "The snapshot could not be read." });
  });

  it("refuses (never defers) when a live level is missing its snapshot", async () => {
    db.snapshots.delete(LEVEL);
    const broken = attempt(placed("3-7"));
    expect(await recordWorkbookStart(store(), broken)).toEqual({ status: "refused", problem: "The child's level has no live snapshot." });
    expect(db.attempts.get(broken.id)?.decision).toBeNull();
  });

  describe("races", () => {
    it("cross-level race: two first tests of one child at different levels at once leave one start row", async () => {
      // Each test reads its snapshot; none commits until both have read.
      let waiting: (() => void)[] = [];
      const barrier = () => new Promise<void>((go) => {
        waiting.push(go);
        if (waiting.length >= 2) { for (const next of waiting) next(); waiting = []; }
      });
      const s = store(barrier);
      const results = await Promise.all([attempt(placed("3-7")), attempt(placed("3-2", "level-4"))].map((a) => recordWorkbookStart(s, a)));
      expect(results.map(outcome)).toEqual(["written committed", "has-start"]);
      expect(rowsOf()).toEqual([`${LEVEL} times-facts-3`]);
      expect(reads).toBe(2);
    });

    it("never gives a child two open starts, however many first tests run at once", async () => {
      await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom(LEVEL, "level-4", "level-5"), { minLength: 1, maxLength: 5 }), async (levels) => {
        db.rows.length = 0;
        const results = await Promise.all(levels.map((levelId) => recordWorkbookStart(store(), attempt(placed("3-7", levelId)))));
        const committed = results.filter((r) => r.status === "decided" && r.committed);
        expect(committed).toHaveLength(1);
        expect(db.rows).toHaveLength(1);
        expect(results.every((r) => r.status === "decided" && (r.committed || r.outcome === "has-start"))).toBe(true);
      }), { numRuns: 25 });
    });

    it("lost response: a retry reads the attempt's decision and never decides again", async () => {
      const first = attempt(placed("3-7"));
      const lost: WorkbookStartStore = { ...store(), async commit(id, sheet) { await db.commit(id, sheet); throw new Error("the response was lost"); } };
      await expect(recordWorkbookStart(lost, first)).rejects.toThrow("lost");
      // Meanwhile the bank changes and another test of the child decides; the retry still reads the first decision.
      db.freeze(LEVEL, refrozen(LEVEL));
      await recordWorkbookStart(store(), attempt(placed("3-2", "level-4")));
      reads = 0;
      commits = 0;
      expect(await recordWorkbookStart(store(), first)).toEqual({ status: "decided", retry: true, committed: true, outcome: "written" });
      expect([reads, commits]).toEqual([0, 0]);
      expect(rowsOf()).toEqual([`${LEVEL} times-facts-3`]);
    });

    it("a retry racing its own first call gets the one decision", async () => {
      const first = attempt(placed("3-7"));
      const results = await Promise.all([recordWorkbookStart(store(), first), recordWorkbookStart(store(), first)]);
      expect(results.map((r) => r.status === "decided" && [r.committed, r.outcome])).toEqual([[true, "written"], [true, "written"]]);
      expect(results.filter((r) => r.status === "decided" && r.retry)).toHaveLength(1);
      expect(db.rows).toHaveLength(1);
    });

    it("freeze race: a freeze between the snapshot read and the commit makes the start read the new snapshot", async () => {
      let froze = false;
      const s = store(() => {
        if (froze) return;
        froze = true;
        expect(db.freeze(LEVEL, refrozen(LEVEL))).toEqual({ ok: true });
      });
      expect(outcome(await recordWorkbookStart(s, attempt(placed("3-7"))))).toBe("written committed");
      expect([reads, commits]).toEqual([2, 2]);
      expect(rowsOf()).toEqual([`${LEVEL} times-facts-3`]);
    });

    it("refuses after the level kept changing on every try, and decides nothing", async () => {
      const first = attempt(placed("3-7"));
      let flip = 0;
      const s = store(() => { db.freeze(LEVEL, flip++ % 2 === 0 ? refrozen(LEVEL) : levelSnapshot(LEVEL)); });
      expect(await recordWorkbookStart(s, first)).toMatchObject({ status: "refused" });
      expect(commits).toBe(START_TRIES);
      expect(db.attempts.get(first.id)?.decision).toBeNull();
    });

    it("refuses a freeze that drops an open start sheet, and allows one that keeps it or drops another level's", async () => {
      await recordWorkbookStart(store(), attempt(placed("3-7")));
      const without = levelSnapshot(LEVEL);
      without.sheets = (without.sheets as { id: string }[]).filter((sheet) => sheet.id !== "times-facts-3");
      expect(db.freeze(LEVEL, without)).toMatchObject({ ok: false, problem: expect.stringContaining("times-facts-3") });
      expect(db.snapshots.get(LEVEL)).toHaveLength(1);
      expect(db.freeze(LEVEL, refrozen(LEVEL))).toEqual({ ok: true });
      expect(db.freeze("level-4", levelSnapshot("level-4", without))).toEqual({ ok: true });
      // A legacy start whose sheet was already absent must not block a freeze.
      db.rows[0].startSheetId = "legacy-missing-sheet";
      expect(db.freeze(LEVEL, without)).toEqual({ ok: true });
      expect(db.freeze(LEVEL, refrozen(LEVEL))).toEqual({ ok: true });
      // A passed level's start no longer holds its sheet.
      db.rows[0].startSheetId = "times-facts-3";
      db.rows[0].levelTestState = "passed";
      expect(db.freeze(LEVEL, without)).toEqual({ ok: true });
    });

    it("keeps a level with an open start live until the child passes it, so the next book still has a live snapshot", async () => {
      await recordWorkbookStart(store(), attempt(placed("3-7")));
      expect(db.setStatus(LEVEL, "retired")).toMatchObject({ ok: false, problem: expect.stringContaining("open") });
      expect(db.setStatus(LEVEL, "draft")).toMatchObject({ ok: false });
      expect(await db.liveSnapshot(LEVEL)).toMatchObject({ ok: true });
      // Another level, with no start on it, can be retired.
      expect(db.setStatus("level-4", "retired")).toEqual({ ok: true });
      db.rows[0].levelTestState = "passed";
      expect(db.setStatus(LEVEL, "retired")).toEqual({ ok: true });
      expect(await db.liveSnapshot(LEVEL)).toEqual({ ok: false, problem: "The child's level has no live snapshot.", notLive: true });
    });
  });
});

// UNI-408: "Prepare next workbook" for a v2 family's child with no level in the bank: a child placed before the family
// joined the v2 group gets its start now; a child that stays on v1 keeps the v1 run; any other child gets why not.
describe("placementStart", () => {
  let db: MemoryWorkbookStartStore;
  beforeEach(() => {
    db = memoryWorkbookStartStore();
    db.snapshots.set(LEVEL, [levelSnapshot(LEVEL)]);
    db.live.add(LEVEL);
  });
  const finished = async (id: string, result: Result): Promise<ChildAttempt> => {
    db.attempts.set(id, { completed: true, childId: CHILD, parentId: PARENT, result, decision: null });
    await recordWorkbookStart(db, { id, result });
    return { id, result, outcome: db.attempts.get(id)?.decision?.outcome ?? null };
  };
  const noV1 = async () => ({ v1: false, v2: false });

  it("writes the start of a child placed before the family joined the v2 group", async () => {
    const early = await finished("early", placed("3-7"));
    expect(early.outcome).toBe("not-test-family");
    db.testFamilies.add(PARENT);
    expect(await placementStart(db, [early], noV1)).toEqual({ status: "started" });
    expect(db.rows.map((r) => r.startSheetId)).toEqual([firstSheetOf("3-7")]);
  });

  it("keeps a v1 child and a saved v1 card on v1, and says why when no start can be made", async () => {
    const early = await finished("early", placed("3-7"));
    db.testFamilies.add(PARENT);
    db.savedCards.add(CHILD);
    expect(await placementStart(db, [early], noV1)).toEqual({ status: "v1" });
    db.savedCards.delete(CHILD);
    // Not live yet: nothing is decided and nothing is written.
    db.attempts.get("early")!.decision = { committed: false, outcome: "not-test-family" };
    db.live.delete(LEVEL);
    expect(await placementStart(db, [early], noV1)).toEqual({ status: "none", problem: "The child's start level is not live yet." });
    expect(db.rows).toEqual([]);
  });

  // UNI-408 review round 2: a child already on v1 books keeps the v1 run whatever its tests said; a v2 start keeps v2.
  it("keeps a child with a v1 workbook and a finished test on v1 once the family joins the v2 group", async () => {
    const v1 = async () => ({ v1: true, v2: false });
    const clear = await finished("clear", CLEAR);
    db.testFamilies.add(PARENT);
    expect(clear.outcome).toBe("clear");
    expect(await placementStart(db, [clear], v1)).toEqual({ status: "v1" });
    expect(await placementStart(db, [{ id: "waiting", result: placed("3-7"), outcome: null }], v1)).toEqual({ status: "v1" });
    expect(await placementStart(db, [clear, { id: "v2", result: placed("3-7"), outcome: "written" }], v1)).toEqual({ status: "started" });
    expect(await placementStart(db, [clear, { id: "other", result: placed("3-7"), outcome: "has-start" }], v1)).toEqual({ status: "started" });
    db.live.delete(LEVEL);
    const early = { id: "early", result: placed("3-7"), outcome: "not-test-family" as const };
    db.attempts.set("early", { completed: true, childId: CHILD, parentId: PARENT, result: early.result, decision: { committed: false, outcome: "not-test-family" } });
    expect(await placementStart(db, [early], v1)).toEqual({ status: "v1" });
    expect(db.rows).toEqual([]);
  });

  it("asks about v1 before any none, and reads the other decisions as they are", async () => {
    expect(await placementStart(db, [], async () => ({ v1: true, v2: false }))).toEqual({ status: "v1" });
    expect(await placementStart(db, [], noV1)).toEqual({ status: "none", problem: "The child has no finished placement test." });
    db.testFamilies.add(PARENT);
    const clear = await finished("clear", CLEAR);
    expect(await placementStart(db, [clear], noV1)).toEqual({ status: "none", problem: "The child's placement test found no start topic." });
    expect(await placementStart(db, [{ id: "waiting", result: placed("3-7"), outcome: null }], noV1)).toEqual({ status: "none", problem: "The child's placement start is not written yet." });
    expect(await placementStart(db, [clear, { id: "v1", result: placed("3-7"), outcome: "v1-child" }], noV1)).toEqual({ status: "v1" });
  });

  // UNI-408 review round 3: the start rule puts has-v2-book before v1-child and v1-card, so a stored v1 decision is
  // honored only while the child has no v2 book; a child given a v2 book since stays on v2.
  it("keeps a child with a v2 book on v2 though an old test decided v1-card or v1-child, and reads its books once", async () => {
    db.testFamilies.add(PARENT);
    let reads = 0;
    const books = (now: { v1: boolean; v2: boolean }) => async () => { reads++; return now; };
    for (const outcome of ["v1-card", "v1-child"] as const) {
      const old = { id: "old", result: placed("3-7"), outcome };
      reads = 0;
      expect(await placementStart(db, [old], books({ v1: true, v2: true }))).toEqual({ status: "none", problem: "The child has a v2 book but no level in the bank." });
      expect(reads).toBe(1);
      expect(await placementStart(db, [old], books({ v1: false, v2: true }))).toEqual({ status: "none", problem: "The child has a v2 book but no level in the bank." });
      // Only v1 history: the v1 result holds.
      expect(await placementStart(db, [old], books({ v1: true, v2: false }))).toEqual({ status: "v1" });
    }
    expect(db.rows).toEqual([]);
  });

  // UNI-407: a v2 family's child placed while its only v1 book was open (v1-child) starts on v2 once that book is voided.
  // The same rule decides again, so another open book, a saved card, a v2 book or leaving the v2 group still holds.
  describe("after the child's v1 book is voided", () => {
    const booksNow = () => async () => {
      const own = db.books.get(CHILD) ?? { v1: 0, v2: 0 };
      return { v1: own.v1 > 0 || db.savedCards.has(CHILD), v2: own.v2 > 0, voided: (own.voided ?? 0) > 0 };
    };
    let old: ChildAttempt;
    beforeEach(async () => {
      db.testFamilies.add(PARENT);
      db.books.set(CHILD, { v1: 1, v2: 0 });
      old = await finished("old", placed("3-7"));
      expect(old.outcome).toBe("v1-child");
      expect(await placementStart(db, [old], booksNow())).toEqual({ status: "v1" });
    });

    it("reports a missing snapshot without replacing the original decision", async () => {
      db.books.set(CHILD, { v1: 0, v2: 0, voided: 1 });
      db.snapshots.delete(LEVEL);
      expect(await placementStart(db, [old], booksNow())).toEqual({
        status: "none", problem: "The child's level has no live snapshot.",
      });
      expect(db.attempts.get(old.id)?.decision?.outcome).toBe("v1-child");
      expect(db.rows).toHaveLength(0);
    });

    it("refuses to start from a stale placement when the attempt has disappeared", async () => {
      db.books.set(CHILD, { v1: 0, v2: 0, voided: 1 });
      db.attempts.delete(old.id);
      expect(await placementStart(db, [old], booksNow())).toEqual({
        status: "none", problem: "The child's placement test is not finished and claimed.",
      });
      expect(db.rows).toHaveLength(0);
    });

    it("decides the stored v1-child again and writes the start", async () => {
      db.books.set(CHILD, { v1: 0, v2: 0, voided: 1 });
      expect(await placementStart(db, [old], booksNow())).toEqual({ status: "started" });
      expect(db.rows.map((r) => r.startSheetId)).toEqual([firstSheetOf("3-7")]);
      expect(db.attempts.get("old")?.decision).toEqual({ committed: true, outcome: "written" });
      // A retry reads the new decision.
      expect(await recordWorkbookStart(db, old)).toEqual({ status: "decided", retry: true, committed: true, outcome: "written" });
    });

    it.each<[string, () => void, unknown]>([
      ["another open v1 book", () => db.books.set(CHILD, { v1: 1, v2: 0, voided: 1 }), { status: "v1" }],
      ["a saved card", () => { db.books.set(CHILD, { v1: 0, v2: 0, voided: 1 }); db.savedCards.add(CHILD); }, { status: "v1" }],
      ["a v2 book", () => db.books.set(CHILD, { v1: 0, v2: 1, voided: 1 }), { status: "none", problem: "The child has a v2 book but no level in the bank." }],
      ["the family left the v2 group", () => { db.books.set(CHILD, { v1: 0, v2: 0, voided: 1 }); db.testFamilies.delete(PARENT); }, { status: "v1" }],
    ])("keeps the child off a v2 start with %s", async (_, change, answer) => {
      change();
      expect(await placementStart(db, [old], booksNow())).toEqual(answer);
      expect(db.rows).toEqual([]);
      expect(db.attempts.get("old")?.decision?.outcome).toBe("v1-child");
    });

    it("never decides again when the child had no void (a v1-child with no book left)", async () => {
      db.books.set(CHILD, { v1: 0, v2: 0 });
      expect(await placementStart(db, [old], booksNow())).toEqual({ status: "v1" });
      expect(db.rows).toEqual([]);
    });
  });
});
