import { testPin } from "./stored-placement.fixtures";
import fc from "fast-check";
import { isDeepStrictEqual } from "node:util";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readLadderAtVersions, type LadderInput } from "@/lib/workbook-v2-bank/ladder-reader";
import { memoryBankStore, type MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { testOnlyDraft } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { freezeTestLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { reportQuestions } from "@/lib/assessment-v2-report/findings";

vi.mock("server-only", () => ({}));

const { assessmentV2Access } = await import("./access-server");
const { fakeAttemptsDb, frozenBank, importAndFreeze, JSONB_NULL, JsonbText, levelIdOf, markedDb, reorderedLastTopic } = await import("./attempt.fixtures");
const { computeAttemptV2Flags } = await import("./flags");
const { factsRoute } = await import("./facts-route");
const { readBody, V2_BODY_MAX } = await import("./http");
const { memoryAssessmentV2Store } = await import("./memory-store");
const { queryReader, readAttemptRoute, resumePageState, startAttemptRoute, submitAnswerRoute } = await import("./routes");
const { isTwoBox } = await import("./test-screen");
const { publicResult, readAttempt, startAnonymousAttempt, submitAttemptAnswer, WRITE_TRIES } = await import("./service");
const { endFactsStep, readFactsStep, startFactsStep, submitFactAnswer: submitFactAnswerAs } = await import("./facts-step");
const { decodeFactsColumn, factsAnswerToken, isFactsDamaged, readStoredFacts } = await import("./facts-record");
const { supabaseAssessmentV2Store } = await import("./supabase-store");
const { assessmentV2Mode, assessmentV2Open } = await import("./switch");
const { generateAttemptToken, hashAttemptToken, verifyAttemptToken } = await import("./token");
type AssessmentV2Store = import("./types").AssessmentV2Store;
type AttemptV2View = import("./types").AttemptV2View;
type AttemptV2Result = import("./types").AttemptV2Result;
type FactsStepRecord = import("./types").FactsStepRecord;
type FactsSession = import("@/lib/assessment-v2").FactsSession;
type PublicFactV2 = import("@/lib/assessment-v2").PublicFactV2;
const { DEFAULT_FACTS_RULES, DEFAULT_PLACEMENT_RULES, drawFacts, endFacts, factsResult, factsResultView, parseFactResponse, startFacts, submitFact } = await import("@/lib/assessment-v2");

const HOUR = 3_600_000;
const FACTS_MS = 120_000;
/** The answer to a fact as the screen shows it (the screen never gets the answer). */
const solve = ({ a, op, b }: PublicFactV2) => (op === "+" ? a + b : op === "-" ? a - b : op === "×" ? a * b : a / b);
/** The placement part of a result record: everything but the facts. */
const placementOf = (result: AttemptV2Result) => Object.fromEntries(Object.entries(result).filter(([key]) => key !== "facts"));
const T0 = Date.parse("2026-12-04T17:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
/** A step's answer key as the writer stores one (43 base64url characters). */
const KEY = "k".repeat(43);

/** A store whose first call of `method` waits until `release()`; `entered` settles when that call arrives. Later calls pass. */
function held(store: AssessmentV2Store, method: "saveFacts" | "completeAttempt" | "readAttempt") {
  let enter = () => {};
  let release = () => {};
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let first = true;
  const call = store[method] as (...args: unknown[]) => Promise<unknown>;
  const wrapped = { ...store, [method]: async (...args: unknown[]) => {
    if (first) {
      first = false;
      enter();
      await gate;
    }
    return call(...args);
  } } as AssessmentV2Store;
  return { store: wrapped, entered, release };
}

/** A store that counts the calls of every write: facts writes, and status writes (completion, expiry, answer insert). */
function counted(store: AssessmentV2Store) {
  const writes = { facts: 0, status: 0 };
  const count = <A extends unknown[], R>(kind: keyof typeof writes, fn: (...args: A) => Promise<R>) => async (...args: A) => {
    writes[kind] += 1;
    return fn(...args);
  };
  const wrapped: AssessmentV2Store = {
    ...store, saveFacts: count("facts", store.saveFacts), completeAttempt: count("status", store.completeAttempt),
    expireAttempt: count("status", store.expireAttempt), insertAnswer: count("status", store.insertAnswer),
  };
  return { store: wrapped, writes };
}

/** One store under test, its rows as the database would hold them (snake_case keys for Supabase), and a raw write of the facts column. */
interface StoreCase {
  name: string;
  make(): {
    store: AssessmentV2Store; attemptRow(id: string): Record<string, unknown>; attemptCount(): number; setFacts(id: string, value: unknown): void; own(id: string, parentId: string): void;
    /** A raw write of the result column. */
    setResult(id: string, value: unknown): void;
    /** The PATCH queries the store sent (Supabase only). */
    patches(): URLSearchParams[] | null;
  };
}

const CASES: StoreCase[] = [
  {
    name: "memoryAssessmentV2Store",
    make() {
      const store = memoryAssessmentV2Store();
      return {
        store, attemptRow: (id) => ({ ...store.attempts.get(id) }), attemptCount: () => store.attempts.size,
        setFacts: (id, value) => Object.assign(store.attempts.get(id)!, { facts: value }),
        setResult: (id, value) => Object.assign(store.attempts.get(id)!, { result: value }),
        own: (id, parentId) => void store.attempts.set(id, { ...store.attempts.get(id)!, parentId }),
        patches: () => null,
      };
    },
  },
  {
    name: "supabaseAssessmentV2Store (fake PostgREST)",
    make() {
      const fake = fakeAttemptsDb();
      return {
        store: supabaseAssessmentV2Store(fake.db), attemptRow: (id) => ({ ...fake.attempts.find((row) => row.id === id) }), attemptCount: () => fake.attempts.length,
        setFacts: (id, value) => Object.assign(fake.attempts.find((row) => row.id === id)!, { facts: value }),
        setResult: (id, value) => Object.assign(fake.attempts.find((row) => row.id === id)!, { result: value }),
        own: (id, parentId) => void Object.assign(fake.attempts.find((row) => row.id === id)!, { parent_id: parentId }),
        patches: () => fake.patches.map((p) => p.params),
      };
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

beforeEach(() => vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-3"));
afterEach(() => vi.unstubAllEnvs());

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
  const { store, attemptRow, attemptCount, setFacts, setResult, own, patches } = make();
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
  return { store, attemptRow, attemptCount, setFacts, setResult, own, patches, state, deps, finishTest };
}

it("converges after a lost write or reply at either side of the last answer and completion", async () => {
  // Get a real reachable last question once. Every trace starts from the same pinned prefix.
  const baseline = harness(CASES[0]);
  const started = await startAnonymousAttempt({ grade: 4, ...baseline.deps() });
  if (!started.ok) throw new Error(started.message);
  const { attemptId, token } = started;
  const empty = (await baseline.store.readAttempt(attemptId))!;
  await baseline.finishTest(attemptId, token, () => true);
  const finished = (await baseline.store.readAttempt(attemptId))!;
  const last = finished.answers.at(-1)!;
  const boxes = [...(await pinned(baseline.store, attemptId)).answers[last.questionId].boxes];
  const prefix = finished.answers.slice(0, -1);
  const now = Date.parse(last.answeredAt);
  for (const lost of ["before-answer", "after-answer", "before-finish", "after-finish"] as const) {
    for (const retry of ["repeat", "reload"] as const) {
      const store = memoryAssessmentV2Store();
      store.attempts.set(attemptId, { ...empty.attempt, lastAnswerAt: prefix.at(-1)?.answeredAt ?? null,
        resumeUntil: iso(Date.parse(prefix.at(-1)?.answeredAt ?? empty.attempt.startedAt) + 24 * HOUR) });
      store.answers.set(attemptId, structuredClone(prefix));
      const caller = { attemptId, token, bankStore: bank, store, now: () => now };
      const post = (via: AssessmentV2Store) => submitAttemptAnswer({
        ...caller, store: via, questionId: last.questionId, boxes, timeMs: last.timeMs,
      });
      const fail = (at: string) => { if (at === lost) throw new Error("lost " + at); };
      await expect(post({
        ...store,
        async insertAnswer(...args) {
          fail("before-answer");
          const saved = await store.insertAnswer(...args);
          fail("after-answer");
          return saved;
        },
        async completeAttempt(...args) {
          fail("before-finish");
          const saved = await store.completeAttempt(...args);
          fail("after-finish");
          return saved;
        },
      })).rejects.toThrow("lost " + lost);
      const durable = (await store.readAttempt(attemptId))!;
      expect(durable.answers).toEqual(lost === "before-answer" ? prefix : finished.answers);
      expect(durable.attempt.result).toEqual(lost === "after-finish" ? finished.attempt.result : null);
      const recovered = retry === "repeat" ? await post(store) : await readAttempt(caller);
      if (retry === "reload" && lost === "before-answer") {
        expect(recovered).toMatchObject({ ok: true, view: { status: "in_progress", question: { question: { id: last.questionId } } } });
        expect(await post(store)).toMatchObject({ ok: true, view: { status: "completed" } });
      } else {
        expect(recovered).toMatchObject({ ok: true, view: { status: "completed" } });
      }
      const final = await store.readAttempt(attemptId);
      expect(final?.answers).toEqual(finished.answers);
      expect(final?.attempt.result).toEqual(finished.attempt.result);
      expect(await post(store)).toEqual(await readAttempt({ ...caller, now: () => now + 48 * HOUR }));
      expect(await store.readAttempt(attemptId)).toEqual(final);
      // A lost completion can be followed by a claim. Replaying the last answer must settle the start
      // with or without the pinned bank, but must not enqueue completion mail a second time.
      if (lost === "after-finish" && retry === "repeat") {
        const row = store.attempts.get(attemptId)!;
        store.attempts.set(attemptId, { ...row, parentId: "parent", childId: "child", claimedAt: iso(now) });
        for (const bankStore of [bank, memoryBankStore()]) {
          const decision = vi.fn(async () => ({ committed: false, outcome: "clear" as const }));
          const onCompleted = vi.fn();
          const view = await submitAttemptAnswer({ ...caller, bankStore, questionId: last.questionId, boxes, timeMs: last.timeMs,
            onCompleted, start: { isRushed: () => false, store: { decision, liveSnapshot: vi.fn(), commit: vi.fn() } } });
          expect(view).toMatchObject({ ok: true, view: { status: "completed" } });
          expect(decision).toHaveBeenCalledWith(attemptId);
          expect(onCompleted).not.toHaveBeenCalled();
        }
      }
    }
  }
}, 60_000);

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

it("scores a live remainder box against pinned one-box division and retries the original stored format", async () => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-3");
  const store = memoryAssessmentV2Store();
  const bankStore = memoryBankStore();
  const draft = testOnlyDraft("division-remainder");
  (draft.topics as Record<string, unknown>[]).forEach((topic, index) => {
    topic.test = Array.from({ length: 16 }, (_, offset) => {
      const quotient = 2 + 16 * index + offset;
      return {
        id: `division-${offset}`, form: "number", prompt: `${3 * quotient}÷3=`,
        entries: ["Test admin A", "Test admin B"].map((by) => ({ by, answer: [`${quotient}.0`] })),
      };
    });
  });
  const imported = await importDraft(draft, bankStore);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
  const frozen = await freezeTestLevel(bankStore, levelIdOf(draft), { frozenBy: "Test admin" });
  if (!frozen.ok) throw new Error(frozen.problems.join("\n"));

  const deps = { store, bankStore, now: () => T0, newSeed: () => 7, newToken: () => "division-token" };
  const started = await startAnonymousAttempt({ ...deps, grade: 3 });
  if (!started.ok) throw new Error(started.message);
  const caller = { ...deps, attemptId: started.attemptId, token: started.token };
  const startRow = (await store.readAttempt(started.attemptId))!;
  const ladder = await readLadderAtVersions(bankStore, startRow.attempt.ladderVersions);
  if (!ladder.ok) throw new Error(ladder.problems.join("\n"));
  const post = (questionId: string, boxes: string[]) => submitAttemptAnswer({ ...caller, questionId, boxes, timeMs: 9000 });
  const firstId = started.question.question.id;
  for (const boxes of [["", ""], ["", "1"]]) {
    expect(await post(firstId, boxes)).toMatchObject({ ok: false, code: "bad_request" });
  }
  expect((await store.readAttempt(started.attemptId))!.answers).toEqual([]);

  const quotientOf = (id: string) => String(Number(ladder.answers[id].boxes[0]));
  const quotient = quotientOf(firstId);
  let reply = await post(firstId, [quotient, "1"]);
  let finalId = firstId;
  for (let step = 0; reply.ok && reply.view.status === "in_progress" && step < 40; step++) {
    finalId = reply.view.question.question.id;
    reply = await post(finalId, [quotientOf(finalId), ""]);
  }
  expect(reply).toMatchObject({ ok: true, view: { status: "completed" } });
  const completed = (await store.readAttempt(started.attemptId))!;
  expect(completed.answers[0]).toMatchObject({ boxes: [quotient, "1"], right: false });
  const reported = reportQuestions(ladder, completed.answers);
  expect(reported.get(completed.answers[0].topicId)?.[0]).toMatchObject({ wrote: `${quotient} r 1`, answer: `${quotient}.0 r 0`, right: false });
  const lastQuotient = quotientOf(finalId);
  expect(completed.answers.at(-1)).toMatchObject({ boxes: [lastQuotient], right: true });
  for (const boxes of [[`${lastQuotient}.0`], [lastQuotient, "0"], [lastQuotient, ""]]) {
    expect(await post(finalId, boxes)).toEqual(reply);
  }
  expect((await store.readAttempt(started.attemptId))!.answers).toEqual(completed.answers);
}, 30_000);

describe.each(CASES)("attempt tracer over $name", (storeCase) => {
  let store: AssessmentV2Store;
  let attemptRow: (id: string) => Record<string, unknown>;
  let attemptCount: () => number;
  let state: { clock: number; tokens: number };
  let deps: ReturnType<typeof harness>["deps"];
  let finishTest: ReturnType<typeof harness>["finishTest"];
  let setFacts: ReturnType<typeof harness>["setFacts"];
  let setResult: ReturnType<typeof harness>["setResult"];
  let own: ReturnType<typeof harness>["own"];
  let patches: ReturnType<typeof harness>["patches"];

  beforeEach(() => {
    ({ store, attemptRow, attemptCount, setFacts, setResult, own, patches, state, deps, finishTest } = harness(storeCase));
  });

  type FactAnswerCall = Parameters<typeof submitFactAnswerAs>[0];
  /**
   * submitFactAnswer as an honest screen sends it: with the answer token of the fact it answers (its position from its
   * id), from the step as stored now, or "none" with no readable step. A call that names its token sends that one.
   */
  async function submitFactAnswer(input: Omit<FactAnswerCall, "answerToken"> & { answerToken?: unknown }) {
    if ("answerToken" in input) return submitFactAnswerAs(input as FactAnswerCall);
    const facts = (await store.readAttempt(input.attemptId))?.attempt.facts ?? null;
    const position = Number(/^f(\d+)-/.exec(String(input.factId))?.[1] ?? 0);
    const answerToken = facts && !isFactsDamaged(facts) ? factsAnswerToken(facts, input.attemptId, position) : "none";
    return submitFactAnswerAs({ ...input, answerToken });
  }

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
    // Each open view counts the two-box questions answered before it, from the stored answers (D7).
    const open = [started, ...views].filter((v): v is Extract<AttemptV2View, { status: "in_progress" }> => v.status === "in_progress");
    open.forEach((v, n) => expect(v.twoBoxAnswered).toBe(open.slice(0, n).filter((before) => isTwoBox(before.question.form)).length));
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
    const response = await startAttemptRoute(post({ grade: 3 }), open, deps);
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["answeredCount", "attemptId", "grade", "question", "resumeUntil", "status", "token", "twoBoxAnswered"]);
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
      const stored = (await store.readAttempt(started.attemptId))!.attempt.result!;
      expect(publicResult(stored)).toEqual(last.result);
      results.push(stored);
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
    expect(ended).toEqual({ ok: true, facts: { status: "ended", seconds: 120, elapsedMs: 47_000, answered: 0, position: 0, endedBy: "early" } });
    state.clock = startedAt + 52_000;
    expect(await readFactsStep(caller(early))).toEqual(ended);
    expect(await submitFactAnswer({ ...caller(early), factId: drawFacts(12, 7, 1)[0].id, response: "1" })).toMatchObject({ ok: false, code: "step_ended", status: 409 });
    state.clock = startedAt + FACTS_MS;
    const timedOut = await readFactsStep(caller(timed));
    expect(timedOut).toEqual({ ok: true, facts: { status: "ended", seconds: 120, elapsedMs: FACTS_MS, answered: 0, position: 0, endedBy: "time" } });
    state.clock = startedAt + FACTS_MS + 5000;
    expect(await readFactsStep(caller(timed))).toEqual(timedOut);
    expect(await endFactsStep(caller(timed))).toEqual(timedOut);
    expect(await submitFactAnswer({ ...caller(timed), factId: drawFacts(3, 7, 1)[0].id, response: "1" })).toMatchObject({ ok: false, code: "step_ended" });
  });

  it("refuses a bad fact answer, a wrong token, and a write over a newer facts step", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const caller = { attemptId: started.attemptId, token: started.token, ...deps() };
    const [f0, , , f3] = drawFacts(4, 7, 4);
    expect(await startFactsStep({ ...caller, token: "wrong" })).toMatchObject({ ok: false, code: "not_found", status: 404 });
    await startFactsStep(caller);
    for (const [bad, code] of [
      [{ factId: "", response: "1" }, "bad_request"], [{ factId: f0.id, response: "1234" }, "bad_answer"], [{ factId: f0.id, response: "x" }, "bad_answer"],
      [{ factId: f0.id, response: 7 }, "bad_answer"], [{ factId: f0.id, response: "1", browserMs: -1 }, "bad_request"], [{ factId: "f0 ", response: "1" }, "bad_request"],
    ] as const) {
      expect(await submitFactAnswer({ ...caller, ...bad })).toMatchObject({ ok: false, code, status: 400 });
    }
    expect(await submitFactAnswer({ ...caller, factId: f3.id, response: "1" })).toMatchObject({ ok: false, code: "not_current_fact" });
    state.clock += 1000;
    const first = await submitFactAnswer({ ...caller, factId: f0.id, response: "", browserMs: 900 });
    expect(first).toMatchObject({ ok: true, facts: { status: "running", answered: 0, position: 1 } });
    expect(await readFactsStep(caller)).toEqual(first);
    expect(await submitFactAnswer({ ...caller, factId: f0.id, response: "4" })).toMatchObject({ ok: false, code: "already_answered" });
    const stored = (await store.readAttempt(started.attemptId))!.attempt.facts as FactsStepRecord;
    expect(stored).toMatchObject({ revision: 1, startedAt: new Date(T0).toISOString() });
    expect(stored.session.answers).toEqual([{ response: "", atMs: 1000, browserMs: 900 }]);
    // A write made from an older read never replaces the newer step.
    expect(await store.saveFacts(started.attemptId, { ...stored, revision: 1 }, 0)).toBe(false);
    expect(await store.saveFacts(started.attemptId, { ...stored, revision: 0 }, null)).toBe(false);
    expect((await store.readAttempt(started.attemptId))!.attempt.facts).toEqual(stored);
    // A read that never catches up is tried WRITE_TRIES times, then refused as busy: never a wrong write.
    let reads = 0;
    const lagging: AssessmentV2Store = { ...store, readAttempt: async (id) => {
      reads += 1;
      const read = await store.readAttempt(id);
      return read && { ...read, attempt: { ...read.attempt, facts: { ...stored, revision: 0, session: { ...stored.session, answers: [] } } } };
    } };
    expect(await submitFactAnswer({ ...caller, store: lagging, factId: f0.id, response: "4" })).toMatchObject({ ok: false, code: "busy", status: 503 });
    expect(reads).toBe(1 + WRITE_TRIES);
    expect((await store.readAttempt(started.attemptId))!.attempt.facts).toEqual(stored);
  });

  it("serves the routes only through the gate, by token, never with answers or flags", async () => {
    const closed = async () => ({ open: false, parentId: null });
    const open = async () => ({ open: true, parentId: null });
    const post = (body: unknown, headers: Record<string, string> = {}) => new Request("https://x.invalid/", { method: "POST", body: JSON.stringify(body), headers });
    expect((await startAttemptRoute(post({ grade: 4 }), closed, deps)).status).toBe(404);
    const started = await (await startAttemptRoute(post({ grade: 3 }), open, deps)).json();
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

  /** An attempt stored directly (no bank): grade 4, seed 7 unless told, open until `dueMs` after T0. */
  async function bare(over: { seed?: number; dueMs?: number } = {}) {
    const token = "bare-token";
    const attemptId = await store.insertAttempt({
      accessTokenHash: hashAttemptToken(token), grade: 4, seed: over.seed ?? 7, rulesVersion: DEFAULT_PLACEMENT_RULES.version, rules: DEFAULT_PLACEMENT_RULES,
      ladderVersions: [testPin(3)], startedAt: iso(T0), resumeUntil: iso(T0 + (over.dueMs ?? 24 * HOUR)),
    });
    return { attemptId, token };
  }
  const at = (who: { attemptId: string; token: string }, ms: number) => ({ ...who, store, now: () => T0 + ms });
  const factsOf = async (attemptId: string) => (await store.readAttempt(attemptId))!.attempt.facts as FactsStepRecord | null;
  /** A finished attempt's record for tests that need one without the bank. */
  const done = (ms: number) => ({ completedAt: iso(T0 + ms), result: { facts: null } as unknown as AttemptV2Result, flags: computeAttemptV2Flags([]) });

  describe("warm-up HTTP routes", () => {
    type Action = Parameters<typeof factsRoute>[2];
    const gate = (parentId: string | null = null, open = true) => async () => ({ open, parentId });
    const request = (action: Action, body?: string, token?: string) => new Request("https://unica.test", {
      method: action === "read" ? "GET" : "POST", body, headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });

    it("requires the switch and a valid attempt token or its owner's session for every operation", async () => {
      const { attemptId, token } = await bare();
      const parentId = "11111111-2222-4333-8444-555555555555";
      own(attemptId, parentId);
      for (const action of ["read", "start", "answer", "end"] as const) {
        const body = action === "answer" ? "{}" : undefined;
        const unavailable = vi.fn(deps);
        expect((await factsRoute(request(action, body, token), attemptId, action, gate(parentId, false), unavailable)).status).toBe(404);
        expect((await factsRoute(request(action, body, token), "bad-id", action, gate(), unavailable)).status).toBe(404);
        expect(unavailable).not.toHaveBeenCalled();
        expect((await factsRoute(request(action, body, "wrong-token"), attemptId, action, gate("not-the-owner"), deps)).status).toBe(404);
      }
      expect(await factsOf(attemptId)).toBeNull();
      const unopened = await factsRoute(request("read"), attemptId, "read", gate(parentId), deps);
      expect(await unopened.json()).toEqual({ status: "not_started", seconds: 120 });

      const started = await factsRoute(request("start", undefined, token), attemptId, "start", gate(), deps);
      expect(started.status).toBe(200);
      expect(started.headers.get("cache-control")).toBe("no-store");
      const running = await started.json();
      expect(running).toMatchObject({ status: "running", elapsedMs: 0, position: 0, answerToken: expect.any(String) });
      expect(Object.keys(running.facts[0]).sort()).toEqual(["a", "b", "id", "op"]);
      const body = JSON.stringify({ factId: running.facts[0].id, response: "12", browserMs: 500, answerToken: running.answerToken });
      state.clock += 600;
      const answered = await factsRoute(request("answer", body), attemptId, "answer", gate(parentId), deps);
      expect(answered.status).toBe(200);
      expect(await answered.json()).toMatchObject({ status: "running", answered: 1, position: 1, answerToken: expect.not.stringContaining(running.answerToken) });
      expect((await factsOf(attemptId))?.session.answers).toEqual([{ response: "12", browserMs: 500, atMs: 600 }]);
      const ended = await factsRoute(request("end"), attemptId, "end", gate(parentId), deps);
      expect(await ended.json()).toEqual({ status: "ended", seconds: 120, elapsedMs: 600, answered: 1, position: 1, endedBy: "early" });
    });

    it("refuses malformed and oversized payloads before any facts write", async () => {
      const { attemptId, token } = await bare();
      const valid = { factId: "f0-2p6", response: "8", browserMs: 100, answerToken: "token" };
      const cases: { action: Action; body: string; status: number; error: string }[] = [
        ...(["start", "answer", "end"] as const).map((action) => ({ action, body: "é".repeat(V2_BODY_MAX / 2 + 1), status: 413, error: "bad_request" })),
        { action: "start", body: "{}", status: 400, error: "bad_request" },
        { action: "end", body: "{}", status: 400, error: "bad_request" },
        ...["{", "[]", ...[
          { factId: "x".repeat(21) }, { factId: "f0\0" }, { answerToken: undefined }, { answerToken: "x".repeat(65) }, { browserMs: -1 },
        ].map((change) => JSON.stringify({ ...valid, ...change }))].map((body) => ({ action: "answer" as const, body, status: 400, error: "bad_request" })),
        { action: "answer", body: JSON.stringify({ ...valid, response: "1234" }), status: 400, error: "bad_answer" },
      ];
      for (const { action, body, status, error } of cases) {
        const reply = await factsRoute(request(action, body, token), attemptId, action, gate(), deps);
        expect(reply.status).toBe(status);
        expect(await reply.json()).toMatchObject({ error });
      }
      expect(await factsOf(attemptId)).toBeNull();
    });

    it("passes each facts refusal through with its HTTP status and records a late answer after a timeout read", async () => {
      const call = (who: Awaited<ReturnType<typeof bare>>, action: Action, body?: object, via = store) =>
        factsRoute(request(action, body && JSON.stringify(body), who.token), who.attemptId, action, gate(), () => ({ ...deps(), store: via }));
      async function refused(reply: Promise<Response>, status: number, error: string) {
        const response = await reply;
        expect(response.status).toBe(status);
        expect(await response.json()).toMatchObject({ error });
      }

      const who = await bare();
      const started = await (await call(who, "start")).json();
      const answer = { factId: started.facts[0].id, response: "12", browserMs: 1100, answerToken: started.answerToken };
      await refused(call(who, "answer", { ...answer, answerToken: "wrong" }), 409, "not_current_fact");
      state.clock = T0 + FACTS_MS + 100;
      await refused(call(who, "read", undefined, { ...store, saveFacts: async () => false }), 503, "busy");
      const ended = await (await call(who, "read")).json();
      expect(ended).toEqual({ status: "ended", seconds: 120, elapsedMs: FACTS_MS, answered: 0, position: 0, endedBy: "time" });
      const saved = await call(who, "answer", answer);
      expect(saved.status).toBe(200);
      expect(await saved.json()).toEqual({ ...ended, answered: 1, position: 1 });
      await refused(call(who, "answer", answer), 409, "already_answered");
      state.clock += DEFAULT_FACTS_RULES.lateMs;
      await refused(call(who, "answer", answer), 409, "step_ended");

      const full = await bare();
      state.clock = T0 + 1000;
      const session = startFacts({ grade: 4, seed: 7, rules: { ...DEFAULT_FACTS_RULES, maxAnswers: 1 } });
      expect(await store.saveFacts(full.attemptId, { startedAt: iso(T0), revision: 0, answerKey: KEY, session }, null)).toBe(true);
      const running = await (await call(full, "read")).json();
      const only = { ...answer, factId: running.facts[0].id, answerToken: running.answerToken };
      expect((await call(full, "answer", only)).status).toBe(200);
      await refused(call(full, "answer", only), 409, "step_full");

      const finished = await bare();
      expect(await store.completeAttempt(finished.attemptId, done(1000), "any")).toBe(true);
      await refused(call(finished, "answer", answer), 409, "attempt_finished");
      const expired = await bare({ dueMs: 500 });
      await refused(call(expired, "answer", answer), 410, "attempt_expired");
      const damaged = await bare();
      setFacts(damaged.attemptId, { unreadable: true });
      await refused(call(damaged, "read"), 500, "facts_damaged");
    });
  });

  /** Answers placement questions through `via` until the test finishes, 20 ms apart; gives the last outcome. */
  async function placeToEnd(attemptId: string, token: string, via: AssessmentV2Store, extra: { reportDamagedFacts?: (id: string) => void } = {}) {
    const ladder = await pinned(store, attemptId);
    let view = await readAttempt({ attemptId, token, ...deps(), store: via, ...extra });
    for (let n = 0; view.ok && view.view.status === "in_progress"; n++) {
      if (n > 400) throw new Error("the test never finished");
      const questionId = view.view.question.question.id;
      state.clock += 20;
      view = await submitAttemptAnswer({ attemptId, token, questionId, boxes: [...ladder.answers[questionId].boxes], timeMs: 5000, ...deps(), store: via, ...extra });
    }
    return view;
  }

  for (const op of ["start", "answer", "end"] as const) {
    it(`F1: the result holds the newest facts step when a facts ${op} races the completion, in both orders`, async () => {
      for (const order of ["facts first", "completion first"] as const) {
        const started = await startAnonymousAttempt({ grade: 4, ...deps() });
        if (!started.ok) throw new Error(started.message);
        const caller = { attemptId: started.attemptId, token: started.token, ...deps() };
        const [f0, f1] = drawFacts(4, 7, 2);
        if (op !== "start") {
          await startFactsStep(caller);
          state.clock += 1000;
          expect(await submitFactAnswer({ ...caller, factId: f0.id, response: String(f0.answer) })).toMatchObject({ ok: true });
        }
        state.clock += 1000;
        // The facts call's server time is 500 ms before the completion's, so a stale facts result would show.
        const factsCaller = (via: AssessmentV2Store) => ({ ...caller, store: via, now: () => state.clock - 500 });
        const factsOp = (via: AssessmentV2Store) =>
          op === "start" ? startFactsStep(factsCaller(via))
            : op === "answer" ? submitFactAnswer({ ...factsCaller(via), factId: f1.id, response: String(f1.answer) })
              : endFactsStep(factsCaller(via));
        let completion: Awaited<ReturnType<typeof placeToEnd>>;
        if (order === "facts first") {
          const hold = held(store, "completeAttempt");
          const finishing = placeToEnd(started.attemptId, started.token, hold.store);
          await hold.entered;
          expect(await factsOp(store)).toMatchObject({ ok: true });
          hold.release();
          completion = await finishing;
        } else {
          const hold = held(store, "saveFacts");
          const pending = factsOp(hold.store);
          await hold.entered;
          completion = await placeToEnd(started.attemptId, started.token, store);
          hold.release();
          expect(await pending).toMatchObject({ ok: false, code: "attempt_finished", status: 409 });
        }
        if (!completion.ok || completion.view.status !== "completed") throw new Error("not completed");
        const row = (await store.readAttempt(started.attemptId))!.attempt;
        const facts = row.facts as FactsStepRecord | null;
        const final = row.result!.facts ?? null;
        expect(completion.view.result).toEqual(publicResult(row.result!));
        // One snapshot: the result holds exactly the stored step.
        expect(final === null).toBe(facts === null);
        if (facts && final) expect(final.answers.map((a) => [a.factId, a.atMs])).toEqual(facts.session.answers.map((a, i) => [drawFacts(4, 7, i + 1)[i].id, a.atMs]));
        const won = order === "facts first";
        if (op === "start") expect(facts === null).toBe(!won);
        if (op === "answer") expect(final!.answers).toHaveLength(won ? 2 : 1);
        if (op === "end") {
          expect(facts!.session.endedMs === null).toBe(!won);
          expect(final!.endedBy).toBe("early");
          if (won) expect(final!.elapsedMs).toBe(facts!.session.endedMs);
        }
      }
    }, 120_000);
  }

  it("F1: a completion refused WRITE_TRIES times is busy, never stored wrong; a GET or a repeat of the saved last answer then finishes it", async () => {
    for (const retry of ["GET", "repeat"] as const) {
      const started = await startAnonymousAttempt({ grade: 4, ...deps() });
      if (!started.ok) throw new Error(started.message);
      const caller = { attemptId: started.attemptId, token: started.token, ...deps() };
      let tries = 0;
      const racing: AssessmentV2Store = { ...store, completeAttempt: async () => { tries += 1; return false; } };
      expect(await placeToEnd(started.attemptId, started.token, racing)).toMatchObject({ ok: false, code: "busy", status: 503 });
      expect(tries).toBe(WRITE_TRIES);
      const saved = (await store.readAttempt(started.attemptId))!;
      expect(saved.attempt, retry).toMatchObject({ status: "in_progress", result: null });
      // The final answer is saved: its POST stored it before the busy refusal.
      const last = saved.answers.at(-1)!;
      expect(last.answeredAt, retry).toBe(iso(state.clock));
      const ladder = await pinned(store, started.attemptId);
      const answerAgain = (answer: typeof last) => submitAttemptAnswer({ ...caller, questionId: answer.questionId, boxes: [...ladder.answers[answer.questionId].boxes], timeMs: 5000 });
      const finished = retry === "GET" ? await readAttempt(caller) : await answerAgain(last);
      expect(finished, retry).toMatchObject({ ok: true, view: { status: "completed", answeredCount: saved.answers.length } });
      expect((await store.readAttempt(started.attemptId))!.answers, retry).toEqual(saved.answers);
      // Once finished, a repeat of the last answer gives the test as it stands; any other repeat is already answered.
      expect(await answerAgain(last), retry).toEqual(finished);
      expect(await answerAgain(saved.answers[0]), retry).toMatchObject({ ok: false, code: "already_answered", status: 409 });
      expect((await store.readAttempt(started.attemptId))!.answers, retry).toEqual(saved.answers);
    }
  }, 60_000);

  it("R4-2: a POST for the last question is a retry only with the same boxes as normalised and stored; another answer is already_answered and the stored one stays", async () => {
    for (const phase of ["busy", "completed"] as const) {
      const started = await startAnonymousAttempt({ grade: 4, ...deps() });
      if (!started.ok) throw new Error(started.message);
      const caller = { attemptId: started.attemptId, token: started.token, ...deps() };
      const racing: AssessmentV2Store = { ...store, completeAttempt: async () => false };
      const placed = await placeToEnd(started.attemptId, started.token, phase === "busy" ? racing : store);
      expect(placed, phase).toMatchObject(phase === "busy" ? { ok: false, code: "busy" } : { ok: true, view: { status: "completed" } });
      const saved = (await store.readAttempt(started.attemptId))!;
      const last = saved.answers.at(-1)!;
      const key = (await pinned(store, started.attemptId)).answers[last.questionId].boxes;
      const post = (boxes: string[]) => submitAttemptAnswer({ ...caller, questionId: last.questionId, boxes, timeMs: 5000 });
      // Another value (the reviewer's ["999999999"] for a one-box question), and boxes the marking cannot read.
      for (const boxes of [key.map((box, i) => (i === 0 ? (box === "999999999" ? "1" : "999999999") : box)), key.map(() => "x")]) {
        expect(await post(boxes), `${phase} ${boxes}`).toMatchObject({ ok: false, code: "already_answered", status: 409 });
        const after = (await store.readAttempt(started.attemptId))!;
        expect(after.answers, phase).toEqual(saved.answers);
        expect(after.attempt.status, phase).toBe(saved.attempt.status);
        expect(after.attempt.result, phase).toEqual(saved.attempt.result);
      }
      // The same boxes, as sent or with spaces the marking trims: the retry finishes the test or gives it as it stands.
      for (const boxes of [[...key], key.map((box) => ` ${box} `)]) {
        expect(await post(boxes), `${phase} ${boxes}`).toMatchObject({ ok: true, view: { status: "completed", answeredCount: saved.answers.length } });
        expect((await store.readAttempt(started.attemptId))!.answers, phase).toEqual(saved.answers);
      }
    }
  }, 60_000);

  it("R5: after a busy finish, an answer to another question never finishes the test; a retry on a finished test never needs the bank", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const caller = { attemptId: started.attemptId, token: started.token, ...deps() };
    const racing: AssessmentV2Store = { ...store, completeAttempt: async () => false };
    expect(await placeToEnd(started.attemptId, started.token, racing)).toMatchObject({ ok: false, code: "busy" });
    const saved = (await store.readAttempt(started.attemptId))!;
    const ladder = await pinned(store, started.attemptId);
    const last = saved.answers.at(-1)!;
    const unanswered = Object.keys(ladder.answers).find((id) => !saved.answers.some((a) => a.questionId === id))!;
    // An unrelated question with valid boxes: refused, and the test stays in progress with the same answers.
    expect(await submitAttemptAnswer({ ...caller, questionId: unanswered, boxes: [...ladder.answers[unanswered].boxes], timeMs: 5000 })).toMatchObject({ ok: false, code: "wrong_question", status: 409 });
    expect((await store.readAttempt(started.attemptId))!).toMatchObject({ attempt: { status: "in_progress", result: null }, answers: saved.answers });
    // The exact retry finishes it; then, with the pinned snapshots unreadable, the same retry gives the saved result.
    const repeat = (bankStore: typeof bank) => submitAttemptAnswer({ ...caller, bankStore, questionId: last.questionId, boxes: [...ladder.answers[last.questionId].boxes], timeMs: 5000 });
    const finished = await repeat(bank);
    expect(finished).toMatchObject({ ok: true, view: { status: "completed" } });
    const down = Object.assign(Object.create(bank) as typeof bank, { readSnapshotMeta: async () => null });
    expect(await readAttempt({ ...caller, bankStore: down })).toEqual(finished);
    expect(await repeat(down)).toEqual(finished);
    expect((await store.readAttempt(started.attemptId))!.answers).toEqual(saved.answers);
  }, 60_000);

  it("F1: a completion that adopts a facts step stored meanwhile takes the server's time again, never before that step's start", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const caller = { attemptId: started.attemptId, token: started.token, ...deps() };
    let raced = false;
    const racing: AssessmentV2Store = { ...store, completeAttempt: async (...args) => {
      if (!raced) {
        raced = true;
        state.clock += 5000;
        expect(await startFactsStep(caller)).toMatchObject({ ok: true });
      }
      return store.completeAttempt(...args);
    } };
    const finished = await placeToEnd(started.attemptId, started.token, racing);
    expect(finished).toMatchObject({ ok: true, view: { status: "completed", completedAt: iso(state.clock) } });
    const row = (await store.readAttempt(started.attemptId))!.attempt;
    expect(row.facts).toMatchObject({ startedAt: iso(state.clock), revision: 0 });
    expect(row.completedAt).toBe(iso(state.clock));
    expect(row.result!.facts).toMatchObject({ elapsedMs: 0, endedBy: "early" });
  }, 60_000);

  it("F3: an early end and an answer race in all three orders; the step stops, its answers before the stop", async () => {
    const [f0, f1] = drawFacts(4, 7, 2);
    const stopsInOrder = async (attemptId: string) => {
      const { session } = (await factsOf(attemptId))!;
      expect(session.endedMs).not.toBeNull();
      expect(session.answers.every((a) => a.atMs <= session.endedMs!)).toBe(true);
    };
    // The answer is stored while the end waits to write: the end reads again and still stops the step.
    const answerWins = await bare();
    await startFactsStep(at(answerWins, 0));
    let hold = held(store, "saveFacts");
    const end = endFactsStep({ ...at(answerWins, 2000), store: hold.store });
    await hold.entered;
    expect(await submitFactAnswer({ ...at(answerWins, 1999), factId: f0.id, response: String(f0.answer) })).toMatchObject({ ok: true });
    hold.release();
    expect(await end).toEqual({ ok: true, facts: { status: "ended", seconds: 120, elapsedMs: 2000, answered: 1, position: 1, endedBy: "early" } });
    expect(await submitFactAnswer({ ...at(answerWins, 2001), factId: f1.id, response: "4" })).toMatchObject({ ok: false, code: "step_ended" });
    await stopsInOrder(answerWins.attemptId);
    // The end is stored while the answer waits to write: the answer reads again and is refused.
    const endWins = await bare();
    await startFactsStep(at(endWins, 0));
    hold = held(store, "saveFacts");
    const answer = submitFactAnswer({ ...at(endWins, 2000), store: hold.store, factId: f0.id, response: String(f0.answer) });
    await hold.entered;
    expect(await endFactsStep(at(endWins, 2000))).toMatchObject({ ok: true, facts: { status: "ended", endedBy: "early" } });
    hold.release();
    expect(await answer).toMatchObject({ ok: false, code: "step_ended", status: 409 });
    expect((await factsOf(endWins.attemptId))!.session.answers).toEqual([]);
    await stopsInOrder(endWins.attemptId);
    // The end's read waits until an answer received later is stored: the stop comes after that answer.
    const lateRead = await bare();
    await startFactsStep(at(lateRead, 0));
    hold = held(store, "readAttempt");
    const delayed = endFactsStep({ ...at(lateRead, 2000), store: hold.store });
    await hold.entered;
    expect(await submitFactAnswer({ ...at(lateRead, 2100), factId: f0.id, response: String(f0.answer) })).toMatchObject({ ok: true });
    hold.release();
    expect(await delayed).toEqual({ ok: true, facts: { status: "ended", seconds: 120, elapsedMs: 2100, answered: 1, position: 1, endedBy: "early" } });
    await stopsInOrder(lateRead.attemptId);
  });

  it("F3: two starts that race keep the first stored start and its clock", async () => {
    const attempt = await bare();
    const hold = held(store, "saveFacts");
    const slow = startFactsStep({ ...at(attempt, 5), store: hold.store });
    await hold.entered;
    expect(await startFactsStep(at(attempt, 10))).toMatchObject({ ok: true, facts: { status: "running", elapsedMs: 0 } });
    hold.release();
    expect(await slow).toMatchObject({ ok: true, facts: { status: "running", elapsedMs: 0 } });
    expect(await factsOf(attempt.attemptId)).toMatchObject({ revision: 0, startedAt: iso(T0 + 10) });
  });

  it("F3 and F12: gives each refusal its own reason, and stores nothing for any", async () => {
    const [f0, f1] = drawFacts(4, 7, 2);
    const codes = new Set<string>();
    const refused = async (outcome: Promise<{ ok: boolean }>, code: string) => {
      expect(await outcome).toMatchObject({ ok: false, code });
      codes.add(code);
    };
    const open = await bare();
    await startFactsStep(at(open, 0));
    await refused(submitFactAnswer({ ...at(open, 100), factId: f1.id, response: String(f1.answer) }), "not_current_fact");
    expect((await factsOf(open.attemptId))!.session.answers).toEqual([]);
    const both = await Promise.all([1000, 1000].map((ms) => submitFactAnswer({ ...at(open, ms), factId: f0.id, response: "1" })));
    expect(both.filter((o) => o.ok)).toHaveLength(1);
    expect(both.find((o) => !o.ok)).toMatchObject({ code: "already_answered" });
    await refused(submitFactAnswer({ ...at(open, 1100), factId: f0.id, response: "1" }), "already_answered");
    await endFactsStep(at(open, 1200));
    await refused(submitFactAnswer({ ...at(open, 1300), factId: f1.id, response: "1" }), "step_ended");
    await refused(submitFactAnswer({ ...at(open, 1300), factId: f0.id, response: "1" }), "step_ended");
    expect((await factsOf(open.attemptId))!.session.answers).toHaveLength(1);
    const finished = await bare();
    await startFactsStep(at(finished, 0));
    expect(await store.completeAttempt(finished.attemptId, done(500), 0)).toBe(true);
    const expired = await bare({ dueMs: 2000 });
    await startFactsStep(at(expired, 0));
    for (const [who, code] of [[finished, "attempt_finished"], [expired, "attempt_expired"]] as const) {
      await refused(submitFactAnswer({ ...at(who, 3000), factId: f0.id, response: "1" }), code);
      await refused(startFactsStep(at(who, 3000)), code);
      await refused(endFactsStep(at(who, 3000)), code);
      expect((await factsOf(who.attemptId))!).toMatchObject({ revision: 0, session: { answers: [], endedMs: null } });
    }
    expect([...codes].sort()).toEqual(["already_answered", "attempt_expired", "attempt_finished", "not_current_fact", "step_ended"]);
  });

  it("F4: a finished or expired attempt reads frozen, and a stored time out never reopens", async () => {
    const [f0] = drawFacts(4, 7, 1);
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const caller = { attemptId: started.attemptId, token: started.token, ...deps() };
    await startFactsStep(caller);
    state.clock += 1000;
    await submitFactAnswer({ ...caller, factId: f0.id, response: String(f0.answer) });
    expect(await placeToEnd(started.attemptId, started.token, store)).toMatchObject({ ok: true, view: { status: "completed" } });
    const final = (await store.readAttempt(started.attemptId))!.attempt.result!.facts!;
    const frozen = await readFactsStep(caller);
    expect(frozen).toEqual({ ok: true, facts: { ...factsResultView(final), position: 1 } });
    expect(frozen).toMatchObject({ facts: { status: "ended", answered: 1, endedBy: "early" } });
    state.clock += 5000;
    expect(await readFactsStep(caller)).toEqual(frozen);
    // An attempt that expired while its step ran stops where the attempt timed out, and stays there.
    const expired = await bare({ dueMs: 2000 });
    await startFactsStep(at(expired, 1999));
    const stopped = await readFactsStep(at(expired, 2001));
    expect(stopped).toEqual({ ok: true, facts: { status: "ended", seconds: 120, elapsedMs: 1, answered: 0, position: 0, endedBy: "early" } });
    expect((await store.readAttempt(expired.attemptId))!.attempt.status).toBe("expired");
    expect(await readFactsStep(at(expired, 60_000))).toEqual(stopped);
    const longAfter = await bare({ dueMs: 10 * 60_000 });
    await startFactsStep(at(longAfter, 0));
    expect(await readFactsStep(at(longAfter, 11 * 60_000))).toEqual({ ok: true, facts: { status: "ended", seconds: 120, elapsedMs: FACTS_MS, answered: 0, position: 0, endedBy: "time" } });
    // A time out stored by an end, or by a late answer, never reopens on a lower server time.
    const timedOut = await bare();
    await startFactsStep(at(timedOut, 0));
    expect(await endFactsStep(at(timedOut, FACTS_MS + 5000))).toMatchObject({ ok: true, facts: { status: "ended", elapsedMs: FACTS_MS, endedBy: "time" } });
    expect((await factsOf(timedOut.attemptId))!.session.endedMs).toBe(FACTS_MS);
    expect(await readFactsStep(at(timedOut, FACTS_MS - 1000))).toMatchObject({ ok: true, facts: { status: "ended", elapsedMs: FACTS_MS } });
    const late = await bare();
    await startFactsStep(at(late, 0));
    expect(await submitFactAnswer({ ...at(late, FACTS_MS + 1000), factId: f0.id, response: "" })).toMatchObject({ ok: true, facts: { status: "ended" } });
    expect((await factsOf(late.attemptId))!.session.endedMs).toBe(FACTS_MS);
    expect(await readFactsStep(at(late, FACTS_MS - 20_000))).toMatchObject({ ok: true, facts: { status: "ended", elapsedMs: FACTS_MS, endedBy: "time", answered: 0, position: 1 } });
  }, 60_000);

  it("F4: an expired read holds a fact answer stored just before the expiry, frozen where the attempt timed out", async () => {
    const [f0, f1] = drawFacts(4, 7, 2);
    const attempt = await bare({ dueMs: 2000 });
    await startFactsStep(at(attempt, 0));
    expect(await submitFactAnswer({ ...at(attempt, 500), factId: f0.id, response: String(f0.answer) })).toMatchObject({ ok: true });
    const racing: AssessmentV2Store = { ...store, expireAttempt: async (id, now) => {
      expect(await submitFactAnswer({ ...at(attempt, 1500), factId: f1.id, response: String(f1.answer) })).toMatchObject({ ok: true });
      return store.expireAttempt(id, now);
    } };
    const first = await readFactsStep({ ...at(attempt, 2001), store: racing });
    expect(first).toEqual({ ok: true, facts: { status: "ended", seconds: 120, elapsedMs: 2000, answered: 2, position: 2, endedBy: "early" } });
    expect(await readFactsStep(at(attempt, 60_000))).toEqual(first);
  });

  it("R4-1: a call that sees the time up stores the stop at the limit, so a lower server time never runs the step or gives a token; the late margin still takes an answer", async () => {
    const [f0] = drawFacts(4, 7, 1);
    const LATE = DEFAULT_FACTS_RULES.lateMs;
    const timedOut = { ok: true, facts: { status: "ended", seconds: 120, elapsedMs: FACTS_MS, answered: 0, position: 0, endedBy: "time" } };
    type Who = { attemptId: string; token: string };
    // The first call that sees the time up: [name, call, its outcome, whether an answer inside the margin can still come].
    const rows: [string, (who: Who, token: string) => Promise<unknown>, object, boolean][] = [
      ["a read 100 ms past the limit", (who) => readFactsStep(at(who, FACTS_MS + 100)), timedOut, true],
      ["a start 100 ms past the limit", (who) => startFactsStep(at(who, FACTS_MS + 100)), timedOut, true],
      ["an answer with a wrong token inside the margin", (who) => submitFactAnswer({ ...at(who, FACTS_MS + 100), factId: f0.id, response: "1", answerToken: "wrong" }), { ok: false, code: "not_current_fact" }, true],
      ["an answer past the margin", (who, token) => submitFactAnswer({ ...at(who, FACTS_MS + LATE + 1), factId: f0.id, response: "1", answerToken: token }), { ok: false, code: "step_ended" }, false],
    ];
    for (const [name, first, outcome, marginOpen] of rows) {
      const who = await bare();
      const started = await startFactsStep(at(who, 0));
      if (!started.ok || started.facts.status !== "running") throw new Error("not running");
      const { answerToken } = started.facts;
      expect(await first(who, answerToken), name).toMatchObject(outcome);
      expect((await factsOf(who.attemptId))!, name).toMatchObject({ revision: 1, session: { answers: [], endedMs: FACTS_MS } });
      // The reviewer's case: a read on a server whose clock is behind, 50 ms before the limit.
      const behind = await readFactsStep(at(who, FACTS_MS - 50));
      expect(behind, name).toEqual(timedOut);
      expect(JSON.stringify(behind), name).not.toContain("answerToken");
      if (!marginOpen) continue;
      // The answer that arrived inside the margin with the token from before the time out is still stored, after the stop.
      expect(await submitFactAnswer({ ...at(who, FACTS_MS + 300), factId: f0.id, response: String(f0.answer), answerToken }), name)
        .toMatchObject({ ok: true, facts: { status: "ended", elapsedMs: FACTS_MS, answered: 1, endedBy: "time" } });
      expect((await factsOf(who.attemptId))!, name).toMatchObject({ revision: 2, session: { answers: [{ atMs: FACTS_MS + 300 }], endedMs: FACTS_MS } });
      expect(await readFactsStep(at(who, FACTS_MS - 50)), name).toMatchObject({ ok: true, facts: { status: "ended", answered: 1, endedBy: "time" } });
    }
    // An answer inside the margin as the first call stores the stop with it, in one write.
    const late = await bare();
    const started = await startFactsStep(at(late, 0));
    if (!started.ok || started.facts.status !== "running") throw new Error("not running");
    expect(await submitFactAnswer({ ...at(late, FACTS_MS + 100), factId: f0.id, response: String(f0.answer), answerToken: started.facts.answerToken })).toMatchObject({ ok: true, facts: { status: "ended", answered: 1 } });
    expect((await factsOf(late.attemptId))!).toMatchObject({ revision: 1, session: { endedMs: FACTS_MS } });
    expect(await readFactsStep(at(late, FACTS_MS - 50))).toMatchObject({ ok: true, facts: { status: "ended", endedBy: "time" } });
    // A completion on a server whose clock is behind keeps the time out a read reported (it was early before the stop was stored).
    const placed = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!placed.ok) throw new Error(placed.message);
    const caller = { attemptId: placed.attemptId, token: placed.token, store };
    const stepStart = state.clock;
    await startFactsStep({ ...caller, now: () => stepStart });
    expect(await readFactsStep({ ...caller, now: () => stepStart + FACTS_MS + 100 })).toEqual(timedOut);
    expect(await placeToEnd(placed.attemptId, placed.token, store)).toMatchObject({ ok: true, view: { status: "completed" } });
    expect(state.clock).toBeLessThan(stepStart + FACTS_MS);
    expect((await store.readAttempt(placed.attemptId))!.attempt.result!.facts).toMatchObject({ elapsedMs: FACTS_MS, endedBy: "time" });
  }, 60_000);

  it("F5: refuses another attempt's fact id at the same position for all 4 operations", async () => {
    const theirs = drawFacts(4, 7, 4);
    const seed = Array.from({ length: 200 }, (_, i) => i + 8).find((s) => drawFacts(4, s, 4).every((f, i) => f.id !== theirs[i].id))!;
    const mine = drawFacts(4, seed, 4);
    for (let position = 0; position < 4; position++) {
      const attempt = await bare({ seed });
      await startFactsStep(at(attempt, 0));
      for (let i = 0; i < position; i++) await submitFactAnswer({ ...at(attempt, (i + 1) * 1000), factId: mine[i].id, response: String(mine[i].answer) });
      expect(theirs[position].op).toBe(mine[position].op);
      const foreign = await submitFactAnswer({ ...at(attempt, 9000), factId: theirs[position].id, response: String(theirs[position].answer) });
      expect(foreign).toMatchObject({ ok: false, code: "not_current_fact" });
      expect((await factsOf(attempt.attemptId))!.session.answers).toHaveLength(position);
    }
  });

  it("F6: a finished attempt's GET and POST replies hold the facts lines, never their answers, seed or rules", async () => {
    const open = async () => ({ open: true, parentId: null });
    const post = (body: unknown, token: string) => new Request("https://x.invalid/", { method: "POST", body: JSON.stringify(body), headers: { "x-attempt-token": token } });
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const caller = { attemptId: started.attemptId as string, token: started.token as string, ...deps() };
    expect(await startFactsStep(caller)).toMatchObject({ ok: true });
    for (let i = 0; i < 6; i++) {
      state.clock += 1000;
      const read = await readFactsStep(caller);
      if (!read.ok || read.facts.status !== "running") throw new Error("not running");
      expect(read.facts.facts.every((f) => Object.keys(f).sort().join() === "a,b,id,op")).toBe(true);
      await submitFactAnswer({ ...caller, factId: read.facts.facts[0].id, response: String(solve(read.facts.facts[0])) });
    }
    const ladder = await pinned(store, caller.attemptId);
    let body: { status: string; question: typeof started.question } = started;
    for (let n = 0; body.status === "in_progress"; n++) {
      if (n > 400) throw new Error("the test never finished");
      state.clock += 20;
      const questionId = body.question.question.id;
      body = await (await submitAnswerRoute(post({ questionId, boxes: ladder.answers[questionId].boxes, timeMs: 4000 }, caller.token), caller.attemptId, open, deps)).json();
    }
    const got = await (await readAttemptRoute(new Request("https://x.invalid/", { headers: { "x-attempt-token": caller.token } }), caller.attemptId, open, deps)).json();
    const keysUnder = (value: unknown): string[] =>
      typeof value === "object" && value !== null ? Object.entries(value).flatMap(([k, v]) => [k, ...keysUnder(v)]) : [];
    for (const reply of [body, got]) {
      expect(reply.status).toBe("completed");
      expect(reply.result.facts.operations.map((o: { answered: number }) => o.answered)).toEqual([2, 2, 1, 1]);
      expect(keysUnder(reply.result.facts).filter((k) => ["answer", "answers", "response", "seed", "rules", "rulesVersion"].includes(k))).toEqual([]);
    }
    expect((await store.readAttempt(caller.attemptId))!.attempt.result!.facts!.answers).toHaveLength(6);
  }, 60_000);

  it("F7: checks the caller, then the payload, then the attempt; a refused caller writes nothing", async () => {
    const [f0] = drawFacts(4, 7, 1);
    const callers = { token: { token: "bare-token" }, "wrong token": { token: "nope" }, "no token": { token: null }, stranger: { token: null, parentId: "someone" } };
    const payloads = { good: { factId: f0.id, response: "" }, "bad answer": { factId: f0.id, response: "xyz" }, "bad id": { factId: "", response: "1" } };
    const expected = { "not started": ["bad_request", 0, 0], running: [true, 1, 0], ended: ["step_ended", 0, 0], finished: ["attempt_finished", 0, 0], due: ["attempt_expired", 0, 1] } as const;
    for (const [state, [goodCode, factsWrites, statusWrites]] of Object.entries(expected)) {
      for (const [who, credentials] of Object.entries(callers)) {
        for (const [payload, body] of Object.entries(payloads)) {
          const attempt = await bare({ dueMs: state === "due" ? 2000 : undefined });
          if (state !== "not started") await startFactsStep(at(attempt, 0));
          if (state === "ended") await endFactsStep(at(attempt, 500));
          if (state === "finished") await store.completeAttempt(attempt.attemptId, done(500), 0);
          const { store: watched, writes } = counted(store);
          const caller = { attemptId: attempt.attemptId, ...credentials, store: watched, now: () => T0 + 3000 };
          const outcome = await submitFactAnswer({ ...caller, ...body });
          const row = `${state} / ${who} / ${payload}`;
          if (who !== "token") {
            expect(outcome, row).toMatchObject({ ok: false, code: "not_found", status: 404 });
            for (const call of [startFactsStep, endFactsStep, readFactsStep]) expect(await call(caller), row).toMatchObject({ code: "not_found" });
            expect(writes, row).toEqual({ facts: 0, status: 0 });
          } else if (payload !== "good") {
            expect(outcome, row).toMatchObject({ ok: false, code: payload === "bad answer" ? "bad_answer" : "bad_request", status: 400 });
            expect(writes, row).toEqual({ facts: 0, status: 0 });
          } else {
            expect(goodCode === true ? outcome.ok : !outcome.ok && outcome.code, row).toBe(goodCode);
            expect(writes, row).toEqual({ facts: factsWrites, status: statusWrites });
          }
        }
      }
    }
  });

  it("F9: a damaged facts column is never read as not started, stops facts writes, and never stops the placement", async () => {
    const [f0] = drawFacts(4, 7, 1);
    const valid = { startedAt: iso(T0), revision: 0, session: startFacts({ grade: 4, seed: 7 }), answerKey: KEY };
    const badAnswer = { ...valid, session: { ...valid.session, answers: [{ response: 7, atMs: 1, browserMs: null }] } };
    for (const [name, value, kind] of [["SQL null", null, "none"], ["a valid step", valid, "valid"], ["{}", {}, "damaged"], ["42", 42, "damaged"], ["a step with a bad answer", badAnswer, "damaged"]] as const) {
      const attempt = await bare();
      setFacts(attempt.attemptId, structuredClone(value));
      const { store: watched, writes } = counted(store);
      const caller = { attemptId: attempt.attemptId, token: attempt.token, store: watched, now: () => T0 + 1000 };
      const read = await readFactsStep(caller);
      if (kind === "damaged") {
        expect((await store.readAttempt(attempt.attemptId))!.attempt.facts, name).toEqual({ damaged: true });
        expect(read, name).toMatchObject({ ok: false, code: "facts_damaged" });
        expect(await startFactsStep(caller), name).toMatchObject({ ok: false, code: "facts_damaged" });
        expect(await submitFactAnswer({ ...caller, factId: f0.id, response: "1" }), name).toMatchObject({ ok: false, code: "facts_damaged" });
        expect(await endFactsStep(caller), name).toMatchObject({ ok: false, code: "facts_damaged" });
        expect(writes, name).toEqual({ facts: 0, status: 0 });
      } else if (kind === "none") {
        expect(read, name).toEqual({ ok: true, facts: { status: "not_started", seconds: 120 } });
      } else {
        expect((await store.readAttempt(attempt.attemptId))!.attempt.facts, name).toEqual(valid);
        expect(read, name).toMatchObject({ ok: true, facts: { status: "running", elapsedMs: 1000 } });
      }
    }
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    setFacts(started.attemptId, 42);
    const reports: unknown[][] = [];
    const finished = await placeToEnd(started.attemptId, started.token, store, { reportDamagedFacts: (...args) => reports.push(args) });
    expect(finished).toMatchObject({ ok: true, view: { status: "completed", result: { facts: null } } });
    expect((await store.readAttempt(started.attemptId))!.attempt.result!.facts).toBeNull();
    expect(reports).toEqual([[started.attemptId]]);
  }, 60_000);

  it("R1 and R2: a column the writer cannot make reads as damaged in the store, and the placement still finishes without it", async () => {
    const answered = (session: FactsSession, atMs: number) => {
      const fact = drawFacts(session.grade, session.seed, session.answers.length + 1, session.rules).at(-1)!;
      const done = submitFact(session, { factId: fact.id, response: String(fact.answer), atMs });
      if (!done.ok) throw new Error(done.reason);
      return done.session;
    };
    const fresh = startFacts({ grade: 4, seed: 7 });
    const rows: Record<string, unknown> = {
      "R2-1: a start of +275760-09-13 with an answer at 1 ms": { startedAt: "+275760-09-13T00:00:00.000Z", revision: 1, session: { ...fresh, answers: [{ response: "", atMs: 1, browserMs: null }] }, answerKey: KEY },
      "R2-3: no answers, revision 0 and a stop at 1000 ms": { startedAt: iso(T0), revision: 0, session: { ...fresh, endedMs: 1000 }, answerKey: KEY },
      "R2-4: a session on seed 8 for an attempt on seed 7": { startedAt: iso(T0), revision: 1, session: answered(startFacts({ grade: 4, seed: 8 }), 1000), answerKey: KEY },
      "R2-4: a Grade 3 session for a Grade 4 attempt": { startedAt: iso(T0), revision: 0, session: startFacts({ grade: 3, seed: 7 }), answerKey: KEY },
      "R1: the revision 2^53": { startedAt: iso(T0), revision: 2 ** 53, session: fresh, answerKey: KEY },
      "R3-4: rules of 10^12 seconds holding a stop at 8.64e15 ms": { startedAt: iso(T0), revision: 1, session: { ...fresh, rules: { ...fresh.rules, seconds: 8.64e12 }, endedMs: 8.64e15 }, answerKey: KEY },
      "R3-5: rules of 10,000 answers holding 10,000 skips": {
        startedAt: iso(T0), revision: 10_000, answerKey: KEY,
        session: { ...fresh, rules: { ...fresh.rules, maxAnswers: 10_000, noRepeatWithin: 1 }, answers: Array.from({ length: 10_000 }, () => ({ response: "", atMs: 0, browserMs: null })) },
      },
      "R3: a step with no answer key": { startedAt: iso(T0), revision: 0, session: fresh },
    };
    for (const [name, value] of Object.entries(rows)) {
      const started = await startAnonymousAttempt({ grade: 4, ...deps() });
      if (!started.ok) throw new Error(started.message);
      setFacts(started.attemptId, structuredClone(value));
      expect((await store.readAttempt(started.attemptId))!.attempt.facts, name).toEqual({ damaged: true });
      expect(await readFactsStep({ attemptId: started.attemptId, token: started.token, ...deps() }), name).toMatchObject({ ok: false, code: "facts_damaged" });
      const reports: string[] = [];
      const finished = await placeToEnd(started.attemptId, started.token, store, { reportDamagedFacts: (id) => void reports.push(id) });
      expect(finished, name).toMatchObject({ ok: true, view: { status: "completed", result: { facts: null } } });
      expect(reports, name).toEqual([started.attemptId]);
    }
  }, 120_000);

  it("R2-1: a completion never throws on a facts time a Date cannot hold; it takes the server's time", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    // A store that hands the service a decoded step (stored at revision 1, an early end at 1000 ms) whose start, plus
    // that stop, is past the Date range: the floor leaves that time out instead of throwing on every retry.
    setFacts(started.attemptId, { startedAt: iso(T0), revision: 1, session: endFacts(startFacts({ grade: 4, seed: 7 }), 1000), answerKey: KEY });
    const far: AssessmentV2Store = { ...store, readAttempt: async (id) => {
      const read = await store.readAttempt(id);
      const facts = read?.attempt.facts as FactsStepRecord | null;
      return read && facts ? { ...read, attempt: { ...read.attempt, facts: { ...facts, startedAt: "+275760-09-13T00:00:00.000Z" } } } : read;
    } };
    const finished = await placeToEnd(started.attemptId, started.token, far);
    expect(finished).toMatchObject({ ok: true, view: { status: "completed", completedAt: iso(state.clock) } });
  }, 60_000);

  it("R2-2: a revision stored as 1.0 guards every write and the completion as 1 (a jsonb number), never busy", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const caller = { attemptId: started.attemptId, token: started.token, store, now: () => T0 + 2000 };
    const [f0, f1] = drawFacts(4, 7, 2);
    /** The column at this revision, written `<n>.0` where the store keeps the text (the Supabase fake), else as the number. */
    const stored = (record: FactsStepRecord) => {
      const text = JSON.stringify(record).replace(`"revision":${record.revision},`, `"revision":${record.revision}.0,`);
      expect(text).toContain(`"revision":${record.revision}.0,`);
      return storeCase.name.startsWith("supabase") ? new JsonbText(text) : record;
    };
    const one = submitFact(startFacts({ grade: 4, seed: 7 }), { factId: f0.id, response: String(f0.answer), atMs: 1000 });
    if (!one.ok) throw new Error(one.reason);
    setFacts(started.attemptId, stored({ startedAt: iso(T0), revision: 1, session: one.session, answerKey: KEY }));
    expect(await readFactsStep(caller)).toMatchObject({ ok: true, facts: { status: "running", answered: 1 } });
    expect(await submitFactAnswer({ ...caller, factId: f1.id, response: String(f1.answer) })).toMatchObject({ ok: true, facts: { answered: 2 } });
    const two = (await factsOf(started.attemptId))!;
    expect(two.revision).toBe(2);
    setFacts(started.attemptId, stored(two));
    const finished = await placeToEnd(started.attemptId, started.token, store);
    expect(finished).toMatchObject({ ok: true, view: { status: "completed" } });
    expect((await store.readAttempt(started.attemptId))!.attempt.result!.facts!.answers).toHaveLength(2);
    const sent = patches();
    if (sent) {
      const guards = sent.map((params) => [params.get("facts->revision"), params.has("facts->>revision")]);
      expect(guards.filter(([revision]) => revision !== null)).toEqual([["eq.1", false], ["eq.2", false]]);
    }
  }, 60_000);

  it.runIf(storeCase.name.startsWith("supabase"))("R3-1: a revision Postgres keeps as 1.00000000000000001 is damaged, never busy; 1.000 still guards as 1", async () => {
    const [f0, f1] = drawFacts(4, 7, 2);
    const one = submitFact(startFacts({ grade: 4, seed: 7 }), { factId: f0.id, response: String(f0.answer), atMs: 1000 });
    if (!one.ok) throw new Error(one.reason);
    const textAt = (revision: string) => {
      const text = JSON.stringify({ startedAt: iso(T0), revision: 1, session: one.session, answerKey: KEY }).replace('"revision":1,', `"revision":${revision},`);
      expect(text).toContain(`"revision":${revision},`);
      return new JsonbText(text);
    };
    // JSON.parse rounds it to 1, but the jsonb guard `facts->revision=eq.1` matches no row: every write would be busy.
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const caller = { attemptId: started.attemptId, token: started.token, store, now: () => T0 + 2000 };
    setFacts(started.attemptId, textAt("1.00000000000000001"));
    expect((await store.readAttempt(started.attemptId))!.attempt.facts).toEqual({ damaged: true });
    expect(await readFactsStep(caller)).toMatchObject({ ok: false, code: "facts_damaged" });
    expect(await submitFactAnswer({ ...caller, factId: f1.id, response: String(f1.answer) })).toMatchObject({ ok: false, code: "facts_damaged" });
    expect(await placeToEnd(started.attemptId, started.token, store)).toMatchObject({ ok: true, view: { status: "completed", result: { facts: null } } });
    for (const revision of ["1.000", "1"]) {
      const open = await bare();
      setFacts(open.attemptId, textAt(revision));
      expect(await submitFactAnswer({ ...at(open, 2000), factId: f1.id, response: String(f1.answer) }), revision).toMatchObject({ ok: true, facts: { answered: 2 } });
    }
    for (const revision of ["1.5", "10e-1", "01", "-1", "1.00000000000000001"]) {
      const open = await bare();
      setFacts(open.attemptId, textAt(revision));
      expect((await store.readAttempt(open.attemptId))!.attempt.facts, revision).toEqual({ damaged: true });
    }
  }, 60_000);

  it("R3-3: a stored facts result outside the writer's bounds reads as facts: null, never a throw; the placement result stays", async () => {
    const [f0] = drawFacts(4, 7, 1);
    const answered = submitFact(startFacts({ grade: 4, seed: 7 }), { factId: f0.id, response: String(f0.answer), atMs: 1000 });
    if (!answered.ok) throw new Error(answered.reason);
    const valid = factsResult(answered.session, 2000);
    const line = valid.operations[0];
    const rows: Record<string, unknown> = {
      "{}": {}, "42": 42, "a list": [], "text": "facts",
      "operations an object": { ...valid, operations: {} },
      "a line answered as text": { ...valid, operations: [{ ...line, answered: "1" }, ...valid.operations.slice(1)] },
      "a line with more right than answered": { ...valid, operations: [{ ...line, correct: line.answered + 1 }, ...valid.operations.slice(1)] },
      "three lines": { ...valid, operations: valid.operations.slice(0, 3) },
      "lines out of order": { ...valid, operations: [...valid.operations].reverse() },
      "seconds 10^12": { ...valid, seconds: 1e12 },
      "endedBy another word": { ...valid, endedBy: "never" },
      "601 answers": { ...valid, answers: Array.from({ length: 601 }, () => valid.answers[0]) },
      "an answer with a fact id that is not its id": { ...valid, answers: [{ ...valid.answers[0], factId: "f9-1p1" }] },
      "an extra key": { ...valid, note: 1 },
    };
    for (const [name, facts] of [...Object.entries(rows), ["null", null], ["valid", valid]] as [string, unknown][]) {
      const attempt = await bare();
      expect(await store.completeAttempt(attempt.attemptId, done(500), "any")).toBe(true);
      setResult(attempt.attemptId, { marker: "placement", facts: structuredClone(facts) });
      const kept = name === "valid" ? valid : null;
      expect((await store.readAttempt(attempt.attemptId))!.attempt.result, name).toEqual({ marker: "placement", facts: kept });
      const view = await readAttempt({ ...at(attempt, 3000), bankStore: bank });
      expect(view, name).toMatchObject({ ok: true, view: { status: "completed", result: { marker: "placement", facts: kept && { seconds: 120, elapsedMs: 2000 } } } });
      expect(await readFactsStep(at(attempt, 3000)), name).toMatchObject({ ok: true, facts: { status: "ended", answered: kept ? 1 : 0 } });
    }
  });

  it("F12: an answer sent before the answer before it is stored is refused and stores nothing, even when its read comes after that save", async () => {
    const [f0, f1, f2] = drawFacts(4, 7, 3);
    const attempt = await bare();
    const started = await startFactsStep(at(attempt, 0));
    if (!started.ok || started.facts.status !== "running") throw new Error("not running");
    const firstToken = started.facts.answerToken;
    // The first answer arrives at 1000 ms and waits at its save; the second arrives at 1001 ms, before that save is
    // stored, but its read runs after it: it holds only the token the screen had, the first fact's.
    const hold = held(store, "saveFacts");
    const first = submitFactAnswerAs({ ...at(attempt, 1000), store: hold.store, factId: f0.id, response: String(f0.answer), answerToken: firstToken });
    await hold.entered;
    // The second request starts while the first save is still held, and waits at its own read.
    const readHold = held(store, "readAttempt");
    const overlapping = submitFactAnswerAs({ ...at(attempt, 1001), store: readHold.store, factId: f1.id, response: String(f1.answer), answerToken: firstToken });
    await readHold.entered;
    hold.release();
    const saved = await first;
    if (!saved.ok || saved.facts.status !== "running") throw new Error("the first answer was not saved");
    readHold.release();
    expect(await overlapping).toMatchObject({ ok: false, code: "not_current_fact", status: 409 });
    expect(await submitFactAnswerAs({ ...at(attempt, 1001), factId: f1.id, response: String(f1.answer), answerToken: firstToken })).toMatchObject({ ok: false, code: "not_current_fact", status: 409 });
    expect(await submitFactAnswerAs({ ...at(attempt, 1001), factId: f1.id, response: String(f1.answer), answerToken: "" })).toMatchObject({ ok: false, code: "bad_request" });
    expect(await factsOf(attempt.attemptId)).toMatchObject({ revision: 1, session: { answers: [{ atMs: 1000 }] } });
    // Another attempt's token for the same position never works.
    const other = await bare();
    const otherStarted = await startFactsStep(at(other, 0));
    if (!otherStarted.ok || otherStarted.facts.status !== "running") throw new Error("not running");
    expect(await submitFactAnswerAs({ ...at(attempt, 1500), factId: f1.id, response: "1", answerToken: otherStarted.facts.answerToken })).toMatchObject({ ok: false, code: "not_current_fact" });
    // The sequential path: the token from the reply that stored the first answer.
    const second = await submitFactAnswerAs({ ...at(attempt, 2000), factId: f1.id, response: String(f1.answer), answerToken: saved.facts.answerToken });
    if (!second.ok || second.facts.status !== "running") throw new Error("the second answer was not saved");
    expect((await factsOf(attempt.attemptId))!.session.answers.map((a) => a.atMs)).toEqual([1000, 2000]);
    // A late answer inside the margin after the time out, with the token of the last running view.
    const late = await submitFactAnswerAs({ ...at(attempt, FACTS_MS + 1000), factId: f2.id, response: String(f2.answer), answerToken: second.facts.answerToken });
    expect(late).toMatchObject({ ok: true, facts: { status: "ended", endedBy: "time", answered: 3 } });
    expect(late.ok && "answerToken" in late.facts).toBe(false);
    // A read gives the token of the fact the step is on, and only while it runs.
    const runningRead = await readFactsStep(at(other, 1000));
    expect(runningRead.ok && runningRead.facts.status === "running" && runningRead.facts.answerToken).toBe(otherStarted.facts.answerToken);
  });

  it("F9: a finished test whose result holds no facts reads as a step that ended before it ran; a failing report never stops it", async () => {
    let handled = false;
    const reporters = {
      "no step": undefined,
      "damaged, the report throws": () => { throw new Error("report down"); },
      "damaged, the report rejects": () => {
        const sent = Promise.reject(new Error("report down"));
        const then = sent.then.bind(sent);
        sent.then = ((...args: Parameters<typeof then>) => { handled = true; return then(...args); }) as typeof sent.then;
        return sent;
      },
    };
    for (const [name, report] of Object.entries(reporters)) {
      const started = await startAnonymousAttempt({ grade: 4, ...deps() });
      if (!started.ok) throw new Error(started.message);
      if (report) setFacts(started.attemptId, 42);
      const finished = await placeToEnd(started.attemptId, started.token, store, { reportDamagedFacts: report as (id: string) => void });
      expect(finished, name).toMatchObject({ ok: true, view: { status: "completed", result: { facts: null } } });
      const caller = { attemptId: started.attemptId, token: started.token, ...deps() };
      expect(await readFactsStep(caller), name).toEqual({ ok: true, facts: { status: "ended", seconds: 120, elapsedMs: 0, answered: 0, position: null, endedBy: "early" } });
      expect(await startFactsStep(caller), name).toMatchObject({ ok: false, code: "attempt_finished" });
    }
    expect(handled).toBe(true);
  }, 60_000);

  it.runIf(storeCase.name.startsWith("supabase"))("F9: a JSON null in the facts column is damaged, never no step, and the placement still finishes", async () => {
    const attempt = await bare();
    setFacts(attempt.attemptId, JSONB_NULL);
    expect((await store.readAttempt(attempt.attemptId))!.attempt.facts).toEqual({ damaged: true });
    expect(await readFactsStep(at(attempt, 1000))).toMatchObject({ ok: false, code: "facts_damaged" });
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    setFacts(started.attemptId, JSONB_NULL);
    expect(await placeToEnd(started.attemptId, started.token, store)).toMatchObject({ ok: true, view: { status: "completed", result: { facts: null } } });
  }, 60_000);

  it("F1: a completion is never dated before a facts answer or stop it holds, stored by a server with a later clock, on its first write or a retry", async () => {
    const [f0] = drawFacts(4, 7, 1);
    // Facts calls whose server time is 10 minutes ahead of the completion's: [call, ms after that time]. latestMs is
    // the step's latest stored time (its last answer or its stop, whichever is later).
    const rows = {
      "an answer": { calls: [["start", 0], ["answer", 60_000]], latestMs: 60_000 },
      "an early end after an answer": { calls: [["start", 0], ["answer", 30_000], ["end", 60_000]], latestMs: 60_000 },
      "a late answer after a stored time out": { calls: [["start", 0], ["end", FACTS_MS + 500], ["answer", FACTS_MS + 2000]], latestMs: FACTS_MS + 2000 },
    } as const;
    for (const [name, { calls, latestMs }] of Object.entries(rows)) {
      for (const path of ["first write", "retry"] as const) {
        const started = await startAnonymousAttempt({ grade: 4, ...deps() });
        if (!started.ok) throw new Error(started.message);
        const aheadMs = state.clock + 10 * 60_000;
        const runFacts = async () => {
          for (const [call, ms] of calls) {
            const caller = { attemptId: started.attemptId, token: started.token, store, now: () => aheadMs + ms };
            const outcome = call === "start" ? await startFactsStep(caller) : call === "end" ? await endFactsStep(caller) : await submitFactAnswer({ ...caller, factId: f0.id, response: String(f0.answer) });
            expect(outcome, `${name} / ${path} / ${call}`).toMatchObject({ ok: true });
          }
        };
        let raced = false;
        const racing: AssessmentV2Store = { ...store, completeAttempt: async (...args) => {
          if (!raced) {
            raced = true;
            await runFacts();
          }
          return store.completeAttempt(...args);
        } };
        if (path === "first write") await runFacts();
        const finished = await placeToEnd(started.attemptId, started.token, path === "retry" ? racing : store);
        const row = (await store.readAttempt(started.attemptId))!.attempt;
        const label = `${name} / ${path}`;
        expect(state.clock, label).toBeLessThan(aheadMs);
        expect(finished, label).toMatchObject({ ok: true, view: { status: "completed", completedAt: iso(aheadMs + latestMs) } });
        expect(row.completedAt, label).toBe(iso(aheadMs + latestMs));
        const { session } = row.facts as FactsStepRecord;
        expect(Math.max(session.answers.at(-1)!.atMs, session.endedMs ?? 0), label).toBe(latestMs);
        expect(row.result!.facts!.answers, label).toHaveLength(1);
      }
    }
  }, 120_000);

  it("F4: the attempt's status comes before its facts column, so a facts view never conflicts with the next call", async () => {
    const [f0] = drawFacts(4, 7, 1);
    const noStep = { status: "ended", seconds: 120, elapsedMs: 0, answered: 0, endedBy: "early" };
    const columns = { none: null, valid: { startedAt: iso(T0), revision: 0, session: startFacts({ grade: 4, seed: 7 }), answerKey: KEY }, damaged: 42 };
    type Want = { read: string | Record<string, unknown>; start: string; submit: string; end: string };
    const closed = (read: Want["read"], code: string): Want => ({ read, start: code, submit: code, end: code });
    // Every call at 3000 ms; an expired attempt was due at 2000 ms, a completed one finished at 500 ms.
    const want: Record<"in_progress" | "expired" | "completed", Record<keyof typeof columns, Want>> = {
      in_progress: {
        none: { read: { status: "not_started", seconds: 120 }, start: "ok", submit: "bad_request", end: "bad_request" },
        valid: { read: { status: "running", elapsedMs: 3000 }, start: "ok", submit: "ok", end: "ok" },
        damaged: closed("facts_damaged", "facts_damaged"),
      },
      expired: {
        none: closed(noStep, "attempt_expired"),
        valid: closed({ ...noStep, elapsedMs: 2000 }, "attempt_expired"),
        damaged: closed(noStep, "attempt_expired"),
      },
      completed: {
        none: closed(noStep, "attempt_finished"),
        valid: closed({ ...noStep, elapsedMs: 500 }, "attempt_finished"),
        damaged: closed(noStep, "attempt_finished"),
      },
    };
    type FactsCaller = Parameters<typeof readFactsStep>[0];
    const calls: Record<keyof Want, (caller: FactsCaller) => ReturnType<typeof readFactsStep>> = {
      read: readFactsStep, start: startFactsStep, end: endFactsStep,
      submit: (caller) => submitFactAnswer({ ...caller, factId: f0.id, response: String(f0.answer) }),
    };
    for (const [status, byColumn] of Object.entries(want)) {
      for (const [column, expected] of Object.entries(byColumn) as [keyof typeof columns, Want][]) {
        for (const [call, run] of Object.entries(calls) as [keyof Want, (typeof calls)[keyof Want]][]) {
          const attempt = await bare({ dueMs: status === "expired" ? 2000 : undefined });
          setFacts(attempt.attemptId, structuredClone(columns[column]));
          if (status === "completed") expect(await store.completeAttempt(attempt.attemptId, done(500), "any")).toBe(true);
          const outcome = await run(at(attempt, 3000));
          const label = `${status} / ${column} / ${call}`;
          const got = expected[call];
          if (call !== "read") expect(outcome.ok ? "ok" : outcome.code, label).toBe(got);
          else expect(outcome, label).toMatchObject(typeof got === "string" ? { ok: false, code: got } : { ok: true, facts: got });
        }
      }
    }
  });

  it("F9: only the completion whose write is stored reports a damaged facts column; a busy one never does", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    setFacts(started.attemptId, 42);
    const reports: string[] = [];
    const reportDamagedFacts = (id: string) => void reports.push(id);
    const refusing: AssessmentV2Store = { ...store, completeAttempt: async () => false };
    expect(await placeToEnd(started.attemptId, started.token, refusing, { reportDamagedFacts })).toMatchObject({ ok: false, code: "busy" });
    expect(reports).toEqual([]);
    // Two reads finish from the same damaged row: the first waits at its write while the second's is stored.
    const caller = { attemptId: started.attemptId, token: started.token, ...deps(), reportDamagedFacts };
    const hold = held(store, "completeAttempt");
    const first = readAttempt({ ...caller, store: hold.store });
    await hold.entered;
    const second = await readAttempt(caller);
    hold.release();
    expect(second).toMatchObject({ ok: true, view: { status: "completed", result: { facts: null } } });
    expect(await first).toEqual(second);
    expect(reports).toEqual([started.attemptId]);
  }, 60_000);

  it("F10: the service takes exactly the answers the pure grammar takes", async () => {
    const [f0] = drawFacts(4, 7, 1);
    for (const response of ["7", "07", "007", "", " 7", "7 ", " ", "+7", "-7", "7.0", "1000", "7\n", "1".repeat(4096)]) {
      const attempt = await bare();
      await startFactsStep(at(attempt, 0));
      const outcome = await submitFactAnswer({ ...at(attempt, 1000), factId: f0.id, response });
      expect(outcome.ok ? true : outcome.code, JSON.stringify(response.slice(0, 8))).toBe(parseFactResponse(response) !== null ? true : "bad_answer");
    }
  });

  it("F2: keeps the browser time as information and scores the stored step the same whatever it was", async () => {
    const facts = drawFacts(4, 7, 8);
    const sessions = [];
    for (const browserMs of [null, 0, 1e9]) {
      const attempt = await bare();
      await startFactsStep(at(attempt, 0));
      for (const [i, fact] of facts.entries()) {
        expect(await submitFactAnswer({ ...at(attempt, (i + 1) * 4000), factId: fact.id, response: String(fact.answer), browserMs })).toMatchObject({ ok: true });
      }
      sessions.push((await factsOf(attempt.attemptId))!.session);
    }
    const lines = sessions.map((session) => factsResult(session, FACTS_MS).operations);
    expect(lines[1]).toEqual(lines[0]);
    expect(lines[2]).toEqual(lines[0]);
    expect(lines[0].map((o) => o.medianMs)).toEqual([4000, 4000, 4000, 4000]);
    expect(sessions[2].answers[0].browserMs).toBe(4000);
  });

  // S3 and D11: owner, another parent and no session, each with no token, a malformed one, an empty one, another
  // attempt's and its own. A notice ("missing", "expired") holds nothing but its kind, so no attempt field reaches the page.
  it("opens the resume page for a matching token or, with no token, only the signed-in owner; a notice carries no attempt field", async () => {
    const closed = async () => ({ open: false, parentId: null });
    const gate = (parentId: string | null) => async () => ({ open: true, parentId });
    const linkDeps = () => ({ ...deps(), newToken: generateAttemptToken });
    const started = await startAnonymousAttempt({ grade: 4, ...linkDeps() });
    if (!started.ok) throw new Error(started.message);
    const attemptId = started.attemptId;
    const OWNER = "aaaaaaaa-1111-4222-8333-444444444444";
    const OTHER = "bbbbbbbb-1111-4222-8333-444444444444";
    own(attemptId, OWNER);
    const address = {
      absent: { attempt: attemptId },
      malformed: { attempt: attemptId, token: "short" },
      empty: { attempt: attemptId, token: "" },
      mismatched: { attempt: attemptId, token: generateAttemptToken() },
      current: { attempt: attemptId, token: started.token },
    };
    const page = (key: keyof typeof address, parentId: string | null) => resumePageState(new URLSearchParams(address[key]), gate(parentId), linkDeps);
    const view = expect.objectContaining({ status: "in_progress", attemptId, answeredCount: 0, twoBoxAnswered: 0 });
    const missing = { kind: "missing" };
    const grid: [string | null, keyof typeof address, unknown][] = [
      [OWNER, "absent", { kind: "test", attemptId, token: null, view }],
      [OWNER, "malformed", missing],
      [OWNER, "empty", missing],
      [OWNER, "mismatched", missing],
      [OWNER, "current", { kind: "test", attemptId, token: started.token, view }],
      [OTHER, "absent", { kind: "tab", attemptId }],
      [OTHER, "malformed", missing],
      [OTHER, "empty", missing],
      [OTHER, "mismatched", missing],
      [OTHER, "current", { kind: "test", attemptId, token: started.token, view }],
      [null, "absent", { kind: "tab", attemptId }],
      [null, "malformed", missing],
      [null, "mismatched", missing],
      [null, "current", { kind: "test", attemptId, token: started.token, view }],
    ];
    for (const [parentId, key, expected] of grid) expect(await page(key, parentId), `${parentId} ${key}`).toEqual(expected);
    expect(await resumePageState(new URLSearchParams(address.current), closed, linkDeps)).toBeNull();
    expect(await resumePageState(new URLSearchParams({ attempt: "not-a-uuid", token: started.token }), gate(OWNER), linkDeps)).toEqual(missing);
    // The page's query: a repeated token is refused, never read as no token (which would open the owner's test).
    expect(await resumePageState(queryReader({ attempt: attemptId, token: [started.token, started.token] }), gate(OWNER), linkDeps)).toEqual(missing);
    expect(await resumePageState(queryReader({ attempt: attemptId }), gate(OWNER), linkDeps)).toEqual({ kind: "test", attemptId, token: null, view });

    // A finished attempt opens its End screen with its id and the link's token, which the parent's claim needs (UNI-345).
    const done = await startAnonymousAttempt({ grade: 4, ...linkDeps() });
    if (!done.ok) throw new Error(done.message);
    const last = (await finishTest(done.attemptId, done.token, () => true)).at(-1);
    if (last?.status !== "completed") throw new Error("the test did not finish");
    // With the finished test's status and question count only (UNI-332): a reload after the last answer still counts it.
    const end = await resumePageState(new URLSearchParams({ attempt: done.attemptId, token: done.token }), gate(null), linkDeps);
    expect(end).toEqual({ kind: "end", attemptId: done.attemptId, token: done.token, finished: { status: last.result.status, answeredCount: last.answeredCount } });
    expect(JSON.stringify(end && "finished" in end ? end.finished : null)).not.toMatch(/grade|level|start/i);

    // Past its window: the expired notice, still only for a matching token or the owner.
    state.clock += 25 * HOUR;
    for (const parentId of [OWNER, OTHER, null]) {
      expect(await page("current", parentId)).toEqual({ kind: "expired" });
      expect(await page("mismatched", parentId)).toEqual(missing);
    }
    expect(await page("absent", OWNER)).toEqual({ kind: "expired" });
    expect(await page("absent", OTHER)).toEqual({ kind: "tab", attemptId });
  }, 60_000);
});

describe("facts column decoded by replay", () => {
  type Owner = { grade: number; seed: number; resumeUntil: string };
  type Rec = Record<string, unknown>;
  const RESUME = iso(T0 + 24 * HOUR);
  const LATE = DEFAULT_FACTS_RULES.lateMs;
  const throughJson = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  type Op = { kind: "answer"; how: "right" | "wrong" | "skip"; atMs: number; browserMs: number | null } | { kind: "end"; atMs: number };
  const anyTime = fc.oneof(fc.integer({ min: -1000, max: FACTS_MS + 5000 }), fc.constantFrom(0, 1, FACTS_MS - 1, FACTS_MS, FACTS_MS + 1, FACTS_MS + LATE, FACTS_MS + LATE + 1));
  const op: fc.Arbitrary<Op> = fc.oneof(
    { weight: 5, arbitrary: fc.record({ kind: fc.constant("answer" as const), how: fc.constantFrom("right" as const, "wrong" as const, "skip" as const), atMs: anyTime, browserMs: fc.option(fc.oneof(fc.nat({ max: 200_000 }), fc.double({ min: 0, max: 1e9, noNaN: true })), { nil: null }) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("end" as const), atMs: anyTime }) },
  );
  /**
   * A facts column as facts-step.ts stores it, and the attempt row it belongs to: revision 0 at the start, one more for
   * each write (an answer, or an end that stores a stop); answers right, wrong or skipped, early ends, time outs, late
   * answers and full steps, on every grade and on random seeds.
   */
  const written = fc.record({
    grade: fc.integer({ min: 3, max: 12 }), seed: fc.oneof(fc.integer(), fc.constantFrom(0, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER)),
    maxAnswers: fc.integer({ min: 1, max: 6 }), startMs: fc.integer({ min: 0, max: 24 * HOUR }), ops: fc.array(op, { maxLength: 12 }),
  }).map(({ grade, seed, maxAnswers, startMs, ops }) => {
    let session = startFacts({ grade, seed, rules: { ...DEFAULT_FACTS_RULES, maxAnswers } });
    let revision = 0;
    for (const o of ops) {
      const before = session;
      if (o.kind === "end") session = endFacts(session, o.atMs);
      else {
        const fact = drawFacts(grade, seed, session.answers.length + 1, session.rules).at(-1)!;
        const response = o.how === "right" ? String(fact.answer) : o.how === "wrong" ? "999" : "";
        const done = submitFact(session, { factId: fact.id, response, atMs: o.atMs, browserMs: o.browserMs });
        if (done.ok) session = done.session;
      }
      if (session !== before) revision += 1;
    }
    const owner: Owner = { grade, seed, resumeUntil: RESUME };
    return { owner, record: { startedAt: iso(T0 + startMs), revision, session, answerKey: KEY } as FactsStepRecord };
  });

  /**
   * The oracle, written apart from the decoder: whether some history of writes makes `value` for this attempt. It tries
   * no end and an end at every place among the answers (the decoder tries one place only), each answer given to the fact
   * the step is on, and the start rule (an ISO time from 2020 to an hour past resume_until).
   */
  function writerMakes(value: unknown, owner: Owner): boolean {
    try {
      const { startedAt, session, answerKey } = value as { startedAt: string; session: { rules: Rec; answers: Rec[]; endedMs: number }; answerKey: unknown };
      const ms = Date.parse(startedAt);
      if (!(ms >= Date.parse("2020-01-01T00:00:00.000Z") && ms <= Date.parse(owner.resumeUntil) + HOUR && iso(ms) === startedAt)) return false;
      if (typeof answerKey !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(answerKey)) return false;
      const raw = session.rules;
      const rules = { ...Object.fromEntries(Object.keys(DEFAULT_FACTS_RULES).map((k) => [k, raw[k]])), addends: { ...(raw.addends as Rec) }, tables: { ...(raw.tables as Rec) } } as typeof DEFAULT_FACTS_RULES;
      for (const endAt of [null, ...Array.from({ length: session.answers.length + 1 }, (_, i) => i)]) {
        let step = startFacts({ grade: owner.grade, seed: owner.seed, rules });
        let writes = 0;
        let made = true;
        for (let i = 0; i <= session.answers.length && made; i++) {
          if (endAt === i) {
            const ended = endFacts(step, session.endedMs);
            made = ended !== step;
            [step, writes] = [ended, writes + 1];
          }
          if (i === session.answers.length || !made) continue;
          const { response, atMs, browserMs } = session.answers[i];
          const fact = drawFacts(owner.grade, owner.seed, i + 1, rules).at(-1)!;
          const done = submitFact(step, { factId: fact.id, response: response as string, atMs: atMs as number, browserMs: browserMs as number | null });
          made = done.ok;
          if (done.ok) [step, writes] = [done.session, writes + 1];
        }
        if (made && isDeepStrictEqual({ startedAt, revision: writes, session: step, answerKey }, value)) return true;
      }
    } catch {
      // A writer that throws makes nothing.
    }
    return false;
  }

  it("decodes every facts column the writer stores, equal to itself after a JSON round trip", () => {
    fc.assert(fc.property(written, ({ owner, record }) => {
      expect(writerMakes(throughJson(record), owner)).toBe(true);
      expect(decodeFactsColumn(throughJson(record), owner)).toEqual(record);
    }), { numRuns: 400 });
  });

  const answer = (r: Rec, i: number) => ((r.session as Rec).answers as Rec[])[i];
  const lastIndex = (r: Rec) => ((r.session as Rec).answers as Rec[]).length - 1;
  const sessionOf = (r: Rec) => r.session as Rec;
  /**
   * One change to a stored column (or to its attempt row): [name, can apply, change in place]. Rows R1-* and R2-* are the
   * review reproductions of rounds 1 and 2. A change the writer could also make (the revision one above when the step
   * timed out, say) must decode as that record; every other must decode as damaged. Each row damages at least one record.
   */
  type Mutation = [string, (r: Rec) => boolean, (r: Rec, owner: Owner) => Owner | void];
  const always = () => true;
  const hasAnswers = (r: Rec) => lastIndex(r) >= 0;
  const MUTATIONS: Mutation[] = [
    ["R2-1: a start of +275760-09-13 (the completion floor threw on every retry)", always, (r) => void (r.startedAt = "+275760-09-13T00:00:00.000Z")],
    ["a start past the attempt's window and its hour of slack", always, (r) => void (r.startedAt = iso(Date.parse(RESUME) + HOUR + 1))],
    ["a start before 2020", always, (r) => void (r.startedAt = "2019-12-31T23:59:59.999Z")],
    ["a start not printed as the writer prints it", always, (r) => void (r.startedAt = String(r.startedAt).replace("Z", "+00:00"))],
    ["a start that is not a time", always, (r) => void (r.startedAt = "soon")],
    ["the revision one above", always, (r) => void (r.revision = Number(r.revision) + 1)],
    ["the revision one below", (r) => Number(r.revision) > 0, (r) => void (r.revision = Number(r.revision) - 1)],
    ["R1: the revision 2^53", always, (r) => void (r.revision = 2 ** 53)],
    ["R1: the revision a fraction", always, (r) => void (r.revision = Number(r.revision) + 0.5)],
    ["R1: the revision as text", always, (r) => void (r.revision = String(r.revision))],
    ["R2-3: a stop stored with too low a revision", (r) => sessionOf(r).endedMs === null, (r) => void (sessionOf(r).endedMs = Math.max(1000, Number(answer(r, lastIndex(r))?.atMs ?? 0)))],
    ["the stop removed", (r) => sessionOf(r).endedMs !== null, (r) => void (sessionOf(r).endedMs = null)],
    ["the stop moved 1 ms", (r) => sessionOf(r).endedMs !== null, (r) => void (sessionOf(r).endedMs = Number(sessionOf(r).endedMs) - 1)],
    ["R1: the stop past the limit", always, (r) => void (sessionOf(r).endedMs = FACTS_MS + 1)],
    ["R2-4: the stored seed is not the attempt's", always, (r) => void (sessionOf(r).seed = Number(sessionOf(r).seed) === 0 ? 1 : 0)],
    ["R2-4: the attempt's seed is not the stored one", always, (_, owner) => ({ ...owner, seed: owner.seed === 0 ? 1 : 0 })],
    ["R2-4: the stored grade is not the attempt's", always, (r) => void (sessionOf(r).grade = Number(sessionOf(r).grade) === 3 ? 4 : 3)],
    ["R2-4: the attempt's grade is not the stored one", always, (_, owner) => ({ ...owner, grade: owner.grade === 3 ? 4 : 3 })],
    ["R1: the stored seed 2^53", always, (r) => void (sessionOf(r).seed = 2 ** 53)],
    ["R1: an answer outside the grammar", hasAnswers, (r) => void (answer(r, 0).response = " 7")],
    ["an answer a number", hasAnswers, (r) => void (answer(r, 0).response = 7)],
    ["an answer with a fact id (the writer stores none)", hasAnswers, (r) => void (answer(r, 0).factId = "f0-2p2")],
    ["an answer 1 ms later", hasAnswers, (r) => void (answer(r, 0).atMs = Number(answer(r, 0).atMs) + 1)],
    ["R1: an answer before the one before", (r) => lastIndex(r) >= 1, (r) => void (answer(r, lastIndex(r)).atMs = Number(answer(r, lastIndex(r) - 1).atMs) - 1)],
    ["R1: an answer time a fraction", hasAnswers, (r) => void (answer(r, 0).atMs = Number(answer(r, 0).atMs) + 0.5)],
    ["R1: an answer past the late margin", hasAnswers, (r) => void (answer(r, lastIndex(r)).atMs = FACTS_MS + LATE + 1)],
    ["a browser time 1 ms more", hasAnswers, (r) => void (answer(r, 0).browserMs = Number(answer(r, 0).browserMs ?? 0) + 1)],
    ["R1: a browser time a fraction", hasAnswers, (r) => void (answer(r, 0).browserMs = 0.5)],
    ["a browser time missing", hasAnswers, (r) => void delete answer(r, 0).browserMs],
    ["an answer missing", hasAnswers, (r) => void ((sessionOf(r).answers as Rec[]).pop())],
    ["an answer added", hasAnswers, (r) => void ((sessionOf(r).answers as Rec[]).push({ ...answer(r, lastIndex(r)) }))],
    ["an extra key on the column", always, (r) => void (r.note = 1)],
    ["an extra key on the session", always, (r) => void (sessionOf(r).note = 1)],
    ["an extra key on the rules", always, (r) => void ((sessionOf(r).rules as Rec).note = 1)],
    ["the session missing", always, (r) => void delete r.session],
    ["R3-4: rules of 10^12 seconds holding a stop at 8.64e15 ms", always, (r) => void Object.assign(sessionOf(r), { rules: { ...(sessionOf(r).rules as Rec), seconds: 8.64e12 }, endedMs: 8.64e15 })],
    ["R3-5: rules allowing 10,000 answers", always, (r) => void ((sessionOf(r).rules as Rec).maxAnswers = 10_000)],
    ["rules of 601 seconds", always, (r) => void ((sessionOf(r).rules as Rec).seconds = 601)],
    ["rules with a late margin of 10,001 ms", always, (r) => void ((sessionOf(r).rules as Rec).lateMs = 10_001)],
    ["rules with a repeat window of 601", always, (r) => void ((sessionOf(r).rules as Rec).noRepeatWithin = 601)],
    ["rules with a version holding a revision key", always, (r) => void ((sessionOf(r).rules as Rec).version = 'x", "revision": 0, "y": "')],
    ["the answer key missing", always, (r) => void delete r.answerKey],
    ["the answer key 42 characters", always, (r) => void (r.answerKey = "k".repeat(42))],
    ["the answer key with a quote", always, (r) => void (r.answerKey = `${"k".repeat(42)}"`)],
  ];

  it("decodes a change the writer can make as that record: another typed answer", () => {
    fc.assert(fc.property(written, ({ owner, record }) => {
      const changed = throughJson(record) as unknown as Rec;
      fc.pre(hasAnswers(changed));
      answer(changed, 0).response = answer(changed, 0).response === "1" ? "2" : "1";
      expect(writerMakes(changed, owner)).toBe(true);
      expect(decodeFactsColumn(throughJson(changed), owner)).toEqual(changed);
    }), { numRuns: 150 });
  });

  it.each(MUTATIONS)("decodes a changed column as damaged unless the writer makes it: %s", (_, canApply, mutate) => {
    let damaged = 0;
    fc.assert(fc.property(written, ({ owner, record }) => {
      const changed = throughJson(record) as unknown as Rec;
      fc.pre(canApply(changed));
      const attempt = mutate(changed, owner) ?? owner;
      const decoded = decodeFactsColumn(throughJson(changed), attempt);
      if (writerMakes(changed, attempt)) expect(decoded).toEqual(changed);
      else {
        damaged += 1;
        expect(decoded).toEqual({ damaged: true });
      }
    }), { numRuns: 150 });
    expect(damaged).toBeGreaterThan(0);
  });
});

describe("stored facts values bounded at read time", () => {
  type Rec = Record<string, unknown>;
  const OWNER = { grade: 12, seed: 4, resumeUntil: iso(T0 + 24 * HOUR) };
  const LATE = DEFAULT_FACTS_RULES.lateMs;
  /** A full step of 600 answers as the writer stores it (revision 600: the last answer stored the stop). */
  function fullStep(): Rec {
    const facts = drawFacts(OWNER.grade, OWNER.seed, 600);
    let session = startFacts(OWNER);
    for (const [i, fact] of facts.entries()) {
      const done = submitFact(session, { factId: fact.id, response: String(fact.answer), atMs: (i + 1) * 199, browserMs: 150 });
      if (!done.ok) throw new Error(done.reason);
      session = done.session;
    }
    return JSON.parse(JSON.stringify({ startedAt: iso(T0), revision: 600, session, answerKey: KEY }));
  }
  const full = fullStep();
  /** The column with its answers behind a proxy that counts each answer read: the replay's work. */
  function counting(record: Rec): { record: Rec; reads: () => number } {
    let reads = 0;
    const session = record.session as Rec;
    const answers = new Proxy(session.answers as unknown[], {
      get(target, key, receiver) {
        if (typeof key === "string" && /^[0-9]+$/.test(key)) reads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    return { record: { ...record, session: { ...session, answers } }, reads: () => reads };
  }
  const rulesOf = (r: Rec) => (r.session as Rec).rules as Rec;
  const answersOf = (r: Rec) => (r.session as Rec).answers as Rec[];
  const above = (least: number) => fc.oneof(fc.integer({ min: least, max: 2 ** 31 }), fc.constantFrom(least, 8.64e12, 2 ** 53, 1e300));
  const notWhole = fc.oneof(fc.double({ min: -1e6, max: 1e6, noNaN: true }).filter((n) => !Number.isInteger(n)), fc.constantFrom(-1, "1", null, true));
  /** Each bounded field of a stored column, set outside the writer's bounds: [field, values, set]. */
  const FIELDS: [string, fc.Arbitrary<unknown>, (r: Rec, v: unknown) => void][] = [
    ["rules.seconds", fc.oneof(above(601), notWhole, fc.constant(0)), (r, v) => void (rulesOf(r).seconds = v)],
    ["rules.lateMs", fc.oneof(above(10_001), notWhole), (r, v) => void (rulesOf(r).lateMs = v)],
    ["rules.maxAnswers", fc.oneof(above(601), notWhole, fc.constant(0)), (r, v) => void (rulesOf(r).maxAnswers = v)],
    ["rules.noRepeatWithin", fc.oneof(above(601), notWhole, fc.constant(0)), (r, v) => void (rulesOf(r).noRepeatWithin = v)],
    ["rules.ahead", fc.oneof(above(601), notWhole, fc.constant(0)), (r, v) => void (rulesOf(r).ahead = v)],
    ["rules.minAnswers", fc.oneof(above(601), notWhole, fc.constant(0)), (r, v) => void (rulesOf(r).minAnswers = v)],
    ["rules.quickMs", fc.oneof(above(600_001), notWhole), (r, v) => void (rulesOf(r).quickMs = v)],
    ["rules.tablesFromGrade", fc.oneof(above(14), notWhole, fc.constant(0)), (r, v) => void (rulesOf(r).tablesFromGrade = v)],
    ["rules.version", fc.oneof(fc.string({ minLength: 33, maxLength: 64 }), fc.constantFrom("", 'a"b', "a\\b", "a b", 7)), (r, v) => void (rulesOf(r).version = v)],
    ["revision", fc.oneof(above(601), notWhole), (r, v) => void (r.revision = v)],
    ["startedAt", fc.oneof(fc.integer({ min: T0 + 25 * HOUR + 1, max: 8.64e15 }), fc.integer({ min: -8.64e15, max: Date.parse("2020-01-01T00:00:00.000Z") - 1 })).map(iso), (r, v) => void (r.startedAt = v)],
    ["an answer's atMs", fc.oneof(above(FACTS_MS + LATE + 1), notWhole), (r, v) => void (answersOf(r)[599].atMs = v)],
    ["the stop", fc.oneof(above(FACTS_MS + LATE + 1), notWhole), (r, v) => void ((r.session as Rec).endedMs = v)],
  ];

  it("reads the full step, replaying each answer a bounded number of times", () => {
    const { record, reads } = counting(full);
    expect(decodeFactsColumn(record, OWNER)).toEqual(full);
    expect(reads()).toBeLessThanOrEqual(3 * 600);
  });

  it.each(FIELDS)("reads a column with %s outside the writer's bounds as damaged, never a throw, with bounded replay work", (_, values, set) => {
    fc.assert(fc.property(values, fc.integer({ min: 0, max: 3000 }), (value, extra) => {
      const changed = JSON.parse(JSON.stringify(full)) as Rec;
      set(changed, value);
      // First on the 600 answers the writer allows, so only the changed field can make the column damaged.
      expect(decodeFactsColumn(JSON.parse(JSON.stringify(changed)), OWNER)).toEqual({ damaged: true });
      // Then with extra answers too, so a bound that let them through would show as work.
      answersOf(changed).push(...Array.from({ length: extra }, () => ({ response: "", atMs: FACTS_MS, browserMs: null })));
      const { record, reads } = counting(changed);
      expect(() => decodeFactsColumn(record, OWNER)).not.toThrow();
      expect(decodeFactsColumn(record, OWNER)).toEqual({ damaged: true });
      expect(reads()).toBeLessThanOrEqual(2 * 3 * 600);
    }), { numRuns: 60 });
  });

  it("R3-5: refuses 10,000 answers on rules allowing them before replaying any", () => {
    const changed = JSON.parse(JSON.stringify(full)) as Rec;
    rulesOf(changed).maxAnswers = 10_000;
    rulesOf(changed).noRepeatWithin = 1;
    answersOf(changed).push(...Array.from({ length: 9400 }, () => ({ response: "", atMs: FACTS_MS, browserMs: null })));
    changed.revision = 10_000;
    const { record, reads } = counting(changed);
    expect(decodeFactsColumn(record, OWNER)).toEqual({ damaged: true });
    expect(reads()).toBe(0);
  });

  it("refuses more answers than valid rules allow before replaying any", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 9400 }), (extra) => {
      const changed = JSON.parse(JSON.stringify(full)) as Rec;
      answersOf(changed).push(...Array.from({ length: extra }, () => ({ response: "", atMs: FACTS_MS, browserMs: null })));
      const { record, reads } = counting(changed);
      expect(decodeFactsColumn(record, OWNER)).toEqual({ damaged: true });
      expect(reads()).toBe(0);
    }), { numRuns: 30 });
    expect(decodeFactsColumn(JSON.parse(JSON.stringify(full)), OWNER)).toEqual(full);
  });

  it("R3-4: reads a start whose step would end past the Date range as damaged, even on a resume_until edited that far", () => {
    const edge = { ...OWNER, resumeUntil: iso(8.64e15) };
    const at = (ms: number) => JSON.parse(JSON.stringify({ startedAt: iso(ms), revision: 0, session: startFacts(OWNER), answerKey: KEY }));
    expect(decodeFactsColumn(at(8.64e15 - 1000), edge)).toEqual({ damaged: true });
    expect(decodeFactsColumn(at(8.64e15 - FACTS_MS - LATE), edge)).not.toEqual({ damaged: true });
  });

  it("keeps every rules value the writer has stored readable", () => {
    expect(decodeFactsColumn(JSON.parse(JSON.stringify({ startedAt: iso(T0), revision: 0, session: startFacts(OWNER), answerKey: KEY })), OWNER)).not.toEqual({ damaged: true });
  });

  /** A facts result as the completion stores it, with every field filled: a timed-out step of answers on all four operations. */
  const result = (() => {
    const facts = drawFacts(OWNER.grade, OWNER.seed, 30);
    let session = startFacts(OWNER);
    for (const [i, fact] of facts.entries()) {
      const done = submitFact(session, { factId: fact.id, response: i % 3 === 0 ? "999" : i % 7 === 0 ? "" : String(fact.answer), atMs: (i + 1) * 3001, browserMs: i % 2 ? null : 900 });
      if (!done.ok) throw new Error(done.reason);
      session = done.session;
    }
    return JSON.parse(JSON.stringify(factsResult(session, FACTS_MS + 1000))) as Rec;
  })();
  const RESULT_FIELDS: [string, fc.Arbitrary<unknown>, (r: Rec, v: unknown) => void][] = [
    ["seconds", fc.oneof(above(601), notWhole, fc.constant(0)), (r, v) => void (r.seconds = v)],
    ["elapsedMs", fc.oneof(above(FACTS_MS + 1), notWhole), (r, v) => void (r.elapsedMs = v)],
    ["endedBy", fc.oneof(fc.string(), fc.constant(null)).filter((v) => v !== "time" && v !== "early"), (r, v) => void (r.endedBy = v)],
    ["operations", fc.oneof(fc.constantFrom({}, null, 7, []), fc.array(fc.constant({}), { minLength: 1, maxLength: 5 })), (r, v) => void (r.operations = v)],
    ["a line's answered", fc.oneof(above(601), notWhole), (r, v) => void ((r.operations as Rec[])[1].answered = v)],
    ["a line's medianMs", fc.oneof(above(FACTS_MS + LATE + 10_001), fc.constantFrom(-1, "1")), (r, v) => void ((r.operations as Rec[])[0].medianMs = v)],
    ["a line's tablesMissed", fc.constantFrom({}, [1000], ["1"], Array.from({ length: 101 }, () => 1)), (r, v) => void ((r.operations as Rec[])[2].tablesMissed = v)],
    ["answers", fc.oneof(fc.constantFrom({}, null), fc.integer({ min: 601, max: 2000 }).map((n) => Array.from({ length: n }, () => (result.answers as unknown[])[0]))), (r, v) => void (r.answers = v)],
    ["an answer's atMs", fc.oneof(above(FACTS_MS + LATE + 10_001), notWhole), (r, v) => void ((r.answers as Rec[])[3].atMs = v)],
    ["an answer's response", fc.constantFrom(7, " 7", "1234", null), (r, v) => void ((r.answers as Rec[])[3].response = v)],
    ["an answer's serverMs", fc.oneof(above(FACTS_MS + LATE + 10_001), notWhole), (r, v) => void ((r.answers as Rec[])[3].serverMs = v)],
  ];

  it("reads every facts result the completion stores as itself", () => {
    expect(readStoredFacts({ facts: null, result: { marker: 1, facts: result } }, OWNER, "json").result).toEqual({ marker: 1, facts: result });
  });

  it.each(RESULT_FIELDS)("reads a facts result with %s outside the writer's bounds as facts: null, never a throw", (_, values, set) => {
    fc.assert(fc.property(values, (value) => {
      const changed = JSON.parse(JSON.stringify(result)) as Rec;
      set(changed, value);
      expect(readStoredFacts({ facts: null, result: { marker: 1, facts: changed } }, OWNER, "json").result).toEqual({ marker: 1, facts: null });
    }), { numRuns: 40 });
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
