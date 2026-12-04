import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { readLadderAtVersions, type LadderInput } from "@/lib/workbook-v2-bank/ladder-reader";
import type { MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";

vi.mock("server-only", () => ({}));

const { assessmentV2Access } = await import("./access-server");
const { fakeAttemptsDb, frozenBank, importAndFreeze, levelIdOf, reorderedLastTopic } = await import("./attempt.fixtures");
const { computeAttemptV2Flags } = await import("./flags");
const { memoryAssessmentV2Store } = await import("./memory-store");
const { readAttemptRoute, startAttemptRoute, submitAnswerRoute } = await import("./routes");
const { readAttempt, startAnonymousAttempt, submitAttemptAnswer } = await import("./service");
const { supabaseAssessmentV2Store } = await import("./supabase-store");
const { assessmentV2Mode, assessmentV2Open } = await import("./switch");
const { generateAttemptToken, hashAttemptToken, verifyAttemptToken } = await import("./token");
type AssessmentV2Store = import("./types").AssessmentV2Store;
type AttemptV2View = import("./types").AttemptV2View;

const HOUR = 3_600_000;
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

describe.each(CASES)("attempt tracer over $name", ({ make }) => {
  let store: AssessmentV2Store;
  let attemptRow: (id: string) => Record<string, unknown>;
  let attemptCount: () => number;
  let clock: number;
  let tokens: number;
  const deps = () => ({ store, bankStore: bank, now: () => clock, newSeed: () => 7, newToken: () => `token-${++tokens}` });

  beforeEach(() => {
    ({ store, attemptRow, attemptCount } = make());
    clock = T0;
    tokens = 0;
  });

  /** Answers every question until the end; `time` gives each answer's time and away facts. */
  async function finishTest(attemptId: string, token: string, knows: (levelId: string) => boolean, time: (n: number) => { timeMs: number; awayCount?: number; awayMs?: number } = () => ({ timeMs: 9000 })) {
    const ladder = await pinned(store, attemptId);
    const views: AttemptV2View[] = [];
    let view = (await readAttempt({ attemptId, token, ...deps() }));
    if (!view.ok) throw new Error(view.message);
    for (let n = 0; view.ok && view.view.status === "in_progress"; n++) {
      if (n > 400) throw new Error("the test never finished");
      const questionId = view.view.question.question.id;
      clock += 10_000;
      view = await submitAttemptAnswer({ attemptId, token, questionId, boxes: boxesFor(ladder, questionId, knows), ...time(n), ...deps() });
      if (!view.ok) throw new Error(view.message);
      views.push(view.view);
    }
    return views;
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
    const last = views.at(-1)!;
    expect(last.status).toBe("completed");
    const read = await readAttempt({ attemptId: started.attemptId, token: "token-1", ...deps() });
    expect(read.ok && read.view).toEqual(last);
    if (last.status !== "completed") throw new Error("not completed");
    expect(last.result.answers).toHaveLength(views.length);
    expect(attemptRow(started.attemptId)).toMatchObject({ status: "completed", result: last.result });
  }, 60_000);

  it("keeps the pinned ladder and rules when a level is frozen again mid-attempt", async () => {
    const started = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!started.ok) throw new Error(started.message);
    const before = await store.readAttempt(started.attemptId);
    const ladder = await pinned(store, started.attemptId);
    const first = await submitAttemptAnswer({ attemptId: started.attemptId, token: "token-1", questionId: started.question.question.id, boxes: boxesFor(ladder, started.question.question.id, () => true), timeMs: 8000, ...deps() });
    if (!first.ok || first.view.status !== "in_progress") throw new Error("expected a next question");
    await importAndFreeze(bank, ++refreezes % 2 === 1 ? reorderedLastTopic(drafts.two) : drafts.two);
    const after = await readAttempt({ attemptId: started.attemptId, token: "token-1", ...deps() });
    expect(after.ok && after.view).toEqual(first.view);
    const stored = await store.readAttempt(started.attemptId);
    expect(stored!.attempt.ladderVersions).toEqual(before!.attempt.ladderVersions);
    expect(stored!.attempt.rules).toEqual(before!.attempt.rules);
    const fresh = await startAnonymousAttempt({ grade: 4, ...deps() });
    if (!fresh.ok) throw new Error(fresh.message);
    const freshVersions = (await store.readAttempt(fresh.attemptId))!.attempt.ladderVersions;
    const twoId = levelIdOf(drafts.two);
    expect(freshVersions.find((v) => v.levelId === twoId)!.version).toBeGreaterThan(before!.attempt.ladderVersions.find((v) => v.levelId === twoId)!.version);
    const views = await finishTest(started.attemptId, "token-1", () => true);
    expect(views.at(-1)!.status).toBe("completed");
  }, 120_000);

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
    const first = await answerQ(q1);
    expect(first.ok).toBe(true);
    expect(await answerQ(q1)).toMatchObject({ ok: false, code: "already_answered", status: 409 });
    expect((await store.readAttempt(id))!.answers).toHaveLength(1);
    // The window moves with each answer: 23 hours after it the test is still open, 25 hours after it is not.
    const answeredAt = clock;
    clock = answeredAt + 23 * HOUR;
    const open = await readAttempt({ attemptId: id, token: "token-1", ...deps() });
    expect(open.ok && open.view.status).toBe("in_progress");
    if (!open.ok || open.view.status !== "in_progress") throw new Error("expected open");
    clock = answeredAt + 25 * HOUR;
    expect(await answerQ(open.view.question.question.id)).toMatchObject({ ok: false, code: "expired", status: 410 });
    expect(attemptRow(id).status).toBe("expired");
    expect(await readAttempt({ attemptId: id, token: "token-1", ...deps() })).toMatchObject({ ok: true, view: { status: "expired", answeredCount: 1 } });
  }, 60_000);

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
    expect(Object.keys(row).filter((key) => /name|email/i.test(key))).toEqual([]);
    expect(JSON.stringify(row)).not.toMatch(/Asha|example\.com/);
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

  /** A secret-key client whose test_accounts holds `testParent` and admin_users holds `admin`. */
  function markedDb(testParent: string, admin: string) {
    const fetch = async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const table = url.pathname.replace("/rest/v1/", "");
      const want = (url.searchParams.get("parent_id") ?? url.searchParams.get("user_id") ?? "").replace("eq.", "");
      const row = table === "test_accounts" && want === testParent ? [{ parent_id: want }] : table === "admin_users" && want === admin ? [{ user_id: want }] : [];
      return Response.json(row);
    };
    return createClient<Database>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch } });
  }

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
