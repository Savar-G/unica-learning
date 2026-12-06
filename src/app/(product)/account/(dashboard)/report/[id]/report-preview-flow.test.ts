import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { factsSnapshotFile } from "@/lib/workbook-v2/testing/sample";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { claimAttemptV2 } from "@/lib/assessment-v2-attempt/claim";
import { loadV2ReportView } from "@/lib/assessment-v2-report/server";
import { planWorkbook1 } from "@/lib/assessment-v2-report/workbook-plan";
import ReportPage from "./page";
import { acknowledgeRushedReport, startReportRetake } from "./rush-actions";
import { sendV2ResultsEmail } from "@/lib/assessment-v2-report/results-email-server";
import { POST as claim } from "@/app/api/assessment-v2/attempts/[id]/claim/route";

const { parent, child, attempt, retake, reportKey, tasks, state } = vi.hoisted(() => ({
  parent: "11111111-1111-4111-8111-111111111111",
  child: "22222222-2222-4222-8222-222222222222",
  attempt: "33333333-3333-4333-8333-333333333333",
  retake: "44444444-4444-4444-8444-444444444444",
  reportKey: "55555555-5555-4555-8555-555555555555",
  tasks: [] as (() => Promise<unknown> | unknown)[],
  state: { seen: false, open: false, newer: false, prefetch: false, admissions: new Set<string>() },
}));

const source = factsSnapshotFile();
const sheets = Array.from({ length: 10 }, (_, index) => ({
  ...source.sheets[0], id: `fixture-sheet-${index}`, firstPage: 2 * index + 1,
}));
const snapshot = {
  ...source,
  sheets,
  topics: [{ ...source.topics[0], sheets: sheets.map(({ id }) => id) }],
};
const result = { status: "placed", start: { levelId: snapshot.level.id, topicId: snapshot.topics[0].code } };
const read = validateSnapshot(snapshot);
if (!read.ok) throw new Error("Invalid synthetic snapshot");
const plan = planWorkbook1({ ...read, childId: child, snapshotHash: read.hash, start: result.start, postal: null, interests: [] });
if (!plan) throw new Error("Expected a synthetic Workbook 1 plan");

function relation(table: string) {
  return {
    select() { return this; },
    eq() { return this; },
    update() { return this; },
    is() {
      if (table === "report_workbook_previews") return this; // previewRequestable: the current, unsuperseded preview row
      if (table !== "assessment_v2_attempts") throw new Error("Unexpected update");
      state.seen = true;
      return { error: null };
    },
    gt() { return { data: [], error: null }; }, // previewRequestable: no admissions in the rolling window
    not() { return this; },
    maybeSingle() {
      const data = table === "test_accounts" ? { parent_id: parent } : table === "parents" ? { id: parent } : null;
      return { data, error: null };
    },
  };
}

const db = {
  from: relation,
  auth: {
    admin: { getUserById: async () => ({ data: { user: { email_confirmed_at: "2026-12-05" } } }) },
    getUser: async () => ({ data: { user: { id: parent, email: "fixture@example.test", email_confirmed_at: "2026-12-05" } } }),
  },
  async rpc(name: string, args: Record<string, unknown>) {
    if (name === "report_retake_status") {
      expect(args).toEqual({ p_parent: parent, p_attempt: attempt });
      return { data: { available: true, seen: state.seen, openId: state.open ? retake : null, latest: state.newer ? retake : attempt }, error: null };
    }
    if (name === "start_report_retake") {
      state.open = true;
      return { data: retake, error: null };
    }
    if (name === "report_event_key_for") {
      expect(args).toEqual({ p_parent: parent, p_attempt: attempt });
      return { data: reportKey, error: null };
    }
    if (name === "record_report_event") {
      expect(args).toEqual({ p_parent: parent, p_key: reportKey, p_event: "report_viewed" });
      return { data: true, error: null };
    }
    if (name === "queue_report_workbook_preview") {
      expect(args).toMatchObject({ p_parent: parent, p_attempt: attempt, p_child: child });
      state.admissions.add(String(args.p_input_key));
      return { data: "test-preview", error: null };
    }
    throw new Error(`Unexpected RPC ${name}`);
  },
};
const queueRpc = vi.spyOn(db, "rpc");

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (work: () => unknown) => tasks.push(work) }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(state.prefetch ? { "next-router-prefetch": "1" } : {}),
}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT FOUND"); },
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); },
}));
vi.mock("@/components/support-page", () => ({ SupportPage: ({ children }: { children: unknown }) => children }));
vi.mock("@/components/report-v2-card", () => ({ PlacementReportCard: () => "Full placement result" }));
vi.mock("@/lib/report-loading-server", () => ({ parentReportReader: () => ({}) }));
vi.mock("@/lib/report-loading", () => ({ loadReportView: async () => null }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => db, sessionClient: async () => db, parentId: async () => parent }));
vi.mock("@/lib/supabase-admin", () => ({ adminClient: () => db }));
vi.mock("@/lib/assessment-v2-report/results-email-server", () => ({ sendV2ResultsEmail: vi.fn() }));
vi.mock("@/lib/assessment-v2-report/server", () => ({
  loadV2ReportView: vi.fn(async () => ({
    status: "found",
    report: {
      childId: child, regionKnown: true, view: { childName: "Sam", status: "placed" }, planning: { plan },
      // The page reads the card's next step, so the fixture carries every action key as null.
      card: { next: { id: "report-v2-next", title: "Next step", heading: "Next", plan: null, call: null, clearCall: null, dashboard: null } },
    },
  })),
}));
vi.mock("@/lib/assessment-v2-attempt/supabase-store", () => ({
  supabaseAssessmentV2Store: () => ({ readAttempt: async () => ({
    attempt: { id: attempt, parentId: parent, childId: child, status: "completed", grade: 3,
      result, reportOnly: false, ladderVersions: [], rushedSeenAt: state.seen ? "2026-12-05" : null },
    answers: Array.from({ length: 15 }, () => ({ timeMs: 800, right: false })),
  }) }),
}));
vi.mock("@/lib/assessment-v2-attempt/access-server", () => ({ assessmentV2Access: async () => ({ open: true }) }));
vi.mock("@/lib/assessment-v2-attempt/claim-store", () => ({ supabaseClaimV2Store: () => ({}) }));
vi.mock("@/lib/workbook-v2-publish/make-book-server", () => ({ workbookStartStore: () => ({}) }));
vi.mock("@/lib/assessment-v2-attempt/claim", () => ({
  claimAttemptV2: vi.fn(async () => ({ ok: true, attemptId: attempt, childId: child, reportOnly: false })),
}));
vi.mock("@/lib/assessment-v2-attempt/service", () => ({
  prepareAttempt: async () => ({ ok: true, attempt: {
    accessTokenHash: "0".repeat(64), seed: 1, rulesVersion: "test", rules: {}, ladderVersions: [],
  } }),
}));
vi.mock("@/lib/assessment-v2-report/child-reader", () => ({ supabaseV2ChildReader: () => async () => ({ postal: null }) }));
vi.mock("@/lib/assessment-v2-report/planning-store", () => ({
  supabaseReportPlanningStore: () => ({
    state: async () => ({ enrolment: "none", committed: null }),
    planOnce: async (_input: unknown, build: () => Promise<unknown>) => ({ status: "ready", plan: await build() }),
  }),
}));
vi.mock("@/lib/workbook-v2-bank/supabase-store", () => ({
  supabaseBankStore: () => ({
    readLevels: async () => [{ id: snapshot.level.id, status: "live" }],
    readSnapshots: async () => [{ id: "fixture-snapshot" }],
  }),
}));
vi.mock("@/lib/workbook-v2-bank/snapshot-read", () => ({
  readSnapshot: async () => ({ ok: true, snapshot, hash: read.hash }),
}));

const openReport = async () => renderToStaticMarkup(await ReportPage({
  params: Promise.resolve({ id: attempt }), searchParams: Promise.resolve({}),
}));
const calls = (rpc: string) => queueRpc.mock.calls.filter(([name]) => name === rpc).length;
const queued = () => calls("queue_report_workbook_preview");
async function flush() {
  for (const work of tasks.splice(0)) await work();
}
async function claimReport() {
  const response = await claim(new Request("https://fixture.invalid/claim", { method: "POST", body: "{}" }), {
    params: Promise.resolve({ id: attempt }),
  });
  expect(response.status).toBe(200);
  await flush();
}

beforeEach(() => {
  vi.stubEnv("REPORT_V2_ENABLED", "on");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
  queueRpc.mockClear();
  vi.mocked(claimAttemptV2).mockClear();
  vi.mocked(sendV2ResultsEmail).mockClear();
  vi.mocked(loadV2ReportView).mockClear();
  tasks.splice(0);
  Object.assign(state, { seen: false, open: false, newer: false, prefetch: false });
  state.admissions.clear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  expect(queueRpc.mock.calls.map(([name]) => name).filter((name) => name.includes("checkout"))).toEqual([]);
});

describe("a rushed report's printed workbook preview", () => {
  it("defers on claim and gated report load, then admits one preview after the parent sees the result", async () => {
    await claimReport();
    expect(claimAttemptV2).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ parentId: parent, attemptId: attempt, emailVerified: true }));
    expect(sendV2ResultsEmail).toHaveBeenCalledExactlyOnceWith(db, { attemptId: attempt, parentId: parent, childId: child });
    const gated = await openReport();
    expect(gated).toContain("See this result anyway");
    expect(gated).not.toContain("Full placement result");
    expect(loadV2ReportView).toHaveBeenLastCalledWith(db, parent, attempt, undefined, { plan: false });
    await flush();
    expect(queued()).toBe(0);
    expect(calls("report_event_key_for")).toBe(0);

    await expect(acknowledgeRushedReport(attempt)).rejects.toThrow(`REDIRECT /account/report/${attempt}`);
    expect(await openReport()).toContain("Full placement result");
    await flush();
    expect(queued()).toBe(1);
    expect(state.admissions.size).toBe(1);
    expect(calls("record_report_event")).toBe(1);

    state.prefetch = true;
    await openReport();
    await flush();
    expect(calls("report_event_key_for")).toBe(1);
    expect(calls("record_report_event")).toBe(1);

    state.prefetch = false;
    await Promise.all([openReport(), openReport()]);
    await flush();
    expect(state.admissions.size).toBe(1);
    expect(sendV2ResultsEmail).toHaveBeenCalledTimes(1);
  });

  it("defers while a retake is open and never admits the superseded original", async () => {
    await claimReport();
    await expect(startReportRetake(attempt)).rejects.toThrow(`REDIRECT /start/resume?attempt=${retake}`);
    expect(await openReport()).toContain("See this result anyway");
    await flush();
    expect(queued()).toBe(0);

    // A concurrent acknowledgment must not queue the original while the retake is in progress.
    await expect(acknowledgeRushedReport(attempt)).rejects.toThrow(`REDIRECT /account/report/${attempt}`);
    await openReport();
    await flush();
    expect(queued()).toBe(0);

    state.newer = true;
    await expect(openReport()).rejects.toThrow(`REDIRECT /account/report/${retake}`);
    await claimReport();
    expect(queued()).toBe(0);
  });
});
