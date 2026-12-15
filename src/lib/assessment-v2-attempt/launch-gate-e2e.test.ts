// @vitest-environment happy-dom
// The launch gate's automated end-to-end runs (UNI-332, A27): one synthetic test family per grade from 3 to 12, on a
// computer and on a phone, from the start of the test to the parent's report, through the real attempt service, facts
// step, claim, Workbook 1 start, report planning and report view. Each run must end with a completed result record, an
// open report with no missing text, and, for a placed child whose level is live, a Workbook 1 start row; a level frozen
// for the placement test only defers the start quietly, and a Clear result writes none. The funnel events of each run
// are checked too: each sent once, with no parent detail and no child grade.
//
// The report step mounts the production report page (/account/report/[id], REPORT_V2_ENABLED "on", the family a test
// family) in a browser DOM: its real rush read (rush-server.ts over the run's stored answers, isClearlyRushed) decides
// the rushed notice, and its real <PlacementFlaggedOnce> sends the flagged event through the real funnel to track().
// Only the edges are stand-ins: the session, the retake RPC, the v1 report lookup, the workbook preview and track().
//
// Every test is self-contained: each makes its own runs and checks them, so any order (vitest --sequence.shuffle) passes.
// The synthetic bank is built once before all and only read after.
//
// Everything is invented and in memory: a synthetic bank, a fake PostgREST for the attempt tables (attempt.fixtures.ts),
// invented families marked as test families. No real family is touched and no request leaves the process.
//
// What this does not replace: the human timing of each level's test rows (UNI-332) before docs/facts.md and the start
// page name a test length.
import { act } from "react";
import { isAttemptView } from "./reply";
import { createRoot } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PlacementStatus } from "@/lib/assessment-v2";
import { createAnalytics } from "@/lib/analytics";
import type { ConsentState } from "@/lib/consent";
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
import { fixedWording } from "@/lib/report-wording";
import { memoryWorkbookStartStore, type MemoryWorkbookStartStore } from "@/lib/workbook-v2-publish/workbook-start-memory";
import type { WorkbookStartStore } from "@/lib/workbook-v2-publish/workbook-start";
import { createPlacementFunnel, PLACEMENT_FUNNEL_EVENTS, placementFunnel, type FunnelChannel } from "./funnel";

vi.mock("server-only", () => ({}));

/**
 * The report page's edges for the run being mounted: the parent's session, the secret-key client (the run's fake
 * PostgREST, plus the test_accounts row and the retake RPC), and the run's own report stores. Set by mountReportPage only.
 */
const page = vi.hoisted(() => ({
  parentId: null as string | null,
  admin: null as unknown,
  loadV2: null as null | ((...args: unknown[]) => Promise<unknown>),
  tracked: [] as [string, Record<string, unknown>][],
}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT FOUND"); },
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); },
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined, prefetch: () => undefined, back: () => undefined }),
  usePathname: () => "/account/report",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ getAll: () => [], get: () => undefined }) }));
vi.mock("next/server", () => ({ after: () => undefined }));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: () => page.admin,
  sessionClient: async () => page.admin,
  parentId: async () => page.parentId,
}));
// No v1 report has this id, so the page reads it as a v2 attempt.
vi.mock("@/lib/report-loading", () => ({ loadReportView: async () => null }));
vi.mock("@/lib/report-loading-server", () => ({ parentReportReader: () => ({}), adminReportReader: () => ({}) }));
vi.mock("@/lib/assessment-v2-report/server", async (original) => ({
  ...await original<typeof import("@/lib/assessment-v2-report/server")>(),
  loadV2ReportView: (...args: unknown[]) => page.loadV2!(...args),
}));
vi.mock("@/lib/assessment-v2-report/preview-server", () => ({
  workbookPreviewFor: async () => null, previewRequestable: async () => false, queueWorkbookPreview: async () => undefined,
}));
vi.mock("@/lib/report-events-server", () => ({ reportEventKey: async () => null, recordReportEvent: async () => undefined }));
vi.mock("@/lib/family-plan-offer-server", () => ({ loadFamilyPlanOffer: async () => null }));
// track() is the edge: its consent gate and PostHog's last gate have their own tests (analytics.test.ts).
vi.mock("@/lib/track", () => ({ track: (event: string, props: Record<string, unknown> = {}) => void page.tracked.push([event, props]) }));

const { fakeAttemptsDb, importAndFreeze, levelDraft, levelIdOf } = await import("./attempt.fixtures");
const { claimAttemptV2 } = await import("./claim");
const { supabaseClaimV2Store } = await import("./claim-store");
const { endFactsStep, startFactsStep } = await import("./facts-step");
const { readAttempt, startAnonymousAttempt, submitAttemptAnswer } = await import("./service");
const { isClearlyRushed } = await import("./report-reliability");
const { supabaseAssessmentV2Store } = await import("./supabase-store");
const { buildV2ReportFromStore } = await import("@/lib/assessment-v2-report/server");
const { default: ReportPage } = await import("@/app/(product)/account/(dashboard)/report/[id]/page");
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
const LEVEL_8_UNTESTED = ["8-11", "8-18"];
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
  if (name === "8") {
    // Reproduce the placement snapshot's two untested positions without using its bank content.
    for (const topic of recs(draft.topics)) {
      if (LEVEL_8_UNTESTED.includes(String(topic.code))) delete topic.test;
    }
  }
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
  /** The run's funnel events: the test's, then the report page's own (sent by its real component through track()). */
  funnel: [string, Record<string, unknown>][];
  /** The rushed notice was on the mounted report page. */
  rushNotice: boolean;
}

/** The synthetic bank: built once, then only read by the runs. Every other piece of state belongs to one run. */
let gate: Bank;
/** No request may leave the process: the fake PostgREST passes its own fetch to supabase-js. */
const noNetwork = vi.fn(async () => {
  throw new Error("No network in the launch gate runs.");
});

beforeAll(async () => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", `${PHASE_ONE.lower}-${PHASE_ONE.upper}`);
  vi.stubEnv("REPORT_V2_ENABLED", "off");
  vi.stubEnv("SIGNUP_PAUSE_FROM", "");
  vi.stubGlobal("fetch", noNetwork);
  gate = await launchBank();
}, 600_000);

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type FakeDb = ReturnType<typeof fakeAttemptsDb>;

/** A run's family, as the report page reads it. */
interface ReportFamily { fake: FakeDb; store: AssessmentV2Store; startDb: MemoryWorkbookStartStore; parentId: string; attemptId: string }

/** The family's child, as the report reads it from the children table. */
function childReaderOver(fake: FakeDb) {
  return async (owner: string, childId: string) => {
    const child = fake.children.find((c) => c.id === childId && c.parent_id === owner);
    return child ? { firstName: String(child.first_name), province: (child.province as string) ?? null, country: (child.country as string) ?? null, subdivision: (child.subdivision as string) ?? null, postal: null, timeZone: null } : null;
  };
}

/**
 * The secret-key client the report page reads with: the run's fake PostgREST (the attempt and its answers, which the
 * page's rush read decides on), the family's test_accounts row, and report_retake_status: this report is the child's
 * latest, a retake is available and the parent has not chosen to see the result anyway.
 */
function reportAdmin({ fake, parentId, attemptId }: ReportFamily) {
  const testAccount = {
    select: () => ({ eq: (_column: string, value: unknown) => ({ maybeSingle: async () => ({ data: value === parentId ? { parent_id: parentId } : null, error: null }) }) }),
  };
  return {
    from: (table: string) => (table === "test_accounts" ? testAccount : fake.db.from(table)),
    rpc: async (fn: string, args: Rec) => {
      if (fn !== "report_retake_status") throw new Error(`The report page called ${fn}`);
      expect(args).toEqual({ p_parent: parentId, p_attempt: attemptId });
      return { data: { latest: attemptId, openId: null, available: true, seen: false }, error: null };
    },
  };
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const RUSHED_TITLE = fixedWording("rushed.title");

/**
 * Mounts the production report page for the family in a browser DOM, twice (a refresh of the server tree), with the
 * report switch on as for a test family. Returns the page's text and the funnel events it sent through track().
 */
async function mountReportPage(family: ReportFamily): Promise<{ text: string; events: [string, Record<string, unknown>][] }> {
  const planEvents: ReportPlanEvent[] = [];
  page.parentId = family.parentId;
  page.admin = reportAdmin(family);
  page.loadV2 = async (_admin, parent, id, card, options) => {
    const plan = (options as { plan?: boolean | "saved-start" } | undefined)?.plan;
    return buildV2ReportFromStore({
      attemptStore: family.store, bankStore: gate.bank, parentId: parent as string, attemptId: id as string, childReader: childReaderOver(family.fake),
      ...(plan === "saved-start" && { savedStartOnly: true }),
      ...(plan !== false && { planningStore: planningStoreOver(gate, family.startDb, planEvents) }),
      isLatestResult: async () => true, card: card as never,
    });
  };
  page.tracked = [];
  // A new tab for this report: the funnel's once-markers of other runs are not in it.
  placementFunnel.reset();
  sessionStorage.clear();
  vi.stubEnv("REPORT_V2_ENABLED", "on");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const open = () => ReportPage({ params: Promise.resolve({ id: family.attemptId }), searchParams: Promise.resolve({}) } as never);
  try {
    const first = await open();
    await act(async () => root.render(first));
    const again = await open();
    await act(async () => root.render(again));
    expect(planEvents).toEqual([]);
    return { text: host.textContent ?? "", events: page.tracked.filter(([event]) => event.startsWith("placement_")) };
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.stubEnv("REPORT_V2_ENABLED", "off");
    page.admin = null;
    page.loadV2 = null;
    page.parentId = null;
  }
}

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
interface RunOptions {
  rushed?: boolean;
  consent?: ConsentState;
  level8Frontier?: boolean;
}

async function launchRun(grade: (typeof GRADES)[number], device: FunnelChannel, options: RunOptions = {}): Promise<RunResult> {
  // This run's product events only: the observer is set for the run and removed after it.
  const productEvents: ProductEvent[] = [];
  setProductObserver((event) => { productEvents.push(event); });
  try {
    return await runFamily(grade, device, options, productEvents);
  } finally {
    setProductObserver(null);
  }
}

async function runFamily(
  grade: (typeof GRADES)[number], device: FunnelChannel,
  { rushed = false, consent = "granted", level8Frontier = false }: RunOptions, productEvents: ProductEvent[],
): Promise<RunResult> {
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
  const analytics = createAnalytics({
    key: "synthetic", getConsent: () => consent, path: () => "/start/test",
    subscribe: () => vi.fn(), clearStorage: () => undefined, whenIdle: (run) => run(),
    load: async () => ({
      init: () => undefined, reset: () => undefined,
      opt_in_capturing: () => undefined, opt_out_capturing: () => undefined,
      capture: (event, props) => void sent.push([event, props ?? {}]),
    }),
  });
  analytics.begin();
  const funnel = createPlacementFunnel({ track: analytics.track, marks: () => sessionStorage });
  sessionStorage.clear();

  // Start: the grade only, as the Rules screen sends it.
  const started = await startAnonymousAttempt({ grade, ...deps, newSeed: () => grade * 101 + (device === "phone" ? 7 : 0), newToken: () => `gate-token-${grade}-${device}` });
  if (!started.ok) throw new Error(started.message);
  const { attemptId, token } = started;
  funnel.started(attemptId, device);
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
  if (grade === 7 || grade === 8) {
    expect(ladder.versions.map(({ levelName }) => levelName)).toEqual(["3", "4", "5", "6", "7", "8"]);
    expect((await store.readAttempt(attemptId))?.attempt.ladderVersions).toEqual(ladder.versions);
  }
  let view: AttemptV2View = { status: "in_progress", attemptId, grade, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: started.resumeUntil, question: started.question };
  for (let n = 0; view.status === "in_progress"; n++) {
    if (n > 200) throw new Error(`Grade ${grade} on a ${device}: the test never finished`);
    const questionId = view.question.question.id;
    forms.add(view.question.form);
    clock.now += timeMs + 1_000;
    const key = ladder.answers[questionId];
    expect(LEVEL_8_UNTESTED).not.toContain(key.topicId);
    const beforeFrontier = level8Frontier && key.levelId === gate.ids.get("8") && Number(key.topicId.split("-")[1]) < 12;
    const boxes = boxesFor(ladder, questionId, beforeFrontier ? 8 : knows);
    const reply = await submitAttemptAnswer({ ...caller, ...deps, questionId, boxes, timeMs });
    if (!reply.ok) throw new Error(`Grade ${grade} on a ${device}: ${reply.message}`);
    view = reply.view;
    expect(isAttemptView(view)).toBe(true);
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
  const reloadedFunnel = createPlacementFunnel({ track: analytics.track, marks: () => sessionStorage });
  reloadedFunnel.started(attemptId, device);
  reloadedFunnel.finished(attemptId, device, { status: view.result.status, answeredCount: view.answeredCount });
  reloadedFunnel.emailEntered(attemptId, device, "code");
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
    childReader: childReaderOver(fake),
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
  if (level8Frontier) {
    expect(view.result.start).toEqual({ levelId: gate.ids.get("8"), topicId: "8-11" });
    expect(report.view.startTopicLabel).toBe("Word problems with two unknowns");
    const card = report.card!;
    const rows = [...card.full.groups, ...card.full.laterGroups].flatMap((group) => group.rows);
    const answers = (await store.readAttempt(attemptId))!.answers;
    const observedTopics = new Set(answers.map(({ topicId }) => topicId));
    expect(new Set(rows.map(({ id }) => id))).toEqual(observedTopics);
    for (const finding of [...card.found.strong, ...card.found.work]) expect(observedTopics.has(finding.id)).toBe(true);
    expect(rows.flatMap(({ questions }) => questions.map(({ id }) => Number(id))).sort((a, b) => a - b))
      .toEqual(answers.map(({ position }) => position).sort((a, b) => a - b));
  }
  if (expected.start === "written") {
    expect(report.planning?.workbook1).toMatchObject({ levelId: gate.ids.get(expected.level!) });
    expect(report.planning?.plan?.books[0]?.sheets[0]?.sheetId).toBe(startDb.rows[0].startSheetId);
  }
  if (expected.start === "deferred") expect(report.planning?.plan ?? null).toBeNull();
  // The flagged test, as production decides and sends it: the report page itself, mounted for this family, reads the
  // stored answers, shows the rushed notice exactly when the finished test is clearly rushed (a run at a steady pace
  // never is), and its own component sends the flagged event once.
  const mounted = await mountReportPage({ fake, store, startDb, parentId, attemptId });
  const rushNotice = Boolean(RUSHED_TITLE && mounted.text.includes(RUSHED_TITLE));
  expect(rushNotice).toBe(rushed);
  expect(mounted.text).not.toMatch(/undefined|NaN|\[object Object\]/);
  if (!rushed) expect(mounted.text).toContain("Testchild");
  expect(noNetwork).not.toHaveBeenCalled();

  return { grade, device, status: view.result.status, asked: view.answeredCount, forms, start: startOutcome, funnel: [...sent, ...mounted.events], rushNotice };
}

/** Each funnel event of a run sent once, in order, with its own fields only: no parent detail and no child grade. */
function expectRunFunnel(run: RunResult) {
  const events = run.funnel.map(([event]) => event);
  expect(events).toEqual([
    PLACEMENT_FUNNEL_EVENTS.testStarted, PLACEMENT_FUNNEL_EVENTS.testFinished, PLACEMENT_FUNNEL_EVENTS.questionsAsked,
    ...(run.status === "early-sign" ? [PLACEMENT_FUNNEL_EVENTS.earlySign] : []), PLACEMENT_FUNNEL_EVENTS.emailEntered,
    ...(run.rushNotice ? [PLACEMENT_FUNNEL_EVENTS.testFlagged] : []),
  ]);
  for (const [event, props] of run.funnel) {
    expect(Object.keys(props).every((key) => ["channel", "status", "count", "src"].includes(key))).toBe(true);
    if (event !== PLACEMENT_FUNNEL_EVENTS.testFlagged) expect(props.channel).toBe(run.device);
  }
  const sent = JSON.stringify(run.funnel);
  expect(sent).not.toMatch(/example\.invalid|Testchild|BC|grade|level/i);
  expect(run.funnel.find(([event]) => event === PLACEMENT_FUNNEL_EVENTS.questionsAsked)?.[1]).toEqual({ channel: run.device, count: run.asked });
}

describe("the launch gate: one run per grade from 3 to 12, on a computer and on a phone (UNI-332)", () => {
  for (const grade of GRADES) {
    for (const device of DEVICES) {
      it(`Grade ${grade} on a ${device}: start page to report, with a result record, an open report, the right Workbook 1 start and its funnel`, async () => {
        const run = await launchRun(grade, device);
        const expected = expectedOf(grade);
        expect(expected.status).toContain(run.status);
        expect(run.start).toBe(expected.start);
        expect(run.asked).toBeGreaterThan(0);
        expect(run.rushNotice).toBe(false);
        expectRunFunnel(run);
      }, 120_000);
    }
  }

  it.each([7, 8] as const)("drops all Grade %i placement events when consent is denied", async (grade) => {
    const run = await launchRun(grade, "phone", { consent: "denied" });
    expect(run.asked).toBeGreaterThan(0);
    expect(run.funnel).toEqual([]);
  }, 120_000);

  it("can recommend the untested Level 8 topic below the first miss without inventing any findings", async () => {
    const run = await launchRun(8, "computer", { level8Frontier: true });
    expect(run.start).toBe("deferred");
    expectRunFunnel(run);
  }, 120_000);

  it.each(DEVICES)("a rushed Grade 6 test on a %s is flagged on its report page, writes no start, and still opens its report", async (device) => {
    const run = await launchRun(6, device, { rushed: true });
    expect(run.start).toBe("rushed");
    expect(run.rushNotice).toBe(true);
    expect(run.funnel.filter(([event]) => event === PLACEMENT_FUNNEL_EVENTS.testFlagged)).toEqual([[PLACEMENT_FUNNEL_EVENTS.testFlagged, { status: "gated" }]]);
    expectRunFunnel(run);
  }, 120_000);

  it("plans runs that cover placed, Clear, written, deferred and rushed", () => {
    const planned = GRADES.map(expectedOf);
    expect(new Set([...planned.map(({ start }) => start), "rushed"])).toEqual(new Set(["written", "deferred", "clear", "rushed"]));
    expect(planned.some(({ status }) => status.includes("clear"))).toBe(true);
    expect(planned.some(({ status }) => status.includes("placed"))).toBe(true);
  });

  it("asks every new answer form in a run that reaches the mixed-forms level, with no request out", async () => {
    const run = await launchRun(Number(MIXED_FORMS_LEVEL) as (typeof GRADES)[number], "computer");
    for (const form of ["number", ...MIXED_FORMS]) expect(run.forms).toContain(form);
    expect(noNetwork).not.toHaveBeenCalled();
  }, 120_000);
});
