import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SampleReportPage from "@/app/(site)/sample-report/page";
import AdminReportPage from "@/app/(product)/admin/reports/[id]/page";
import ReportPage from "./page";
import { acknowledgeRushedReport, startReportRetake } from "./rush-actions";
import { POST as claim } from "@/app/api/assessment-v2/attempts/[id]/claim/route";
import { claimAttemptV2 } from "@/lib/assessment-v2-attempt/claim";
import { sendV2ResultsEmail } from "@/lib/assessment-v2-report/results-email-server";
import { planWorkbook1 } from "@/lib/assessment-v2-report/workbook-plan";
import type { ReportPlanning } from "@/lib/assessment-v2-report/planning";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { inventedSnapshotFile } from "@/lib/workbook-v2/testing/sample";
import type { ParentDashboard } from "@/lib/parent-dashboard-server";
import type { ChildView } from "@/lib/parent-view";
import * as preview from "@/lib/progress-preview";
import { curriculumFor } from "@/lib/workbook-curriculum";
import { sampleReportWithBook } from "@/lib/sample-book-one";
import { sampleReportView } from "@/lib/sample-children";
import type { LoadedReport } from "@/lib/report-loading";
import { reportCardView } from "@/lib/assessment-v2-report/card-view";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/account/report/sample-report",
  useRouter: () => ({}),
  notFound: () => { throw new Error("NOT FOUND"); },
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); },
}));
const { afterResponse, requestHeaders, keyFor, recordEvent } = vi.hoisted(() => ({
  afterResponse: vi.fn<(_callback: () => Promise<void>) => void>(),
  requestHeaders: vi.fn<() => Promise<Headers>>(),
  keyFor: vi.fn<typeof import("@/lib/report-events-server").reportEventKey>(),
  recordEvent: vi.fn<typeof import("@/lib/report-events-server").recordReportEvent>(),
}));
let visitAction: (() => Promise<void>) | undefined;
vi.mock("@/components/assessment-report-visit", () => ({
  AssessmentReportVisit: ({ recordAction }: { recordAction: () => Promise<void> }) => {
    visitAction = recordAction;
    return null;
  },
}));
vi.mock("next/server", () => ({ after: afterResponse }));
vi.mock("next/headers", () => ({ headers: requestHeaders }));
vi.mock("@/lib/report-events-server", () => ({ reportEventKey: keyFor, recordReportEvent: recordEvent }));
const { loadPreview, previewRequestable, queuePreview } = vi.hoisted(() => ({
  loadPreview: vi.fn<typeof import("@/lib/assessment-v2-report/preview-server").workbookPreviewFor>(),
  previewRequestable: vi.fn<typeof import("@/lib/assessment-v2-report/preview-server").previewRequestable>(),
  queuePreview: vi.fn<typeof import("@/lib/assessment-v2-report/preview-server").queueWorkbookPreview>(),
}));
vi.mock("@/lib/assessment-v2-report/preview-server", () => ({
  workbookPreviewFor: loadPreview,
  previewRequestable,
  queueWorkbookPreview: queuePreview,
}));
const ID = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const REPORT_KEY = "33333333-3333-4333-8333-333333333333";
const state = vi.hoisted(() => ({
  dashboard: null as ParentDashboard | null,
  report: null as (Omit<LoadedReport, "assessmentId"> & { assessmentId?: string }) | null,
  retake: null as Awaited<ReturnType<typeof import("@/lib/test-attempt-server").parentRetakeState>>,
  offer: { monthly: 79.99, window: "none" } as import("@/lib/family-plan-words").FamilyPlanOffer | null,
  saved: false,
  country: null as string | null,
  regionError: false,
  checkout: null as { status: string; reportId?: string } | null,
  joined: false,
  testAccount: false,
  adminAvailable: false,
  previewFlow: false,
  createdAt: "2026-12-07T20:00:00Z",
}));
const { planOffer, firstPages, checkoutRpc } = vi.hoisted(() => ({
  planOffer: vi.fn(async () => state.offer),
  firstPages: vi.fn<() => Promise<import("@/components/report-first-pages").FirstPagesView["pages"] | null>>(async () => null),
  checkoutRpc: vi.fn(async () => ({ data: state.checkout, error: null })),
}));
vi.mock("@/lib/family-plan-offer-server", () => ({ showFamilyPlanOffer: planOffer }));
vi.mock("@/lib/first-pages-server", () => ({ firstPagesForReport: firstPages }));
vi.mock("@/lib/parent-dashboard-server", () => ({ parentDashboard: async () => state.dashboard }));
vi.mock("@/lib/report-loading", () => ({ loadReportView: async () => state.report }));
const { loadV2 } = vi.hoisted(() => ({
  loadV2: vi.fn<typeof import("@/lib/assessment-v2-report/server").loadV2ReportView>(async () => ({ status: "not_found" })),
}));
vi.mock("@/lib/assessment-v2-report/server", () => ({ loadV2ReportView: loadV2 }));
const reportRushState = vi.hoisted(() => vi.fn<typeof import("@/lib/assessment-v2-report/rush-server").reportRushState>());
vi.mock("@/lib/assessment-v2-report/rush-server", async (original) => ({
  ...await original<typeof import("@/lib/assessment-v2-report/rush-server")>(),
  reportRushState,
}));
vi.mock("@/lib/report-loading-server", () => ({ parentReportReader: () => ({}), adminReportReader: () => ({}) }));
vi.mock("@/lib/admin-store", () => ({ requireAdmin: async () => ({ email: "admin@example.test" }) }));
vi.mock("@/components/admin-frame", () => ({ AdminFrame: ({ children }: { children: ReactNode }) => children }));
const emailClick = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/email-clicks", () => ({ recordReportEmailClick: emailClick }));
const lowerPlacementForReport = vi.hoisted(() => vi.fn());
vi.mock("@/lib/lower-placement-server", () => ({ lowerPlacementForReport }));
const readV2ReportEnrolment = vi.hoisted(() => vi.fn());
vi.mock("@/lib/test-attempt-server", () => ({ parentRetakeState: async () => state.retake }));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: () => state.previewFlow ? flowDb : state.testAccount || state.adminAvailable || state.checkout ? {
    rpc: checkoutRpc,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.testAccount ? { parent_id: "p1" } : null }) }) }) }),
  } : null,
  parentId: async () => state.previewFlow ? flowParent : "p1",
  sessionClient: async () => state.previewFlow ? flowDb : ({
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: table === "card_setups" ? (state.saved ? { plan: "one", card_saved_at: "2026-11-01T00:00:00Z" } : null)
              : table === "waitlist_joins" ? (state.joined ? { child_id: CHILD } : null)
              : table === "parents" ? { created_at: state.createdAt } : table === "children" ? { country: state.country } : {},
            error: table === "children" && state.regionError ? { message: "down" } : null,
          }),
        }),
      }),
    }),
  }),
}));

const flowParent = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const flowRetake = "44444444-4444-4444-8444-444444444444";
const flow = { seen: false, open: false, newer: false, admissions: new Set<string>() };
const source = inventedSnapshotFile();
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
const plan = planWorkbook1({ ...read, childId: CHILD, snapshotHash: read.hash, start: result.start, postal: null, interests: [] });
if (!plan) throw new Error("Expected a synthetic Workbook 1 plan");

function relation(table: string) {
  return {
    select() { return this; },
    eq() { return this; },
    update() { return this; },
    is() {
      if (table === "report_workbook_previews") return this;
      if (table !== "assessment_v2_attempts") throw new Error("Unexpected update");
      flow.seen = true;
      return { error: null };
    },
    order() { return this; },
    limit() {
      if (table !== "assessment_v2_attempts") throw new Error(`Unexpected limited read: ${table}`);
      return { data: [{ result }], error: null };
    },
    gt() { return { data: [], error: null }; },
    not() { return this; },
    maybeSingle() {
      const data = table === "test_accounts" ? { parent_id: flowParent } : table === "parents" ? { id: flowParent } : null;
      return { data, error: null };
    },
  };
}

const flowDb = {
  from: relation,
  auth: {
    admin: { getUserById: async () => ({ data: { user: { email_confirmed_at: "2026-12-05" } } }) },
    getUser: async () => ({ data: { user: { id: flowParent, email: "fixture@example.test", email_confirmed_at: "2026-12-05" } } }),
  },
  rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "report_retake_status") {
      expect(args).toEqual({ p_parent: flowParent, p_attempt: ID });
      return { data: { available: true, seen: flow.seen, openId: flow.open ? flowRetake : null, latest: flow.newer ? flowRetake : ID }, error: null };
    }
    if (name === "start_report_retake") {
      flow.open = true;
      return { data: flowRetake, error: null };
    }
    if (name === "report_checkout_status") {
      expect(args).toEqual({ p_parent: flowParent, p_attempt: ID });
      return { data: { status: "eligible" }, error: null };
    }
    if (name === "report_event_key_for") {
      expect(args).toEqual({ p_parent: flowParent, p_attempt: ID });
      return { data: REPORT_KEY, error: null };
    }
    if (name === "record_report_event") {
      expect(args).toEqual({ p_parent: flowParent, p_key: REPORT_KEY, p_event: "report_viewed" });
      return { data: true, error: null };
    }
    if (name === "queue_report_workbook_preview") {
      expect(args).toMatchObject({ p_parent: flowParent, p_attempt: ID, p_child: CHILD });
      flow.admissions.add(String(args.p_input_key));
      return { data: "test-preview", error: null };
    }
    throw new Error(`Unexpected RPC ${name}`);
  }),
};


vi.mock("@/lib/supabase-admin", async (original) => {
  const actual = await original<typeof import("@/lib/supabase-admin")>();
  return { ...actual, adminClient: () => state.previewFlow ? flowDb : actual.adminClient() };
});
vi.mock("@/lib/assessment-v2-report/results-email-server", () => ({ sendV2ResultsEmail: vi.fn() }));
vi.mock("@/lib/assessment-v2-attempt/supabase-store", () => ({
  supabaseAssessmentV2Store: () => ({ readAttempt: async () => ({
    attempt: { id: ID, parentId: flowParent, childId: CHILD, status: "completed", grade: 3,
      result, reportOnly: false, ladderVersions: [], rushedSeenAt: flow.seen ? "2026-12-05" : null },
    answers: Array.from({ length: 15 }, () => ({ timeMs: 800, right: false })),
  }) }),
}));
vi.mock("@/components/placement-funnel-flagged", () => ({
  PlacementFlaggedOnce: ({ status }: { status: string }) => createElement("i", { "data-funnel-flagged": status }),
}));
vi.mock("@/lib/assessment-v2-attempt/access-server", () => ({ assessmentV2Access: async () => ({ open: true }) }));
vi.mock("@/lib/assessment-v2-attempt/claim-store", () => ({ supabaseClaimV2Store: () => ({}) }));
vi.mock("@/lib/workbook-v2-publish/make-book-server", () => ({ workbookStartStore: () => ({}) }));
vi.mock("@/lib/assessment-v2-attempt/claim", () => ({
  claimAttemptV2: vi.fn(async () => ({ ok: true, attemptId: ID, childId: CHILD, reportOnly: false })),
}));
vi.mock("@/lib/assessment-v2-attempt/service", () => ({
  prepareAttempt: async () => ({ ok: true, attempt: {
    accessTokenHash: "0".repeat(64), seed: 1, rulesVersion: "test", rules: {}, ladderVersions: [],
  } }),
}));
vi.mock("@/lib/assessment-v2-report/child-reader", () => ({ supabaseV2ChildReader: () => async () => ({ postal: null }) }));
vi.mock("@/lib/assessment-v2-report/planning-store", () => ({
  readV2ReportEnrolment,
  supabaseReportPlanningStore: () => ({
    state: async () => ({ enrolment: "none", committed: null }),
    interests: async () => [],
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


const open = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup(createElement("div", null, await ReportPage({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve(query) })));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

beforeEach(() => {
  lowerPlacementForReport.mockReset().mockResolvedValue("none");
  readV2ReportEnrolment.mockReset().mockResolvedValue("none");
  emailClick.mockClear();
  checkoutRpc.mockReset().mockImplementation(async () => ({ data: state.checkout, error: null }));
  reportRushState.mockReset().mockResolvedValue({ state: null, rushed: false });
  loadV2.mockReset();
  loadV2.mockResolvedValue({ status: "not_found" });
  planOffer.mockClear();
  firstPages.mockReset();
  firstPages.mockResolvedValue(null);
  state.dashboard = null;
  state.report = { view: { ...sampleReportView(), id: ID }, childId: CHILD };
  state.retake = null;
  state.offer = { monthly: 79.99, window: "none" };
  state.saved = false;
  state.country = null;
  state.regionError = false;
  state.checkout = null;
  state.joined = false;
  state.testAccount = false;
  state.adminAvailable = false;
  state.previewFlow = false;
  state.createdAt = "2026-12-07T20:00:00Z";
  visitAction = undefined;
  afterResponse.mockReset();
  requestHeaders.mockReset().mockResolvedValue(new Headers());
  keyFor.mockReset().mockResolvedValue(null);
  recordEvent.mockReset().mockResolvedValue(true);
  loadPreview.mockReset().mockResolvedValue(null);
  previewRequestable.mockReset().mockResolvedValue(false);
  queuePreview.mockReset().mockResolvedValue(undefined);
});

describe.each([false, true])("report goal panel enabled: %s", (enabled) => {
  beforeEach(() => {
    vi.spyOn(preview, "progressPreview").mockImplementation(preview.createProgressPreview(enabled ? () => curriculumFor("bc") : null));
    state.report = { view: { ...sampleReportWithBook(), id: ID }, childId: CHILD, assessmentId: ID };
  });

  it.each([
    ["parent", () => open()],
    ["admin", async () => renderToStaticMarkup(await AdminReportPage({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve({}) }))],
    ["public sample", () => renderToStaticMarkup(createElement(SampleReportPage))],
  ])("renders the %s report with the goal section only when enabled", async (_report, render) => {
    const html = await render();
    expect(html).toContain('id="rpt-book-one"');
    expect(html).toContain("The details");
    if (enabled) {
      expect(html).toContain('id="rpt-progress"');
      expect(html).toContain("We can help");
      expect(html).toContain('class="rpt-goal-t"');
      expect(html).toContain('class="rpt-goal-legend"');
    } else {
      expect(html).not.toMatch(/rpt-goal|rpt-progress|#goal|We can help|How we get .* there|See the plan/i);
    }
  });
});

describe("a family the switch does not open to", () => {
  it("gets today's report page, byte for byte", async () => {
    const out = await open();
    await expect(out).toMatchFileSnapshot("./report-bc.golden.html");
    expect(out).not.toContain("pd-");
    expect(out).toContain("CAD 79.99 a month until you cancel.");
    expect(out).toContain("Start Leah&#x27;s plan");
    expect(out).toContain('aria-label="Family referrals"');
    expect(out.indexOf("Have a referral code?")).toBeLessThan(out.indexOf("Start Leah&#x27;s plan"));
  });

  it("still opens an old v1 report, byte for byte, once ASSESSMENT_V2_ENABLED is on (UNI-333)", async () => {
    vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
    await expect(await open()).toMatchFileSnapshot("./report-bc.golden.html");
    expect(loadV2).not.toHaveBeenCalled();
  });

  it("gets today's report from the email's plan link, with a saved card, byte for byte", async () => {
    state.saved = true;
    await expect(await open({ src: "email", step: "plan" })).toMatchFileSnapshot("./report-bc-saved.golden.html");
  });

  it("gets today's waitlist report, byte for byte", async () => {
    state.report = { view: { ...sampleReportView(), id: ID, province: "ON", model: { ...sampleReportView().model, callToAction: "waitlist" } }, childId: CHILD };
    const out = await open();
    await expect(out).toMatchFileSnapshot("./report-waitlist.golden.html");
    expect(out).toContain("Join the waitlist");
    expect(out).not.toContain("pd-");
  });
});

describe("an older report of a child in the United States", () => {
  it.each(["US", "unread"])("shows the report with no plan or price (%s)", async (country) => {
    if (country === "unread") state.regionError = true;
    else state.country = country;
    const out = await open();
    expect(out).toContain("Leah");
    expect(out).not.toMatch(/CAD|USD|Start Leah/);
    expect(planOffer).not.toHaveBeenCalled();
  });

  it.each([false, true])("offers a new test in place of the plan (parent dashboard: %s)", async (dashboard) => {
    state.country = "US";
    state.retake = { kind: "open", resume: false } as typeof state.retake;
    if (dashboard) state.dashboard = { children: [], remembered: null, pinSet: true, timeZoneSaved: true };
    const out = await open();
    expect(out).toContain(`href="/account/start/${CHILD}"`);
    expect(out).toContain("Start a new test");
    expect(out).not.toMatch(/CAD|USD|Start Leah/);
  });

  it("keeps the saved card's own page after a move", async () => {
    state.country = "US";
    state.saved = true;
    await open();
    expect(planOffer).toHaveBeenCalled();
  });
});

describe("an older report of a child since placed in Level 2", () => {
  it("records an email click even when the report cannot offer a plan", async () => {
    state.adminAvailable = true;
    lowerPlacementForReport.mockResolvedValue("lower");
    await open({ src: "email" });
    for (const [callback] of afterResponse.mock.calls) await callback();
    expect(emailClick).toHaveBeenCalledExactlyOnceWith(expect.anything(), "p1", ID);
    expect(planOffer).not.toHaveBeenCalled();
    expect(firstPages).not.toHaveBeenCalled();
    afterResponse.mockClear();
    await open({ src: "email", card: "cancelled" });
    expect(afterResponse).not.toHaveBeenCalled();
  });

  it("offers the usual waitlist button and confirmation without showing a card or price", async () => {
    state.adminAvailable = true;
    state.joined = true;
    lowerPlacementForReport.mockResolvedValue("lower");
    const out = await open();
    expect(out).not.toMatch(/Start Leah|Join the waitlist/);
    expect(out).toContain("You’re on the waitlist.");
    expect(out).not.toContain("CAD 79.99");
    expect(planOffer).not.toHaveBeenCalled();
    expect(firstPages).not.toHaveBeenCalled();
  });

  it.each([false, true])("shows the short result with the waitlist on the parent dashboard (joined: %s)", async (joined) => {
    state.adminAvailable = true;
    state.joined = joined;
    state.dashboard = { children: [], remembered: null, pinSet: true, timeZoneSaved: true };
    lowerPlacementForReport.mockResolvedValue("lower");
    const out = await open();
    expect(out).toContain("<h1>Assessment</h1>");
    expect(out.includes("pas-button")).toBe(!joined);
    expect(out.includes("on the waitlist.")).toBe(joined);
    expect(out).not.toContain("CAD");
    const full = await open({ view: "full" });
    expect(full).toContain("<h1>Full report</h1>");
    expect(full.includes("Join the waitlist")).toBe(!joined);
    expect(full).not.toContain("Start Leah");
  });

  it("warns on the short result when the child rushed, and does not promise a workbook from this older report", async () => {
    state.adminAvailable = true;
    state.dashboard = { children: [], remembered: null, pinSet: true, timeZoneSaved: true };
    lowerPlacementForReport.mockResolvedValue("lower");
    const view = sampleReportView();
    state.report = { view: { ...view, id: ID, model: { ...view.model, reliability: { veryFast: 18, answers: 30 } } }, childId: CHILD };
    const out = await open();
    expect(out).toContain("This result may not be reliable");
    expect(out).not.toContain("from this report");
  });

  it("still opens, and sells nothing", async () => {
    lowerPlacementForReport.mockResolvedValue("unread");
    const out = await open();
    expect(lowerPlacementForReport).toHaveBeenCalledWith(CHILD);
    expect(out).toContain("Leah");
    expect(out).not.toContain("CAD 79.99");
    expect(out).not.toContain("Start Leah&#x27;s plan");
    expect(planOffer).not.toHaveBeenCalled();
  });
});

describe("a family the switch opens to", () => {
  const child = (over: Partial<ChildView> = {}): ChildView => ({
    id: CHILD, firstName: "Leah", schoolGrade: 3, stage: "report_ready_bc", opensOn: "report_start_free_month", tabs: ["assessment", "account"], readOnly: false, currentWorkbook: null,
    reportIds: [ID], finishedTests: [{ reportId: ID, finishedAt: Date.parse("2026-10-05T23:00:00Z") }], ...over,
  });
  const family = (over: Partial<ChildView> = {}) => { state.dashboard = { children: [child(over)], remembered: null, pinSet: true, timeZoneSaved: true }; };
  const waitlist = () => {
    state.report = { view: { ...sampleReportView(), id: ID, province: "ON", model: { ...sampleReportView().model, callToAction: "waitlist" } }, childId: CHILD };
    family({ stage: "report_ready_waitlist", opensOn: "report_waitlist" });
  };
  const count = (text: string, part: string) => text.split(part).length - 1;
  const band = (out: string) => out.match(/<section class="pas-band[^>]*>.*?<\/section>/)?.[0] ?? "";

  describe("report_ready_bc", () => {
    beforeEach(() => family());

    it("opens on the short result with one Start plan button, and none of the long report", async () => {
      const out = await open();
      expect(out).toContain("<h1>Assessment</h1>");
      expect(count(out, 'class="btn pas-button"')).toBe(1);
      expect(band(out)).toContain("Start plan");
      expect(out).toContain(`href="/account/report/${ID}?view=full"`);
      expect(out).toContain("See the full report");
      expect(out).not.toMatch(/rpt-overall|rpt-book-one|paf-areas|rpt-back/);
    });

    it("keeps the whole report one click away, with a way back to the plan, even for a child who once joined the waitlist", async () => {
      state.joined = true;
      state.report = { view: { ...sampleReportWithBook(), id: ID }, childId: CHILD, assessmentId: ID };
      const out = await open({ view: "full" });
      expect(out).toContain("<h1>Full report</h1>");
      expect(out).toContain('id="rpt-book-one"');
      expect(out).toContain('class="paf-areas"');
      expect(out).toContain(`href="/account/report/${ID}"`);
      expect(out).toContain(`href="/account/report/${ID}#rpt-next"`);
      expect(out).not.toContain("pas-band");
    });

    it.each<Record<string, string>>([{}, { view: "full" }])("has no goal panel or link to it when that is off: %o", async (query) => {
      vi.spyOn(preview, "progressPreview").mockImplementation(preview.createProgressPreview(null));
      state.report = { view: { ...sampleReportWithBook(), id: ID }, childId: CHILD, assessmentId: ID };
      expect(await open(query)).not.toMatch(/rpt-goal|rpt-progress|#goal|We can help|How we get .* there|See the plan/i);
    });

    it("keeps the button off until the card check, with no new form in the band", async () => {
      const out = await open();
      expect(band(out)).not.toMatch(/<form|<input/);
      expect(band(out)).toContain("Checking your card");
      expect(band(out)).toMatch(/<button class="btn pas-button" type="button" disabled=""[^>]*>Start plan/);
    });

    it("gives the email's plan link somewhere to land, once", async () => {
      const out = await open({ src: "email", step: "plan" });
      expect(count(out, 'id="rpt-next"')).toBe(1);
      expect(band(out)).toContain('id="rpt-next"');
      expect(band(out)).toContain("is-asked");
    });

    it("says when the first payment is and the price, names the child, and never says free month, trial, she or her", async () => {
      const out = await open();
      expect(band(out)).toContain("Start Leah&#x27;s plan");
      expect(band(out)).toContain("CAD 79.99 a month");
      expect(band(out)).toContain("Nothing is charged when you add your card.");
      expect(out).toContain("Tell us how Leah learns");
      expect(out).toContain("Your first payment is CAD 79.99, charged when we confirm your child&#x27;s first workbook has arrived.");
      expect(out).not.toMatch(/at most/i);
      expect(out).not.toMatch(/\b(?:free month|trial|she|her)\b/i);
    });

    it("sells nothing without a price, and says why", async () => {
      state.offer = null;
      const out = await open();
      expect(out).not.toContain("pas-button");
      expect(out).toContain("We could not load the price right now.");
    });

    it("says the card is not saved after a cancelled payment page, and counts no second visit", async () => {
      const out = await open({ card: "cancelled" });
      expect(count(out, 'id="rpt-next"')).toBe(1);
      expect(band(out)).toContain("Start plan");
    });

    it("shows the saved messages that came through /account", async () => {
      expect(await open({ password: "1" })).toContain("Your password is saved.");
      expect(await open()).not.toContain("Your password is saved.");
    });
  });

  describe("report_ready_waitlist", () => {
    beforeEach(waitlist);

    it("offers the waitlist, with no price", async () => {
      const out = await open();
      expect(band(out)).toContain("Join the waitlist");
      expect(out).not.toMatch(/free month|CAD/);
    });

    it.each([false, true])("links the full report back to the waitlist until the child is on it (joined: %s)", async (joined) => {
      state.joined = joined;
      const out = await open({ view: "full" });
      expect(out.includes("Join the waitlist")).toBe(!joined);
      expect(out).not.toContain("Start plan");
    });

    it("shows the status once the child is on it, with no button", async () => {
      state.joined = true;
      const out = band(await open());
      expect(out).toContain("You are on the waitlist.");
      expect(out).not.toContain("<button");
    });
  });

  describe("once a card is saved", () => {
    it.each([["first_book_coming"], ["active"], ["ended"]] as const)("%s offers no action on the report", async (stage) => {
      family({ stage, opensOn: "overview", tabs: ["overview", "assessment", "account"], readOnly: stage === "ended" });
      const out = await open();
      expect(out).toContain("<h1>Leah&#x27;s report</h1>");
      expect(out).not.toMatch(/Start plan|pas-band|view=full/);
      expect(out).not.toContain('class="rpt-plans"');
      expect(out).not.toContain("Card saved");
    });
  });

  describe("older tests and a new test", () => {
    const OLDER = "33333333-3333-4333-8333-333333333333";
    const tests = { reportIds: [OLDER, ID], finishedTests: [{ reportId: OLDER, finishedAt: Date.parse("2026-10-05T23:00:00Z") }, { reportId: ID, finishedAt: Date.parse("2026-09-01T23:00:00Z") }] };

    it("lists no tests for one test", async () => {
      family();
      expect(await open()).not.toContain("prp-tests");
    });

    it("lists the tests by date, newest first, each a link, and marks the one in view", async () => {
      family(tests);
      const side = await open();
      expect(side.indexOf("October 5, 2026")).toBeGreaterThan(-1);
      expect(side.indexOf("October 5, 2026")).toBeLessThan(side.indexOf("September 1, 2026"));
      expect(side).toContain(`href="/account/report/${OLDER}"`);
      expect(side).toMatch(new RegExp(`aria-current="page" href="/account/report/${ID}"`));
    });

    it("says when the next test opens, with no button, inside the 30 days", async () => {
      family();
      state.retake = { kind: "opens", at: Date.parse("2026-11-04T23:12:00Z") };
      const out = await open();
      expect(out).toContain("The next test opens at 4:12 p.m. on Wednesday, November 4.");
      expect(out).not.toContain("Start a new test");
    });

    it("offers a new test after the 30 days, under the one action", async () => {
      family();
      state.retake = { kind: "open", resume: false };
      const side = await open();
      expect(side).toContain("Start a new test");
      expect(side).toContain(`href="/account/start/${CHILD}"`);
      expect(side).toContain("btn ghost prp-new-test");
      expect(side.indexOf("pas-button")).toBeLessThan(side.indexOf("Start a new test"));
    });

    it("continues a new test that is open", async () => {
      family();
      state.retake = { kind: "open", resume: true };
      expect(await open()).toContain("Continue the new test");
    });

    it("starts nothing new after a plan ended", async () => {
      family({ stage: "ended", opensOn: "overview", readOnly: true });
      state.retake = { kind: "open", resume: false };
      const out = await open();
      expect(out).not.toContain("Start a new test");
      state.retake = { kind: "opens", at: Date.parse("2026-11-04T23:12:00Z") };
      expect(await open()).not.toContain("The next test opens");
    });
  });

  it.each([false, true])("shows only the retake report and skips plan and first-page reads (dashboard: %s)", async (dashboard) => {
    if (dashboard) family();
    const sampled = sampleReportWithBook();
    state.report = {
      childId: CHILD,
      view: {
        ...sampled, id: ID,
        model: { ...sampled.model, level: { ...sampled.model.level, adaptiveVersion: 2, working: null },
          reliability: { veryFast: 18, answers: 30 } },
      },
    };
    state.retake = { kind: "open", resume: false };
    firstPages.mockResolvedValueOnce([{ number: 1, kind: "cover", url: "/fixture-cover.png", width: 400, height: 500 }]);
    const out = await open({ step: "plan" });
    expect(out).toContain("Please retake the test");
    expect(out).toContain(`href="/account/start/${CHILD}"`);
    expect(out).not.toMatch(/rpt-next|rpt-plans|Checking your card|Workbook 1|first pages|rpt-call|Results call|Working level/);
    expect(planOffer).not.toHaveBeenCalled();
    expect(firstPages).not.toHaveBeenCalled();
  });

  it("puts the rushed-test warning once, above the results, on the full report", async () => {
    family();
    const sampled = sampleReportView();
    state.report = { childId: CHILD, view: { ...sampled, id: ID, model: { ...sampled.model, reliability: { veryFast: 18, answers: 30 } } } };
    const out = await open({ view: "full" });
    expect(out.split("This result may not be reliable")).toHaveLength(2);
    expect(out.indexOf("This result may not be reliable")).toBeLessThan(out.indexOf("paf-title"));
    expect(out).not.toContain("How sure");
  });

  it("keeps today's page for a child who is not in the family's list", async () => {
    family();
    state.report = { view: { ...sampleReportView(), id: ID }, childId: "another-child" };
    expect(await open()).not.toMatch(/pd-split|pas-band/);
  });

  it("finds nothing for a report the parent may not read", async () => {
    family();
    state.report = null;
    await expect(open()).rejects.toThrow("NOT FOUND");
  });
});

it.each([false, true])("renders current late sibling terms with saved card=%s", async saved => {
  state.offer = { monthly: 59.99, window: "ended" };
  state.saved = saved;
  const out = await open();
  expect(out).toContain("CAD 59.99 a month until you cancel.");
  expect(out).toContain("Your first payment is at most CAD 59.99, charged when we confirm your child&#x27;s first workbook has arrived.");
  expect(out).not.toContain("79.99");
  expect(out).not.toContain("Your first month is free");
});

describe("a v2 attempt id", () => {
  it("shows the v2 report only when no v1 report has the id, for this parent", async () => {
    const { v2ReportView } = await import("@/lib/assessment-v2-report/view");
    const view = v2ReportView({
      attemptId: ID, childName: "Kai", grade: 4, regionLabel: "British Columbia", completedAt: "2026-12-04T20:00:00.000Z", answeredCount: 20, minutes: 18, reportOnly: false,
      result: { rulesVersion: "r", status: "placed", start: { levelId: "l4", topicId: "4-2" }, cutStep: null, rootCauseStatus: "checked", gapTopics: [], levelEvidence: [{ levelId: "l4", state: "not-passed" }], topicStates: [], levels: [], answers: [] },
      levels: [{ levelId: "l4", levelName: "4" }], topicTitles: { "4-2": "Rounding" },
    });
    loadV2.mockResolvedValue({ status: "found", report: { view, childId: CHILD, attemptId: ID, purchase: { kind: "none", reason: "report-only" }, province: "BC", regionKnown: true } });
    expect(await open()).not.toContain("looks like the right place for Kai to start");
    expect(loadV2).not.toHaveBeenCalled();
    state.report = null;
    const out = await open();
    expect(loadV2).toHaveBeenCalledWith(null, "p1", ID);
    expect(out).toContain("Level 4 looks like the right place for Kai to start.");
    expect(out).toContain("Level 4: Rounding");
    expect(out).toContain("← Your account");
    loadV2.mockResolvedValue({ status: "not_found" });
    await expect(open()).rejects.toThrow("NOT FOUND");
  });

  it("tells the parent to try again, never a 404, when the v2 report could not be read", async () => {
    state.report = null;
    loadV2.mockResolvedValue({ status: "unavailable" });
    const out = await open();
    expect(out).toContain("We could not load this report right now. Please try again in a moment.");
    expect(out).toContain("← Your account");
    expect(out).not.toContain("Math placement report");
  });

  async function v2Report(status: "placed" | "early-sign" | "clear", region: { country: string | null; province: string | null }, regionLabel: string | null, childName: string | null = "Kai", reportOnly = false, withCard = false, query: Record<string, string> = {}, pinnedCeiling?: 6 | 8 | 10) {
    const { v2ReportView } = await import("@/lib/assessment-v2-report/view");
    const { attemptPurchase, purchaseCurrency } = await import("@/lib/assessment-v2-report/purchase");
    const { isCurrentPlacementRange } = await import("@/lib/assessment-v2-attempt/live-levels");
    const top = pinnedCeiling ?? 8;
    const liveLevels = pinnedCeiling ? { lower: 3, upper: pinnedCeiling } : undefined;
    const higherLevelsComing = status === "clear" && isCurrentPlacementRange(liveLevels);
    const result = {
      rulesVersion: "r", status, start: status === "clear" ? null : { levelId: "l4", topicId: "4-2" }, cutStep: status === "early-sign" ? 3 as const : null, rootCauseStatus: "checked" as const,
      workingLevel: status === "clear" ? null : "l4",
      gapTopics: status === "clear" ? [] : [{ levelId: "l4", topicId: "4-1", source: "hole" as const }],
      levelEvidence: [{ levelId: "l4", state: "not-passed" as const }], topicStates: [],
      levels: status === "clear" ? [{ levelId: `l${top}`, passed: true, by: "probe" as const }] : [], answers: [],
    };
    const levels = status === "clear"
      ? Array.from({ length: top - 2 }, (_, i) => ({ levelId: `l${i + 3}`, levelName: String(i + 3) }))
      : [{ levelId: "l4", levelName: "4" }];
    const view = v2ReportView({
      attemptId: ID, childName, grade: 4, regionLabel, completedAt: "2026-12-04T20:00:00.000Z", answeredCount: 20, minutes: 18, reportOnly,
      result, levels, liveLevels, higherLevelsComing, topicTitles: { "4-2": "Rounding", "4-1": "Place value" },
    });
    state.report = null;
    const ladderVersions = levels.map((level) => ({
      ...level, position: Number(level.levelName), snapshotId: `snap-${level.levelId}`, snapshotName: "fixture", contentHash: "fixture", version: 1,
    }));
    const purchase = attemptPurchase({ result, reportOnly, rules: { liveLevels }, ladderVersions }, region);
    state.checkout = purchase.kind === "purchase" ? { status: state.saved ? "saved" : "eligible" } : { status: "redirect", reportId: ID };
    const planning: ReportPlanning = {
      enrolment: "none", workbook1: null, plan: state.previewFlow ? plan : null, liveSnapshotMatches: state.previewFlow,
      path: { workingGrade: "Grade 4", goal: null, months: null, stopsAt: null, stretchTopics: 0, steps: [], towardGoal: [], afterGoal: [] },
    };
    const card = withCard ? reportCardView({
      attempt: { result, grade: 4, levels, liveLevels, higherLevelsComing, topicTitles: { "4-1": "Place value" } },
      childName, regionLabel, schoolGrade: "Grade 4", dateLabel: "December 4, 2026",
      startPlanHref: purchase.kind === "purchase" ? `/account/report/${ID}?step=plan#rpt-next` : null,
      callHref: "https://cal.com/unicalearning/15min", dashboardHref: "/account",
      clearWaitlist: purchase.kind === "waitlist" && status === "clear",
      planning,
      questions: new Map(),
    }) : null;
    loadV2.mockResolvedValue({ status: "found", report: { view, childId: CHILD, attemptId: ID, purchase, province: region.province, regionKnown: purchaseCurrency(region) !== null, card: card ?? undefined, planning } });
    return open(query);
  }

  it.each([8, 6, 10] as const)("renders the pinned Level %d Clear next step on the redesigned card after extending the live range", async (top) => {
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-10");
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    vi.stubEnv("REPORT_V2_PUBLIC", "on");
    const output = await v2Report("clear", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, true, {}, top);
    const hasWaitlist = top >= 8;
    expect(output).toContain(`Passed Level\u00a0${top}.`);
    expect(output.includes("Higher levels are coming soon.")).toBe(top === 10);
    expect(output.includes(`Grade\u00a0${top + 1}`)).toBe(hasWaitlist);
    expect(output.includes("at their own pace.")).toBe(hasWaitlist);
    expect(output.includes("Ready to start Sam&#x27;s learning program?")).toBe(hasWaitlist);
    expect(output.includes("Join the waitlist")).toBe(hasWaitlist);
    expect(output.includes("Book a free call with our founders.")).toBe(hasWaitlist);
    expect(output.includes("What&#x27;s included every month")).toBe(hasWaitlist);
    expect(output.includes("Book a call with our founders and we&#x27;ll talk about what&#x27;s next for Sam.")).toBe(!hasWaitlist);
    expect(output).not.toMatch(/What’s next|What&#x27;s next for Sam\?|Join the workbook waitlist|Level 9 workbooks/);
    expect(checkoutRpc).not.toHaveBeenCalled();
  });

  it("gives a pinned Level 8 Clear the same waitlist step as other reports on the earlier report", async () => {
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-8");
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    vi.stubEnv("REPORT_V2_ENABLED", "off");
    const output = await v2Report("clear", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, false, {}, 8);
    expect(output).toContain('id="rpt-next"');
    expect(output).toContain("Join the waitlist");
    expect(output).not.toMatch(/What’s next|Join the workbook waitlist|Level 9 workbooks/);
    expect(checkoutRpc).not.toHaveBeenCalled();
  });

  it("keeps a newly captured family's saved v2 report readable during the signup pause", async () => {
    vi.stubEnv("SIGNUP_PAUSE_FROM", state.createdAt);
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    vi.stubEnv("REPORT_V2_PUBLIC", "on");
    const out = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam");
    expect(out).toContain("Level 4");
    expect(out).toContain("Sam");
    expect(out).not.toContain('id="rpt-next"');
    expect(loadV2).toHaveBeenCalledWith(expect.anything(), expect.anything(), ID, undefined, { plan: "saved-start" });
  });

  it.each([
    ["Kai", { ready: "1" }, "Kai&#x27;s report is below."],
    [null, { ready: "1" }, "Your child&#x27;s report is below."],
    ["Kai", { ready: "1", sent: "1" }, "Kai&#x27;s report is below."],
    ["Kai", {}, null],
    ["Kai", { ready: "yes" }, null],
  ] as const)("shows the ready banner for %s with %j only when the test's last step opened it", async (name, query, line) => {
    const out = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", name, false, false, query);
    const banner = out.match(/<div class="rpt-ready"[^]*?<\/div>/)?.[0] ?? null;
    if (!line) return expect(banner).toBeNull();
    expect(banner).toContain("Placement report ready");
    expect(banner).toContain(line);
    expect(banner).not.toContain("inbox");
    expect(out.indexOf("rpt-ready")).toBeLessThan(out.indexOf('class="rpt"'));
    expect(out.replace(banner!, "")).toBe(await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", name));
  });

  it("opens the redesigned report with its account header and an announced confirmation", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    vi.stubEnv("REPORT_V2_PUBLIC", "on");
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    const output = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, true, { ready: "1" });
    expect(output).toMatch(/<header class="nav">.*<nav class="report-v2-nav"[^>]*><a href="\/account">Your account<\/a><a href="\/contact">Help<\/a>/);
    expect(output).toContain('class="sr-only" role="status" data-part="report-ready"');
    expect(output).not.toContain('class="rpt-ready"');
    expect(output).not.toContain('class="small rpt-back"');
    expect(output).toContain("Join the waitlist");
    expect(output).not.toContain("Start Sam&#x27;s Plan");
  });

  it.each([
    { report: "on", rollout: undefined, redesigned: false },
    { report: "on", rollout: "true", redesigned: false },
    { report: "off", rollout: "on", redesigned: false },
    { report: "on", rollout: "on", redesigned: true },
  ])("gates the full report for an ordinary parent (%o)", async ({ report, rollout, redesigned }) => {
    vi.stubEnv("REPORT_V2_ENABLED", report);
    vi.stubEnv("REPORT_V2_PUBLIC", rollout);
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    state.testAccount = false;
    state.adminAvailable = true;
    previewRequestable.mockResolvedValue(true);

    const query = { src: "email", step: "waitlist" };
    const output = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, redesigned, query);
    expect(loadV2.mock.calls[0]?.[3]).toEqual(redesigned ? { src: "email" } : undefined);
    expect(output.includes('class="report-v2-card"')).toBe(redesigned);
    expect(output.includes('<button type="button">Report</button>')).toBe(redesigned);
    expect(output.includes('<button type="button">Report with every topic and full results</button>')).toBe(redesigned);
    expect(output).toContain("Join the waitlist");
    expect(output).not.toContain("Start Sam&#x27;s Plan");
    if (redesigned) {
      expect(output).toContain('data-product="workbook" aria-hidden="true"');
      expect(output).toContain('<div class="report-v2-sample-title">Multiplying 2 digits</div>');
      expect(output).not.toContain("report-preview-link");
      expect(output).not.toContain("/api/account/report-preview/");
    }
    expect(checkoutRpc).not.toHaveBeenCalled();
    expect(planOffer).not.toHaveBeenCalled();
    expect(loadPreview).not.toHaveBeenCalled();
    expect(previewRequestable).not.toHaveBeenCalled();
    expect(reportRushState).not.toHaveBeenCalled();
    expect(keyFor).not.toHaveBeenCalled();
  });

  it.each([
    { choice: "granted", prefetch: false, expected: true, card: false, noPrice: true },
    { choice: "granted", prefetch: false, expected: true, card: false },
    { choice: "granted", prefetch: false, expected: true, card: true },
    { choice: "denied", prefetch: false, expected: false, card: true },
    { choice: "granted", prefetch: true, expected: false, card: true },
  ])("counts a requested eligible report with consent (%o)", async ({ choice, prefetch, expected, card, noPrice }) => {
    if (noPrice) state.offer = null;
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    vi.stubEnv("REPORT_V2_PUBLIC", "on");
    state.adminAvailable = true;
    state.testAccount = false;
    requestHeaders.mockResolvedValue(new Headers({ cookie: "unica_activity_consent=" + choice, purpose: prefetch ? "prefetch" : "navigate" }));
    await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, card);
    for (const [work] of afterResponse.mock.calls) await work();
    expect(checkoutRpc).not.toHaveBeenCalledWith("open_assessment_report", expect.anything());
    await visitAction?.();
    if (expected) expect(checkoutRpc).toHaveBeenCalledWith("open_assessment_report", { p_attempt: ID, p_parent: "p1", p_offer: !noPrice });
    else expect(checkoutRpc).not.toHaveBeenCalledWith("open_assessment_report", expect.anything());
  });

  it.each([
    { flag: "on", testFamily: true, prefetch: false, card: true, tracks: true },
    { flag: "on", testFamily: true, prefetch: true, card: true, tracks: false },
    { flag: "on", testFamily: true, prefetch: false, card: false, tracks: false },
    { flag: "on", testFamily: false, prefetch: false, card: true, tracks: false },
    { flag: "off", testFamily: true, prefetch: false, card: true, tracks: false },
  ])("records a redesigned v2 report view only within the tracking cohort (%o)", async ({ flag, testFamily, prefetch, card, tracks }) => {
    vi.stubEnv("REPORT_V2_ENABLED", flag);
    state.adminAvailable = true;
    state.testAccount = testFamily;
    keyFor.mockResolvedValue(REPORT_KEY);
    requestHeaders.mockResolvedValue(new Headers(prefetch ? { "next-router-prefetch": "1" } : {}));

    const output = await v2Report("clear", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, card);
    expect(output.includes(`/r/call?key=${REPORT_KEY}`)).toBe(tracks);
    expect(keyFor).toHaveBeenCalledTimes(tracks ? 1 : 0);
    expect(recordEvent).not.toHaveBeenCalled();
    expect(afterResponse).toHaveBeenCalledTimes(tracks ? 1 : 0);
    if (tracks) {
      await afterResponse.mock.calls[0]?.[0]();
      expect(recordEvent).toHaveBeenCalledWith(expect.anything(), "p1", REPORT_KEY, "report_viewed");
    }
  });

  it.each([
    [true, true, true], [false, true, false], [true, false, false],
  ])("rush card requires the flag (%s) and test-family membership (%s)", async (flag, testAccount, gated) => {
    vi.stubEnv("REPORT_V2_ENABLED", flag ? "on" : "off");
    state.adminAvailable = true;
    state.testAccount = testAccount;
    reportRushState.mockResolvedValue({ state: { latest: ID, openId: null, available: true, seen: false }, rushed: true });
    const output = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam");
    expect(output.includes("Teacher meeting summary")).toBe(!gated);
    if (gated) {
      expect(reportRushState).toHaveBeenCalledExactlyOnceWith(expect.anything(), "p1", ID);
      expect(loadV2).toHaveBeenCalledExactlyOnceWith(expect.anything(), "p1", ID, undefined, { plan: false });
      expect(output).toContain("Retake the test");
      expect(output).not.toContain('id="rpt-next"');
      expect(output.match(/data-funnel-flagged="gated"/g)).toHaveLength(1);
    } else {
      expect(reportRushState).not.toHaveBeenCalled();
      expect(output).not.toContain("Retake the test");
      expect(output).not.toContain("data-funnel-flagged");
      expect(output).toContain('id="rpt-next"');
    }
  });

  it.each([
    { seen: false, prefetch: false, card: true, tracks: false },
    { seen: true, prefetch: true, card: true, tracks: false },
    { seen: true, prefetch: false, card: false, tracks: false },
    { seen: true, prefetch: false, card: true, tracks: true },
  ])("tracks a rushed report only after acknowledgment on a requested redesigned card (%o)", async ({ seen, prefetch, card, tracks }) => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.adminAvailable = true;
    state.testAccount = true;
    keyFor.mockResolvedValue(REPORT_KEY);
    requestHeaders.mockResolvedValue(new Headers(prefetch ? { "next-router-prefetch": "1" } : {}));
    reportRushState.mockResolvedValue({ state: { latest: ID, openId: null, available: true, seen }, rushed: true });
    const html = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, card);
    expect(html.includes("See this result anyway")).toBe(!seen);
    expect(html.match(/data-funnel-flagged="(gated|noted)"/g)).toEqual([`data-funnel-flagged="${seen ? "noted" : "gated"}"`]);
    expect(requestHeaders).toHaveBeenCalledTimes(seen && card ? 1 : 0);
    expect(keyFor).toHaveBeenCalledTimes(tracks ? 1 : 0);
    expect(afterResponse).toHaveBeenCalledTimes(tracks ? 1 : 0);
    if (tracks) {
      expect(requestHeaders.mock.invocationCallOrder[0]).toBeLessThan(keyFor.mock.invocationCallOrder[0]);
      await afterResponse.mock.calls[0]?.[0]();
      expect(recordEvent).toHaveBeenCalledWith(expect.anything(), "p1", REPORT_KEY, "report_viewed");
    }
  });

  it("shows the retry message when a rushed report cannot load", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.report = null;
    state.testAccount = true;
    reportRushState.mockResolvedValue({ state: { latest: ID, openId: null, available: true, seen: false }, rushed: true });
    loadV2.mockResolvedValue({ status: "unavailable" });

    expect(await open()).toContain("We could not load this report right now. Please try again in a moment.");
    expect(keyFor).not.toHaveBeenCalled();
    expect(afterResponse).not.toHaveBeenCalled();
  });

  it("still requests an eligible Workbook 1 preview for a normal redesigned card and skips it behind the rush gate", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.testAccount = true;
    previewRequestable.mockResolvedValue(true);
    const region = { country: "CA", province: "BC" };
    reportRushState.mockResolvedValue({ state: { latest: ID, openId: null, available: true, seen: false }, rushed: true });
    await v2Report("placed", region, "British Columbia", "Sam", false, true);
    expect(loadPreview).not.toHaveBeenCalled();
    expect(previewRequestable).not.toHaveBeenCalled();
    expect(afterResponse).not.toHaveBeenCalled();

    reportRushState.mockResolvedValue({ state: null, rushed: false });
    await v2Report("placed", region, "British Columbia", "Sam", false, true);
    expect(loadPreview).toHaveBeenCalledExactlyOnceWith(expect.anything(), "p1", ID, null);
    expect(previewRequestable).toHaveBeenCalledExactlyOnceWith(expect.anything(), "p1", ID);
    expect(afterResponse).toHaveBeenCalledTimes(1);
    await afterResponse.mock.calls[0]?.[0]();
    expect(queuePreview).toHaveBeenCalledExactlyOnceWith("p1", ID);
  });

  describe("a rushed report's printed workbook preview", () => {
    const loadReport = () => v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, true);
    const calls = (rpc: string) => flowDb.rpc.mock.calls.filter(([name]) => name === rpc).length;
    const queued = () => calls("queue_report_workbook_preview");
    let flushed = 0;

    async function flush() {
      for (const [work] of afterResponse.mock.calls.slice(flushed)) {
        flushed += 1;
        await work();
      }
    }

    async function claimReport() {
      const response = await claim(new Request("https://fixture.invalid/claim", { method: "POST", body: "{}" }), {
        params: Promise.resolve({ id: ID }),
      });
      expect(response.status).toBe(200);
      await flush();
    }

    beforeEach(async () => {
      state.previewFlow = true;
      vi.stubEnv("REPORT_V2_ENABLED", "on");
      vi.stubEnv("VERCEL_ENV", "");
      vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
      flowDb.rpc.mockClear();
      vi.mocked(claimAttemptV2).mockClear();
      vi.mocked(sendV2ResultsEmail).mockClear();
      Object.assign(flow, { seen: false, open: false, newer: false });
      flow.admissions.clear();
      flushed = 0;
      const previews = await vi.importActual<typeof import("@/lib/assessment-v2-report/preview-server")>("@/lib/assessment-v2-report/preview-server");
      loadPreview.mockImplementation(previews.workbookPreviewFor);
      previewRequestable.mockImplementation(previews.previewRequestable);
      queuePreview.mockImplementation(previews.queueWorkbookPreview);
      const events = await vi.importActual<typeof import("@/lib/report-events-server")>("@/lib/report-events-server");
      keyFor.mockImplementation(events.reportEventKey);
      recordEvent.mockImplementation(events.recordReportEvent);
      const rush = await vi.importActual<typeof import("@/lib/assessment-v2-report/rush-server")>("@/lib/assessment-v2-report/rush-server");
      reportRushState.mockImplementation(rush.reportRushState);
    });

    afterEach(() => {
      expect(flowDb.rpc.mock.calls.map(([name]) => name).filter((name) => name.includes("checkout") && name !== "report_checkout_status")).toEqual([]);
    });

    it("defers on claim and gated report load, then admits one preview after the parent sees the result", async () => {
      await claimReport();
      expect(claimAttemptV2).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ parentId: flowParent, attemptId: ID, emailVerified: true }));
      expect(sendV2ResultsEmail).toHaveBeenCalledExactlyOnceWith(flowDb, { attemptId: ID, parentId: flowParent, childId: CHILD }, {
        verifiedClaim: { email: "fixture@example.test", origin: "https://fixture.invalid" },
      });
      const gated = await loadReport();
      expect(gated).toContain("See this result anyway");
      expect(gated).not.toContain('id="rpt-next"');
      expect(loadV2).toHaveBeenLastCalledWith(flowDb, flowParent, ID, undefined, { plan: false });
      await flush();
      expect(queued()).toBe(0);
      expect(calls("report_event_key_for")).toBe(0);
      expect(calls("report_checkout_status")).toBe(0);

      await expect(acknowledgeRushedReport(ID)).rejects.toThrow(`REDIRECT /account/report/${ID}`);
      expect(await open()).toContain('id="rpt-next"');
      await flush();
      expect(queued()).toBe(1);
      expect(flow.admissions.size).toBe(1);
      expect(calls("record_report_event")).toBe(1);

      requestHeaders.mockResolvedValue(new Headers({ "next-router-prefetch": "1" }));
      await open();
      await flush();
      expect(calls("report_event_key_for")).toBe(1);
      expect(calls("record_report_event")).toBe(1);

      requestHeaders.mockResolvedValue(new Headers());
      await Promise.all([open(), open()]);
      await flush();
      expect(flow.admissions.size).toBe(1);
      expect(sendV2ResultsEmail).toHaveBeenCalledTimes(1);
    });

    it("defers while a retake is open and never admits the superseded original", async () => {
      await claimReport();
      await expect(startReportRetake(ID)).rejects.toThrow(`REDIRECT /start/resume?attempt=${flowRetake}`);
      expect(await loadReport()).toContain("See this result anyway");
      await flush();
      expect(queued()).toBe(0);

      await expect(acknowledgeRushedReport(ID)).rejects.toThrow(`REDIRECT /account/report/${ID}`);
      await open();
      await flush();
      expect(queued()).toBe(0);

      flow.newer = true;
      await expect(open()).rejects.toThrow(`REDIRECT /account/report/${flowRetake}`);
      await claimReport();
      expect(queued()).toBe(0);
    });
  });

  it("uses the existing checkout step when a redesigned report returns from a cancelled card setup", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.testAccount = true;
    await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam");
    loadV2.mockClear();
    const nextActions = vi.spyOn(await import("@/components/report-next"), "ReportNextActions");
    const location = new URL(`https://unica.test/account/report/${ID}?card=cancelled#rpt-next`);
    const output = await open(Object.fromEntries(location.searchParams));
    expect(loadV2).toHaveBeenCalledWith(expect.anything(), "p1", ID);
    expect(nextActions.mock.calls[0]?.[0].start.cancelled).toBe(true);
    expect(output).toContain(`id="${location.hash.slice(1)}"`);
  });

  it.each([false, true])("lands the email link without joining and reads the existing membership (redesigned: %s)", async (redesigned) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    vi.stubEnv("REPORT_V2_ENABLED", redesigned ? "on" : "");
    state.testAccount = redesigned;
    const query = { src: "email", step: "waitlist" };
    const first = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, redesigned, query);
    expect(first).toContain('id="rpt-next"');
    if (redesigned) {
      expect(first).toContain('data-report-section="next"');
      expect(first).toContain('<button type="button" class="report-v2-action">Join the waitlist</button>');
      expect(first).not.toContain("Books for the British Columbia curriculum are coming");
    } else {
      expect(first).toContain("Books for the British Columbia curriculum are coming");
      expect(first).toContain("Join the waitlist");
    }
    expect(planOffer).not.toHaveBeenCalled();

    state.joined = true;
    const returned = await open(query);
    expect(returned).toContain(redesigned ? "You’re on the waitlist." : "You are on the waitlist.");
    if (redesigned) {
      const next = returned.match(/<section[^>]*data-report-section="next"[^>]*>.*?<\/section>/)?.[0];
      expect(next).toContain("You’re on the waitlist.");
      expect(next).not.toMatch(/<button|Ready to start/);
      expect(returned).toContain("We&#x27;ll email you when Sam&#x27;s workbooks are ready to order. You won&#x27;t pay anything until then.");
    }
    expect(returned).not.toContain("Join the waitlist");
    expect(returned).not.toContain("payment page");
    expect(checkoutRpc).not.toHaveBeenCalled();
  });

  it("names a child with no first name \"your child\" on the card step", async () => {
    const out = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", null);
    expect(out).toContain('id="rpt-next"');
    expect(out).toContain("Start your child&#x27;s plan");
  });

  it.each([
    ["British Columbia", { country: "CA", province: "BC" }, "placed"], ["British Columbia", { country: "CA", province: "BC" }, "early-sign"],
    ["Manitoba", { country: "CA", province: "MB" }, "placed"], ["Manitoba", { country: "CA", province: "MB" }, "early-sign"],
    ["Nova Scotia", { country: "CA", province: "other" }, "placed"], ["Nova Scotia", { country: "CA", province: "other" }, "early-sign"],
  ] as const)("gives a child in %s (%s) the card step, and no sample pages", async (place, region, status) => {
    const out = await v2Report(status, region, place);
    expect(out).toContain('id="rpt-next"');
    expect(out).toContain("Start Kai&#x27;s plan");
    expect(out).toContain("CAD 79.99 a month until you cancel.");
    expect(out).not.toContain("Join the waitlist");
    expect(out).not.toContain("rpt-first-pages");
    expect(planOffer).toHaveBeenCalledWith("p1", CHILD);
    expect(firstPages).not.toHaveBeenCalled();
  });

  it("asks where a legacy 'other' child lives, and names no region until the parent says", async () => {
    const out = await v2Report("placed", { country: null, province: "other" }, null);
    expect(out).toContain("Choose where Kai lives.");
    expect(out).toContain('id="child-region-' + CHILD + '-country"');
    expect(out).not.toMatch(/<dt>Region<\/dt>|CAD|Start Kai/);
    expect(out.match(/<dl class="rpt-facts">.*?<\/dl>/)?.[0]).not.toContain("Canada");
    expect(checkoutRpc).not.toHaveBeenCalled();
    expect(planOffer).not.toHaveBeenCalled();
    const named = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia");
    expect(named).toContain("<dt>Region</dt><dd>British Columbia</dd>");
  });

  it("loads the plan offer while checkout eligibility is still pending for a candidate card page", async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof checkoutRpc>>>();
    checkoutRpc.mockReturnValueOnce(pending.promise);
    const rendered = v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam");
    try {
      await vi.waitFor(() => expect(planOffer).toHaveBeenCalledWith("p1", CHILD));
      expect(checkoutRpc).toHaveBeenCalledTimes(1);
    } finally {
      pending.resolve({ data: { status: "eligible" }, error: null });
    }
    expect(await rendered).toContain("Start Sam&#x27;s plan");
  });

  it("offers just the waitlist on the redesigned waitlist card on an ordinary visit", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    state.testAccount = true;
    const report = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, true);
    const card = report.match(/<section[^>]*data-report-section="next"[^>]*>.*?<\/section>/)?.[0];
    expect(card).toContain("<h2 id=\"rpt-next\">Next step</h2>");
    expect(card).toContain("<h3>Ready to start Sam&#x27;s learning program?</h3>");
    expect(card).toContain('<button type="button" class="report-v2-action">Join the waitlist</button>');
    expect(card).toContain("Want to go over the results or ask about the program?");
    expect(card).toContain("Book a free call with our founders.");
    expect(card).not.toMatch(/Books for|Start Sam|<details/);
    expect(report).not.toContain("You’re on the waitlist.");
    expect(report).not.toContain("?step=plan");
    expect(checkoutRpc).not.toHaveBeenCalled();
  });

  describe("before a plan, on the parent dashboard", () => {
    const region = { country: "CA", province: "BC" };
    const place = (query: Record<string, string> = {}) => v2Report("placed", region, "British Columbia", "Kai", false, true, query);
    const button = /<button class="btn pas-button"[^>]*>([^<]*)/;
    beforeEach(() => {
      vi.stubEnv("REPORT_V2_ENABLED", "on");
      state.testAccount = true;
      state.dashboard = { children: [], remembered: null, pinSet: true, timeZoneSaved: true };
    });

    it.each<Record<string, string>>([{}, { step: "plan" }, { card: "cancelled" }])("shows the short result and one Start plan button when checkout accepts the report: %o", async (query) => {
      const out = await place(query);
      expect(out).toContain("<h1>Assessment</h1>");
      expect(out).toContain(`href="/account/report/${ID}?view=full"`);
      expect(out.match(new RegExp(button, "g"))).toHaveLength(1);
      expect(out.match(button)?.[1]).toContain("Start plan");
      expect(out).toContain("CAD 79.99 a month");
      expect(out.split('id="rpt-next"')).toHaveLength(2);
      expect(out).not.toContain("data-report-section");
    });

    it("joins the waitlist from the same button, with no price", async () => {
      vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
      const out = await place();
      expect(out.match(button)?.[1]).toContain("Join the waitlist");
      expect(out).not.toContain("CAD");
      expect(checkoutRpc).not.toHaveBeenCalled();
      state.joined = true;
      const joined = await place();
      expect(joined).toContain("on the waitlist.");
      expect(joined).not.toMatch(button);
    });

    it("keeps the full report one click away", async () => {
      const out = await place({ view: "full" });
      expect(out).toContain("<h1>Full report</h1>");
      expect(out).toContain('data-report-section="next"');
      expect(out).not.toContain("pas-band");
    });

    it("sells nothing, and records no offer, when the price cannot be read", async () => {
      vi.stubEnv("REPORT_V2_PUBLIC", "on");
      state.testAccount = false;
      state.offer = null;
      requestHeaders.mockResolvedValue(new Headers({ cookie: "unica_activity_consent=granted" }));
      const out = await place();
      expect(out).not.toMatch(button);
      expect(out).toContain("We could not load the price right now.");
      await visitAction?.();
      expect(checkoutRpc).toHaveBeenCalledWith("open_assessment_report", { p_attempt: ID, p_parent: "p1", p_offer: false });
    });

    it("sells nothing more once the card is saved, and still confirms it on the plan link", async () => {
      state.saved = true;
      expect(await place()).not.toMatch(/pas-band|step=plan/);
      const out = await place({ step: "plan" });
      expect(out).toContain("Card saved");
      expect(out).not.toContain("pas-band");
    });

    it("asks checkout once when it refuses the plan link", async () => {
      checkoutRpc.mockResolvedValue({ data: { status: "redirect", reportId: ID }, error: null });
      expect(await place({ step: "plan" })).toContain("This report does not offer a plan right now.");
      expect(checkoutRpc).toHaveBeenCalledOnce();
      expect(planOffer).not.toHaveBeenCalled();
    });

    it.each<{ query: Record<string, string>; refused: boolean; views: number }>([
      { query: {}, refused: false, views: 1 },
      { query: { card: "cancelled" }, refused: false, views: 0 },
      { query: { step: "plan" }, refused: true, views: 0 },
    ])("counts a view only when the new result is shown on a first visit: %o", async ({ query, refused, views }) => {
      keyFor.mockResolvedValue(REPORT_KEY);
      requestHeaders.mockResolvedValue(new Headers());
      if (refused) checkoutRpc.mockResolvedValue({ data: { status: "redirect", reportId: ID }, error: null });
      await place(query);
      for (const [work] of afterResponse.mock.calls) await work();
      expect(recordEvent).toHaveBeenCalledTimes(views);
    });

    it("keeps the full report's title and way back when checkout cannot be checked", async () => {
      checkoutRpc.mockRejectedValue(new Error("down"));
      const out = await place({ view: "full" });
      expect(out).toContain("<h1>Full report</h1>");
      expect(out).toContain(`href="/account/report/${ID}"`);
      expect(out).toContain(`href="/account/report/${ID}?view=full">Try again`);
    });

    it("keeps the long report when checkout refuses it, so nothing is sold", async () => {
      checkoutRpc.mockResolvedValueOnce({ data: { status: "redirect", reportId: ID }, error: null });
      const out = await place();
      expect(out).not.toMatch(/pas-band|step=plan/);
      expect(out).toContain('data-report-section="next"');
    });
  });

  it("shows the redesigned plan link only when checkout accepts the report", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.testAccount = true;
    const region = { country: "CA", province: "BC" };
    const allowed = await v2Report("placed", region, "British Columbia", "Kai", false, true);
    expect(allowed).toContain(`href="/account/report/${ID}?step=plan#rpt-next"`);
    expect(allowed).toContain("Start Kai&#x27;s Plan");
    expect(allowed).not.toContain("report-v2-waitlist");

    checkoutRpc.mockResolvedValueOnce({ data: { status: "redirect", reportId: ID }, error: null });
    const denied = await v2Report("placed", region, "British Columbia", "Kai", false, true);
    expect(denied).not.toContain("?step=plan");
    expect(denied).not.toContain("Try again");
    expect(denied).toContain("https://cal.com/unicalearning/15min");

    checkoutRpc.mockResolvedValueOnce({ data: { status: "redirect", reportId: ID }, error: null });
    const planPage = await v2Report("placed", region, "British Columbia", "Kai", false, false, { step: "plan" });
    expect(planPage).toContain("This report does not offer a plan right now.");
  });

  it.each([false, true])("opens the newer report from the landing page (redesigned: %s)", async (redesigned) => {
    vi.stubEnv("REPORT_V2_ENABLED", redesigned ? "on" : "off");
    state.testAccount = redesigned;
    const newer = "22222222-2222-4222-8222-222222222222";
    checkoutRpc.mockResolvedValueOnce({ data: { status: "redirect", reportId: newer }, error: null });

    await expect(v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, redesigned))
      .rejects.toThrow(`REDIRECT /account/report/${newer}`);
  });

  it("keeps a report-only retake on the report without opening the card step", async () => {
    checkoutRpc.mockResolvedValueOnce({ data: { status: "eligible" }, error: null });
    const out = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam", true, false, { step: "plan" });

    expect(out).not.toMatch(/Start Sam|Checking your card|Card saved/);
    expect(checkoutRpc).not.toHaveBeenCalled();
  });

  it("renders a checkout denial while the speculative offer is pending, even if the offer later rejects", async () => {
    const offer = Promise.withResolvers<Awaited<ReturnType<typeof planOffer>>>();
    planOffer.mockReturnValueOnce(offer.promise);
    checkoutRpc.mockResolvedValueOnce({ data: { status: "redirect", reportId: ID }, error: null });
    const rendered = v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam");
    const settled = vi.fn();
    void rendered.then(settled, settled);
    try {
      await vi.waitFor(() => expect(settled).toHaveBeenCalledWith(expect.any(String)));
      expect(planOffer).toHaveBeenCalledWith("p1", CHILD);
      expect(await rendered).not.toContain("Start Sam&#x27;s plan");
    } finally {
      offer.reject(new Error("Offer read failed"));
    }
  });

  const regions = { none: { country: null, province: null }, "legacy other": { country: null, province: "other" }, CA: { country: "CA", province: "BC" }, US: { country: "US", province: "other" } } as const;
  const results = { gaps: { status: "placed", reportOnly: false }, clear: { status: "clear", reportOnly: false }, "report-only": { status: "placed", reportOnly: true } } as const;
  it.each(Object.keys(results).flatMap((r) => Object.keys(regions).map((g) => [r, g] as [keyof typeof results, keyof typeof regions])))("result %s, region %s: the region form only while the region is not known", async (r, g) => {
    const { status, reportOnly } = results[r];
    const region = regions[g];
    const out = await v2Report(status, region, region.country ? "Somewhere" : null, "Kai", reportOnly);
    const unknown = region.country === null;
    expect(out.includes('id="child-region-' + CHILD + '-country"')).toBe(unknown);
    expect(out.includes("Choose where Kai lives.")).toBe(unknown);
    expect(out).not.toMatch(/to see the next step|learns at school|match the test/);
    expect(out.includes("Start Kai&#x27;s plan")).toBe((g === "CA" || g === "US") && r === "gaps");
  });

  it("shows a saved card on a v2 report, never a second card step", async () => {
    state.saved = true;
    const out = await v2Report("placed", { country: "CA", province: "other" }, "Yukon");
    expect(out).toContain("Card saved");
    expect(out).not.toContain("Checking your card");
  });

  it("does not trust a prefetched saved card when checkout reports the child eligible", async () => {
    state.saved = true;
    checkoutRpc.mockResolvedValueOnce({ data: { status: "eligible" }, error: null });
    const out = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia");
    expect(out).toContain("Checking your card");
    expect(out).not.toContain("Card saved");
  });

  it.each([false, true])("skips checkout on a Clear report even if the plan panel is requested (%s)", async (askForPlan) => {
    checkoutRpc.mockRejectedValueOnce(new Error("temporary"));
    const query: Record<string, string> = askForPlan ? { step: "plan" } : {};
    const out = await v2Report("clear", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, false, query);

    expect(checkoutRpc).not.toHaveBeenCalled();
    expect(out).not.toContain("Try again");
    expect(out.includes("This report does not offer a plan right now.")).toBe(askForPlan);
  });

  it.each([false, true])("skips checkout when the child's region is not known (plan requested: %s)", async (askForPlan) => {
    checkoutRpc.mockRejectedValueOnce(new Error("temporary"));
    const query: Record<string, string> = askForPlan ? { step: "plan" } : {};
    const out = await v2Report("placed", { country: null, province: "other" }, null, "Sam", false, false, query);

    expect(checkoutRpc).not.toHaveBeenCalled();
    expect(out).not.toContain("Try again");
    expect(planOffer).not.toHaveBeenCalled();
  });

  it("offers a retry, and no plan step, when the checkout status read fails", async () => {
    checkoutRpc.mockRejectedValueOnce(new Error("temporary"));
    const out = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia");
    expect(out).toContain("We could not check your plan options right now.");
    expect(out).toContain(`href="/account/report/${ID}">Try again</a>`);
    expect(out).not.toMatch(/Start Kai|Card saved|Join the waitlist/);
    checkoutRpc.mockResolvedValueOnce({ data: { status: "redirect", reportId: ID }, error: null });
    const refused = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia");
    expect(refused).not.toContain("Try again");
  });

  it.each([false, true])("omits early-stop wording from teacher meeting notes (redesigned: %s)", async (redesigned) => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.testAccount = true;
    const report = await v2Report("early-sign", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, redesigned);
    const notes = report.match(/<section class="meeting-sheet"[^>]*>.*?<\/section>/)?.[0];
    expect(notes).toContain("Teacher meeting notes");
    expect(notes).not.toMatch(/stopped|ended early|before all topics|only part of this level|treat this as an early sign/i);
  });

  it("offers a retry on the redesigned landing page when checkout status is unavailable", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.testAccount = true;
    checkoutRpc.mockRejectedValueOnce(new Error("temporary"));
    const out = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam", false, true, { src: "email" });
    expect(out).toContain("Teacher meeting summary");
    expect(out).not.toContain("Fictional sample");
    expect(out).toContain('class="report-v2-card"');
    expect(out).toContain("We could not check your plan options right now.");
    expect(out).toContain(`href="/account/report/${ID}?src=email">Try again</a>`);
    expect(out).not.toContain("step=plan");
  });

  it("retries the requested plan step when the Checkout read fails on a redesigned report", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.testAccount = true;
    checkoutRpc.mockRejectedValueOnce(new Error("temporary"));
    const out = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Kai", false, false, { step: "plan", src: "email" });
    expect(out).toContain(`href="/account/report/${ID}?src=email&amp;step=plan#rpt-next">Try again</a>`);
  });

  it.each(["placed", "early-sign"] as const)("offers a US child (%s) the plan in US dollars", async (status) => {
    planOffer.mockResolvedValueOnce({ monthly: 55.99, currency: "USD", window: "none" });
    const out = await v2Report(status, { country: "US", province: "other" }, "Texas");
    expect(out).toContain("Level 4 looks like the right place for Kai to start.");
    expect(out).toContain('id="rpt-next"');
    expect(out).toContain("Start Kai&#x27;s plan");
    expect(out).toContain("USD 55.99");
    expect(out).not.toMatch(/CAD|Join the waitlist/);
  });

  it.each([
    ["British Columbia", { country: "CA", province: "BC" }], ["Ontario", { country: "CA", province: "ON" }], ["Texas", { country: "US", province: "other" }],
  ] as const)("gives a top-level pass in %s no purchase step and no sample pages", async (place, region) => {
    const out = await v2Report("clear", region, place);
    expect(out).toContain(">Passed Level 8.</h2>");
    expect(out).toContain("Kai passed the highest level checked in this test.");
    expect(out).not.toContain('id="rpt-next"');
    expect(out).not.toMatch(/CAD|Start Kai|plan|rpt-first-pages|Join the waitlist/i);
    expect(planOffer).not.toHaveBeenCalled();
    expect(firstPages).not.toHaveBeenCalled();
  });
});

it("keeps an owned report readable while a stale plan link offers no checkout to a paused family", async () => {
  const view = { ...sampleReportWithBook(), id: ID, childName: "Sam" };
  state.report = { view, childId: CHILD, assessmentId: ID };
  vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-07T20:00:00Z");
  const paused = await open({ src: "email", step: "plan" });
  expect(paused).toContain("Sam");
  expect(paused).not.toContain('id="rpt-next"');
  expect(planOffer).not.toHaveBeenCalled();
  expect(firstPages).not.toHaveBeenCalled();

  state.createdAt = "2026-12-07T19:59:59.999Z";
  expect(await open({ src: "email", step: "plan" })).toContain('id="rpt-next"');
  expect(planOffer).toHaveBeenCalledTimes(1);
});
