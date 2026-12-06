import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SampleReportPage from "@/app/(site)/sample-report/page";
import AdminReportPage from "@/app/(product)/admin/reports/[id]/page";
import ReportPage from "./page";
import type { ParentDashboard } from "@/lib/parent-dashboard-server";
import type { ChildView } from "@/lib/parent-view";
import * as preview from "@/lib/progress-preview";
import { sampleReportWithBook } from "@/lib/sample-book-one";
import { sampleReportView } from "@/lib/sample-children";
import type { LoadedReport } from "@/lib/report-loading";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/account/report/sample-report",
  useRouter: () => ({}),
  notFound: () => { throw new Error("NOT FOUND"); },
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); },
}));
const { afterResponse, requestHeaders, reportEvent, eventKey } = vi.hoisted(() => ({
  afterResponse: vi.fn(),
  requestHeaders: vi.fn(() => new Headers()),
  reportEvent: vi.fn(),
  eventKey: vi.fn<() => Promise<string | null>>(async () => null),
}));
vi.mock("next/server", () => ({ after: afterResponse }));
vi.mock("next/headers", () => ({ headers: requestHeaders }));
vi.mock("@/lib/report-events-server", () => ({ reportEventKey: eventKey, recordReportEvent: reportEvent }));
const ID = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const state = vi.hoisted(() => ({
  dashboard: null as ParentDashboard | null,
  report: null as (Omit<LoadedReport, "assessmentId"> & { assessmentId?: string }) | null,
  retake: null as Awaited<ReturnType<typeof import("@/lib/test-attempt-server").parentRetakeState>>,
  offer: { monthly: 79.99, window: "new" } as import("@/lib/family-plan-words").FamilyPlanOffer | null,
  saved: false,
  checkout: null as { status: string; reportId?: string } | null,
  joined: false,
  testAccount: false,
  rush: { state: null, rushed: false } as { state: { latest: string; openId: string | null; available: boolean; seen: boolean } | null; rushed: boolean },
}));
const { planOffer, firstPages, checkoutRpc } = vi.hoisted(() => ({
  planOffer: vi.fn(async () => state.offer),
  firstPages: vi.fn<() => Promise<import("@/components/report-first-pages").FirstPagesView["pages"] | null>>(async () => null),
  checkoutRpc: vi.fn(async () => ({ data: state.checkout, error: null })),
}));
vi.mock("@/lib/family-plan-offer-server", () => ({ loadFamilyPlanOffer: planOffer }));
vi.mock("@/lib/first-pages-server", () => ({ firstPagesForReport: firstPages }));
vi.mock("@/lib/parent-dashboard-server", () => ({ parentDashboard: async () => state.dashboard }));
vi.mock("@/lib/report-loading", () => ({ loadReportView: async () => state.report }));
const { loadV2 } = vi.hoisted(() => ({ loadV2: vi.fn<(admin: unknown, parent: string, id: string) => Promise<import("@/lib/assessment-v2-report/server").V2ReportLoad>>(async () => ({ status: "not_found" })) }));
vi.mock("@/lib/assessment-v2-report/server", () => ({ loadV2ReportView: loadV2 }));
vi.mock("@/lib/assessment-v2-report/rush-server", async (importOriginal) => ({ ...await importOriginal<object>(), reportRushState: async () => state.rush }));
vi.mock("@/lib/report-loading-server", () => ({ parentReportReader: () => ({}), adminReportReader: () => ({}) }));
vi.mock("@/lib/admin-store", () => ({ requireAdmin: async () => ({ email: "admin@example.test" }) }));
vi.mock("@/components/admin-frame", () => ({ AdminFrame: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/lib/email-clicks", () => ({ recordReportEmailClick: async () => undefined }));
vi.mock("@/lib/test-attempt-server", () => ({ parentRetakeState: async () => state.retake }));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: () => state.testAccount || state.checkout ? {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.testAccount ? { parent_id: "p1" } : null }) }) }) }),
    rpc: async (name: string) => name === "report_checkout_status" ? checkoutRpc() : { data: null, error: null },
  } : null,
  parentId: async () => "p1",
  sessionClient: async () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: table === "card_setups" ? (state.saved ? { plan: "one", card_saved_at: "2026-11-01T00:00:00Z" } : null)
              : table === "waitlist_joins" ? (state.joined ? { child_id: CHILD } : null)
              : {},
          }),
        }),
      }),
    }),
  }),
}));

const open = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup(createElement("div", null, await ReportPage({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve(query) })));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

beforeEach(() => {
  afterResponse.mockClear();
  reportEvent.mockClear();
  requestHeaders.mockReset().mockImplementation(() => new Headers());
  eventKey.mockReset().mockResolvedValue(null);
  checkoutRpc.mockReset().mockImplementation(async () => ({ data: state.checkout, error: null }));
  loadV2.mockReset();
  loadV2.mockResolvedValue({ status: "not_found" });
  planOffer.mockClear();
  firstPages.mockReset();
  firstPages.mockResolvedValue(null);
  state.dashboard = null;
  state.report = { view: { ...sampleReportView(), id: ID }, childId: CHILD };
  state.retake = null;
  state.offer = { monthly: 79.99, window: "new" };
  state.saved = false;
  state.checkout = null;
  state.joined = false;
  state.testAccount = false;
  state.rush = { state: null, rushed: false };
});

describe.each([false, true])("report goal panel enabled: %s", (enabled) => {
  beforeEach(() => {
    vi.spyOn(preview, "progressPreview").mockImplementation(preview.createProgressPreview(enabled));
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

// The golden files were written from the page before the rail existed (#552). They may change only with a change to the
// report itself.
describe("a family the switch does not open to", () => {
  it("gets today's report page, byte for byte", async () => {
    const out = await open();
    await expect(out).toMatchFileSnapshot("./report-bc.golden.html");
    expect(out).not.toContain("pd-");
    expect(out).toContain("CAD 79.99 a month.");
    expect(out).toContain("Start Leah&#x27;s plan");
    expect(out).toContain('aria-label="Family referrals"');
    expect(out.indexOf("Have a referral code?")).toBeLessThan(out.indexOf("Start Leah&#x27;s plan"));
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
  const rail = (out: string) => out.slice(out.indexOf('class="pd-split-rail"'), out.indexOf("</aside>", out.indexOf('class="pd-split-rail"')));
  const main = (out: string) => out.slice(out.indexOf('class="pd-split-main"'), out.indexOf('class="pd-split-rail"'));

  describe("report_ready_bc", () => {
    beforeEach(() => family());

    it("has no goal panel or link to it when the parent dashboard is open", async () => {
      vi.spyOn(preview, "progressPreview").mockImplementation(preview.createProgressPreview(false));
      state.report = { view: { ...sampleReportWithBook(), id: ID }, childId: CHILD, assessmentId: ID };
      const out = await open();
      expect(main(out)).toContain('id="rpt-book-one"');
      expect(main(out)).toContain("The details");
      expect(out).not.toMatch(/rpt-goal|rpt-progress|#goal|We can help|How we get .* there|See the plan/i);
    });

    it("shows the whole report, with one Start plan button beside it and none in it", async () => {
      const out = await open();
      expect(main(out)).toContain("rpt-overall");
      expect(main(out)).toContain("How we help");
      expect(count(out, "Start plan")).toBe(1);
      expect(rail(out)).toContain("Start plan");
      expect(count(out, 'class="rpt-plans"')).toBe(1);
      expect(main(out)).not.toContain("rpt-plans");
    });

    it("has no new form: only a button, on the current route, off until the card check", async () => {
      const out = await open();
      expect(rail(out)).not.toContain("<form");
      expect(rail(out)).not.toContain("<input");
      expect(rail(out)).toContain("Checking your card");
      expect(rail(out)).toMatch(/<button class="btn" type="button" disabled=""[^>]*>Start plan/);
    });

    it("gives the email's plan link somewhere to land, once", async () => {
      const out = await open({ src: "email", step: "plan" });
      expect(count(out, 'id="rpt-next"')).toBe(1);
      expect(rail(out)).toContain('id="rpt-next"');
      expect(out).toContain("is-asked");
    });

    it("says free month and the price, names the child, and never says trial, she or her", async () => {
      const out = await open();
      const side = rail(out);
      expect(side).toContain("Start Leah&#x27;s plan");
      expect(side).toContain("CAD 79.99 a month");
      expect(side).toContain("Nothing is charged today.");
      expect(side).toContain("What happens next");
      expect(side).toContain("Tell us how Leah learns");
      expect(side).not.toMatch(/\b(?:trial|she|her)\b/i);
    });

    it("has no plan wording on the button", async () => {
      expect(rail(await open())).not.toContain("Math, CAD 79.99 a month");
    });

    it("keeps the frame's page parts: the heading, the finish date, and no way back to a list", async () => {
      const out = await open();
      expect(out).toContain("<h1>Leah&#x27;s report</h1>");
      expect(out).toContain("Finished on");
      expect(out).not.toContain("rpt-back");
    });

    it("puts the results call once, after the working level and before where the child is", async () => {
      const out = await open();
      expect(count(out, "Book your 15-minute results call in a new tab")).toBe(1);
      expect(main(out)).toContain("Go over Leah&#x27;s results with us");
      expect(out.indexOf('id="rpt-call"')).toBeLessThan(out.indexOf('id="rpt-where"'));
      expect(out.indexOf('id="rpt-call"')).toBeGreaterThan(out.indexOf('id="rpt-level"'));
    });

    it("shows the saved messages that came through /account", async () => {
      expect(await open({ password: "1" })).toContain("Your password is saved.");
      expect(await open()).not.toContain("Your password is saved.");
    });
  });

  describe("report_ready_waitlist", () => {
    beforeEach(waitlist);

    it("offers the waitlist and no free month", async () => {
      const out = await open();
      expect(rail(out)).toContain("Join the waitlist");
      expect(out).not.toContain("free month");
      expect(out).not.toContain("What happens next");
    });

    it("shows the status once the child is on it, in the part a phone keeps in view", async () => {
      state.joined = true;
      const side = rail(await open());
      expect(side).toContain("You are on the waitlist.");
      expect(side).toContain("pd-go-status");
      expect(side).not.toContain("<button");
    });
  });

  describe("once a card is saved", () => {
    it.each([["first_book_coming"], ["active"], ["ended"]] as const)("%s offers no action on the report", async (stage) => {
      family({ stage, opensOn: "overview", tabs: ["overview", "assessment", "account"], readOnly: stage === "ended" });
      const out = await open();
      expect(out).not.toContain("Start plan");
      expect(out).not.toContain('class="rpt-plans"');
      expect(out).not.toContain("Card saved");
    });
  });

  describe("older tests and a new test", () => {
    const OLDER = "33333333-3333-4333-8333-333333333333";
    const tests = { reportIds: [OLDER, ID], finishedTests: [{ reportId: OLDER, finishedAt: Date.parse("2026-10-05T23:00:00Z") }, { reportId: ID, finishedAt: Date.parse("2026-09-01T23:00:00Z") }] };

    it("lists no tests for one test", async () => {
      family();
      expect(await open()).not.toContain("pd-tests");
    });

    it("lists the tests by date, newest first, each a link, and marks the one in view", async () => {
      family(tests);
      const side = rail(await open());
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
      const side = rail(await open());
      expect(side).toContain("Start a new test");
      expect(side).toContain(`href="/account/start/${CHILD}"`);
      expect(side).toContain("btn ghost pd-new-test");
      expect(side.indexOf("Start plan")).toBeLessThan(side.indexOf("Start a new test"));
    });

    it("continues a new test that is open", async () => {
      family();
      state.retake = { kind: "open", resume: true };
      expect(rail(await open())).toContain("Continue the new test");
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

  it("keeps today's page for a child who is not in the family's list", async () => {
    family();
    state.report = { view: { ...sampleReportView(), id: ID }, childId: "another-child" };
    expect(await open()).not.toContain("pd-split");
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
  expect(out).toContain("CAD 59.99 a month.");
  expect(out).toContain("A child who starts after that window is charged when their plan starts.");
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

  // UNI-324: what the parent sees, by region and outcome. The purchase step comes from the same rule the loader and the
  // card routes use (attemptPurchase).
  async function v2Report(status: "placed" | "early-sign" | "clear", region: { country: string | null; province: string | null }, regionLabel: string | null, childName: string | null = "Kai", reportOnly = false) {
    const { v2ReportView } = await import("@/lib/assessment-v2-report/view");
    const { attemptPurchase, purchaseCurrency } = await import("@/lib/assessment-v2-report/purchase");
    const result = {
      rulesVersion: "r", status, start: status === "clear" ? null : { levelId: "l4", topicId: "4-2" }, cutStep: status === "early-sign" ? 3 as const : null, rootCauseStatus: "checked" as const,
      gapTopics: [{ levelId: "l4", topicId: "4-1", source: "hole" as const }], levelEvidence: [{ levelId: "l4", state: "not-passed" as const }], topicStates: [], levels: [], answers: [],
    };
    const view = v2ReportView({
      attemptId: ID, childName, grade: 4, regionLabel, completedAt: "2026-12-04T20:00:00.000Z", answeredCount: 20, minutes: 18, reportOnly,
      result, levels: [{ levelId: "l4", levelName: "4" }], topicTitles: { "4-2": "Rounding", "4-1": "Place value" },
    });
    state.report = null;
    const purchase = attemptPurchase({ result, reportOnly }, region);
    state.checkout = purchase.kind === "purchase" ? { status: state.saved ? "saved" : "eligible" } : { status: "redirect", reportId: ID };
    loadV2.mockResolvedValue({ status: "found", report: {
      view, childId: CHILD, attemptId: ID, purchase, province: region.province, regionKnown: purchaseCurrency(region) !== null,
    } });
    return open();
  }

  it("uses the existing checkout step when a redesigned report returns from a cancelled card setup", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.testAccount = true;
    state.checkout = { status: "eligible" };
    await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam");
    loadV2.mockClear();
    const nextActions = vi.spyOn(await import("@/components/report-next"), "ReportNextActions");
    const location = new URL(`https://unica.test/account/report/${ID}?card=cancelled#rpt-next`);
    const output = await open(Object.fromEntries(location.searchParams));
    expect(loadV2).toHaveBeenCalledWith(expect.anything(), "p1", ID);
    expect(nextActions.mock.calls[0]?.[0].start.cancelled).toBe(true);
    expect(output).toContain(`id="${location.hash.slice(1)}"`);
  });

  it.each(["eligible", "saved", "redirect", "not_found", null])("uses checkout's %s decision for the redesigned Start plan", async (status) => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.testAccount = true;
    await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam");
    const loaded = await loadV2(null, "p1", ID);
    if (loaded.status !== "found") throw new Error("Missing report fixture.");
    const { reportCardView } = await import("@/lib/assessment-v2-report/card-view");
    const card = reportCardView({
      attempt: {
        grade: 4, levels: [{ levelId: "l4", levelName: "4" }], topicTitles: {},
        result: { rulesVersion: "r", status: "placed", start: null, workingLevel: "l4", cutStep: null,
          rootCauseStatus: "not-checked", gapTopics: [], levelEvidence: [], topicStates: [], levels: [], answers: [] },
      },
      planning: {
        enrolment: "none", workbook1: null, plan: null, liveSnapshotMatches: false,
        path: { workingGrade: "Grade 4", goal: null, months: null, stretchTopics: null, stopsAt: null, steps: [], towardGoal: [], afterGoal: [] },
      },
      childName: "Sam", regionLabel: "British Columbia", dateLabel: "December 4, 2026", schoolGrade: "Grade 4",
      dashboardHref: "/account", startPlanHref: `/account/report/${ID}?step=plan#rpt-next`, callHref: "", questions: new Map(),
    });
    if (!card) throw new Error("Missing redesigned card fixture.");
    state.checkout = status ? { status, reportId: ID } : null;
    state.saved = status === "saved";
    loadV2.mockResolvedValue({ status: "found", report: { ...loaded.report, card } });
    const out = await open();
    expect(out).toContain("Sam&#x27;s math report");
    expect(out.includes("Start Sam&#x27;s plan")).toBe(status === "eligible");
    // A saved card shows its confirmation and a way on, before the workbook is delivered.
    expect(out.includes("Card saved")).toBe(status === "saved");
    expect(out.includes("Go to Sam&#x27;s dashboard")).toBe(status === "saved");

    loadV2.mockResolvedValue({ status: "found", report: { ...loaded.report, card, regionKnown: false } });
    const unknown = await open();
    expect(unknown).toContain("Choose where Sam lives.");
    expect(unknown).not.toContain("Start Sam&#x27;s plan");
  });

  it("plans nothing for a rushed attempt behind the retake card", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    state.testAccount = true;
    state.report = null;
    state.rush = { state: { latest: ID, openId: null, available: true, seen: false }, rushed: true };
    const { v2ReportView } = await import("@/lib/assessment-v2-report/view");
    const view = v2ReportView({
      attemptId: ID, childName: "Sam", grade: 4, regionLabel: "British Columbia", completedAt: "2026-12-04T20:00:00.000Z", answeredCount: 20, minutes: 18, reportOnly: false,
      result: { rulesVersion: "r", status: "placed", start: { levelId: "l4", topicId: "4-2" }, cutStep: null, rootCauseStatus: "checked", gapTopics: [], levelEvidence: [{ levelId: "l4", state: "not-passed" }], topicStates: [], levels: [], answers: [] },
      levels: [{ levelId: "l4", levelName: "4" }], topicTitles: { "4-2": "Rounding" },
    });
    loadV2.mockResolvedValue({ status: "found", report: { view, childId: CHILD, attemptId: ID, purchase: { kind: "none", reason: "report-only" }, province: "BC", regionKnown: true } });
    const out = await open();
    expect(out).toContain("Retake the test");
    // The notice takes the report's own layout, not the bare page.
    expect(out.indexOf('class="report-v2-card"')).toBeGreaterThan(-1);
    expect(out.indexOf('class="report-v2-card"')).toBeLessThan(out.indexOf("Retake the test"));
    expect(loadV2).toHaveBeenCalledTimes(1);
    expect(loadV2).toHaveBeenCalledWith(expect.anything(), "p1", ID, undefined, { plan: false });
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
    expect(out).toContain("CAD 79.99 a month.");
    expect(out).not.toContain("Join the waitlist");
    expect(out).not.toContain("rpt-first-pages");
    expect(planOffer).toHaveBeenCalledWith("p1", CHILD);
    expect(firstPages).not.toHaveBeenCalled();
  });

  // UNI-346: a child with no country (Add child before it asked) has no region; the report names none and asks for it.
  it("asks where a legacy 'other' child lives, and names no region until the parent says", async () => {
    // regionLabelOf names no region for this child (view.test.ts); the loader is mocked here.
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

  // UNI-346: the region form shows whenever the child's region is not known, apart from the purchase step: every result
  // (a start topic with gaps, Clear, a report-only check-in) by every region (none, legacy "other", Canada, the US).
  const regions = { none: { country: null, province: null }, "legacy other": { country: null, province: "other" }, CA: { country: "CA", province: "BC" }, US: { country: "US", province: "other" } } as const;
  const results = { gaps: { status: "placed", reportOnly: false }, clear: { status: "clear", reportOnly: false }, "report-only": { status: "placed", reportOnly: true } } as const;
  it.each(Object.keys(results).flatMap((r) => Object.keys(regions).map((g) => [r, g] as [keyof typeof results, keyof typeof regions])))("result %s, region %s: the region form only while the region is not known", async (r, g) => {
    const { status, reportOnly } = results[r];
    const region = regions[g];
    const out = await v2Report(status, region, region.country ? "Somewhere" : null, "Kai", reportOnly);
    const unknown = region.country === null;
    expect(out.includes('id="child-region-' + CHILD + '-country"')).toBe(unknown);
    expect(out.includes("Choose where Kai lives.")).toBe(unknown);
    // The hint claims nothing the region does not do: no next step (a US child, a Clear child and a check-in get none),
    // and no test matched to school (the v2 test starts at the grade; the workbooks follow BC, docs/facts.md).
    expect(out).not.toMatch(/to see the next step|learns at school|match the test/);
    // The purchase step is as before: the card only for a start topic in Canada, never with the region form.
    expect(out.includes("Start Kai&#x27;s plan")).toBe(g === "CA" && r === "gaps");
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

  it("offers a retry, and no plan step, when the checkout status read fails", async () => {
    checkoutRpc.mockRejectedValueOnce(new Error("temporary"));
    const out = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia");
    expect(out).toContain("We could not check your plan options right now.");
    expect(out).toContain(`href="/account/report/${ID}">Try again</a>`);
    expect(out).not.toMatch(/Start Kai|Card saved|Join the waitlist/);
    // A conclusive refusal still shows nothing.
    checkoutRpc.mockResolvedValueOnce({ data: { status: "redirect", reportId: ID }, error: null });
    const refused = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia");
    expect(refused).not.toContain("Try again");
  });

  it("uses the opaque key for the call and records a signed-in view after the report response", async () => {
    const key = "33333333-3333-4333-8333-333333333333";
    eventKey.mockResolvedValue(key);
    const out = await v2Report("placed", { country: "CA", province: "BC" }, "British Columbia", "Sam");
    expect(out).toContain(`href="/r/call?key=${key}"`);
    expect(reportEvent).not.toHaveBeenCalled();
    expect(afterResponse).toHaveBeenCalledTimes(1);
    const work = afterResponse.mock.calls[0][0];
    await work();
    expect(reportEvent).toHaveBeenCalledWith(expect.anything(), "p1", key, "report_viewed");
  });

  it("skips prefetch views", async () => {
    eventKey.mockResolvedValue("33333333-3333-4333-8333-333333333333");
    requestHeaders.mockReturnValue(new Headers({ "next-router-prefetch": "1" }));
    await v2Report("early-sign", { country: "CA", province: "BC" }, "British Columbia", "Sam");
    expect(afterResponse).not.toHaveBeenCalled();
  });

  it.each(["placed", "early-sign"] as const)("stops a US child (%s) before the card step while no USD price exists (R4)", async (status) => {
    const out = await v2Report(status, { country: "US", province: "other" }, "Texas");
    expect(out).toContain("Level 4 looks like the right place for Kai to start.");
    expect(out).not.toContain('id="rpt-next"');
    expect(out).not.toMatch(/CAD|Start Kai|rpt-first-pages|Join the waitlist/);
    expect(planOffer).not.toHaveBeenCalled();
    expect(firstPages).not.toHaveBeenCalled();
  });

  it.each([
    ["British Columbia", { country: "CA", province: "BC" }], ["Ontario", { country: "CA", province: "ON" }], ["Texas", { country: "US", province: "other" }],
  ] as const)("gives a Clear child in %s no purchase step and no sample pages", async (place, region) => {
    const out = await v2Report("clear", region, place);
    expect(out).toContain("Kai cleared the top of this math test.");
    expect(out).toContain("Book a call");
    expect(out).not.toMatch(/CAD|Start Kai|plan|rpt-first-pages|Join the waitlist/i);
    expect(planOffer).not.toHaveBeenCalled();
    expect(firstPages).not.toHaveBeenCalled();
  });
});
