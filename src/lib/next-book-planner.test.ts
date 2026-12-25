import { beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
const cv = vi.hoisted(() => ({ newer: null as string | null }));
vi.mock("./workbook-curriculum", async importOriginal => {
  const real = await importOriginal<typeof import("./workbook-curriculum")>();
  return { ...real, curriculumVersion: (key: string) => cv.newer ?? real.curriculumVersion(key) };
});
vi.mock("./workbook-next-book-snapshot", async importOriginal => {
  const real = await importOriginal<typeof import("./workbook-next-book-snapshot")>();
  const plans = new Map<string, ReturnType<typeof real.planNextBookFromSnapshot>>();
  const plan: typeof real.planNextBookFromSnapshot = (input, options) => {
    if (options) return real.planNextBookFromSnapshot(input, options);
    const key = JSON.stringify([cv.newer, input]);
    const result = plans.get(key) ?? real.planNextBookFromSnapshot(input);
    plans.set(key, result);
    return structuredClone(result);
  };
  return { ...real, planNextBookFromSnapshot: plan };
});
import { baselineOf, CUTOFF, frozenOf, jobBook, mark, PARENT, CHILD, printedItems, shippedBook } from "./workbook-book1.fixture";
import { approvedWorkbook } from "./workbook-ship";
import { book2Planning, type Book1Baseline } from "./workbook-book1-baseline";
import { nextBookIssuedSkills, planNextBookFromSnapshot, type NextBookSnapshot } from "./workbook-next-book-snapshot";
import { frozenView, itemKey, prepareNextBook, refreshNextBookSnapshot, type NextBookCapture, type NextBookDeps, type NextBookPlanner,
  type NextBookSnapshotRecord } from "./next-book-snapshot";
import { memoryNextBookSnapshots } from "./next-book-snapshot-memory";
import { memoryNextBookDue } from "./next-book-step-memory";
import { runNextBookStep } from "./next-book-step";
import { prepareFromSnapshot } from "./next-book-admin";
import { book1Capture } from "./next-book-snapshot-server";
import { captureNextBookEvidence } from "./next-book-capture";
import { TEST_FAMILIES_ONLY } from "./next-book-admin";
import { BOOK1_RECORD_UNAVAILABLE, nextBookPlanner, nextBookWiring, plannerScope, snapshotPlanner } from "./next-book-planner";
import type { FrozenWorkbookSourcesV2 } from "./workbook-progress-source";

const MIN = 60_000;
const ADMIN = { id: "00000000-0000-4000-8000-0000000000ad", email: "admin@example.invalid" };
type Item = ReturnType<typeof printedItems>[number];
let sources: FrozenWorkbookSourcesV2, baseline: Book1Baseline, bookId: string, revision: string;
let later: Item, area: Item[], fresh: Item;
let sourceBook: ReturnType<typeof shippedBook>, record: ReturnType<typeof baselineOf>["record"];

beforeAll(async () => {
  const job = await jobBook(5), made = baselineOf(job);
  baseline = made.baseline;
  const book = shippedBook(approvedWorkbook(job.final), job.runId, job.frame);
  const all = printedItems(book).filter(e => e.day <= 7 && e.mastery.eligible);
  area = all.filter(e => e.teaching?.itemStep?.skill === "3.9-area-square-units" && e.teaching.itemStep.step === 4);
  for (const e of area) mark(book, e, "right");
  const wrong = all.find(e => e.teaching?.itemStep?.skill === "4.1-expanded-form")!;
  mark(book, wrong, "wrong");
  fresh = all.find(e => e !== wrong && !area.includes(e))!;
  later = printedItems(book).find(e => e.day >= 8 && e.mastery.eligible)!;
  mark(book, later, "right");
  sources = frozenOf(book, made.record);
  sourceBook = structuredClone(book); record = made.record;
  bookId = book.book.id; revision = book.book.printed_revision!;
}, 300_000);

const keyOf = (e: Item) => itemKey(e.identity);

function world(over: { capture?: NextBookCapture } = {}) {
  const clock = { now: CUTOFF };
  const m = memoryNextBookSnapshots(() => clock.now);
  m.state.books.push({ id: bookId, parentId: PARENT, childId: CHILD, number: 1, status: "shipped", printedRevision: revision });
  m.state.deliveries.add(bookId);
  m.state.admins.add(ADMIN.id);
  m.state.testAccounts.add(PARENT);
  m.state.receipts.push({ id: "receipt-1", workbookId: bookId, printedRevision: revision, photoRevision: "photo-1", acceptedAt: CUTOFF - 2 * MIN });
  m.state.jobs.set("photo-1", "finished");
  const capture = over.capture ?? book1Capture({ capture: async () => structuredClone(sources) });
  const claim = (reason: "day7_scanned" | "delivery_backstop" = "day7_scanned") => {
    m.state.claims.push({ id: "claim-1", workbookId: bookId, parentId: PARENT, childId: CHILD, number: 1, printedRevision: revision, reason,
      claimedAt: CUTOFF - MIN, receiptIds: ["receipt-1"], deliveryAuditId: 7 });
    return { kind: "claim" as const, triggerId: "claim-1" };
  };
  const deps = (planner: NextBookPlanner = nextBookPlanner()!): NextBookDeps => ({ store: m.store, capture, planner,
    run: { maxAttempts: 2, staleSeconds: 360, testOnly: nextBookWiring(planner)!.testOnly } });
  const row = () => m.state.snapshots.find(s => s.workbookId === bookId && s.revision === 1)!;
  return { m, clock, claim, deps, row };
}

function paused() {
  let release!: () => void, began!: () => void;
  const gate = new Promise<void>(r => { release = r; }), started = new Promise<void>(r => { began = r; });
  const real = nextBookPlanner()!;
  const planner: NextBookPlanner = { async plan(input) { began(); await gate; return real.plan(input); } };
  return { planner, started, release };
}

function recording() {
  const seen: NextBookSnapshot[] = [];
  const planner = snapshotPlanner(input => { seen.push(structuredClone(input.snapshot)); return planNextBookFromSnapshot(input); });
  return { seen, planner };
}

function planOf(row: NextBookSnapshotRecord) {
  if (!row.plan || !row.frozen) throw Error(`no plan: ${JSON.stringify({ frozen: !!row.frozen })}`);
  return { plan: row.plan, frozen: row.frozen };
}

describe("the next-book planner wiring", () => {
  it("plans a Day 7 snapshot with the real planner and admits one run, every consumed mark inside the ledger", async () => {
    const w = world(), r = recording();
    const outcome = await prepareNextBook(w.claim(), w.deps(r.planner), CUTOFF);
    expect(outcome, JSON.stringify(outcome)).toMatchObject({ status: "queued", snapshotId: w.row().id });
    const { plan, frozen } = planOf(w.row());
    const ledger = new Map(frozen.ledger.map(l => [l.key, l.version]));
    for (const e of area) expect(ledger.get(keyOf(e))).toBe(2);
    expect(ledger.has(keyOf(later))).toBe(false);
    expect(frozen.held).toEqual(expect.arrayContaining([expect.objectContaining({ key: keyOf(later), reason: "outside-days" })]));
    expect(plan.consumed.length).toBeGreaterThan(0);
    for (const c of plan.consumed) {
      expect(ledger.get(c.key)).toBe(c.version);
      expect(c.firstVersion).toBeLessThanOrEqual(c.version);
    }
    expect(plan.consumed.map(c => c.key)).toEqual(expect.arrayContaining(area.map(keyOf)));
    expect(plan.held.some(h => h.key === null && typeof h.skill === "string" && typeof h.step === "number")).toBe(true);
    const real = await vi.importActual<typeof import("./workbook-next-book-snapshot")>("./workbook-next-book-snapshot");
    const direct = real.planNextBookFromSnapshot({ sources: frozen.sources, snapshot: r.seen[0] });
    if (!direct.ok) throw Error(direct.reason);
    expect(plan.planHash).toBe(direct.planHash);
    expect(plan.planInput).toEqual(JSON.parse(JSON.stringify(direct.planningInput)));
    expect(plan.held).toEqual(JSON.parse(JSON.stringify(direct.held)));
    expect(plan.planInput.workbook.number).toBe(2);
    expect(w.m.state.runs).toEqual([expect.objectContaining({ number: 2, snapshotId: w.row().id, status: "queued" })]);
    expect(await prepareNextBook(w.claim(), w.deps(r.planner), CUTOFF + MIN)).toEqual(outcome);
    expect(r.seen).toHaveLength(1);
  }, 120_000);

  it("maps the scope: Day 7 claim -> day7, backstop and admin with no claim -> backstop, refresh -> later-book", async () => {
    expect(plannerScope({ revision: 1, reason: "day7_scanned" })).toBe("day7");
    expect(plannerScope({ revision: 1, reason: "delivery_backstop" })).toBe("backstop");
    expect(plannerScope({ revision: 1, reason: "admin_prepare" })).toBe("backstop");
    for (const reason of ["day7_scanned", "delivery_backstop", "admin_prepare"] as const) expect(plannerScope({ revision: 2, reason })).toBe("later-book");

    const day7 = world(), d = recording();
    expect((await prepareNextBook(day7.claim(), day7.deps(d.planner), CUTOFF)).status).toBe("queued");
    const row = day7.row();
    expect(d.seen).toEqual([{ id: row.id, workbookId: bookId, cutoff: row.frozen!.frozenAt, scope: "day7", issuedSkills: nextBookIssuedSkills(sources) }]);
    expect(row.frozen!.frozenAt).toBe(CUTOFF);

    const backstop = world(), b = recording();
    expect((await prepareNextBook(backstop.claim("delivery_backstop"), backstop.deps(b.planner), CUTOFF)).status).toBe("queued");
    expect(b.seen.map(s => s.scope)).toEqual(["backstop"]);
    expect(backstop.row().frozen!.ledger.some(l => l.key === keyOf(later))).toBe(true);

    const admin = world(), a = recording();
    expect((await prepareNextBook({ kind: "admin", workbookId: bookId, actor: ADMIN }, admin.deps(a.planner), CUTOFF)).status).toBe("queued");
    expect(admin.row()).toMatchObject({ reason: "admin_prepare", triggerId: null });
    expect(admin.row().frozen!.scope).toMatchObject({ kind: "backstop", request: "backstop" });
    expect(a.seen.map(s => s.scope)).toEqual(["backstop"]);

    const draftId = "draft-1";
    day7.m.state.runs[0].draftId = draftId;
    day7.m.state.drafts.set(draftId, { parentId: PARENT, childId: CHILD });
    day7.m.state.marks = [{ workbookId: bookId, key: keyOf(later), version: 2, day: later.day, pageId: later.identity.pageId }];
    day7.clock.now = CUTOFF + 10 * MIN;
    const refreshed = await refreshNextBookSnapshot(draftId, ADMIN, day7.deps(d.planner), day7.clock.now);
    if (!refreshed.ok) throw Error(refreshed.reason);
    expect(refreshed.frozen.scope).toMatchObject({ kind: "refresh", request: "later-book" });
    expect(await prepareNextBook({ kind: "snapshot", snapshotId: refreshed.snapshotId }, day7.deps(d.planner), day7.clock.now))
      .toEqual({ status: "planned", snapshotId: refreshed.snapshotId, revision: 2, admission: "refresh" });
    expect(d.seen.map(s => s.scope)).toEqual(["day7", "later-book"]);
    expect(d.seen[1]).toMatchObject({ id: refreshed.snapshotId, cutoff: CUTOFF + 10 * MIN });
    expect(day7.m.state.runs).toHaveLength(1);
  }, 240_000);

  it("refuses a planner answer that consumes outside the ledger, and saves no plan", async () => {
    for (const misuse of ["outside", "version"] as const) {
      const w = world();
      const planner = snapshotPlanner(input => {
        const real = planNextBookFromSnapshot(input);
        if (!real.ok) return real;
        const consumed = misuse === "outside"
          ? [...real.consumed, { key: keyOf(later), firstVersion: 2, effectiveVersion: 2 }]
          : real.consumed.map((c, i) => i === 0 ? { ...c, effectiveVersion: c.effectiveVersion + 1 } : c);
        return { ...real, consumed };
      });
      expect(await prepareNextBook(w.claim(), w.deps(planner), CUTOFF)).toEqual({ status: "refused", reason: "consumed-outside-ledger", snapshotId: w.row().id });
      expect(w.row().frozen).not.toBeNull();
      expect(w.row().plan).toBeNull();
      expect(w.m.state.runs).toEqual([]);
    }
  }, 120_000);

  it("refuses with 'The Book 1 starting record is unavailable.' when nextBookIssuedSkills is null, and saves no plan", async () => {
    const base = book1Capture({ capture: async () => structuredClone(sources) });
    const w = world({ capture: async r => {
      const c = await base(r);
      return c.status === "captured" ? { ...c, sources: { ...c.sources, book1: undefined } as unknown as FrozenWorkbookSourcesV2 } : c;
    } });
    const plan = vi.fn(planNextBookFromSnapshot);
    expect(await prepareNextBook(w.claim(), w.deps(snapshotPlanner(plan)), CUTOFF))
      .toEqual({ status: "refused", reason: `planner-${BOOK1_RECORD_UNAVAILABLE}`, snapshotId: w.row().id });
    expect(plan).not.toHaveBeenCalled();
    expect(w.row().frozen).not.toBeNull();
    expect(w.row().plan).toBeNull();
    expect(w.m.state.runs).toEqual([]);
    expect(await snapshotPlanner(plan).plan({ ...structuredClone({ snapshot: w.row().frozen!.snapshot, history: w.row().frozen!.history }), frozen: frozenView(w.row())! }))
      .toEqual({ ok: false, reason: BOOK1_RECORD_UNAVAILABLE });
  }, 120_000);

  it("a Book 1 record made on an older curriculum not in the archive: the planner refuses, the chain stays frozen with no plan and no run, and plans once it is accepted", async () => {
    const recorded = baseline.planning.placement.curriculum.version;
    expect(baseline.curriculum.version).toBe(recorded);
    try {
      cv.newer = "f".repeat(64);
      expect(book2Planning(baseline, { prepareOnly: true })).toEqual({ ok: false, reason: "curriculum-history-missing" });
      expect(book2Planning(baseline, { prepareOnly: true, exactCurriculum: true })).toEqual({ ok: false, reason: "curriculum-version-changed" });
      const w = world();
      const outcome = await prepareNextBook(w.claim(), w.deps(), CUTOFF);
      expect(outcome).toEqual({ status: "refused", reason: "planner-The curriculum Book 1 was planned on is not in the curriculum history.", snapshotId: w.row().id });
      expect(w.row().frozen).not.toBeNull();
      expect(w.row().plan).toBeNull();
      expect(w.m.state.runs).toEqual([]);
      expect(await memoryNextBookDue(w.m.state).page({ size: 20, after: null, parents: null })).toMatchObject({ items: [{ kind: "chain", id: w.row().id }] });
      cv.newer = null;
      expect((await prepareNextBook({ kind: "snapshot", snapshotId: w.row().id }, w.deps(), CUTOFF + MIN)).status).toBe("queued");
      expect(w.row().frozen!.frozenAt).toBe(CUTOFF);
    } finally { cv.newer = null; }
  }, 120_000);

  it("a first scored mark after the cutoff is left out of the history and the ledger, kept in the sources, and held by the planner", async () => {
    const b = structuredClone(sourceBook);
    const row = mark(b, fresh, "right", new Date(CUTOFF + 1000).toISOString());
    const late = frozenOf(b, record);
    const key = keyOf(fresh);
    const request = { snapshotId: "00000000-0000-4000-8500-000000000099", parentId: PARENT, childId: CHILD, workbookId: bookId,
      printedRevision: revision, scope: "day7" as const, cutoff: CUTOFF };
    const captured = captureNextBookEvidence(request, late);
    if (captured.status !== "captured") throw Error(JSON.stringify(captured));
    expect(captured.sources.books[0].items.some(m => m.id === row.id)).toBe(true);
    expect(captured.fence.books[0].counts.items).toBe(b.items.length - 1);
    const planned = planNextBookFromSnapshot({ sources: late, snapshot: { id: request.snapshotId, workbookId: bookId, cutoff: CUTOFF, scope: "day7",
      issuedSkills: nextBookIssuedSkills(late)! } });
    if (!planned.ok) throw Error(planned.reason);
    expect(planned.held).toEqual(expect.arrayContaining([expect.objectContaining({ key, reason: "after cutoff" })]));
    const w = world({ capture: book1Capture({ capture: async () => structuredClone(late) }) });
    expect(await prepareNextBook(w.claim(), w.deps(), CUTOFF)).toMatchObject({ status: "queued" });
    const { plan, frozen } = planOf(w.row());
    expect(frozen.ledger.some(l => l.key === key)).toBe(false);
    expect(plan.consumed.some(c => c.key === key)).toBe(false);
    expect(plan.held).toEqual(expect.arrayContaining([expect.objectContaining({ key, reason: "after cutoff" })]));
  }, 120_000);

  it("a test mark removed while the plan runs: the admin button and the cron step refuse at admission; a test family still queues", async () => {
    expect(nextBookWiring()).toMatchObject({ testOnly: true });

    const admin = world(), a = paused();
    const press = (planner: NextBookPlanner) => prepareFromSnapshot(ADMIN, CHILD, { planner, realFamilies: false, placedLower: async () => null,
      prepare: p => (trigger, now) => prepareNextBook(trigger, admin.deps(p), now),
      family: async () => ({ parentId: PARENT, deleting: false, testFamily: admin.m.state.testAccounts.has(PARENT), deliveredBook1: bookId,
        zone: "America/Vancouver" }), now: () => CUTOFF });
    const pressed = press(a.planner);
    await a.started;
    admin.m.state.testAccounts.delete(PARENT);
    a.release();
    expect(await pressed).toEqual({ ok: false, error: "refused", line: TEST_FAMILIES_ONLY });
    expect(admin.m.state.runs).toEqual([]);
    expect(admin.row().plan).not.toBeNull();
    admin.m.state.testAccounts.add(PARENT);
    expect(await press(nextBookPlanner()!)).toEqual({ ok: true, line: "Next book queued." });
    expect(admin.m.state.runs).toEqual([expect.objectContaining({ number: 2, snapshotId: admin.row().id })]);

    const step = world(), c = paused();
    step.claim();
    const ran = runNextBookStep({ release: { mode: "test-only", testParents: [PARENT] }, planner: c.planner,
      prepare: p => (trigger, now) => prepareNextBook(trigger, step.deps(p), now), reader: memoryNextBookDue(step.m.state),
      testAccount: async id => step.m.state.testAccounts.has(id), realFamilies: false, openPlan: async () => false, placedLower: async () => false,
      time: { now: () => CUTOFF, endAt: CUTOFF + 55_000 } });
    await c.started;
    step.m.state.testAccounts.delete(PARENT);
    c.release();
    expect(await ran).toMatchObject({ status: "ran", prepared: 1, outcomes: { "refused:test-families-only": 1 } });
    expect(step.m.state.runs).toEqual([]);
  }, 240_000);

  it("nextBookWiring is ready, and the cron step and the admin button both reach the planner", async () => {
    const planner = nextBookPlanner();
    expect(planner).not.toBeNull();
    expect(nextBookWiring()).toEqual({ planner: expect.objectContaining({ plan: expect.any(Function) }), testOnly: true });
    expect(nextBookWiring(null)).toBeNull();

    const step = world(), s = recording();
    step.claim();
    const result = await runNextBookStep({ release: { mode: "test-only", testParents: [PARENT] }, planner: s.planner,
      prepare: p => (trigger, now) => prepareNextBook(trigger, step.deps(p), now), reader: memoryNextBookDue(step.m.state),
      testAccount: async () => true, realFamilies: false, openPlan: async () => false, placedLower: async () => false, time: { now: () => CUTOFF, endAt: CUTOFF + 55_000 } });
    expect(result).toMatchObject({ status: "ran", due: 1, prepared: 1, outcomes: { queued: 1 } });
    expect(s.seen.map(x => x.scope)).toEqual(["day7"]);

    const admin = world(), a = recording();
    const answer = await prepareFromSnapshot(ADMIN, CHILD, { planner: a.planner, prepare: p => (trigger, now) => prepareNextBook(trigger, admin.deps(p), now),
      realFamilies: false, placedLower: async () => null, family: async () => ({ parentId: PARENT, deleting: false, testFamily: true, deliveredBook1: bookId, zone: "America/Vancouver" }),
      now: () => CUTOFF });
    expect(answer).toEqual({ ok: true, line: "Next book queued." });
    expect(a.seen.map(x => x.scope)).toEqual(["backstop"]);
  }, 240_000);
});
