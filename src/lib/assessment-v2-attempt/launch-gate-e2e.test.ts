// The launch gate's automated end-to-end runs (UNI-332, A27): one synthetic test family per grade from 3 to 12, on a
// computer and on a phone, from the start of the test to the parent's report, through the real attempt service, facts
// step, claim, Workbook 1 start, report planning and report view. Each run must end with a completed result record, an
// open report with no missing text, and, for a placed child whose level is live, a Workbook 1 start row; a level frozen
// for the placement test only defers the start quietly, and a Clear result writes none. The funnel events of each run
// are checked too: each sent once, with no parent detail and no child grade.
//
// Everything is invented and in memory: a synthetic bank, a fake PostgREST for the attempt tables (attempt.fixtures.ts),
// invented families marked as test families. No real family is touched and no request leaves the process.
//
// What this does not replace: the human timing of each level's test rows (UNI-332) before docs/facts.md and the start
// page name a test length.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PlacementStatus } from "@/lib/assessment-v2";
import { setProductObserver, type ProductEvent } from "@/lib/product-monitoring";
import { readLadderAtVersions, type LadderInput } from "@/lib/workbook-v2-bank/ladder-reader";
import { freezeTestLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { testOnlyDraft, withOwnPrompts } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { memoryBankStore, type MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
import { hashOf } from "@/lib/workbook-v2-bank/snapshot-items";
import { named } from "@/lib/workbook-v2-bank/store.fixtures";
import type { Workbook1Plan } from "@/lib/assessment-v2-report/workbook-plan";
import type { LiveReportLevel, ReportPlanEvent, ReportPlanningStore } from "@/lib/assessment-v2-report/planning";
import { memoryWorkbookStartStore, type MemoryWorkbookStartStore } from "@/lib/workbook-v2-publish/workbook-start-memory";
import type { WorkbookStartStore } from "@/lib/workbook-v2-publish/workbook-start";
import { createPlacementFunnel, PLACEMENT_FUNNEL_EVENTS, type FunnelChannel } from "./funnel";

vi.mock("server-only", () => ({}));

const { fakeAttemptsDb, importAndFreeze, levelDraft, levelIdOf } = await import("./attempt.fixtures");
const { claimAttemptV2 } = await import("./claim");
const { supabaseClaimV2Store } = await import("./claim-store");
const { endFactsStep, startFactsStep } = await import("./facts-step");
const { readAttempt, startAnonymousAttempt, submitAttemptAnswer } = await import("./service");
const { isClearlyRushed } = await import("./report-reliability");
const { supabaseAssessmentV2Store } = await import("./supabase-store");
const { buildV2ReportFromStore } = await import("@/lib/assessment-v2-report/server");
type AttemptV2View = import("./types").AttemptV2View;
type AssessmentV2Store = import("./types").AssessmentV2Store;

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];
const T0 = Date.parse("2026-12-07T16:00:00.000Z");
const GRADES = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const DEVICES: readonly FunnelChannel[] = ["computer", "phone"];
/** Phase 1's placement range (ASSESSMENT_V2_LIVE_LEVELS, default "3-8"). */
const PHASE_ONE = { lower: 3, upper: 8 };
/** Levels with a full workbook freeze and live: a start on them is written. */
const LIVE = ["3", "4", "5"];
/** Levels frozen for the placement test only (UNI-330): a start on them waits, quietly. */
const TEST_ONLY = ["6", "7", "8"];
/** The level whose test questions take mixed numbers, fractions, coordinates and collected polynomials (PR #1557). */
const MIXED_FORMS_LEVEL = "7";
const MIXED_FORMS = ["mixed_number", "fraction", "solution_pair", "solution_triple", "collected_polynomial"] as const;
const CLAIM_BODY = { firstName: "Testchild", region: { country: "CA", subdivision: "BC" }, goals: { goal: "catch_up", feeling: "okay", help: "parent" } };
const PARENT_EMAIL = "launch-gate-parent@example.invalid";

/**
 * The scripted child of each grade: the highest level they know (every level up to it right, every level above wrong).
 * Grades 3 to 8 know the levels below their grade, so each is placed on their grade's level (Levels 3 to 5 live, 6 to 8
 * test-only); Grades 9, 10 and 12 know the whole range and come out Clear; Grade 11 is a child behind, placed on Level 5.
 */
const KNOWS: Readonly<Record<(typeof GRADES)[number], number>> = { 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 7, 9: 8, 10: 8, 11: 4, 12: 8 };

interface Expected { status: readonly PlacementStatus[]; start: "written" | "deferred" | "clear" | "rushed"; level: string | null }
function expectedOf(grade: (typeof GRADES)[number]): Expected {
  const knows = KNOWS[grade];
  if (knows >= PHASE_ONE.upper) return { status: ["clear"], start: "clear", level: null };
  const level = String(knows + 1);
  return { status: ["placed", "early-sign"], start: LIVE.includes(level) ? "written" : "deferred", level };
}

/** Level `name`'s questions, each of a form in MIXED_FORMS, every topic with enough of its own (16) to be tested. */
function mixedFormRows(name: string, topic: number): Rec[] {
  const rows: Rec[] = [];
  const entered = (id: string, form: string, prompt: string, answer: string[]) =>
    rows.push({ id, prompt, form, entries: [{ by: "Test admin A", answer }, { by: "Test admin B", answer }] });
  for (let k = 1; k <= 4; k++) {
    const n = topic * 10 + k;
    entered(`m-${topic}-${k}`, "mixed_number", `L${name}.${topic}.${k}: ${n + 1}/${n} as a mixed number = ?`, ["1", "1", String(n)]);
    entered(`f-${topic}-${k}`, "fraction", `L${name}.${topic}.${k}: ${n} out of ${n + 3} = ?`, [String(n), String(n + 3)]);
    entered(`p-${topic}-${k}`, "solution_pair", `L${name}.${topic}.${k}: solve x + y = ${n + 1}, x - y = ${n - 1}`, [String(n), "1"]);
    entered(`t-${topic}-${k}`, "solution_triple", `L${name}.${topic}.${k}: solve x = ${n}, y = -2, z = 1/2`, [String(n), "-2", "1/2"]);
  }
  // Collected polynomials come only from a shape row: one expression per topic, its own to the level.
  const a = 2 + (topic % 6);
  const b = 2 + Math.floor(topic / 6);
  rows.push({ id: `poly-${topic}`, shape: "alg.collect-terms", limits: { expressions: [`${a}(x + ${b})`] }, form: "collected_polynomial" });
  return rows;
}

/** A test-only level `name`; topic 8 builds on the level below. The mixed-forms level gets its own questions. */
function testOnlyLevel(name: string): Rec {
  const draft = withOwnPrompts(named(testOnlyDraft(`gate${name}`), name), `L${name}`);
  recs(draft.topics)[7].buildsOn = [`${name}-7`, `${Number(name) - 1}-20`];
  if (name === MIXED_FORMS_LEVEL) recs(draft.topics).forEach((topic, i) => { topic.test = mixedFormRows(name, i + 1); });
  return draft;
}

interface Bank {
  bank: MemoryBankStore;
  /** Level id by name. */
  ids: Map<string, string>;
  /** The newest snapshot of each live level, as the workbook start and the report plan read it. */
  live: Map<string, { snapshotId: string; snapshot: Rec; hash: string; levelName: string }>;
}

async function launchBank(): Promise<Bank> {
  const bank = memoryBankStore();
  const ids = new Map<string, string>();
  for (const name of LIVE) {
    // The full fixture level, renamed; its topic 8 builds on the last topic of the level below.
    const draft = withOwnPrompts(levelDraft(`gate${name}`, name, { 8: [`${name}-7`, `${Number(name) - 1}-20`] }), `L${name}`);
    await importAndFreeze(bank, draft);
    ids.set(name, levelIdOf(draft));
  }
  for (const name of TEST_ONLY) {
    const draft = testOnlyLevel(name);
    const imported = await importDraft(draft, bank);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const frozen = await freezeTestLevel(bank, levelIdOf(draft), { frozenBy: "Test admin" });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    ids.set(name, levelIdOf(draft));
  }
  const live: Bank["live"] = new Map();
  for (const name of LIVE) {
    const levelId = ids.get(name)!;
    const newest = (await bank.readSnapshots(levelId)).at(-1)!;
    expect(newest.scope ?? "full").toBe("full");
    const read = await readSnapshot(bank, newest.id);
    if (!read.ok) throw new Error(read.problem);
    live.set(levelId, { snapshotId: newest.id, snapshot: read.snapshot, hash: hashOf(read.snapshot), levelName: name });
  }
  for (const name of TEST_ONLY) {
    expect((await bank.readSnapshots(ids.get(name)!)).map(({ scope }) => scope)).toEqual(["test"]);
  }
  return { bank, ids, live };
}

/** The workbook start over the memory start store, which sees each attempt's row as the database would at its commit. */
function startStoreOver(fake: ReturnType<typeof fakeAttemptsDb>, db: MemoryWorkbookStartStore): WorkbookStartStore {
  return {
    decision: (id) => db.decision(id),
    liveSnapshot: (levelId) => db.liveSnapshot(levelId),
    async commit(id, sheet) {
      const row = fake.attempts.find((a) => a.id === id);
      if (row) {
        db.attempts.set(id, {
          completed: row.status === "completed", childId: (row.child_id as string | null) ?? null, parentId: (row.parent_id as string | null) ?? null,
          result: (row.result as never) ?? null, decision: db.attempts.get(id)?.decision ?? null,
        });
      }
      return db.commit(id, sheet);
    },
  };
}

/** The report plan over the bank's live levels and the start store's rows; a saved plan is kept per attempt. */
function planningStoreOver(gate: Bank, db: MemoryWorkbookStartStore, events: ReportPlanEvent[]): ReportPlanningStore {
  const plans = new Map<string, Workbook1Plan>();
  const liveLevels = (): LiveReportLevel[] => [...gate.live].map(([levelId, { snapshotId, snapshot, hash, levelName }]) => ({
    levelId, levelName, snapshotId, hash,
    topics: recs(snapshot.topics).map((topic) => ({ code: String(topic.code), title: String(topic.title), sheets: (topic.sheets as string[]) ?? [] })),
  }));
  return {
    readSavedPlan: async ({ attemptId }) => plans.get(attemptId) ?? null,
    async state({ attemptId, childId, result }) {
      if (result.status === "clear") return { enrolment: "none", committed: null };
      const row = db.rows.find((r) => r.childId === childId && r.startSheetId !== null);
      if (!row?.startSheetId) return { enrolment: "none", committed: null };
      return { enrolment: "none", committed: { levelId: row.levelId, sheetId: row.startSheetId, fromAttempt: db.attempts.get(attemptId)?.decision?.outcome === "written" } };
    },
    async planOnce({ attemptId }, build) {
      const saved = plans.get(attemptId);
      if (saved) return { status: "ready", plan: saved };
      const plan = await build();
      if (!plan) return { status: "failed" };
      plans.set(attemptId, plan);
      return { status: "ready", plan };
    },
    savedPlan: async ({ attemptId }) => plans.get(attemptId) ?? null,
    liveLevels: async () => liveLevels(),
    snapshot: async (snapshotId) => [...gate.live.values()].find((one) => one.snapshotId === snapshotId)?.snapshot ?? null,
    interests: async () => [],
    report: (event) => void events.push(event),
  };
}

interface RunResult {
  grade: number;
  device: FunnelChannel;
  status: PlacementStatus;
  asked: number;
  forms: Set<string>;
  start: string;
  funnel: [string, Record<string, unknown>][];
}

let gate: Bank;
const results: RunResult[] = [];
const productEvents: ProductEvent[] = [];
let fetchCalls = 0;

beforeAll(async () => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", `${PHASE_ONE.lower}-${PHASE_ONE.upper}`);
  vi.stubEnv("REPORT_V2_ENABLED", "off");
  // No request may leave the process: the fake PostgREST passes its own fetch to supabase-js.
  vi.stubGlobal("fetch", vi.fn(async () => {
    fetchCalls++;
    throw new Error("No network in the launch gate runs.");
  }));
  setProductObserver((event) => { productEvents.push(event); });
  gate = await launchBank();
}, 600_000);

afterEach(() => {
  productEvents.length = 0;
});

afterAll(() => {
  setProductObserver(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The pinned ladder of an attempt, to look up the scripted child's answers. */
async function pinnedLadder(store: AssessmentV2Store, attemptId: string): Promise<LadderInput> {
  const stored = await store.readAttempt(attemptId);
  const read = await readLadderAtVersions(gate.bank, stored!.attempt.ladderVersions);
  if (!read.ok) throw new Error(read.problems.join("\n"));
  return read;
}

/** The key's boxes for a level the child knows, else a wrong answer in the same form. */
function boxesFor(ladder: LadderInput, questionId: string, knows: number): string[] {
  const key = ladder.answers[questionId];
  const levelName = ladder.versions.find(({ levelId }) => levelId === key.levelId)!.levelName;
  if (Number(levelName) <= knows) return [...key.boxes];
  if (key.form === "collected_polynomial" || key.form === "complete_factorization") return ["x+12345"];
  return key.boxes.map((box, i) => (i === 0 ? String(Number(box.split("/")[0]) + 7) : box));
}

/**
 * One whole run: a new synthetic family's child of `grade` on `device`. `rushed`: the same child answers every question
 * in about a second, so most wrong answers are fast; the report flags the test (REPORT_RUSH_RULE) and no start is written.
 */
async function launchRun(grade: (typeof GRADES)[number], device: FunnelChannel, { rushed = false } = {}): Promise<RunResult> {
  const fake = fakeAttemptsDb();
  const store = supabaseAssessmentV2Store(fake.db);
  const startDb = memoryWorkbookStartStore();
  for (const [levelId, { snapshot }] of gate.live) {
    startDb.snapshots.set(levelId, [structuredClone(snapshot)]);
    startDb.live.add(levelId);
  }
  const parentId = crypto.randomUUID();
  // The run's family is a test family (test_accounts); it has no other child, book or card.
  startDb.testFamilies.add(parentId);
  // The rushed check the server's rollout gate applies for test families (assessment-v2-attempt/server.ts).
  const start = { store: startStoreOver(fake, startDb), isRushed: isClearlyRushed };
  const knows = KNOWS[grade];
  const timeMs = rushed ? 1_200 : 11_000;
  const clock = { now: T0 + grade * 3_600_000 + (device === "phone" ? 60_000 : 0) };
  const deps = { store, bankStore: gate.bank, now: () => clock.now, start };
  const sent: [string, Record<string, unknown>][] = [];
  const funnel = createPlacementFunnel({ track: (event, props) => void sent.push([event, props]), marks: () => null });

  // Start: the grade only, as the Rules screen sends it.
  const started = await startAnonymousAttempt({ grade, ...deps, newSeed: () => grade * 101 + (device === "phone" ? 7 : 0), newToken: () => `gate-token-${grade}-${device}` });
  if (!started.ok) throw new Error(started.message);
  const { attemptId, token } = started;
  funnel.started(attemptId, device);
  expect(fake.attempts).toHaveLength(1);
  expect(fake.attempts[0]).toMatchObject({ status: "in_progress", grade, parent_id: null, child_id: null });

  // The facts warm-up: started, then stopped, as the screen's Continue does. It never moves the placement.
  const caller = { attemptId, token, store, now: () => clock.now };
  expect(await startFactsStep(caller)).toMatchObject({ ok: true, facts: { status: "running" } });
  clock.now += 30_000;
  expect(await endFactsStep(caller)).toMatchObject({ ok: true });

  // Every question to the end, answered by the scripted child; one answer is sent twice, as a lost reply's retry does.
  const ladder = await pinnedLadder(store, attemptId);
  const forms = new Set<string>();
  let view: AttemptV2View = { status: "in_progress", attemptId, grade, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: started.resumeUntil, question: started.question };
  for (let n = 0; view.status === "in_progress"; n++) {
    if (n > 200) throw new Error(`Grade ${grade} on a ${device}: the test never finished`);
    const questionId = view.question.question.id;
    forms.add(view.question.form);
    clock.now += timeMs + 1_000;
    const boxes = boxesFor(ladder, questionId, knows);
    const reply = await submitAttemptAnswer({ ...caller, ...deps, questionId, boxes, timeMs });
    if (!reply.ok) throw new Error(`Grade ${grade} on a ${device}: ${reply.message}`);
    view = reply.view;
    if (view.status === "completed") {
      // A repeat of the last answer (its reply was lost) gives the same finished test and stores nothing again.
      const again = await submitAttemptAnswer({ ...caller, ...deps, questionId, boxes, timeMs });
      expect(again).toMatchObject({ ok: true, view: { status: "completed", completedAt: view.completedAt } });
    }
  }
  if (view.status !== "completed") throw new Error(`Grade ${grade} on a ${device}: the test ended ${view.status}`);
  funnel.finished(attemptId, device, { status: view.result.status, answeredCount: view.answeredCount });
  funnel.finished(attemptId, device, { status: view.result.status, answeredCount: view.answeredCount });

  // The result record: completed, with the result and team-only flags, still nameless and unclaimed.
  const record = fake.attempts[0];
  expect(record).toMatchObject({ id: attemptId, status: "completed", grade, parent_id: null, child_id: null });
  expect(record.completed_at).toBe(view.completedAt);
  expect((record.result as Rec).status).toBe(view.result.status);
  expect(record.flags).toMatchObject({ answerCount: view.answeredCount, tooFastCount: rushed ? view.answeredCount : 0 });
  expect(fake.answers.filter((a) => a.attempt_id === attemptId)).toHaveLength(view.answeredCount);
  expect(JSON.stringify(record)).not.toMatch(/Testchild|example\.invalid/);

  // The parent's email, then the claim with the region and goals (createNewChild: the family's first child).
  funnel.emailEntered(attemptId, device, "code");
  clock.now += 120_000;
  const claimStore = supabaseClaimV2Store(fake.db, store, async () => { throw new Error("The parent account already exists."); });
  const claimed = await claimAttemptV2({
    attemptId, token, parentId, emailVerified: true, email: PARENT_EMAIL, body: CLAIM_BODY, store: claimStore, now: () => clock.now,
    start: { ...start, attempts: store },
  });
  if (!claimed.ok) throw new Error(`Grade ${grade} on a ${device}: claim ${claimed.code}`);
  expect(claimed).toMatchObject({ attemptId, alreadyClaimed: false, reportOnly: false, reportPath: `/account/report/${attemptId}` });
  expect(fake.children).toEqual([expect.objectContaining({ id: claimed.childId, parent_id: parentId, first_name: "Testchild", grade, country: "CA", subdivision: "BC" })]);
  expect(fake.attempts[0]).toMatchObject({ parent_id: parentId, child_id: claimed.childId });

  // The Workbook 1 start: written on a live level, deferred on a test-only one, decided as Clear for a Clear child.
  const expected: Expected = rushed ? { status: ["placed", "early-sign"], start: "rushed", level: null } : expectedOf(grade);
  const decision = await startDb.decision(attemptId);
  const startOutcome = decision?.outcome ?? (rushed ? "rushed" : "deferred");
  if (expected.start === "written") {
    expect(decision).toEqual({ committed: true, outcome: "written" });
    expect(startDb.rows).toEqual([expect.objectContaining({ childId: claimed.childId, levelId: gate.ids.get(expected.level!), levelTestState: "not-due" })]);
    expect(startDb.rows[0].startSheetId).toBeTruthy();
  } else if (expected.start === "deferred" || expected.start === "rushed") {
    expect(decision).toBeNull();
    expect(startDb.rows).toEqual([]);
  } else {
    expect(decision).toEqual({ committed: false, outcome: "clear" });
    expect(startDb.rows).toEqual([]);
  }
  // A read of the finished test again (the report page's) decides nothing new and writes no second row.
  expect(await readAttempt({ ...caller, ...deps })).toMatchObject({ ok: true, view: { status: "completed" } });
  expect(startDb.rows.length).toBe(expected.start === "written" ? 1 : 0);

  // The open report: the parent's own, with no missing text and no failed plan.
  const planEvents: ReportPlanEvent[] = [];
  const loaded = await buildV2ReportFromStore({
    attemptStore: store, bankStore: gate.bank, parentId, attemptId,
    childReader: async (owner, childId) => {
      const child = fake.children.find((c) => c.id === childId && c.parent_id === owner);
      return child ? { firstName: String(child.first_name), province: (child.province as string) ?? null, country: (child.country as string) ?? null, subdivision: (child.subdivision as string) ?? null, postal: null, timeZone: null } : null;
    },
    planningStore: planningStoreOver(gate, startDb, planEvents),
    card: { src: "account" },
  });
  if (loaded.status !== "found") throw new Error(`Grade ${grade} on a ${device}: the report is ${loaded.status}`);
  const { report } = loaded;
  expect(report.view.childName).toBe("Testchild");
  expect(report.view.status).toBe(view.result.status);
  expect(report.view.regionLabel).toBe("British Columbia");
  expect(planEvents).toEqual([]);
  expect(productEvents.filter(({ code }) => code === "report_text_missing" || code.startsWith("workbook."))).toEqual([]);
  expect(JSON.stringify(report.view)).not.toMatch(/undefined|NaN|\[object Object\]/);
  expect(report.card).toBeDefined();
  if (expected.start === "written") {
    expect(report.planning?.workbook1).toMatchObject({ levelId: gate.ids.get(expected.level!) });
    expect(report.planning?.plan?.books[0]?.sheets[0]?.sheetId).toBe(startDb.rows[0].startSheetId);
  }
  if (expected.start === "deferred") expect(report.planning?.plan ?? null).toBeNull();
  // The flagged test: the report page shows the rushed notice (and the funnel's flagged event) exactly when the
  // finished test is clearly rushed; a run at a steady pace never is.
  const stored = await store.readAttempt(attemptId);
  expect(isClearlyRushed(stored!)).toBe(rushed);
  if (isClearlyRushed(stored!)) funnel.flagged(attemptId, "gated");

  return { grade, device, status: view.result.status, asked: view.answeredCount, forms, start: startOutcome, funnel: sent };
}

describe("the launch gate: one run per grade from 3 to 12, on a computer and on a phone (UNI-332)", () => {
  for (const grade of GRADES) {
    for (const device of DEVICES) {
      it(`Grade ${grade} on a ${device}: start page to report, with a result record, an open report and the right Workbook 1 start`, async () => {
        const run = await launchRun(grade, device);
        const expected = expectedOf(grade);
        expect(expected.status).toContain(run.status);
        expect(run.start).toBe(expected.start);
        expect(run.asked).toBeGreaterThan(0);
        results.push(run);
      }, 120_000);
    }
  }

  it.each(DEVICES)("a rushed Grade 6 test on a %s is flagged, writes no start, and still opens its report", async (device) => {
    const run = await launchRun(6, device, { rushed: true });
    expect(run.start).toBe("rushed");
    expect(run.funnel.map(([event]) => event)).toContain(PLACEMENT_FUNNEL_EVENTS.testFlagged);
    expect(run.funnel.find(([event]) => event === PLACEMENT_FUNNEL_EVENTS.testFlagged)?.[1]).toEqual({ status: "gated" });
    results.push(run);
  }, 120_000);

  it("sent each funnel event once per run, with no parent detail and no child grade", () => {
    expect(results).toHaveLength(GRADES.length * DEVICES.length + DEVICES.length);
    for (const run of results) {
      const events = run.funnel.map(([event]) => event);
      expect(events).toEqual([
        PLACEMENT_FUNNEL_EVENTS.testStarted, PLACEMENT_FUNNEL_EVENTS.testFinished, PLACEMENT_FUNNEL_EVENTS.questionsAsked,
        ...(run.status === "early-sign" ? [PLACEMENT_FUNNEL_EVENTS.earlySign] : []), PLACEMENT_FUNNEL_EVENTS.emailEntered,
        ...(run.start === "rushed" ? [PLACEMENT_FUNNEL_EVENTS.testFlagged] : []),
      ]);
      for (const [event, props] of run.funnel) {
        expect(Object.keys(props).every((key) => ["channel", "status", "count", "src"].includes(key))).toBe(true);
        if (event !== PLACEMENT_FUNNEL_EVENTS.testFlagged) expect(props.channel).toBe(run.device);
      }
      const sent = JSON.stringify(run.funnel);
      expect(sent).not.toMatch(/example\.invalid|Testchild|BC|grade|level/i);
      expect(run.funnel.find(([event]) => event === PLACEMENT_FUNNEL_EVENTS.questionsAsked)?.[1]).toEqual({ channel: run.device, count: run.asked });
    }
  });

  it("covered placed, Clear, written, deferred and the new answer forms across the runs, with no request out", () => {
    const outcomes = new Set(results.map(({ start }) => start));
    expect(outcomes).toEqual(new Set(["written", "deferred", "clear", "rushed"]));
    expect(results.some(({ status }) => status === "clear")).toBe(true);
    expect(results.some(({ status }) => status !== "clear")).toBe(true);
    const forms = new Set(results.flatMap((run) => [...run.forms]));
    for (const form of ["number", ...MIXED_FORMS]) expect(forms).toContain(form);
    expect(fetchCalls).toBe(0);
  });
});
