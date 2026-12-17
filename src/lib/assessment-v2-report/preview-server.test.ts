import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { factsSnapshotFile } from "@/lib/workbook-v2/testing/sample";
import type { Workbook1Plan } from "./workbook-plan";
import { planWorkbook1 } from "./workbook-plan";

const { parent, child, attempt, state } = vi.hoisted(() => ({
  parent: "11111111-1111-4111-8111-111111111111",
  child: "22222222-2222-4222-8222-222222222222",
  attempt: "33333333-3333-4333-8333-333333333333",
  state: {
    lower: null as "lower" | "unread" | null, stored: null as unknown, built: 0, rpcs: [] as string[], current: null as { failed_at: string | null } | null,
    admissions: [] as { attempt_id: string }[], failRead: false, enrolment: "none" as "none" | "existing" | "v2-book",
  },
}));

const base = factsSnapshotFile();
const sheets = Array.from({ length: 10 }, (_, index) => ({ ...base.sheets[0], id: `fixture-sheet-${index}`, firstPage: 2 * index + 1 }));
const source = { ...base, sheets, topics: [{ ...base.topics[0], sheets: sheets.map(({ id }) => id) }] };
const read = validateSnapshot(source);
if (!read.ok) throw new Error("Invalid synthetic snapshot");
const result = { status: "placed", start: { levelId: source.level.id, topicId: source.topics[0].code } };
const plan = planWorkbook1({ childId: child, ...read, snapshotHash: read.hash, start: result.start, postal: null, interests: [] });
if (!plan) throw new Error("Expected a synthetic Workbook 1 plan");

const db = {
  from: (table: string) => ({
    select() { return this; },
    eq() { return this; },
    is() { return this; },
    gt() {
      if (state.failRead) return { error: new Error("read failed"), data: null };
      return { error: null, data: state.admissions };
    },
    maybeSingle() {
      if (state.failRead) return { error: new Error("read failed"), data: null };
      return { error: null, data: table === "test_accounts" ? { parent_id: parent } : state.current };
    },
  }),
  auth: { admin: { getUserById: async () => ({ data: { user: { email_confirmed_at: "2026-12-05" } } }) } },
  async rpc(name: string) {
    state.rpcs.push(name);
    return { data: "test-preview", error: null };
  },
};

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-admin", () => ({ adminClient: () => db }));
vi.mock("@/lib/lower-placement", () => ({
  lowerPlacement: async () => {
    if (state.lower === "unread") throw new Error("Placement unreadable");
    return state.lower === "lower" ? { levelId: "level-2", levelName: "2", live: false } : null;
  },
}));
vi.mock("@/lib/product-monitoring", () => ({ monitorProduct: () => undefined }));
vi.mock("@/lib/assessment-v2-attempt/report-reliability", () => ({ isClearlyRushed: () => false }));
vi.mock("@/lib/assessment-v2-attempt/supabase-store", () => ({
  supabaseAssessmentV2Store: () => ({ readAttempt: async () => ({
    attempt: { id: attempt, parentId: parent, childId: child, status: "completed", grade: 3, result, reportOnly: false, ladderVersions: [] },
    answers: [],
  }) }),
}));
vi.mock("./child-reader", () => ({ supabaseV2ChildReader: () => async () => ({ postal: null }) }));
vi.mock("./planning-store", () => ({
  supabaseReportPlanningStore: () => ({
    state: async () => ({ enrolment: state.enrolment, committed: null }),
    interests: async () => [],
    // The store's contract: a saved plan that passes `current` is reused. Anything else is replaced by a new build.
    planOnce: async (_input: unknown, build: () => Promise<Workbook1Plan | null>, current: (plan: Workbook1Plan) => boolean = () => true) => {
      if (state.stored && current(state.stored as Workbook1Plan)) return { status: "ready", plan: state.stored };
      state.built += 1;
      state.stored = await build();
      return { status: "ready", plan: state.stored };
    },
  }),
}));
vi.mock("@/lib/workbook-v2-bank/supabase-store", () => ({
  supabaseBankStore: () => ({
    readLevels: async () => [{ id: source.level.id, status: "live" }],
    readSnapshots: async () => [{ id: "fixture-snapshot" }],
  }),
}));
vi.mock("@/lib/workbook-v2-bank/snapshot-read", () => ({
  readSnapshot: async () => ({ ok: true, snapshot: source, hash: read.hash }),
}));

const { previewRequestable, queueWorkbookPreview } = await import("./preview-server");

beforeEach(() => {
  vi.stubEnv("REPORT_V2_ENABLED", "on");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
  Object.assign(state, { lower: null, stored: null, built: 0, rpcs: [], current: null, admissions: [], failRead: false, enrolment: "none" });
});
afterEach(() => vi.unstubAllEnvs());

describe("queueWorkbookPreview", () => {
  it.each(["lower", "unread"] as const)("does not build or queue an older test account preview when placement is %s", async (lower) => {
    state.lower = lower;
    await queueWorkbookPreview(parent, attempt);
    expect(state.built).toBe(0);
    expect(state.rpcs).toEqual([]);
  });

  it("queues the stored plan when it matches the current inputs", async () => {
    state.stored = plan;
    await queueWorkbookPreview(parent, attempt);
    expect(state.built).toBe(0);
    expect(state.rpcs).toEqual(["queue_report_workbook_preview"]);
  });

  it("plans once when no plan is stored", async () => {
    await queueWorkbookPreview(parent, attempt);
    expect(state.built).toBe(1);
    expect(state.stored).toEqual(plan);
    expect(state.rpcs).toEqual(["queue_report_workbook_preview"]);
  });

  it.each(["existing", "v2-book"] as const)("queues no preview for a child with %s enrolment", async (enrolment) => {
    state.enrolment = enrolment;
    await queueWorkbookPreview(parent, attempt);
    expect(state.built).toBe(0);
    expect(state.rpcs).toEqual([]);
  });

  it("keeps a valid stored plan when the snapshot has moved on, and builds no preview for it", async () => {
    const older = { ...plan, snapshotHash: "older-snapshot" };
    state.stored = older;
    await queueWorkbookPreview(parent, attempt);
    expect(state.stored).toBe(older);
    expect(state.built).toBe(0);
    expect(state.rpcs).toEqual([]);
  });
});

describe("previewRequestable", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

  it("allows a first request", async () => {
    expect(await previewRequestable(db as never, parent, attempt, now)).toBe(true);
  });

  it("waits out the retry delay after a failed set, then allows a retry", async () => {
    state.current = { failed_at: minutesAgo(5) };
    expect(await previewRequestable(db as never, parent, attempt, now)).toBe(false);
    state.current = { failed_at: minutesAgo(16) };
    expect(await previewRequestable(db as never, parent, attempt, now)).toBe(true);
  });

  it("refuses a new attempt at the limit but not one that already had a preview", async () => {
    state.admissions = [{ attempt_id: "a" }, { attempt_id: "b" }, { attempt_id: "c" }];
    expect(await previewRequestable(db as never, parent, attempt, now)).toBe(false);
    state.admissions = [{ attempt_id: attempt }, { attempt_id: "b" }, { attempt_id: "c" }];
    expect(await previewRequestable(db as never, parent, attempt, now)).toBe(true);
  });

  it("does not request when the state cannot be read", async () => {
    state.failRead = true;
    expect(await previewRequestable(db as never, parent, attempt, now)).toBe(false);
  });
});
