import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readLadderAtVersions, type LadderInput } from "@/lib/workbook-v2-bank/ladder-reader";
import type { MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";

vi.mock("server-only", () => ({}));

const { assessmentV2Access } = await import("./access-server");
const { fakeAttemptsDb, frozenBank, importAndFreeze, levelIdOf, markedDb, reorderedLastTopic } = await import("./attempt.fixtures");
const { computeAttemptV2Flags } = await import("./flags");
const { readBody, V2_BODY_MAX } = await import("./http");
const { memoryAssessmentV2Store } = await import("./memory-store");
const { readAttemptRoute, startAttemptRoute, submitAnswerRoute } = await import("./routes");
const { readAttempt, startAnonymousAttempt, submitAttemptAnswer } = await import("./service");
const { endFactsStep, readFactsStep, startFactsStep, submitFactAnswer } = await import("./facts-step");
const { supabaseAssessmentV2Store } = await import("./supabase-store");
const { assessmentV2Mode, assessmentV2Open } = await import("./switch");
const { generateAttemptToken, hashAttemptToken, verifyAttemptToken } = await import("./token");
type AssessmentV2Store = import("./types").AssessmentV2Store;
type AttemptV2View = import("./types").AttemptV2View;
type AttemptV2Result = import("./types").AttemptV2Result;
type PublicFactV2 = import("@/lib/assessment-v2").PublicFactV2;

const HOUR = 3_600_000;
const FACTS_MS = 120_000;
/** The answer to a fact as the screen shows it (the screen never gets the answer). */
const solve = ({ a, op, b }: PublicFactV2) => (op === "+" ? a + b : op === "-" ? a - b : op === "×" ? a * b : a / b);
/** The placement part of a result record: everything but the facts. */
const placementOf = (result: AttemptV2Result) => Object.fromEntries(Object.entries(result).filter(([key]) => key !== "facts"));
const T0 = Date.parse("2026-12-04T17:00:00.000Z");

/** One store under test, and its rows as the database would hold them (snake_case keys for Supabase). */
interface StoreCase { name: string; make(): { store: AssessmentV2Store; attemptRow(id: string): Record<string, unknown>; attemptCount(): number } }

const CASES: StoreCase[] = [
  {
    name: "memoryAssessmentV2Store",
    make() {
      const store = memoryAssessmentV2Store();
      return { store, attemptRow: (id) => ({ ...store.attempts.get(id) }), attemptCount: () => store.attempts.size };
    },
  },
  {
    name: "supabaseAssessmentV2Store (fake PostgREST)",
    make() {
      const fake = fakeAttemptsDb();
      return { store: supabaseAssessmentV2Store(fake.db), attemptRow: (id) => ({ ...fake.attempts.find((row) => row.id === id) }), attemptCount: () => fake.attempts.length };
    },
  },
];

let bank: MemoryBankStore;
let drafts: { two: Record<string, unknown>; three: Record<string, unknown> };
/** Each freeze again alternates level two between its reordered and its first content, so every one is a change. */
let refreezes = 0;

beforeAll(async () => {
  const built = await frozenBank();
  bank = built.bank;
  drafts = { two: built.two, three: built.three };
}, 180_000);

/** The ladder an attempt pinned, to look up the right boxes as a scripted child. */
async function pinned(store: AssessmentV2Store, id: string): Promise<LadderInput> {
  const stored = await store.readAttempt(id);
  const read = await readLadderAtVersions(bank, stored!.attempt.ladderVersions);
  if (!read.ok) throw new Error(read.problems.join("\n"));
  return read;
}

/** Boxes for a question: the key's for a level in `knows`, a wrong number otherwise. */
const boxesFor = (ladder: LadderInput, questionId: string, knows: (levelId: string) => boolean) => {
  const key = ladder.answers[questionId];
  return knows(key.levelId) ? [...key.boxes] : key.boxes.map((box, i) => (i === 0 ? `${Number(box) + 1}` : box));
};

/** A fresh store of one case, its clock and token counter, and a scripted child who answers to the end. */
function harness({ make }: StoreCase) {
  const { store, attemptRow, attemptCount } = make();
  const state = { clock: T0, tokens: 0 };
  const deps = () => ({ store, bankStore: bank, now: () => state.clock, newSeed: () => 7, newToken: () => `token-${++state.tokens}` });

  /** Answers every question until the end; `time` gives each answer's time and away facts. */
  async function finishTest(attemptId: string, token: string, knows: (levelId: string) => boolean, time: (n: number) => { timeMs: number; awayCount?: number; awayMs?: number } = () => ({ timeMs: 9000 })) {
    const ladder = await pinned(store, attemptId);
    const views: AttemptV2View[] = [];
    let view = (await readAttempt({ attemptId, token, ...deps() }));
    if (!view.ok) throw new Error(view.message);
    for (let n = 0; view.ok && view.view.status === "in_progress"; n++) {
      if (n > 400) throw new Error("the test never finished");
      const questionId = view.view.question.question.id;
      state.clock += 10_000;
      view = await submitAttemptAnswer({ attemptId, token, questionId, boxes: boxesFor(ladder, questionId, knows), ...time(n), ...deps() });
      if (!view.ok) throw new Error(view.message);
      views.push(view.view);
    }
    return views;
  }
  return { store, attemptRow, attemptCount, state, deps, finishTest };
}

// A freeze is the slow step, so one freeze again of level two serves every store: each has an attempt open across it.
it("keeps the pinned ladder and rules when a level is frozen again mid-attempt, in every store", async () => {
  const open = await Promise.all(CASES.map(async (storeCase) => {
    const h = harness(storeCase);
    const started = await startAnonymousAttempt({ grade: 4, ...h.deps() });
    if (!started.ok) throw new Error(started.message);
    const before = await h.store.readAttempt(started.attemptId);
    const ladder = await pinned(h.store, started.attemptId);
    const first = await submitAttemptAnswer({ attemptId: started.attemptId, token: "token-1", questionId: started.question.question.id, boxes: boxesFor(ladder, started.question.question.id, () => true), timeMs: 8000, ...h.deps() });
    if (!first.ok || first.view.status !== "in_progress") throw new Error("expected a next question");
    // The same child on the same seed and snapshot, never interrupted: the result the interrupted attempt must reach.
    const twin = await startAnonymousAttempt({ grade: 4, ...h.deps() });
    if (!twin.ok) throw new Error(twin.message);
    const baseline = (await h.finishTest(twin.attemptId, twin.token, () => true)).at(-1)!;
    if (baseline.status !== "completed") throw new Error("baseline not completed");
    return { h, started, before, first, baseline: baseline.result };
  }));
  await importAndFreeze(bank, ++refreezes % 2 === 1 ? reorderedLastTopic(drafts.two) : drafts.two);
  const twoId = levelIdOf(drafts.two);
  for (const { h, started, before, first, baseline } of open) {
    const after = await readAttempt({ attemptId: started.attemptId, token: "token-1", ...h.deps() });
    expect(after.ok && after.view).toEqual(first.view);
    const stored = await h.store.readAttempt(started.attemptId);
    expect(stored!.attempt.ladderVersions).toEqual(before!.attempt.ladderVersions);
    expect(stored!.attempt.rules).toEqual(before!.attempt.rules);
    const fresh = await startAnonymousAttempt({ grade: 4, ...h.deps() });
    if (!fresh.ok) throw new Error(fresh.message);
    const freshVersions = (await h.store.readAttempt(fresh.attemptId))!.attempt.ladderVersions;
    expect(freshVersions.find((v) => v.levelId === twoId)!.version).toBeGreaterThan(before!.attempt.ladderVersions.find((v) => v.levelId === twoId)!.version);
    const views = await h.finishTest(started.attemptId, "token-1", () => true);
    const last = views.at(-1)!;
    expect(last.status === "completed" && last.result).toEqual(baseline);
  }
}, 120_000);

describe.each(CASES)("attempt tracer over $name", (storeCase) => {
  let store: AssessmentV2Store;
  let attemptRow: (id: string) => Record<string, unknown>;
  let attemptCount: () => number;
  let state: { clock: number; tokens: number };
  let deps: ReturnType<typeof harness>["deps"];
  let finishTest: ReturnType<typeof harness>["finishTest"];

  beforeEach(() => {
    ({ store, attemptRow, attemptCount, state, deps, finishTest } = harness(storeCase));
  });

  it("starts with the grade only, runs to the end, and stores the placement result", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    expect(started).toMatchObject({ grade: 4, status: "in_progress", answeredCount: 0, token: "token-1", resumeUntil: new Date(T0 + 24 * HOUR).toISOString() });
    expect(Object.keys(started.question).sort()).toEqual(["boxesCount", "form", "levelId", "lowestTerms", "question", "topicId"]);
    expect(Object.keys(started.question.question).sort()).toEqual(["id", "prompt"]);
    const row = attemptRow(started.attemptId);
    expect(row.status).toBe("in_progress");
    expect(JSON.stringify(row)).not.toContain("token-1");
    const twoId = levelIdOf(drafts.two);
    const views = await finishTest(started.attemptId, "token-1", (level) => level === twoId);
    const last = views.at(-1)!;
    expect(last.status).toBe("completed");
    const read = await readAttempt({ attemptId: started.attemptId, token: "token-1", ...deps() });
    expect(read.ok && read.view).toEqual(last);
    if (last.status !== "completed") throw new Error("not completed");
    expect(last.result.answers).toHaveLength(views.length);
    expect(attemptRow(started.attemptId)).toMatchObject({ status: "completed", result: last.result });
  }, 60_000);

  it("stores team-only flags that never change the result and never appear in a response", async () => {
    const fast = await startAnonymousAttempt({ grade: 4, ...deps() });
    const slow = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!fast.ok || !slow.ok) throw new Error("start failed");
    const knows = (level: string) => level === levelIdOf(drafts.two);
    const fastViews = await finishTest(fast.attemptId, "token-1", knows, (n) => ({ timeMs: 500, awayCount: n % 2, awayMs: (n % 2) * 4000 }));
    const slowViews = await finishTest(slow.attemptId, "token-2", knows);
    const fastLast = fastViews.at(-1)!;
    const slowLast = slowViews.at(-1)!;
    if (fastLast.status !== "completed" || slowLast.status !== "completed") throw new Error("not completed");
    expect(fastLast.result).toEqual(slowLast.result);
    const stored = await store.readAttempt(fast.attemptId);
    expect(stored!.attempt.flags).toEqual(computeAttemptV2Flags(stored!.answers));
    expect(stored!.attempt.flags).toMatchObject({ tooFastCount: fastViews.length, tooFastShare: 1, totalAwayCount: Math.floor(fastViews.length / 2) });
    expect((await store.readAttempt(slow.attemptId))!.attempt.flags).toMatchObject({ tooFastCount: 0, totalAwayCount: 0 });
    const read = await readAttempt({ attemptId: fast.attemptId, token: "token-1", ...deps() });
    for (const body of [...fastViews, read.ok && read.view]) {
      expect(JSON.stringify(body)).not.toMatch(/flags|tooFast|away/i);
    }
  }, 120_000);

  it("refuses a repeated, stale or unknown question, a wrong token, and an answer after the 24-hour window", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const id = started.attemptId;
    const ladder = await pinned(store, id);
    const q1 = started.question.question.id;
    const answerQ = (questionId: string, extra: Record<string, unknown> = {}) =>
      submitAttemptAnswer({ attemptId: id, token: "token-1", questionId, boxes: ladder.answers[questionId]?.boxes ?? ["1"], timeMs: 5000, ...deps(), ...extra });
    expect(await answerQ(q1, { token: "wrong" })).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(await answerQ(q1, { token: null })).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(await readAttempt({ attemptId: id, token: generateAttemptToken(), ...deps() })).toMatchObject({ ok: false, status: 404 });
    expect(await answerQ("no-such-question")).toMatchObject({ ok: false, code: "wrong_question", status: 409 });
    expect(await answerQ(q1, { boxes: ["", ""] })).toMatchObject({ ok: false, status: 400 });
    expect(await answerQ(q1, { timeMs: -1 })).toMatchObject({ ok: false, code: "bad_request" });
    expect(await answerQ(`${q1}\0`)).toMatchObject({ ok: false, code: "bad_request", status: 400 });
    expect(await answerQ(q1, { boxes: ["1\0"] })).toMatchObject({ ok: false, code: "bad_request", status: 400 });
    const first = await answerQ(q1);
    expect(first.ok).toBe(true);
    expect(await answerQ(q1)).toMatchObject({ ok: false, code: "already_answered", status: 409 });
    expect((await store.readAttempt(id))!.answers).toHaveLength(1);
    // The window moves with each answer: 23 hours after it the test is still open, 25 hours after it is not.
    const answeredAt = state.clock;
    state.clock = answeredAt + 23 * HOUR;
    const open = await readAttempt({ attemptId: id, token: "token-1", ...deps() });
    expect(open.ok && open.view.status).toBe("in_progress");
    if (!open.ok || open.view.status !== "in_progress") throw new Error("expected open");
    state.clock = answeredAt + 25 * HOUR;
    expect(await answerQ(open.view.question.question.id)).toMatchObject({ ok: false, code: "expired", status: 410 });
    expect(attemptRow(id).status).toBe("expired");
    expect(await readAttempt({ attemptId: id, token: "token-1", ...deps() })).toMatchObject({ ok: true, view: { status: "expired", answeredCount: 1 } });
  }, 60_000);

  it("never expires an attempt whose window an answer moved after it was read", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const id = started.attemptId;
    const stale = (await store.readAttempt(id))!;
    const ladder = await pinned(store, id);
    const q1 = started.question.question.id;
    state.clock = T0 + 23 * HOUR;
    const answered = await submitAttemptAnswer({ attemptId: id, token: "token-1", questionId: q1, boxes: ladder.answers[q1].boxes, timeMs: 5000, ...deps() });
    if (!answered.ok || answered.view.status !== "in_progress") throw new Error("expected a next question");
    // Past the first window, inside the moved one: the conditional expiry refuses.
    state.clock = T0 + 25 * HOUR;
    expect(await store.expireAttempt(id, new Date(state.clock).toISOString())).toBe(false);
    expect(attemptRow(id).status).toBe("in_progress");
    // A reader that still holds the row from before the answer reads it again instead of calling it expired.
    let reads = 0;
    const lagging: AssessmentV2Store = { ...store, readAttempt: async (attemptId) => (reads++ === 0 ? structuredClone(stale) : store.readAttempt(attemptId)) };
    const read = await readAttempt({ attemptId: id, token: "token-1", ...deps(), store: lagging });
    expect(read).toEqual({ ok: true, view: answered.view });
    expect(attemptRow(id).status).toBe("in_progress");
  });

  it("stores no answer once the window has passed, and a used position or question never moves the window", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const id = started.attemptId;
    const at = (ms: number) => new Date(ms).toISOString();
    const row = (position: number, questionId: string) => ({
      position, levelId: "2", topicId: "2-1", questionId, boxes: ["1"], right: true, timeMs: 4000, awayCount: 0, awayMs: 0, answeredAt: at(T0 + HOUR),
    });
    expect(await store.insertAnswer(id, row(0, "q0"), { resumeUntil: at(T0 + 25 * HOUR), now: at(T0 + HOUR) })).toEqual({ ok: true });
    for (const clash of [row(0, "q1"), row(1, "q0")]) {
      expect(await store.insertAnswer(id, clash, { resumeUntil: at(T0 + 40 * HOUR), now: at(T0 + 2 * HOUR) })).toEqual({ ok: false, reason: "duplicate" });
    }
    expect((await store.readAttempt(id))!.attempt).toMatchObject({ resumeUntil: at(T0 + 25 * HOUR), lastAnswerAt: at(T0 + HOUR), status: "in_progress" });
    expect(await store.insertAnswer(id, row(1, "q1"), { resumeUntil: at(T0 + 50 * HOUR), now: at(T0 + 26 * HOUR) })).toEqual({ ok: false, reason: "expired" });
    expect(await store.insertAnswer(id, row(1, "q1"), { resumeUntil: at(T0 + 50 * HOUR), now: at(T0 + 26 * HOUR) })).toEqual({ ok: false, reason: "expired" });
    const after = (await store.readAttempt(id))!;
    expect(after.answers.map((a) => a.questionId)).toEqual(["q0"]);
    expect(after.attempt).toMatchObject({ status: "expired", resumeUntil: at(T0 + 25 * HOUR) });
    expect(await store.insertAnswer(crypto.randomUUID(), row(0, "q0"), { resumeUntil: at(T0), now: at(T0) })).toEqual({ ok: false, reason: "not_found" });
  });

  it("refuses a grade outside 3 to 12 and a start body with a name or an email, storing nothing", async () => {
    for (const grade of [2, 13, 4.5, "4", null]) expect(await startAnonymousAttempt({ grade, ...deps() })).toMatchObject({ ok: false, code: "bad_request" });
    const open = async () => ({ open: true, parentId: null });
    const post = (body: unknown) => new Request("https://x.invalid/api/assessment-v2/attempts", { method: "POST", body: JSON.stringify(body) });
    for (const body of [{ grade: 4, firstName: "Asha" }, { grade: 4, childName: "Asha" }, { grade: 4, email: "parent@example.com" }, { grade: 4, extra: 1 }, [4]]) {
      const response = await startAttemptRoute(post(body), open, deps);
      expect(response.status).toBe(400);
    }
    expect(attemptCount()).toBe(0);
    const response = await startAttemptRoute(post({ grade: 5 }), open, deps);
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["answeredCount", "attemptId", "grade", "question", "resumeUntil", "status", "token"]);
    const row = attemptRow(body.attemptId);
    // A column named for a name or an email may hold only a number (resume_email_count), never text.
    expect(Object.entries(row).filter(([key, value]) => /name|email/i.test(key) && typeof value !== "number")).toEqual([]);
    expect(JSON.stringify(row)).not.toMatch(/Asha|example\.com/);
  });

  /** Starts the facts step, then answers `n` facts one second apart (right or "999"), each with a browser time of 1 s. */
  async function answerFacts(attemptId: string, token: string, n: number, right: boolean) {
    const started = await startFactsStep({ attemptId, token, ...deps() });
    if (!started.ok) throw new Error(started.message);
    for (let i = 0; i < n; i++) {
      state.clock += 1000;
      const read = await readFactsStep({ attemptId, token, ...deps() });
      if (!read.ok || read.facts.status !== "running") throw new Error("the facts step is not running");
      const fact = read.facts.facts[0];
      const done = await submitFactAnswer({ attemptId, token, factId: fact.id, response: right ? String(solve(fact)) : "999", browserMs: 1000, ...deps() });
      if (!done.ok) throw new Error(done.message);
    }
  }

  it("R7: stores the facts result with the result record, and the facts never move the start or add a gap topic", async () => {
    const knows = (level: string) => level === levelIdOf(drafts.two);
    const results: AttemptV2Result[] = [];
    for (const facts of ["secure", "gaps", "none"] as const) {
      const started = await startAnonymousAttempt({ grade: 4, ...deps() });
      if (!started.ok) throw new Error(started.message);
      if (facts !== "none") await answerFacts(started.attemptId, started.token, 24, facts === "secure");
      const last = (await finishTest(started.attemptId, started.token, knows)).at(-1)!;
      if (last.status !== "completed") throw new Error("not completed");
      const read = await readAttempt({ attemptId: started.attemptId, token: started.token, ...deps() });
      expect(read.ok && read.view).toEqual(last);
      expect((await store.readAttempt(started.attemptId))!.attempt.result).toEqual(last.result);
      results.push(last.result);
    }
    const [secure, gaps, none] = results;
    expect(secure.facts).toMatchObject({ seconds: 120, elapsedMs: FACTS_MS, endedBy: "time" });
    expect(secure.facts!.answers).toHaveLength(24);
    expect(secure.facts!.operations.map((r) => [r.op, r.line, r.answered])).toEqual([["+", "secure", 6], ["-", "secure", 6], ["×", "secure", 6], ["÷", "secure", 6]]);
    expect(gaps.facts!.operations.map((r) => r.line)).toEqual(["gaps", "gaps", "gaps", "gaps"]);
    expect(gaps.facts!.operations[2].tablesMissed!.length).toBeGreaterThan(0);
    expect(none.facts).toBeNull();
    expect(placementOf(secure)).toEqual(placementOf(none));
    expect(placementOf(gaps)).toEqual(placementOf(none));
  }, 120_000);

  it("R1 and R8: the facts step runs 2 minutes on the server's clock, and its clock stops where the step ended", async () => {
    const timed = await startAnonymousAttempt({ grade: 3, ...deps() });
    const early = await startAnonymousAttempt({ grade: 12, ...deps() });
    if (!timed.ok || !early.ok) throw new Error("start failed");
    const caller = (started: typeof timed) => ({ attemptId: started.attemptId, token: started.token, ...deps() });
    expect(await readFactsStep(caller(timed))).toEqual({ ok: true, facts: { status: "not_started", seconds: 120 } });
    expect(await submitFactAnswer({ ...caller(timed), factId: "f0", response: "1" })).toMatchObject({ ok: false, code: "bad_request" });
    expect(await endFactsStep(caller(timed))).toMatchObject({ ok: false, code: "bad_request" });
    const startedAt = state.clock;
    expect(await startFactsStep(caller(timed))).toMatchObject({ ok: true, facts: { status: "running", seconds: 120, elapsedMs: 0, remainingMs: FACTS_MS } });
    expect(await startFactsStep(caller(early))).toMatchObject({ ok: true, facts: { status: "running", elapsedMs: 0 } });
    state.clock = startedAt + 60_000;
    // Starting again gives the step as it stands: the clock does not start over.
    expect(await startFactsStep(caller(timed))).toMatchObject({ ok: true, facts: { status: "running", elapsedMs: 60_000, remainingMs: 60_000 } });
    state.clock = startedAt + 47_000;
    const ended = await endFactsStep(caller(early));
    expect(ended).toEqual({ ok: true, facts: { status: "ended", seconds: 120, elapsedMs: 47_000, answered: 0, endedBy: "early" } });
    state.clock = startedAt + 52_000;
    expect(await readFactsStep(caller(early))).toEqual(ended);
    expect(await submitFactAnswer({ ...caller(early), factId: "f0", response: "1" })).toMatchObject({ ok: false, code: "not_in_progress", status: 409 });
    state.clock = startedAt + FACTS_MS;
    const timedOut = await readFactsStep(caller(timed));
    expect(timedOut).toEqual({ ok: true, facts: { status: "ended", seconds: 120, elapsedMs: FACTS_MS, answered: 0, endedBy: "time" } });
    state.clock = startedAt + FACTS_MS + 5000;
    expect(await readFactsStep(caller(timed))).toEqual(timedOut);
    expect(await endFactsStep(caller(timed))).toEqual(timedOut);
    expect(await submitFactAnswer({ ...caller(timed), factId: "f0", response: "1" })).toMatchObject({ ok: false, code: "not_in_progress" });
  });

  it("refuses a bad fact answer, a wrong token, and a write over a newer facts step", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const caller = { attemptId: started.attemptId, token: started.token, ...deps() };
    expect(await startFactsStep({ ...caller, token: "wrong" })).toMatchObject({ ok: false, code: "not_found", status: 404 });
    await startFactsStep(caller);
    for (const bad of [{ factId: "", response: "1" }, { factId: "f0", response: "1234" }, { factId: "f0", response: "x" }, { factId: "f0", response: "1", browserMs: -1 }, { factId: "f0\0", response: "1" }]) {
      expect(await submitFactAnswer({ ...caller, ...bad })).toMatchObject({ ok: false, code: "bad_request" });
    }
    expect(await submitFactAnswer({ ...caller, factId: "f3", response: "1" })).toMatchObject({ ok: false, code: "wrong_question" });
    state.clock += 1000;
    const first = await submitFactAnswer({ ...caller, factId: "f0", response: "", browserMs: 900 });
    expect(first).toMatchObject({ ok: true, facts: { status: "running", answered: 0 } });
    expect(await submitFactAnswer({ ...caller, factId: "f0", response: "4" })).toMatchObject({ ok: false, code: "already_answered" });
    const stored = (await store.readAttempt(started.attemptId))!.attempt.facts!;
    expect(stored).toMatchObject({ revision: 1, startedAt: new Date(T0).toISOString() });
    expect(stored.session.answers).toMatchObject([{ factId: "f0", response: "", correct: false, atMs: 1000, browserMs: 900 }]);
    // A write made from an older read never replaces the newer step.
    expect(await store.saveFacts(started.attemptId, { ...stored, revision: 1 }, 0)).toBe(false);
    expect(await store.saveFacts(started.attemptId, { ...stored, revision: 0 }, null)).toBe(false);
    expect((await store.readAttempt(started.attemptId))!.attempt.facts).toEqual(stored);
    const lagging: AssessmentV2Store = { ...store, readAttempt: async (id) => {
      const read = await store.readAttempt(id);
      return read && { ...read, attempt: { ...read.attempt, facts: { ...stored, revision: 0, session: { ...stored.session, answers: [] } } } };
    } };
    expect(await submitFactAnswer({ ...caller, store: lagging, factId: "f0", response: "4" })).toMatchObject({ ok: false, code: "already_answered" });
    expect((await store.readAttempt(started.attemptId))!.attempt.facts).toEqual(stored);
  });

  it("serves the routes only through the gate, by token, never with answers or flags", async () => {
    const closed = async () => ({ open: false, parentId: null });
    const open = async () => ({ open: true, parentId: null });
    const post = (body: unknown, headers: Record<string, string> = {}) => new Request("https://x.invalid/", { method: "POST", body: JSON.stringify(body), headers });
    expect((await startAttemptRoute(post({ grade: 4 }), closed, deps)).status).toBe(404);
    const started = await (await startAttemptRoute(post({ grade: 4 }), open, deps)).json();
    const id: string = started.attemptId;
    const get = (headers: Record<string, string>) => new Request("https://x.invalid/", { headers });
    expect((await readAttemptRoute(get({ authorization: `Bearer ${started.token}` }), id, closed, deps)).status).toBe(404);
    expect((await readAttemptRoute(get({}), id, open, deps)).status).toBe(404);
    expect((await readAttemptRoute(get({ authorization: `Bearer ${started.token}` }), "not-a-uuid", open, deps)).status).toBe(404);
    const viaBearer = await readAttemptRoute(get({ authorization: `Bearer ${started.token}` }), id, open, deps);
    const viaHeader = await readAttemptRoute(get({ "x-attempt-token": started.token }), id, open, deps);
    expect(viaBearer.status).toBe(200);
    expect(await viaHeader.json()).toEqual(await viaBearer.clone().json());
    const ladder = await pinned(store, id);
    const questionId: string = started.question.question.id;
    const answered = await submitAnswerRoute(post({ questionId, boxes: ladder.answers[questionId].boxes, timeMs: 4000 }, { "x-attempt-token": started.token }), id, open, deps);
    expect(answered.status).toBe(200);
    const text = await answered.text();
    const next = JSON.parse(text);
    expect(text).not.toMatch(/flags|"boxes"/);
    if (next.status === "in_progress") expect(JSON.stringify(next)).not.toContain(JSON.stringify(ladder.answers[next.question.question.id].boxes));
    expect((await submitAnswerRoute(post({ questionId, boxes: ["1"], timeMs: 4000 }, { "x-attempt-token": started.token }), id, open, deps)).status).toBe(409);
  });
});

describe("request body limit", () => {
  const streamed = (chunks: Uint8Array[], onPull?: () => void) => new Request("https://unica.test/api/assessment-v2/attempts", {
    method: "POST",
    duplex: "half",
    body: new ReadableStream<Uint8Array>({
      pull(controller) {
        onPull?.();
        const chunk = chunks.shift();
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
    }),
  } as RequestInit);
  const bytes = (n: number) => new Uint8Array(n).fill(0x61);

  it("reads a body up to the limit and an empty one", async () => {
    expect(await readBody(streamed([bytes(V2_BODY_MAX - 1), bytes(1)]))).toBe("a".repeat(V2_BODY_MAX));
    expect(await readBody(new Request("https://unica.test", { method: "POST" }))).toBe("");
  });

  it("stops reading a chunked body with no content-length at the first byte past the limit", async () => {
    let pulls = 0;
    const chunks = [bytes(V2_BODY_MAX), bytes(1), ...Array.from({ length: 50 }, () => bytes(V2_BODY_MAX))];
    const request = streamed(chunks, () => { pulls += 1; });
    expect(request.headers.get("content-length")).toBeNull();
    expect(await readBody(request)).toBeNull();
    expect(pulls).toBeLessThan(5);
  });

  it("counts UTF-8 bytes, not characters", async () => {
    const text = JSON.stringify({ email: "é".repeat(V2_BODY_MAX / 2) });
    expect(text.length).toBeLessThan(V2_BODY_MAX + 20);
    expect(new TextEncoder().encode(text).byteLength).toBeGreaterThan(V2_BODY_MAX);
    expect(await readBody(new Request("https://unica.test", { method: "POST", body: text, headers: { "content-length": "10" } }))).toBeNull();
    const fits = "é".repeat(V2_BODY_MAX / 2);
    expect(await readBody(streamed([new TextEncoder().encode(fits)]))).toBe(fits);
  });
});

describe("attempt token", () => {
  it("hashes to 64 hex characters and verifies only the same token", () => {
    const token = generateAttemptToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const hash = hashAttemptToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyAttemptToken(token, hash)).toBe(true);
    expect(verifyAttemptToken(generateAttemptToken(), hash)).toBe(false);
    expect(verifyAttemptToken("", hash)).toBe(false);
    expect(verifyAttemptToken(token, "not-a-hash")).toBe(false);
  });
});

describe("ASSESSMENT_V2_ENABLED", () => {
  it.each([
    [undefined, false, false], [undefined, true, true], ["test-only", false, false], ["test-only", true, true],
    ["on", false, true], ["on", true, true], ["off", false, false], ["off", true, false], ["ON", true, true], ["yes", false, false],
  ])("%s with marked=%s is open=%s", (value, marked, open) => {
    expect(assessmentV2Open(assessmentV2Mode({ ASSESSMENT_V2_ENABLED: value }), marked)).toBe(open);
  });

  it("opens test-only to signed-in test families and admins, and closes it to everyone else", async () => {
    const db = markedDb("parent-test", "parent-admin");
    const access = (env: Record<string, string | undefined>, parent: string | null) => assessmentV2Access(env, { signedIn: async () => parent, db });
    expect(await access({}, null)).toEqual({ open: false, parentId: null });
    expect(await access({}, "parent-real")).toEqual({ open: false, parentId: "parent-real" });
    expect(await access({}, "parent-test")).toEqual({ open: true, parentId: "parent-test" });
    expect(await access({ ASSESSMENT_V2_ENABLED: "test-only" }, "parent-admin")).toEqual({ open: true, parentId: "parent-admin" });
    expect(await access({ ASSESSMENT_V2_ENABLED: "off" }, "parent-admin")).toEqual({ open: false, parentId: null });
    expect(await access({ ASSESSMENT_V2_ENABLED: "on" }, null)).toEqual({ open: true, parentId: null });
    expect(await assessmentV2Access({}, { signedIn: async () => "parent-test", db: null })).toEqual({ open: false, parentId: "parent-test" });
  });
});
