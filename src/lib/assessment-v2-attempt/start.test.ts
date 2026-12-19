import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { PlacementResult } from "@/lib/assessment-v2";
import { setProductObserver } from "@/lib/product-monitoring";
import { level2E2Bank } from "@/lib/workbook-v2-bank/level-2-e2.fixtures";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { FULL_BOOK_SNAPSHOT } from "@/lib/workbook-v2-publish/full-book";
import { memoryWorkbookStartStore, type MemoryWorkbookStartStore } from "@/lib/workbook-v2-publish/workbook-start-memory";
import type { WorkbookStartStore } from "@/lib/workbook-v2-publish/workbook-start";

vi.mock("server-only", () => ({}));
const { readTestFamily } = vi.hoisted(() => ({
  readTestFamily: vi.fn<(parent: string) => Promise<{ data: { parent_id: string } | null; error: null }>>(),
}));
vi.mock("@/lib/supabase-admin", () => ({
  adminClient: () => ({
    from: (table: string) => {
      if (table !== "test_accounts") throw new Error("Unexpected table");
      return { select: () => ({ eq: (_column: string, parent: string) => ({ maybeSingle: () => readTestFamily(parent) }) }) };
    },
  }),
}));

const { claimAttemptV2 } = await import("./claim");
const { memoryClaimV2Store } = await import("./claim-store");
const { memoryAssessmentV2Store } = await import("./memory-store");
const { prepareAttempt, readAttempt, startAnonymousAttempt, submitAttemptAnswer } = await import("./service");
const { startParentAttemptV2 } = await import("./parent-start");
const { memoryParentStartV2Store } = await import("./parent-start-store");
const { assessmentV2ServerDeps } = await import("./server");
const { settleAttemptStart } = await import("./start");
const { generateAttemptToken, hashAttemptToken } = await import("./token");
type AttemptV2Row = import("./types").AttemptV2Row;
type AttemptStartDeps = import("./start").AttemptStartDeps;

const T0 = Date.parse("2026-12-05T17:00:00.000Z");
const PARENT = "11111111-1111-4111-8111-111111111111";
const OTHER_PARENT = "22222222-2222-4222-8222-222222222222";
const LEVEL = "level-3";
const PLACED = { status: "placed", start: { levelId: LEVEL, topicId: "3-7" } } as unknown as PlacementResult;
const CLEAR = { status: "clear", start: null } as unknown as PlacementResult;
const CLAIM_BODY = { firstName: "Ava", region: { country: "CA", subdivision: "BC" }, goals: { goal: "catch_up", feeling: "okay", help: "parent" } };

let attempts: ReturnType<typeof memoryAssessmentV2Store>;
let db: MemoryWorkbookStartStore;
let commits: number;
let fail: boolean;
let events: string[];

const startStore = (): WorkbookStartStore => ({
  decision: (id) => db.decision(id),
  liveSnapshot: (levelId) => db.liveSnapshot(levelId),
  async commit(id, sheet) {
    commits++;
    if (fail) throw new Error("the database is unavailable");
    const row = attempts.attempts.get(id);
    if (row) db.attempts.set(id, { completed: row.status === "completed", childId: row.childId, parentId: row.parentId, result: row.result, decision: db.attempts.get(id)?.decision ?? null });
    return db.commit(id, sheet);
  },
});

function seed(result: PlacementResult, owner: { parentId: string; childId: string } | null = null): { id: string; token: string } {
  const id = crypto.randomUUID(), token = generateAttemptToken();
  const row: AttemptV2Row = {
    id, accessTokenHash: hashAttemptToken(token), grade: 4, seed: 7, rulesVersion: "r1", rules: { version: "r1" } as unknown as AttemptV2Row["rules"],
    ladderVersions: [], startedAt: new Date(T0 - 3_600_000).toISOString(), resumeUntil: new Date(T0 + 3_600_000).toISOString(), status: "completed",
    lastAnswerAt: null, completedAt: new Date(T0).toISOString(), result, flags: { answerCount: 1 } as unknown as AttemptV2Row["flags"],
    parentId: owner?.parentId ?? null, childId: owner?.childId ?? null, claimedAt: owner ? new Date(T0).toISOString() : null, reportOnly: false, facts: null,
  };
  attempts.attempts.set(id, row);
  attempts.answers.set(id, []);
  return { id, token };
}

beforeEach(() => {
  attempts = memoryAssessmentV2Store();
  db = memoryWorkbookStartStore();
  db.testFamilies.add(PARENT);
  db.snapshots.set(LEVEL, [structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>]);
  db.live.add(LEVEL);
  commits = 0;
  fail = false;
  events = [];
  setProductObserver((event) => { events.push(`${event.code} ${String(event.attributes.step)}`); });
});
afterEach(() => {
  vi.unstubAllEnvs();
  setProductObserver(null);
});

const unrushedStart = (): AttemptStartDeps => ({ store: startStore(), isRushed: () => false });
const read = (id: string, caller: { token?: string; parentId?: string }, start: AttemptStartDeps = unrushedStart()) =>
  readAttempt({ attemptId: id, ...caller, store: attempts, bankStore: memoryBankStore(), now: () => T0, start });

describe("a parent's own finished test", () => {
  it("decides its start when it is next read after a lost response, and only reads the decision after that", async () => {
    const childId = crypto.randomUUID();
    const { id } = seed(PLACED, { parentId: PARENT, childId });
    expect(await read(id, { parentId: PARENT })).toMatchObject({ ok: true, view: { status: "completed" } });
    expect(db.rows).toEqual([{ childId, levelId: LEVEL, startSheetId: "times-facts-3", levelTestState: "not-due", pagesRequest: "same" }]);
    expect(await db.decision(id)).toEqual({ committed: true, outcome: "written" });
    await read(id, { parentId: PARENT });
    expect(commits).toBe(1);
  });

  it("replays start decisions across pauses, failures and lost acknowledgements without duplicating a start", async () => {
    const actions = fc.array(fc.constantFrom("pause", "live", "fail", "lose", "repeat", "reload"), { maxLength: 10 });
    await fc.assert(fc.asyncProperty(actions, async (steps) => {
      const childId = "33333333-3333-4333-8333-333333333333";
      const { id } = seed(PLACED, { parentId: PARENT, childId });
      const answer = { position: 0, levelId: LEVEL, topicId: "3-7", questionId: "last", boxes: ["2"], right: true,
        timeMs: 5000, awayCount: 0, awayMs: 0, answeredAt: new Date(T0).toISOString() };
      attempts.answers.set(id, [answer]);
      const snapshot = structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>;
      db = memoryWorkbookStartStore();
      db.snapshots.set(LEVEL, [snapshot]);
      db.testFamilies.add(PARENT);
      let live = false, written = false, writes = 0;
      const delivered = vi.fn();
      for (const action of [...steps, "live", "repeat", "reload"]) {
        if (action === "live" || action === "pause") {
          const changed = db.setStatus(LEVEL, action === "live" ? "live" : "retired");
          expect(changed.ok).toBe(action === "live" || !written);
          if (changed.ok) live = action === "live";
          continue;
        }
        const writer = startStore();
        const start: AttemptStartDeps = { isRushed: () => false, store: { ...writer, async commit(...args) {
          if (action === "fail") throw new Error("before commit");
          const result = await writer.commit(...args);
          if (result.status === "decided" && result.committed && !result.already) writes++;
          if (action === "lose") throw new Error("after commit");
          return result;
        } } };
        const caller = { attemptId: id, parentId: PARENT, store: attempts, bankStore: memoryBankStore(),
          start, now: () => T0, onCompleted: delivered };
        const sent = delivered.mock.calls.length;
        const view = action === "repeat" ? await submitAttemptAnswer({ ...caller, ...answer }) : await readAttempt(caller);
        expect(view).toMatchObject({ ok: true, view: { status: "completed" } });
        if (action === "repeat") expect(delivered).toHaveBeenCalledTimes(sent);
        written ||= live && action !== "fail";
        expect(writes).toBe(Number(written));
        expect(db.rows).toHaveLength(Number(written));
        expect(await db.decision(id)).toEqual(written ? { committed: true, outcome: "written" } : null);
        expect(attempts.answers.get(id)).toEqual([answer]);
      }
    }), { seed: 364, numRuns: 24, examples: [[["live", "lose", "repeat"]], [["live", "fail", "reload"]], [["pause", "reload"]]] });
  });

  it("waits for an async rushed check, and records the start when it says no", async () => {
    const { id } = seed(PLACED, { parentId: PARENT, childId: crypto.randomUUID() });
    await read(id, { parentId: PARENT }, { store: startStore(), isRushed: async () => false });
    expect(await db.decision(id)).toEqual({ committed: true, outcome: "written" });
  });

  it.each([
    { flag: "off", member: true, deferred: false },
    { flag: "on", member: false, deferred: false },
    { flag: "on", member: true, deferred: true },
  ])("defers a rushed start only within the server rollout gate (%o)", async ({ flag, member, deferred }) => {
    vi.stubEnv("REPORT_V2_ENABLED", flag);
    readTestFamily.mockReset().mockResolvedValue({ data: member ? { parent_id: PARENT } : null, error: null });
    const { id } = seed(PLACED, { parentId: PARENT, childId: crypto.randomUUID() });
    attempts.answers.set(id, Array.from({ length: 15 }, (_, position) => ({
      position, levelId: LEVEL, topicId: "3-7", questionId: `fixture-${position}`, boxes: ["1"],
      right: false, timeMs: 700, awayCount: 0, awayMs: 0, answeredAt: new Date(T0).toISOString(),
    })));
    const start = assessmentV2ServerDeps()?.start;
    if (!start) throw new Error("Missing server start policy");
    expect(await read(id, { parentId: PARENT }, { store: startStore(), isRushed: start.isRushed })).toMatchObject({ ok: true });
    expect(readTestFamily).toHaveBeenCalledTimes(flag === "on" ? 1 : 0);
    expect(commits).toBe(deferred ? 0 : 1);
  });

  it("commits a finished retake even when it was rushed", async () => {
    const childId = crypto.randomUUID();
    const { id } = seed(PLACED, { parentId: PARENT, childId });
    const retake = attempts.attempts.get(id);
    if (!retake) throw new Error("Expected a stored retake");
    retake.retakeOf = crypto.randomUUID();
    await read(id, { parentId: PARENT }, { store: startStore(), isRushed: () => true });
    expect(await db.decision(id)).toEqual({ committed: true, outcome: "written" });
  });

  it("never fails the test's answer when the start write fails, and reports the step only", async () => {
    fail = true;
    const { id } = seed(PLACED, { parentId: PARENT, childId: crypto.randomUUID() });
    expect(await read(id, { parentId: PARENT })).toMatchObject({ ok: true, view: { status: "completed" } });
    expect(events).toEqual(["workbook.v2_start_failed start"]);
    expect(await db.decision(id)).toBeNull();
    fail = false;
    await read(id, { parentId: PARENT });
    expect(await db.decision(id)).toEqual({ committed: true, outcome: "written" });
  });

  it("settles a failed start write when the parent repeats the saved final answer", async () => {
    const childId = crypto.randomUUID();
    const { id } = seed(PLACED, { parentId: PARENT, childId });
    const answer = {
      position: 0, levelId: LEVEL, topicId: "3-7", questionId: "last-question", boxes: ["3"], right: true,
      timeMs: 4000, awayCount: 0, awayMs: 0, answeredAt: new Date(T0).toISOString(),
    };
    attempts.answers.set(id, [answer]);
    const submit = () => submitAttemptAnswer({
      attemptId: id, parentId: PARENT, questionId: answer.questionId, boxes: answer.boxes, timeMs: answer.timeMs,
      store: attempts, bankStore: memoryBankStore(), now: () => T0, start: unrushedStart(),
    });

    fail = true;
    expect(await read(id, { parentId: PARENT })).toMatchObject({ ok: true, view: { status: "completed" } });
    expect(await db.decision(id)).toBeNull();
    fail = false;
    expect(await submit()).toMatchObject({ ok: true, view: { status: "completed" } });
    expect(await db.decision(id)).toEqual({ committed: true, outcome: "written" });
    expect(await submit()).toMatchObject({ ok: true, view: { status: "completed" } });
    expect(commits).toBe(2);
    expect((await attempts.readAttempt(id))?.answers).toEqual([answer]);
    expect(db.rows).toHaveLength(1);
  });

  it("defers a start on a level that is not live yet quietly, and writes it on a read after the level goes live", async () => {
    db.live.delete(LEVEL);
    const { id } = seed(PLACED, { parentId: PARENT, childId: crypto.randomUUID() });
    expect(await read(id, { parentId: PARENT })).toMatchObject({ ok: true, view: { status: "completed" } });
    expect(await settleAttemptStart(unrushedStart(), await attempts.readAttempt(id))).toEqual({ status: "deferred", reason: "not-live" });
    expect(events).toEqual([]);
    expect(await db.decision(id)).toBeNull();
    expect(db.rows).toEqual([]);
    expect(db.setStatus(LEVEL, "live")).toEqual({ ok: true });
    expect(await settleAttemptStart(unrushedStart(), await attempts.readAttempt(id)))
      .toEqual({ status: "decided", retry: false, committed: true, outcome: "written" });
    expect(await db.decision(id)).toEqual({ committed: true, outcome: "written" });
    expect(db.rows).toHaveLength(1);
    expect(events).toEqual([]);
  });

  it.each<[string, () => void]>([
    ["a live snapshot that lacks the start topic", () => db.snapshots.set(LEVEL, [{ ...(structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>), topics: [] }])],
    ["a corrupt live snapshot", () => db.snapshots.set(LEVEL, [{ ...(structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>), sheets: "corrupt" }])],
  ])("reports a refused start on %s and decides nothing", async (_case, given) => {
    given();
    const { id } = seed(PLACED, { parentId: PARENT, childId: crypto.randomUUID() });
    expect(await read(id, { parentId: PARENT })).toMatchObject({ ok: true, view: { status: "completed" } });
    expect(events).toEqual(["workbook.v2_start_failed snapshot"]);
    expect(await db.decision(id)).toBeNull();
  });
});

describe("a finished test that is claimed", () => {
  const claim = (attempt: { id: string; token: string }, parentId = PARENT, start: AttemptStartDeps = unrushedStart()) => {
    const store = memoryClaimV2Store(attempts);
    return claimAttemptV2({
      attemptId: attempt.id, token: attempt.token, parentId, emailVerified: true, body: CLAIM_BODY, store, now: () => T0,
      start: { ...start, attempts },
    });
  };

  it("decides nothing before the claim, then writes the start once when it is claimed; a claim again reads it", async () => {
    const attempt = seed(PLACED);
    await read(attempt.id, { token: attempt.token });
    expect(commits).toBe(0);
    const claimed = await claim(attempt);
    expect(claimed).toMatchObject({ ok: true, alreadyClaimed: false });
    expect(db.rows.map((r) => [r.childId, r.startSheetId])).toEqual([[claimed.ok && claimed.childId, "times-facts-3"]]);
    expect(await db.decision(attempt.id)).toEqual({ committed: true, outcome: "written" });
    expect(await claim(attempt)).toMatchObject({ ok: true, alreadyClaimed: true });
    expect(commits).toBe(1);
  });

  it("writes nothing for a Clear or a family outside the v2 test group, and records it", async () => {
    const clear = seed(CLEAR);
    await claim(clear);
    expect(await db.decision(clear.id)).toEqual({ committed: false, outcome: "clear" });
    const outside = seed(PLACED);
    await claim(outside, OTHER_PARENT);
    expect(await db.decision(outside.id)).toEqual({ committed: false, outcome: "not-test-family" });
    expect(db.rows).toEqual([]);
  });

  it("answers a committed claim as claimed when the read after it fails, and reports the step only", async () => {
    const attempt = seed(PLACED);
    const store = memoryClaimV2Store(attempts);
    const failingRead = { readAttempt: async () => { throw new Error("the database is unavailable"); } };
    const claimed = await claimAttemptV2({
      attemptId: attempt.id, token: attempt.token, parentId: PARENT, emailVerified: true, body: CLAIM_BODY, store, now: () => T0,
      start: { ...unrushedStart(), attempts: failingRead },
    });
    expect(claimed).toMatchObject({ ok: true, alreadyClaimed: false });
    expect(attempts.attempts.get(attempt.id)?.parentId).toBe(PARENT);
    expect(events).toEqual(["workbook.v2_start_failed read"]);
    expect(commits).toBe(0);
    await read(attempt.id, { parentId: PARENT });
    expect(await db.decision(attempt.id)).toEqual({ committed: true, outcome: "written" });
  });

  it("decides nothing for a rushed test (UNI-372 writes its start on a finished retake or an accepted checkout)", async () => {
    const attempt = seed(PLACED);
    expect(await claim(attempt, PARENT, { store: startStore(), isRushed: () => true })).toMatchObject({ ok: true });
    expect(commits).toBe(0);
    expect(await db.decision(attempt.id)).toBeNull();
    expect(db.rows).toEqual([]);
  });
});

describe("settleAttemptStart", () => {
  it("leaves a first start undecided when the caller omits the rush policy", async () => {
    const { id } = seed(PLACED, { parentId: PARENT, childId: crypto.randomUUID() });
    const stored = await attempts.readAttempt(id);
    expectTypeOf<{ store: WorkbookStartStore }>().not.toExtend<AttemptStartDeps>();
    const missingPolicy = unrushedStart();
    Reflect.deleteProperty(missingPolicy, "isRushed");
    expect(await settleAttemptStart(missingPolicy, stored)).toBeNull();
    expect(commits).toBe(0);
    expect(events).toEqual(["workbook.v2_start_failed start"]);
  });

  it("does nothing without the start deps, or for an attempt that is not finished and claimed", async () => {
    const owned = seed(PLACED, { parentId: PARENT, childId: crypto.randomUUID() });
    const stored = (await attempts.readAttempt(owned.id))!;
    expect(await settleAttemptStart(undefined, stored)).toBeNull();
    expect(await settleAttemptStart(unrushedStart(), null)).toBeNull();
    expect(await settleAttemptStart(unrushedStart(), { ...stored, attempt: { ...stored.attempt, status: "in_progress" } })).toBeNull();
    expect(await settleAttemptStart(unrushedStart(), { ...stored, attempt: { ...stored.attempt, childId: null, parentId: null } })).toBeNull();
    expect(commits).toBe(0);
    expect(await settleAttemptStart(unrushedStart(), stored)).toEqual({ status: "decided", retry: false, committed: true, outcome: "written" });
  });
});

it("pins the approved Level 2 bank for fresh starts and preserves a saved v1 attempt across cutover", async () => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-3");
  vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", "3-3");
  vi.stubEnv("ASSESSMENT_V2_LEVEL_2_E2", undefined);
  vi.stubEnv("SIGNUP_PAUSE_FROM", "");
  const { bankStore, ladder, freezeV2 } = await level2E2Bank();
  const store = memoryParentStartV2Store();
  const childId = "synthetic-child";
  store.children.push({ parentId: PARENT, id: childId, grade: 3 });
  const deps = { bankStore, store, now: () => T0, newSeed: () => 7, newToken: generateAttemptToken };
  const old = await startParentAttemptV2({ ...deps, parentId: PARENT, childId });
  if (!old.ok || old.status !== "in_progress") throw new Error("Expected a saved Level 2 v1 pin");
  const pinned = await ladder();
  expect(store.attempts.get(old.attemptId)?.ladderVersions).toEqual(pinned.versions);
  const answered = await submitAttemptAnswer({
    ...deps, attemptId: old.attemptId, parentId: PARENT, questionId: old.question.question.id, boxes: ["99999"], timeMs: 9000,
  });
  if (!answered.ok || answered.view.status !== "in_progress") throw new Error("Expected the next saved v1 question");
  const nextBeforeCutover = answered.view.question;
  const frozen = await freezeV2();
  const candidate = await ladder();
  expect(frozen.hash).toBe("8c84f3a2f12e494526595b96203da95dcb9188bf279ca01de307ebea9bb85375");
  const events = vi.fn();
  setProductObserver(events);
  try {
    const mismatches = [
      { content_hash: "wrong-hash" },
      { scope: "full" },
      { scope: undefined },
      { name: "other-level-2-v2" },
      { version: 3 },
    ] as const;
    for (const mismatch of mismatches) {
      const mismatchedBank = {
        ...bankStore,
        async readSnapshots(levelId: string) {
          return (await bankStore.readSnapshots(levelId)).map((snapshot) =>
            snapshot.id === frozen.snapshotId ? { ...snapshot, ...mismatch } : snapshot);
        },
      };
      const fallback = await prepareAttempt(3, { ...deps, bankStore: mismatchedBank });
      if (!fallback.ok) throw new Error(fallback.message);
      expect(fallback.attempt.rules.level2AddingGap).toBeUndefined();
      expect(fallback.attempt.ladderVersions).toEqual(pinned.versions);
    }
    expect(events).toHaveBeenCalledTimes(mismatches.length);
    expect(events).toHaveBeenCalledWith({ code: "assessment.level_2_e2_pin_mismatch", attributes: {} });
  } finally {
    setProductObserver(null);
  }

  vi.stubEnv("ASSESSMENT_V2_LEVEL_2_E2", "off");
  const disabled = await prepareAttempt(3, deps);
  if (!disabled.ok) throw new Error(disabled.message);
  expect(disabled.attempt.rules.level2AddingGap).toBeUndefined();
  expect(disabled.attempt.ladderVersions).toEqual(pinned.versions);
  vi.stubEnv("ASSESSMENT_V2_LEVEL_2_E2", undefined);
  expect(await startParentAttemptV2({ ...deps, parentId: PARENT, childId })).toMatchObject({
    attemptId: old.attemptId, resumed: true, question: nextBeforeCutover,
  });

  const guest = await startAnonymousAttempt({ ...deps, grade: 3 });
  if (!guest.ok) throw new Error(guest.message);
  expect(store.attempts.get(guest.attemptId)).toMatchObject({
    ladderVersions: candidate.versions, rules: { level2AddingGap: "e2", lowerLine: { crossing: "topic-check-e2" } }, rulesVersion: expect.stringMatching(/\/e2\/levels-2-3$/),
  });

  vi.stubEnv("ASSESSMENT_V2_LEVEL_2_E2", "off");
  const guestNext = await submitAttemptAnswer({
    ...deps, attemptId: guest.attemptId, token: guest.token, questionId: guest.question.question.id,
    boxes: candidate.answers[guest.question.question.id].boxes, timeMs: 9000,
  });
  expect(guestNext).toMatchObject({ ok: true, view: { status: "in_progress", answeredCount: 1 } });
  vi.stubEnv("ASSESSMENT_V2_LEVEL_2_E2", undefined);

  let question = nextBeforeCutover;
  for (;;) {
    const key = pinned.answers[question.question.id];
    const submitted = await submitAttemptAnswer({
      ...deps, attemptId: old.attemptId, parentId: PARENT,
      questionId: question.question.id, boxes: key.levelId === "level-2" ? key.boxes : ["99999"], timeMs: 9000,
    });
    if (!submitted.ok) throw new Error(submitted.message);
    if (submitted.view.status === "completed") break;
    if (submitted.view.status !== "in_progress") throw new Error("Expected a placement question");
    question = submitted.view.question;
  }
  const retake = await startParentAttemptV2({ ...deps, parentId: PARENT, childId });
  if (!retake.ok || retake.status !== "in_progress") throw new Error("Expected a fresh retake");
  expect(retake.resumed).toBe(false);
  expect(retake.attemptId).not.toBe(old.attemptId);
  expect(store.attempts.get(retake.attemptId)).toMatchObject({
    ladderVersions: candidate.versions, rules: { level2AddingGap: "e2", lowerLine: { crossing: "topic-check-e2" } },
  });
  expect(store.attempts.get(old.attemptId)).toMatchObject({
    result: { start: { topicId: "3-1" } }, ladderVersions: pinned.versions,
  });
});
