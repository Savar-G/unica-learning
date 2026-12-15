import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readLadderAtVersions, type LadderInput } from "@/lib/workbook-v2-bank/ladder-reader";
import { freezeTestLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { testOnlyDraft, withOwnPrompts } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { named } from "@/lib/workbook-v2-bank/store.fixtures";

vi.mock("server-only", () => ({}));

const { assessmentV2Access } = await import("./access-server");
const { fakeAttemptsDb, levelIdOf, markedDb } = await import("./attempt.fixtures");
const { computeAttemptV2Flags } = await import("./flags");
const { startParentAttemptV2 } = await import("./parent-start");
const { parentStartRoute } = await import("./parent-start-route");
const { memoryParentStartV2Store, supabaseParentStartV2Store } = await import("./parent-start-store");
const { readAttemptRoute, resumePageState, submitAnswerRoute } = await import("./routes");
const { submitAttemptAnswer } = await import("./service");
type ParentStartV2Store = import("./parent-start-store").ParentStartV2Store;
type AttemptV2Row = import("./types").AttemptV2Row;
type StoredAttemptV2 = import("./types").StoredAttemptV2;

const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-04T17:00:00.000Z");

/** One store under test, with the family rows it reads and a way to list and reopen its attempts. */
interface Family {
  store: ParentStartV2Store;
  addChild(parentId: string, grade: number): string;
  addWorkbook(parentId: string, childId: string, generator: string): void;
  addBankState(parentId: string, childId: string): void;
  attemptIds(): string[];
  /** Puts a completed attempt back in progress, as if its finish had never been stored. */
  reopen(id: string): void;
}

const CASES: { name: string; make(): Family }[] = [
  {
    name: "memoryParentStartV2Store",
    make() {
      const store = memoryParentStartV2Store();
      return {
        store,
        addChild(parentId, grade) {
          const id = randomUUID();
          store.children.push({ id, parentId, grade });
          return id;
        },
        addWorkbook: (parentId, childId, generator) => void store.workbooks.push({ parentId, childId, generator }),
        addBankState: (parentId, childId) => void store.bankStates.push({ parentId, childId }),
        attemptIds: () => [...store.attempts.keys()],
        reopen(id) {
          const row = store.attempts.get(id)!;
          store.attempts.set(id, { ...row, status: "in_progress", completedAt: null, result: null, flags: null });
        },
      };
    },
  },
  {
    name: "supabaseParentStartV2Store (fake PostgREST)",
    make() {
      const fake = fakeAttemptsDb();
      return {
        store: supabaseParentStartV2Store(fake.db),
        addChild(parentId, grade) {
          const id = randomUUID();
          fake.family.children.push({ id, parent_id: parentId, grade });
          return id;
        },
        addWorkbook: (parentId, childId, generator) => void fake.family.workbooks.push({ id: randomUUID(), parent_id: parentId, child_id: childId, generator }),
        addBankState: (parentId, childId) => void fake.family.child_bank_state.push({ parent_id: parentId, child_id: childId, level_id: "3" }),
        attemptIds: () => fake.attempts.map((row) => String(row.id)),
        reopen(id) {
          Object.assign(fake.attempts.find((row) => row.id === id)!, { status: "in_progress", completed_at: null, result: null, flags: null });
        },
      };
    },
  },
];

const bank = memoryBankStore();

beforeAll(async () => {
  for (const grade of [3, 4, 5, 6]) {
    const draft = withOwnPrompts(named(testOnlyDraft(`parent-start-${grade}`), String(grade)), `L${grade}`);
    const imported = await importDraft(draft, bank);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const frozen = await freezeTestLevel(bank, levelIdOf(draft), { frozenBy: "Test admin" });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
  }
}, 180_000);

beforeEach(() => vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-6"));
afterEach(() => vi.unstubAllEnvs());

describe.each(CASES)("signed-in parent start over $name", ({ make }) => {
  let family: Family;
  let store: ParentStartV2Store;
  let clock: number;
  let parent: string;
  // The start of Workbook 1 (UNI-364) is decided once the test finishes: the rushed hook sees each finished attempt first.
  let settled: StoredAttemptV2[];
  const onCompleted = vi.fn();
  const startStore = { decision: async () => null, liveSnapshot: async () => ({ ok: false as const, problem: "unused" }), commit: async () => ({ status: "not-ready" as const }) };
  const deps = () => ({
    store, onCompleted, bankStore: bank, now: () => clock, newSeed: () => 7, newToken: () => `token-${randomUUID()}`,
    start: { store: startStore, isRushed: (stored: StoredAttemptV2) => { settled.push(stored); return true; } },
  });
  const start = (childId: string, parentId = parent) => startParentAttemptV2({ parentId, childId, ...deps() });
  const rows = async (): Promise<AttemptV2Row[]> => Promise.all(family.attemptIds().map(async (id) => (await store.readAttempt(id))!.attempt));

  async function pinned(id: string): Promise<LadderInput> {
    const read = await readLadderAtVersions(bank, (await store.readAttempt(id))!.attempt.ladderVersions);
    if (!read.ok) throw new Error(read.problems.join("\n"));
    return read;
  }

  beforeEach(() => {
    family = make();
    store = family.store;
    clock = T0;
    parent = randomUUID();
    settled = [];
    onCompleted.mockClear();
  });

  it("starts an attempt owned by the family and child from its first row for each live grade", async () => {
    for (let grade = 3; grade <= 6; grade++) {
      const childId = family.addChild(parent, grade);
      const started = await start(childId);
      if (!started.ok) throw new Error(started.message);
      expect(started).toMatchObject({ resumed: false, childId, grade, status: "in_progress", answeredCount: 0, reportOnly: false, resumeUntil: new Date(T0 + 24 * HOUR).toISOString() });
      expect(Object.keys(started).sort()).toEqual(["answeredCount", "attemptId", "childId", "grade", "ok", "question", "reportOnly", "resumeUntil", "resumed", "status", "twoBoxAnswered"]);
      const row = (await store.readAttempt(started.attemptId))!.attempt;
      expect(row).toMatchObject({ parentId: parent, childId, claimedAt: row.startedAt, reportOnly: false, status: "in_progress", grade });
      expect(row.accessTokenHash).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(family.attemptIds()).toHaveLength(4);
  });

  it("refuses a new owned attempt for a closed grade through the signed-in start route", async () => {
    const childId = family.addChild(parent, 8);
    const request = new Request("https://example.invalid/api/account/assessment-v2/start", {
      method: "POST", body: JSON.stringify({ childId }),
    });
    const reply = await parentStartRoute(request, async () => parent, async () => ({ open: true, parentId: parent }), deps);
    expect(reply.status).toBe(409);
    expect(await reply.json()).toMatchObject({ error: "grade_not_open" });
    expect(family.attemptIds()).toEqual([]);
  });

  it("still resumes an owned attempt after its grade closes", async () => {
    const childId = family.addChild(parent, 6);
    const started = await start(childId);
    expect(started).toMatchObject({ ok: true, status: "in_progress", resumed: false });
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-5");
    expect(await start(childId)).toEqual({ ...started, resumed: true });
    expect(family.attemptIds()).toHaveLength(1);
  });

  it("lets the parent finish the test with the session alone, while another parent gets 404", async () => {
    const childId = family.addChild(parent, 4);
    const other = randomUUID();
    const gateFor = (who: string) => () => assessmentV2Access({ ...process.env, ASSESSMENT_V2_ENABLED: "on" }, { signedIn: async () => who });
    const post = (body: unknown) => new Request("https://x.invalid/", { method: "POST", body: JSON.stringify(body) });
    const startResponse = await parentStartRoute(post({ childId }), async () => parent, async () => ({ open: true, parentId: parent }), deps);
    expect(startResponse.status).toBe(201);
    const started = await startResponse.json();
    expect(JSON.stringify(started)).not.toMatch(/token/i);
    vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-07T20:00:00Z");
    const open = await parentStartRoute(post({ childId }), async () => parent, gateFor(parent), deps);
    expect(open.status).toBe(200);
    expect(await open.json()).toMatchObject({ attemptId: started.attemptId, resumed: true });
    const freshChild = family.addChild(parent, 4);
    expect((await parentStartRoute(post({ childId: freshChild, attemptId: started.attemptId }), async () => parent, gateFor(parent), deps)).status).toBe(404);
    expect((await parentStartRoute(post({ childId }), async () => other, gateFor(other), deps)).status).toBe(404);
    expect(family.attemptIds()).toEqual([started.attemptId]);
    const id: string = started.attemptId;
    const ladder = await pinned(id);
    const noHeaders = new Request("https://x.invalid/");
    expect((await readAttemptRoute(noHeaders, id, gateFor(other), deps)).status).toBe(404);
    const firstId: string = started.question.question.id;
    const otherAnswer = await submitAnswerRoute(post({ questionId: firstId, boxes: ladder.answers[firstId].boxes, timeMs: 9000 }), id, gateFor(other), deps);
    expect(otherAnswer.status).toBe(404);
    expect((await store.readAttempt(id))!.answers).toHaveLength(0);

    const bodies: string[] = [];
    let view = await (await readAttemptRoute(noHeaders, id, gateFor(parent), deps)).json();
    for (let n = 0; view.status === "in_progress"; n++) {
      if (n > 400) throw new Error("the test never finished");
      const questionId: string = view.question.question.id;
      clock += 10_000;
      const response = await submitAnswerRoute(post({ questionId, boxes: ladder.answers[questionId].boxes, timeMs: n % 2 ? 500 : 9000 }), id, gateFor(parent), deps);
      expect(response.status).toBe(200);
      const text = await response.text();
      bodies.push(text);
      view = JSON.parse(text);
    }
    expect(view.status).toBe("completed");
    expect(settled.map((s) => [s.attempt.id, s.attempt.status, s.attempt.childId, s.attempt.result])).toEqual([[id, "completed", childId, view.result]]);
    expect(settled[0].answers).toHaveLength(bodies.length);
    expect(onCompleted.mock.calls).toEqual([[{ attemptId: id, childId, parentId: parent }]]);
    const stored = (await store.readAttempt(id))!;
    expect(stored.attempt).toMatchObject({ status: "completed", result: view.result, parentId: parent, childId });
    expect(stored.attempt.flags).toEqual(computeAttemptV2Flags(stored.answers));
    for (const body of bodies) expect(body).not.toMatch(/flags|tooFast|away/i);
    expect((await readAttemptRoute(noHeaders, id, gateFor(other), deps)).status).toBe(404);
    expect(await (await readAttemptRoute(noHeaders, id, gateFor(parent), deps)).json()).toEqual(view);

    // An open attempt whose engine already finished is completed by the next start, not replaced.
    family.reopen(id);
    const again = await start(childId);
    expect(again).toMatchObject({ ok: true, resumed: true, attemptId: id, status: "completed", childId, reportOnly: false });
    expect(JSON.stringify(again)).not.toMatch(/flags/);
    expect((await store.readAttempt(id))!.attempt.status).toBe("completed");
    expect(family.attemptIds()).toEqual([id]);
    expect(onCompleted.mock.calls).toEqual(Array.from({ length: 3 }, () => [{ attemptId: id, childId, parentId: parent }]));
  }, 60_000);

  it.each([
    ["a v2 workbook", true, (f: Family, p: string, c: string) => f.addWorkbook(p, c, "v2")],
    ["a child_bank_state row", true, (f: Family, p: string, c: string) => f.addBankState(p, c)],
    ["only a v1 workbook", false, (f: Family, p: string, c: string) => f.addWorkbook(p, c, "v1")],
    ["a v2 workbook for a sibling only", false, (f: Family, p: string) => f.addWorkbook(p, f.addChild(p, 5), "v2")],
    ["no workbook", false, () => undefined],
  ])("a child with %s starts a test with reportOnly=%s", async (_label, reportOnly, setup) => {
    const childId = family.addChild(parent, 6);
    setup(family, parent, childId);
    const started = await start(childId);
    expect(started).toMatchObject({ ok: true, resumed: false, reportOnly });
    if (!started.ok) throw new Error(started.message);
    expect((await store.readAttempt(started.attemptId))!.attempt.reportOnly).toBe(reportOnly);
  });

  // D11: the parent-start response has an attempt id and no token. The page the child opens is /start/resume?attempt=<id>.
  it("opens the parent's attempt on the resume page with the session alone, answers it, and opens the next question on a reload", async () => {
    const childId = family.addChild(parent, 5);
    const other = randomUUID();
    const gateFor = (who: string | null) => async () => ({ open: true, parentId: who });
    const started = await start(childId);
    if (!started.ok || started.status !== "in_progress") throw new Error("not started");
    const address = new URLSearchParams({ attempt: started.attemptId });
    const opened = await resumePageState(address, gateFor(parent), deps);
    expect(opened).toEqual({ kind: "test", attemptId: started.attemptId, token: null, view: expect.objectContaining({ status: "in_progress", answeredCount: 0, question: started.question }) });
    // The browser sends no token for this attempt (test-client: no Authorization header when the token is null).
    const ladder = await pinned(started.attemptId);
    const questionId = started.question.question.id;
    const post = (body: unknown) => new Request("https://x.invalid/", { method: "POST", body: JSON.stringify(body) });
    const answered = await submitAnswerRoute(post({ questionId, boxes: ladder.answers[questionId].boxes, timeMs: 9000 }), started.attemptId, gateFor(parent), deps);
    expect(answered.status).toBe(200);
    const reloaded = await resumePageState(address, gateFor(parent), deps);
    expect(reloaded).toMatchObject({ kind: "test", token: null, view: { answeredCount: 1 } });
    if (reloaded?.kind === "test") expect(reloaded.view.question.question.id).not.toBe(questionId);
    // Another parent's session, or none, with no token: the page asks the tab for its token, and this tab has none, so the
    // child sees the missing-link notice (placement-v2.test.ts); the attempt's routes refuse that session.
    for (const who of [other, null]) {
      expect(await resumePageState(address, gateFor(who), deps)).toEqual({ kind: "tab", attemptId: started.attemptId });
      expect((await readAttemptRoute(new Request("https://x.invalid/"), started.attemptId, gateFor(who), deps)).status).toBe(404);
    }
    expect((await store.readAttempt(started.attemptId))!.answers).toHaveLength(1);
  });

  // UNI-411: a test started from Account is the saved child's, so the resume page carries that child's name and the test
  // never asks for it. Only the owner's session reads it; a resume link (token) or another session gets no name.
  it("gives the owner's resume page the saved child's name, and no one else", async () => {
    const childId = family.addChild(parent, 5);
    const gateFor = (who: string | null) => async () => ({ open: true, parentId: who });
    const started = await start(childId);
    if (!started.ok || started.status !== "in_progress") throw new Error("not started");
    const asked: [string, string][] = [];
    const childName = async (parentId: string, attemptId: string) => {
      asked.push([parentId, attemptId]);
      return parentId === parent ? "Alex" : null;
    };
    const address = new URLSearchParams({ attempt: started.attemptId });
    expect(await resumePageState(address, gateFor(parent), deps, childName)).toMatchObject({ kind: "test", token: null, childName: "Alex" });
    expect(asked).toEqual([[parent, started.attemptId]]);
    expect(await resumePageState(address, gateFor(randomUUID()), deps, childName)).toEqual({ kind: "tab", attemptId: started.attemptId });
    // A name lookup that fails or finds nothing leaves the page as before: this device asks for the name.
    expect(await resumePageState(address, gateFor(parent), deps, async () => null)).not.toHaveProperty("childName");
    expect(await resumePageState(address, gateFor(parent), deps, async () => { throw new Error("down"); })).not.toHaveProperty("childName");
  });

  it("resumes the open attempt inside its 24-hour window instead of starting another", async () => {
    const childId = family.addChild(parent, 4);
    family.addWorkbook(parent, childId, "v2");
    const first = await start(childId);
    if (!first.ok || first.status !== "in_progress") throw new Error("start failed");
    const ladder = await pinned(first.attemptId);
    const questionId = first.question.question.id;
    clock += 60_000;
    const answered = await submitAttemptAnswer({ attemptId: first.attemptId, parentId: parent, questionId, boxes: ladder.answers[questionId].boxes, timeMs: 8000, ...deps() });
    if (!answered.ok || answered.view.status !== "in_progress") throw new Error("expected a next question");
    clock += 23 * HOUR;
    const again = await start(childId);
    expect(again).toEqual({ ok: true, ...answered.view, resumed: true, childId, reportOnly: true });
    expect(family.attemptIds()).toEqual([first.attemptId]);
  });

  it("resumes an open attempt on its pinned snapshots when the live bank cannot be read, while a new start gets bank_unavailable", async () => {
    const childId = family.addChild(parent, 6);
    const first = await start(childId);
    if (!first.ok || first.status !== "in_progress") throw new Error("start failed");
    let liveReads = 0;
    const broken = { ...bank, readLevels: async () => { liveReads += 1; throw new Error("the live bank is down"); } };
    clock += HOUR;
    const again = await startParentAttemptV2({ parentId: parent, childId, ...deps(), bankStore: broken });
    expect(again).toEqual({ ...first, resumed: true });
    expect(liveReads).toBe(0);
    const empty = { ...bank, readLevels: async () => [] };
    expect(await startParentAttemptV2({ parentId: parent, childId, ...deps(), bankStore: empty })).toEqual({ ...first, resumed: true });
    const fresh = family.addChild(parent, 6);
    expect(await startParentAttemptV2({ parentId: parent, childId: fresh, ...deps(), bankStore: empty })).toMatchObject({ ok: false, code: "bank_unavailable", status: 503 });
    expect(family.attemptIds()).toEqual([first.attemptId]);
  });

  it("gives two starts at once the same single attempt, one new and one resumed", async () => {
    const childId = family.addChild(parent, 5);
    const [a, b] = await Promise.all([start(childId), start(childId)]);
    if (!a.ok || !b.ok) throw new Error("start failed");
    expect(a.attemptId).toBe(b.attemptId);
    expect([a.resumed, b.resumed].sort()).toEqual([false, true]);
    expect(family.attemptIds()).toEqual([a.attemptId]);
    expect({ ...b, resumed: a.resumed }).toEqual(a);
  });

  it("expires an open attempt past its window and starts a fresh one", async () => {
    const childId = family.addChild(parent, 4);
    const first = await start(childId);
    if (!first.ok) throw new Error(first.message);
    clock += 25 * HOUR;
    vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-07T20:00:00Z");
    expect(await start(childId)).toMatchObject({ ok: false, code: "not_found" });
    expect(family.attemptIds()).toEqual([first.attemptId]);
    vi.stubEnv("SIGNUP_PAUSE_FROM", "");
    const fresh = await start(childId);
    if (!fresh.ok) throw new Error(fresh.message);
    expect(fresh).toMatchObject({ resumed: false, status: "in_progress", answeredCount: 0, resumeUntil: new Date(clock + 24 * HOUR).toISOString() });
    expect(fresh.attemptId).not.toBe(first.attemptId);
    expect((await store.readAttempt(first.attemptId))!.attempt.status).toBe("expired");
    expect(family.attemptIds()).toHaveLength(2);
  });

  it("refuses a child in Kindergarten to Grade 2 with 400, and another family's or a missing child with 404, storing nothing", async () => {
    for (const grade of [0, 1, 2]) {
      const refused = await start(family.addChild(parent, grade));
      expect(refused).toMatchObject({ ok: false, code: "bad_request", status: 400 });
      expect(!refused.ok && refused.message).toMatch(/Grades 3 to 12/);
    }
    const otherFamilyChild = family.addChild(randomUUID(), 5);
    expect(await start(otherFamilyChild)).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(await start(randomUUID())).toMatchObject({ ok: false, code: "not_found", status: 404 });
    expect(await rows()).toEqual([]);
  });

  it("answers 401 signed out, 404 when the switch is closed to the family, and 201 when it is open", async () => {
    const testParent = randomUUID();
    const db = markedDb(testParent, "no-admin");
    const gate = (env: Record<string, string | undefined>) => (who: string) => assessmentV2Access(env, { signedIn: async () => who, db });
    const post = (body: unknown) => new Request("https://x.invalid/", { method: "POST", body: JSON.stringify(body) });
    const realChild = family.addChild(parent, 5);
    const testChild = family.addChild(testParent, 5);
    expect((await parentStartRoute(post({ childId: realChild }), async () => null, gate({ ASSESSMENT_V2_ENABLED: "on" }), deps)).status).toBe(401);
    expect((await parentStartRoute(post({ childId: realChild }), async () => parent, gate({}), deps)).status).toBe(404);
    expect((await parentStartRoute(post({ childId: testChild }), async () => testParent, gate({ ASSESSMENT_V2_ENABLED: "off" }), deps)).status).toBe(404);
    expect(await rows()).toEqual([]);
    expect((await parentStartRoute(post({ childId: "not-a-uuid" }), async () => testParent, gate({}), deps)).status).toBe(400);
    expect((await parentStartRoute(post({ childId: realChild }), async () => testParent, gate({}), deps)).status).toBe(404);
    expect((await parentStartRoute(post({ childId: testChild }), async () => testParent, gate({}), deps)).status).toBe(201);
    expect((await parentStartRoute(post({ childId: testChild }), async () => testParent, gate({}), deps)).status).toBe(200);
    expect((await parentStartRoute(post({ childId: realChild }), async () => parent, gate({ ASSESSMENT_V2_ENABLED: "on" }), deps)).status).toBe(201);
    expect((await rows()).map((row) => row.parentId).sort()).toEqual([parent, testParent].sort());
  });
});
