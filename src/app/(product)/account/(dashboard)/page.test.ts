// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Account from "./page";
import StartScreen from "../start/[child]/page";
import type { ParentNote } from "@/lib/parent-maya-notes";
import type { ChildView } from "@/lib/parent-view";
import * as preview from "@/lib/progress-preview";
import { curriculumFor } from "@/lib/workbook-curriculum";
import * as progressServer from "@/lib/progress-preview-server";
import * as reportLoading from "@/lib/report-loading";
import { sampleReportWithBook } from "@/lib/sample-book-one";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/account", useRouter: () => ({ refresh: () => undefined }), redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
const chats = vi.hoisted(() => ({ value: new Map<string, import("@/lib/maya-chat").ChatUsage>() }));
vi.mock("@/lib/maya-chat-server", () => ({ parentChatUsage: async () => chats.value }));
vi.mock("@/lib/parent-pin-server", () => ({ pinIsSet: async () => false }));
const mayaNotice = vi.hoisted(() => ({ due: false, books: [] as { id: string; childId: string; number: number; status: string }[] }));
vi.mock("@/lib/account-workbooks", () => ({
  currentWorkbooks: async (_db: unknown, ids: readonly string[]) => new Map(mayaNotice.books
    .filter((book) => ids.includes(book.childId) && book.status === "shipped")
    .map((book) => [book.childId, { number: book.number }])),
}));
vi.mock("@/lib/maya-notice-server", () => ({ mayaNoticeDueForFamily: async () => mayaNotice.due }));
const planNote = vi.hoisted(() => ({ closed: null as null | { reason: string; child: string | null } }));
vi.mock("@/components/plan-closed-note", () => ({
  closedNoteFor: async (_parent: string, dashboard: boolean) => (planNote.closed ? { closed: planNote.closed, dashboardOpen: dashboard } : null),
  PlanClosedNote: ({ on, dashboardOpen }: { on: string; dashboardOpen?: boolean }) => `Your plan is closed, on ${on}${dashboardOpen ? ", dashboard open" : ""}`,
}));
const scanning = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/lib/scan-pages-access", async (original) => ({ ...await original<typeof import("@/lib/scan-pages-access")>(), scanPagesAccess: async () => scanning.enabled }));
vi.mock("@/lib/report-loading-server", () => ({ parentReportReader: () => ({}) }));
vi.mock("@/lib/report-loading", () => ({
  loadReportView: async () => {
    const sample = sampleReportWithBook();
    const level = family.reportVersion === 2
      ? { ...sample.model.level, adaptiveVersion: family.reportVersion, working: 1 as const, mastered: true }
      : sample.model.level;
    const model = family.retakeReport
      ? { ...sample.model, level: { ...level, working: null }, reliability: { veryFast: 18, answers: 30 } }
      : { ...sample.model, level };
    return {
      view: { ...sample, model, childName: family.retakeReport ? "Asha" : "Sample child", completedAt: new Date().toISOString() },
      childId: "c1",
      assessmentId: "a1",
    };
  },
}));
const notes = vi.hoisted(() => ({ latest: new Map<string, ParentNote>() }));
vi.mock("@/lib/parent-maya-notes", async (original) => ({ ...await original<typeof import("@/lib/parent-maya-notes")>(), latestParentMayaNotes: async () => notes.latest }));

const dashboard = vi.hoisted(() => ({ value: null as import("@/lib/parent-dashboard-server").ParentDashboard | null }));
const overview = vi.hoisted(() => ({ value: null as import("@/lib/parent-view").OverviewView | null, reads: 0 }));
vi.mock("@/lib/parent-dashboard-server", () => ({
  parentDashboard: async () => dashboard.value,
  dashboardOverview: async () => { overview.reads++; return overview.value; },
}));
const unsent = vi.hoisted(() => ({ value: [] as import("@/lib/unsent-scans").UnsentScans[], asked: [] as unknown[] }));
vi.mock("@/lib/unsent-scans-server", () => ({ unsentScans: async (parent: string, children: readonly { id: string }[]) => { unsent.asked.push([parent, children.map((c) => c.id)]); return unsent.value; } }));
const family = vi.hoisted(() => ({ postal: "V3S 1A1" as string | null, timeZone: null as string | null, olderChild: false, card: false, signedOut: false, report: false, reportVersion: null as 2 | null, retakeReport: false }));
const reportRows: Record<string, unknown>[] = [];
const shippedReport = {
  id: "00000000-0000-4000-8000-000000000002", child_id: "c1", created_at: "2026-02-02",
  adaptive_version: 2, grade: 4, working: 3, mastered: true, assessment: { completed_at: "2026-02-01T06:30:00Z" },
};
const plan = vi.hoisted(() => ({ ended: false }));
const opensAt = Date.parse("2026-11-18T04:29:00Z");
const start = vi.hoisted(() => ({
  state: { kind: "wait", completedAt: Date.parse("2026-10-19T04:29:00Z"), opensAt: Date.parse("2026-11-18T04:29:00Z") } as import("@/lib/assessment").StartState,
}));
vi.mock("@/lib/test-attempt-server", () => ({
  parentStartStates: async () => new Map([["c1", start.state]]),
}));
const v2 = vi.hoisted(() => ({ attempts: [] as import("@/lib/assessment-v2-attempt/account-state").V2ChildAttempt[], resumable: true }));
vi.mock("@/lib/assessment-v2-attempt/account-state-server", async () => {
  const { foldV2States } = await import("@/lib/assessment-v2-attempt/account-state");
  return {
    prefetchV2ChildAttempts: async () => v2.attempts,
    accountTestStates: async (_parent: string, childIds: readonly string[], v1: ReadonlyMap<string, import("@/lib/assessment").StartState>) =>
      foldV2States(childIds, v1, v2.attempts, Date.now(), { resumable: v2.resumable }),
  };
});
vi.mock("@/lib/supabase-auth", () => {
  const client = {
    from: (table: string) => ({
      select: (columns: string) => {
        const rows: Record<string, Record<string, unknown>[]> = {
          parents: [{ name: "Alex Family", email: "alex@example.com", postal: family.postal, time_zone: family.timeZone }],
          children: [{ id: "c1", parent_id: "p1", created_at: "2021-01-01", first_name: "Asha", grade: 3, province: "BC", country: null, subdivision: null }, ...(family.olderChild ? [{ id: "z-old", parent_id: "p1", created_at: "2020-01-01", first_name: "Sam", grade: 4, province: "ON", country: null, subdivision: null }] : [])],
          reports: reportRows.length ? reportRows : family.report ? [{ id: "r1", child_id: "c1", adaptive_version: family.reportVersion }] : [],
          assessments: [{ child_id: "c1" }, { child_id: "z-old" }],
          card_setups: family.card ? [{ card_saved_at: "2026-11-01T00:00:00Z" }] : [{ card_saved_at: null }],
          child_plan_states: plan.ended ? [{ parent_id: "p1", child_id: "c1", kind: "ended", next_charge_at: null, ends_at: null, monthly_cents: 7999, ending_free: false }] : [],
        };
        let data = rows[table] ?? [];
        const fields = columns.trim().split(/,\s*/);
        const project = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([key]) => fields.some(column => column === key || column.startsWith(`${key}:`))));
        const query = {
          order: (key: string) => { if (key === "created_at") data.sort((a, b) => String(a[key]).localeCompare(String(b[key]))); return query; },
          eq: (key: string, value: string) => { if (key === "id" || key === "parent_id") data = data.filter((r) => r[key] === value); return query; },
          limit: (n: number) => { data = data.slice(0, n); return query; },
          in: (key: string, values: unknown[]) => { data = data.filter((r) => values.includes(r[key])); return query; },
          maybeSingle: async () => ({ data: data[0] ? project(data[0]) : null }),
          then: (resolve: (result: { data: typeof data }) => unknown) => resolve({ data: data.map(project) }),
        };
        return query;
      },
    }),
  };
  return { adminClient: () => client, parentId: async () => family.signedOut ? null : "p1", sessionClient: async () => client };
});

beforeEach(() => {
  start.state = { kind: "wait", completedAt: Date.parse("2026-10-19T04:29:00Z"), opensAt };
  v2.attempts = [];
  v2.resumable = true;
  chats.value = new Map();
  dashboard.value = null;
  overview.value = null;
  overview.reads = 0;
  family.postal = "V3S 1A1";
  family.timeZone = null;
  family.olderChild = false;
  family.card = false;
  family.report = false;
  family.reportVersion = null;
  family.retakeReport = false;
  reportRows.length = 0;
  mayaNotice.books = [];
  family.signedOut = false;
  plan.ended = false;
  scanning.enabled = false;
  unsent.value = [];
  unsent.asked = [];
  notes.latest = new Map();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("a signed-out parent signs in and comes back to the child the link named (#563)", async () => {
  family.signedOut = true;
  await expect(Account({ params: Promise.resolve({}), searchParams: Promise.resolve({ child: "c1" }) })).rejects.toThrow("REDIRECT /sign-in?next=%2Faccount%3Fchild%3Dc1");
  await expect(Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })).rejects.toThrow(/REDIRECT \/sign-in$/);
});

it("shows only the latest note and its links on the matching child's card, without an empty notes section", async () => {
  family.olderChild = true;
  chats.value.set("c1", { used: 7, left: 53, backAt: "midnight on November 9", resetsAt: Date.parse("2026-11-09T07:00:00Z") });
  notes.latest.set("c1", {
    child_id: "c1", call_id: "latest-chat", channel: "chat", startedAt: "2026-11-08T01:00:00Z", call_ended_at: "2026-11-08T01:06:00Z",
    facts: { question: { source: "workbook", page: 23, number: 4, text: "27 + 39" }, minutes: 6, finished: "with_help", reason: "solved", help: "hint", stuckOn: null, paper: "unknown", safety: false },
    sentences: ["{child} called Maya about page 23, question 4.", "{child} finished it after a small hint."], warm: null,
  });
  const out = renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })));
  expect(out.match(/<h3>Latest note from Maya<\/h3>/g)).toHaveLength(1);
  expect(out).toContain("Asha finished it after a small hint.");
  expect(out).toContain("Saturday, November 7, 6:00 p.m. (6 minutes)");
  expect(out).toContain('href="/account/notes/c1/latest-chat"');
  expect(out).toContain('href="/account/notes/c1"');
  expect(out).not.toContain('href="/account/notes/z-old"');
  expect(out).not.toContain("No notes");
  expect(out).not.toContain("What Asha and Maya said");
  expect(out).toContain("Asha used 7 of 60 chat messages today.");
  expect(out).not.toContain("Sam used");
  expect(out).not.toMatch(/of 30 minutes|minutes left|minutes start again|Try Maya|Start (?:a )?call/i);
});

it("adds no note heading or links when no session has a note", async () => {
  const out = renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })));
  expect(out).not.toContain("Latest note from Maya");
  expect(out).not.toContain("/account/notes/");
});

it.each([false, true])("shows the Scan pages link only when the server permits it: %s", async (enabled) => {
  scanning.enabled = enabled;
  const page = await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) });
  const html = renderToStaticMarkup(createElement("div", null, page));
  expect(html.includes('href="/account/scan"')).toBe(enabled);
});

it.each([
  ["V3S 1A1", "9:29 p.m. on Tuesday, November 17"],
  ["M5V 2T6", "11:29 p.m. on Tuesday, November 17"],
  [null, "9:29 p.m. on Tuesday, November 17"],
  ["unknown", "9:29 p.m. on Tuesday, November 17"],
])("reads the parent's postal code on the account and start server pages: %s", async (postal, expected) => {
  family.postal = postal;
  const pages = [
    await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }),
    await StartScreen({ params: Promise.resolve({ child: "c1" }), searchParams: Promise.resolve({}) }),
  ];
  for (const page of pages) {
    const html = renderToStaticMarkup(createElement("div", null, page));
    expect(html).toContain(expected);
    expect(html).toContain(new Date(opensAt).toISOString());
    expect(html).not.toMatch(/\b(?:UTC|PST|PDT|EST|EDT|GMT)\b/);
  }
});


it.each([
  ["America/Toronto", "V3S 1A1", "11:29 p.m."],
  ["America/Vancouver", "M5V 2T6", "9:29 p.m."],
  ["Not/AZone", "T2P 1J9", "10:29 p.m."],
])("reads and applies browser zone %s before postal %s", async (timeZone, postal, clock) => {
  family.timeZone = timeZone;
  family.postal = postal;
  for (const page of [
    await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }),
    await StartScreen({ params: Promise.resolve({ child: "c1" }), searchParams: Promise.resolve({}) }),
  ]) {
    const html = renderToStaticMarkup(createElement("div", null, page));
    expect(html).toContain(`${clock} on Tuesday, November 17`);
    expect(html).not.toMatch(/\b(?:UTC|PST|PDT|EST|EDT|GMT)\b/);
  }
});

it("R425M-3: account and a younger child's start use the oldest sibling's province", async () => {
  family.postal = null;
  family.olderChild = true;
  for (const page of [
    await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }),
    await StartScreen({ params: Promise.resolve({ child: "c1" }), searchParams: Promise.resolve({}) }),
  ]) {
    expect(renderToStaticMarkup(createElement("div", null, page))).toContain("11:29 p.m. on Tuesday, November 17");
  }
});

it.each([false, true])("shows the goal sentence and its link on Parent home only when enabled: %s", async (enabled) => {
  family.report = true;
  vi.spyOn(preview, "progressPreview").mockImplementation(preview.createProgressPreview(enabled ? () => curriculumFor("bc") : null));
  const out = renderToStaticMarkup(await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }));
  expect(out).toContain('class="acct-kids"');
  if (enabled) {
    expect(out).toContain("We can help Sample child reach a <b>grade 3 level</b> by <b>");
    expect(out).toContain('href="/account/report/r1#rpt-progress"');
  } else {
    expect(out).not.toMatch(/acct-goal|rpt-progress|#goal|We can help|See how .* gets there|See the plan/i);
  }
});

it("keeps the v2 placement and report link on Parent home with the goal panel hidden", async () => {
  family.report = true;
  family.reportVersion = 2;
  const out = renderToStaticMarkup(await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }));
  expect(out).toContain("Sample child has mastered Grade 1 work");
  expect(out).toContain('href="/account/report/r1"');
  expect(out).not.toMatch(/rpt-progress|#goal|We can help|See the plan|take the test again/i);
});

it("shows no goal sentence once the child has a shipped workbook, and reads only the shown child's report on the dashboard", async () => {
  family.report = true;
  const loadProgress = vi.spyOn(progressServer, "homeProgress");
  vi.spyOn(preview, "progressPreview").mockImplementation(preview.createProgressPreview(() => curriculumFor("bc")));
  mayaNotice.books = [{ id: "w1", childId: "c1", number: 11, status: "shipped" }];
  let out: string;
  try {
    out = renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })));
  } finally {
    mayaNotice.books = [];
  }
  expect(loadProgress.mock.lastCall?.[2]).toEqual([]);
  expect(out).toContain("<b>Workbook 11</b>");
  expect(out).not.toContain("We can help");
});

describe("placement after shipping", () => {
  const render = async () => renderToStaticMarkup(await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }));
  beforeEach(() => {
    family.olderChild = true;
    family.postal = null;
    mayaNotice.books = [{ id: "w1", childId: "c1", number: 1, status: "shipped" }];
    reportRows.push(
      { ...shippedReport, id: "00000000-0000-4000-8000-000000000003", created_at: "2026-02-03", adaptive_version: null },
      { ...shippedReport, id: "00000000-0000-4000-8000-000000000001", created_at: "2026-02-01", working: 1 },
    );
  });

  it.each([
    [null, null, "one grade below where we would expect them to be in February."],
    [null, "V3S 1A1", "on track for Grade 4 in January."],
    ["America/Toronto", "V3S 1A1", "one grade below where we would expect them to be in February."],
  ])("uses the newest adaptive report, the matching name and the family month (%s, %s)", async (zone, postal, expected) => {
    family.timeZone = zone;
    family.postal = postal;
    reportRows.push(shippedReport);
    const load = vi.spyOn(reportLoading, "loadReportView");
    const out = await render();
    expect(load).not.toHaveBeenCalled();
    expect(out).toContain("Asha has mastered Grade 3 work");
    expect(out).toContain(expected);
    expect(out).toContain(`href="/account/report/${shippedReport.id}"`);
    expect(out).not.toMatch(/Sam has mastered|#rpt-progress/);
  });

  it.each([null, { completed_at: null }])("does not fall back to older progress without a completed assessment (%j)", async (assessment) => {
    reportRows.push({ ...shippedReport, assessment });
    expect(await render()).not.toContain("acct-goal-say");
  });

  it("still loads the newest report of any version for a sibling without a shipment", async () => {
    reportRows.push(
      { ...shippedReport, child_id: "z-old", id: "newer-legacy", created_at: "2026-02-04", adaptive_version: null },
      { ...shippedReport, child_id: "z-old" },
    );
    const load = vi.spyOn(reportLoading, "loadReportView");
    const out = await render();
    expect(load.mock.calls.map(([, id]) => id)).toEqual(["newer-legacy"]);
    expect(out).toContain("Asha has mastered Grade 1 work");
  });

  it.each([
    [false, "The test suggests Asha is starting with kindergarten math."],
    [true, "Asha has mastered Kindergarten work"],
  ])("keeps working level zero distinct from a retake (mastered %s)", async (mastered, expected) => {
    reportRows.push({ ...shippedReport, working: 0, mastered });
    expect(await render()).toContain(expected);
  });
});

it("links to the plan page only for a family with a saved card", async () => {
  const render = async () => renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })));
  expect(await render()).not.toContain('href="/account/plan"');
  family.card = true;
  expect(await render()).toContain('href="/account/plan"');
});

it.each([
  { ended: true, href: "/account/settings", label: "Account tab" },
  { ended: false, href: "mailto:contact@unicalearning.com", label: "contact@unicalearning.com" },
])("uses the Account access gate in the Add child retry note when plan history is $ended", async ({ ended, href, label }) => {
  plan.ended = ended;
  family.timeZone = "America/Vancouver";
  vi.stubEnv("PARENT_DASHBOARD_ENABLED", "off");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError("Lost reply"))
    .mockResolvedValueOnce(Response.json({ ok: true, existing: true })));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const enter = (value: string) => act(async () => {
    const input = host.querySelector<HTMLInputElement>("#k-first")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = () => act(async () => {
    host.querySelector(".acct-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  try {
    const page = await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) });
    await act(async () => root.render(page));
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Add another child")!.click());
    await enter("Mia");
    await submit();
    await enter("Maya");
    await submit();
    const link = host.querySelector('[role="status"] a');
    expect(link?.getAttribute("href")).toBe(href);
    expect(link?.textContent).toBe(label);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("gives a family the switch does not open to today's Parent home, byte for byte", async () => {
  family.card = true;
  family.olderChild = true;
  scanning.enabled = true;
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-10-19T04:59:00Z") });
  let out: string;
  try {
    out = renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({ password: "1", pin: "1", existing: "1" }) })));
  } finally {
    vi.useRealTimers();
  }
  await expect(out).toMatchFileSnapshot("./parent-home.golden.html");
  expect(out).toContain('href="/account/referrals">Family referrals</a>');
  expect(out).not.toContain("pd-");
  expect(overview.reads).toBe(0);
  expect(out).not.toContain("po-");
});

it("says the report is late on today's Parent home an hour after the test, with no report", async () => {
  const render = async (at: string) => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(at) });
    try {
      return renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })));
    } finally {
      vi.useRealTimers();
    }
  };
  const onTime = await render("2026-10-19T05:29:00Z");
  expect(onTime).toContain("Test done. We will email you a link to the report.");
  const late = await render("2026-10-19T05:29:01Z");
  expect(late).toContain("Test done. Asha&#x27;s new result is taking longer than it should.");
  expect(late).not.toContain("We will email you a link to the report");
});

describe("a child's v2 test on the account pages (UNI-333)", () => {
  const DAY = 24 * 60 * 60_000;
  const V2 = "a2a2a2a2-0000-4000-8000-000000000001";
  const render = async (page: Promise<unknown>) => renderToStaticMarkup(createElement("div", null, (await page) as never));
  const account = () => render(Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }));
  const startScreen = () => render(StartScreen({ params: Promise.resolve({ child: "c1" }), searchParams: Promise.resolve({}) }));

  beforeEach(() => {
    start.state = { kind: "start", retake: false };
  });

  it("links back to a completed v2 report, newer than the old v1 one, and offers no new test", async () => {
    family.report = true;
    v2.attempts = [{ id: V2, childId: "c1", status: "completed", resumeUntil: Date.now() - DAY, completedAt: Date.now() - 2 * DAY }];
    for (const html of [await account(), await startScreen()]) {
      expect(html).toContain(`href="/account/report/${V2}"`);
      expect(html).toContain("See the report");
      expect(html).not.toContain('href="/account/test/c1"');
      expect(html).not.toContain('href="/account/report/r1"');
    }
  });

  it("offers Continue test for an open v2 attempt, through the test page that resumes it", async () => {
    family.report = true;
    v2.attempts = [{ id: V2, childId: "c1", status: "in_progress", resumeUntil: Date.now() + DAY, completedAt: null }];
    const html = await account();
    expect(html).toContain("Continue test");
    expect(html).toContain('href="/account/test/c1"');
    expect(html).toContain('href="/account/report/r1"');
  });

  it("does not offer an open v2 attempt the v2 gate would not open", async () => {
    v2.resumable = false;
    v2.attempts = [{ id: V2, childId: "c1", status: "in_progress", resumeUntil: Date.now() + DAY, completedAt: null }];
    const html = await account();
    expect(html).not.toContain("Continue test");
    expect(html).toContain("Start test");
  });

  it("keeps an open v1 test first, with the newest report (v2) under it", async () => {
    start.state = { kind: "resume", attemptId: "v1", resumeUntil: Date.now() + DAY };
    family.report = true;
    v2.attempts = [{ id: V2, childId: "c1", status: "completed", resumeUntil: Date.now() - DAY, completedAt: Date.now() - 2 * DAY }];
    const html = await account();
    expect(html).toContain("Continue test");
    expect(html).toContain(`href="/account/report/${V2}"`);
  });
});

describe("a family the switch opens to", () => {
  const view = (id: string, firstName: string): ChildView => ({ id, firstName, schoolGrade: 3, stage: "test_running", opensOn: "continue_or_wait", tabs: ["assessment", "account"], readOnly: false, currentWorkbook: null, reportIds: [], finishedTests: [] });
  const open = async (query: Record<string, string> = {}) => {
    dashboard.value = { children: [view("z-old", "Sam"), view("c1", "Asha")], remembered: null, pinSet: true, timeZoneSaved: true };
    return renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve(query) })));
  };
  beforeEach(() => { family.olderChild = true; });

  it("tells a stopped family why, with the dashboard open, on the test-start view and the overview", async () => {
    try {
      planNote.closed = { reason: "payment_failed", child: "Asha" };
      expect(await open()).toContain("Your plan is closed, on home, dashboard open");
      dashboard.value = { children: [{ ...view("c1", "Asha"), opensOn: "overview" }], remembered: null, pinSet: true, timeZoneSaved: true };
      expect(renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })))).toContain("Your plan is closed, on home, dashboard open");
      planNote.closed = null;
      expect(await open()).not.toContain("Your plan is closed");
    } finally { planNote.closed = null; dashboard.value = null; }
  });

  it("shows the Maya notice card only when it is due and a child has a workbook, in both homes", async () => {
    const render = async () => renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })));
    const card = 'href="/account/maya-notice">Read the notice';
    try {
      mayaNotice.due = true;
      expect(await render()).not.toContain(card);
      mayaNotice.books = [{ id: "w1", childId: "c1", number: 1, status: "shipped" }];
      expect(await render()).toContain(card);
      mayaNotice.due = false;
      expect(await render()).not.toContain(card);
      mayaNotice.due = true;
      dashboard.value = { children: [view("c1", "Asha")], remembered: null, pinSet: true, timeZoneSaved: true };
      expect(await render()).toContain(card);
      dashboard.value = { children: [{ ...view("c1", "Asha"), opensOn: "overview" }], remembered: null, pinSet: true, timeZoneSaved: true };
      expect(await render()).toContain(card);
    } finally {
      mayaNotice.due = false;
      mayaNotice.books = [];
      dashboard.value = null;
    }
  });

  it("opens on the last child viewed, with only that child's part", async () => {
    dashboard.value = null;
    const first = await open();
    expect(first).toContain("<h2 id=\"pat-test-h\">Sam&#x27;s math test</h2>");
    dashboard.value = { children: [view("z-old", "Sam"), view("c1", "Asha")], remembered: "c1", pinSet: true, timeZoneSaved: true };
    const out = renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })));
    expect(out).toContain("<h2 id=\"pat-test-h\">Asha&#x27;s math test</h2>");
    expect(out).not.toContain("Sam");
  });

  it.each([["on the test page", "continue_or_wait"], ["on Home", "overview"]] as const)("reminds about each child's unsent pages, whoever is selected, %s", async (_name, opensOn) => {
    scanning.enabled = true;
    unsent.value = [{ childId: "z-old", name: "Sam", ready: 2, checking: 1, look: 0 }, { childId: "c1", name: "Asha", ready: 0, checking: 0, look: 1 }];
    dashboard.value = { children: [view("z-old", "Sam"), { ...view("c1", "Asha"), opensOn }], remembered: null, pinSet: true, timeZoneSaved: true };
    const render = async () => {
      const host = document.createElement("div");
      host.innerHTML = renderToStaticMarkup(await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({ child: "c1" }) }));
      return host;
    };
    const page = await render();
    const banners = [...page.querySelectorAll('.pd-banner[data-tone="attention"]')];
    expect(banners.map((b) => b.querySelector(".pd-banner-text")!.textContent)).toEqual([
      "Finish submitting Sam's pages. 2 pages are ready to send. 1 page still needs checking.", "Finish submitting Asha's pages. 1 page needs another look.",
    ]);
    expect(banners.map((b) => b.querySelector("a")!.getAttribute("href"))).toEqual(["/account/scan?c=z-old", "/account/scan?c=c1"]);
    expect(banners.map((b) => b.querySelector("a")!.getAttribute("aria-label"))).toEqual(["Open scanner for Sam", "Open scanner for Asha"]);
    expect(page.querySelectorAll(".pd-banner form, .pd-banner button")).toHaveLength(0);
    const main = page.querySelector("main")!.innerHTML;
    expect(main.indexOf("Finish submitting")).toBeLessThan(main.indexOf(opensOn === "overview" ? "pd-legacy" : "pat-grid"));
    expect(unsent.asked).toEqual([["p1", ["z-old", "c1"]]]);
    unsent.value = [];
    expect((await render()).textContent).not.toContain("Finish submitting");
    unsent.value = [{ childId: "c1", name: "Asha", ready: 1, checking: 0, look: 0 }];
    scanning.enabled = false;
    expect((await render()).textContent).not.toContain("Finish submitting");
  });

  it("follows the address, and ignores a child who is not the family's", async () => {
    expect(await open({ child: "c1" })).toContain("<h2 id=\"pat-test-h\">Asha&#x27;s math test</h2>");
    expect(await open({ child: "another-family" })).toContain("<h2 id=\"pat-test-h\">Sam&#x27;s math test</h2>");
  });

  it("keeps the test, its date and the saved messages, and adds no panel", async () => {
    const out = await open({ child: "c1", password: "1", pin: "1" });
    expect(out).toContain("Your password is saved.");
    expect(out).toContain("Your PIN is saved.");
    expect(out).toContain("on Tuesday, November 17");
    expect(out).toContain("<h1>Assessment</h1>");
    expect(out).not.toMatch(/\b(?:she|her)\b/i);
  });

  it("moves chat usage and the note to the Maya tab and removes voice allowances from the home fallback", async () => {
    notes.latest.set("c1", {
      child_id: "c1", call_id: "latest-chat", channel: "chat", startedAt: "2026-11-08T01:00:00Z", call_ended_at: "2026-11-08T01:06:00Z",
      facts: { question: { source: "workbook", page: 23, number: 4, text: "27 + 39" }, minutes: 6, finished: "with_help", reason: "solved", help: "hint", stuckOn: null, paper: "unknown", safety: false },
      sentences: ["{child} called Maya about page 23, question 4.", "{child} finished it after a small hint."], warm: null,
    });
    chats.value.set("c1", { used: 7, left: 53, backAt: "midnight on November 9", resetsAt: Date.parse("2026-11-09T07:00:00Z") });
    const tabs = ["overview", "workbooks", "maya", "assessment", "account"] as const;
    const asha = { ...view("c1", "Asha"), stage: "active" as const, opensOn: "overview" as const, tabs: [...tabs] };
    dashboard.value = { children: [view("z-old", "Sam"), asha], remembered: null, pinSet: true, timeZoneSaved: true };
    const out = renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({ child: "c1" }) })));
    expect(out).not.toContain("Latest note from Maya");
    expect(out).not.toContain("Maya this week");
    expect(out).not.toContain("Try Maya");
    dashboard.value = { children: [view("z-old", "Sam"), { ...asha, tabs: tabs.filter((t) => t !== "maya") }], remembered: null, pinSet: true, timeZoneSaved: true };
    const kept = renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({ child: "c1" }) })));
    expect(kept).toContain("Latest note from Maya");
    expect(kept).toContain("Asha used 7 of 60 chat messages today. 53 left.");
    expect(kept).toContain('href="/account/notes/c1/latest-chat"');
    expect(kept).not.toMatch(/of 30 minutes|minutes left|minutes start again|Try Maya|Start call/i);
  });

  it("keeps the note and the scan link until a tab holds them", async () => {
    notes.latest.set("c1", {
      child_id: "c1", call_id: "latest-chat", channel: "chat", startedAt: "2026-11-08T01:00:00Z", call_ended_at: "2026-11-08T01:06:00Z",
      facts: { question: { source: "workbook", page: 23, number: 4, text: "27 + 39" }, minutes: 6, finished: "with_help", reason: "solved", help: "hint", stuckOn: null, paper: "unknown", safety: false },
      sentences: ["{child} called Maya about page 23, question 4.", "{child} finished it after a small hint."], warm: null,
    });
    scanning.enabled = true;
    const out = await open({ child: "c1" });
    expect(out).toContain("Asha finished it after a small hint.");
    expect(out).toContain('href="/account/notes/c1"');
    expect(out).toContain('href="/account/scan"');
  });

  describe("each stage before the plan", () => {
    const withStage = (over: Partial<ChildView>): ChildView => ({ ...view("c1", "Asha"), ...over });
    const openOne = async (child: ChildView, query: Record<string, string> = {}) => {
      dashboard.value = { children: [child], remembered: null, pinSet: true, timeZoneSaved: true };
      return renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve(query) })));
    };
    const finished = { reportIds: ["r2", "r1"] };

    it("opens report_ready_bc on the newest report", async () => {
      await expect(openOne(withStage({ stage: "report_ready_bc", opensOn: "report_start_free_month", ...finished }))).rejects.toThrow("REDIRECT /account/report/r2");
    });

    it("opens report_ready_waitlist on the newest report", async () => {
      await expect(openOne(withStage({ stage: "report_ready_waitlist", opensOn: "report_waitlist", ...finished }))).rejects.toThrow("REDIRECT /account/report/r2");
    });

    it("keeps a saved message on the way to the report", async () => {
      await expect(openOne(withStage({ stage: "report_ready_bc", opensOn: "report_start_free_month", ...finished }), { password: "1" })).rejects.toThrow("REDIRECT /account/report/r2?password=1");
    });

    it("opens the child the address names, not the oldest", async () => {
      dashboard.value = { children: [view("z-old", "Sam"), withStage({ stage: "report_ready_bc", opensOn: "report_start_free_month", ...finished })], remembered: null, pinSet: true, timeZoneSaved: true };
      await expect(Account({ params: Promise.resolve({}), searchParams: Promise.resolve({ child: "c1" }) })).rejects.toThrow("REDIRECT /account/report/r2");
      expect(renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({ child: "z-old" }) })))).toContain("Sam&#x27;s math test");
    });

    it("opens no_test on Start test, with how it works and no report", async () => {
      const out = await openOne({ ...withStage({ stage: "no_test", opensOn: "start_test" }), id: "z-old", firstName: "Sam" });
      expect(out).toContain("Start Sam&#x27;s free math test");
      expect(out).toContain('href="/account/test/z-old"');
      expect(out).toContain("How it works");
      expect(out).toContain('href="/sample-report"');
      expect(out).not.toContain("Start plan");
    });

    it("opens test_running on the test's state: here a test waiting for its report", async () => {
      const out = await openOne(withStage({ stage: "test_running", opensOn: "continue_or_wait" }));
      expect(out).toContain("Asha finished the test");
      expect(out).toContain("What the report shows");
      expect(out).toContain("The next test opens at");
      expect(out).not.toMatch(/\b(?:she|her)\b/i);
    });

    it("redirects to a newer completed v2 report instead of an older v1 report (UNI-333)", async () => {
      const V2 = "a2a2a2a2-0000-4000-8000-000000000002";
      const oldV1At = Date.parse("2026-10-19T04:29:00Z");
      const newerV2At = Date.now() - 60_000;
      v2.attempts = [{ id: V2, childId: "c1", status: "completed", resumeUntil: newerV2At, completedAt: newerV2At }];
      await expect(openOne(
        withStage({ stage: "report_ready_bc", opensOn: "report_start_free_month", ...finished, finishedTests: [{ reportId: "r2", finishedAt: oldV1At }] }),
        { password: "1" },
      )).rejects.toThrow(`REDIRECT /account/report/${V2}?password=1`);
    });

    it("keeps the dashboard home page so Continue test surfaces when an open v2 attempt exists beside an older v1 report (UNI-333)", async () => {
      const V2 = "a2a2a2a2-0000-4000-8000-000000000003";
      const oldV1At = Date.parse("2026-10-19T04:29:00Z");
      start.state = { kind: "start", retake: false };
      v2.attempts = [{ id: V2, childId: "c1", status: "in_progress", resumeUntil: Date.now() + 86_400_000, completedAt: null }];
      const out = await openOne(withStage({ stage: "report_ready_bc", opensOn: "report_start_free_month", ...finished, finishedTests: [{ reportId: "r2", finishedAt: oldV1At }] }));
      expect(out).toContain("Continue test");
      expect(out).toContain('href="/account/test/c1"');
    });
  });

  describe("the Home (#560, #1003)", () => {
    const tabs = ["overview", "workbooks", "maya", "assessment", "account"] as const;
    const asha = (t: readonly import("@/lib/child-stage").ChildTab[] = tabs) => ({ ...view("c1", "Asha"), stage: "active" as const, opensOn: "overview" as const, tabs: [...t], currentWorkbook: { number: 2 } });
    type Home = import("@/lib/parent-view").OverviewView;
    const full = (t?: readonly import("@/lib/child-stage").ChildTab[]): Home => ({
      child: asha(t),
      resultPreparing: false,
      resultLate: false,
      week: [{ label: "Mon", state: "done" }, { label: "Tue", state: "done" }, { label: "Wed", state: "done" }, { label: "Thu", state: "today" }, { label: "Fri", state: "open" }],
      workbook: { number: 2, doneDays: 3, totalDays: 10, today: { day: 4, label: "Today", title: "Hundreds, tens and ones" } },
      onTheWay: null,
      scanPrompt: null,
      skills: {
        mastered: [{ code: "2.4", name: "Multiplying by 10 and 100", masteredOn: "Thursday", sentence: "Mastered Thursday" }, { code: "2.1", name: "Even and odd", masteredOn: "Oct 20", sentence: "Mastered Oct 20" }],
        learning: [{ code: "2.5", name: "Rounding to the nearest hundred", masteredOn: null, sentence: "Getting steadier: right the last 3 times" }],
        needsHelp: [{ code: "2.3", name: "Value of each digit", masteredOn: null, sentence: "Forgets to carry when adding. Back in the next workbook." }, { code: "2.7", name: "Subtracting across a zero", masteredOn: null, sentence: null }],
      },
      weekLine: null,
      highlights: [],
      summaryMonth: null,
      masteredThisWeek: 1,
      next: { kind: "range", earliest: "2026-11-26", latest: "2026-12-01" },
    });
    const text = (html: string) => html.replace(/<!-- -->/g, "");
    const render = async (value: Home | null, t?: readonly import("@/lib/child-stage").ChildTab[]) => {
      dashboard.value = { children: [view("z-old", "Sam"), asha(t)], remembered: null, pinSet: true, timeZoneSaved: true };
      overview.value = value;
      return renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({ child: "c1" }) })));
    };

    it("shows the top bar with the desk, the greeting, this week, the tiles, Needs help and To do, with one h1 (frame 01)", async () => {
      const out = text(await render(full()));
      expect(out).toMatch(/<header class="pd-topbar pd-topbar-sr"><div class="pd-topbar-title"><h1>Home<\/h1><\/div><div class="pd-topbar-acts"><form class="pd-desk-form" action="\/api\/desk\/open" method="post"><input type="hidden" name="child" value="c1"\/><button type="submit" class="pd-desk">Open Asha&#x27;s desk<\/button><\/form>/);
      expect(out.match(/<h1/g)).toHaveLength(1);
      expect(out.match(/action="\/api\/desk\/open"/g)).toHaveLength(1);
      expect(out).toMatch(/<p class="ph-hi">Good (morning|afternoon|evening), Alex\.<\/p>/);
      for (const [i, word] of ["Mon: done", "Tue: done", "Wed: done", "Thu: today, not done yet", "Fri: coming up"].entries()) expect(out.split('class="pd-vh"')[i + 1]).toContain(word);
      expect(out).toContain('<span class="pd-stat-label">Skills mastered</span>');
      expect(out).toContain("since Asha started");
      expect(out).toContain("1 new since Monday");
      expect(out).toContain('<span class="pd-stat-label">Needs help</span>');
      expect(out).toContain("Nov 26 – Dec 1");
      expect(out).toContain("Workbook 2: 3 of 10 days done");
      expect(out).toContain("<h2 id=\"ph-help-h\">Needs help with</h2>");
      expect(out).toContain('<span class="pd-row-title">Value of each digit</span><span class="pd-row-meta">Forgets to carry when adding. Back in the next workbook.</span>');
      expect(out).toContain('<span class="pd-row-title">Rounding to the nearest hundred</span><span class="pd-row-meta">Learning. Getting steadier: right the last 3 times</span>');
      expect(out).toContain("<h2 id=\"ph-todo-h\">To do</h2>");
      expect(out).not.toMatch(/\b(?:she|her|hers|he|his|him)\b/i);
      expect(out).not.toMatch(/streak|wrong|other children|percent right/i);
    });

    it("shows a tile only when its fact is there", async () => {
      const out = await render({ ...full(), next: null, masteredThisWeek: 0, skills: { ...full().skills!, mastered: [], needsHelp: [] } });
      expect(out).not.toContain("Next workbook");
      expect(out).not.toContain("Skills mastered");
      expect(out).not.toContain('<span class="pd-stat-label">This week</span>');
      expect(out).toContain("Nothing right now");
      expect(await render({ ...full(), scanPrompt: { day: 1, pages: 8 } })).not.toContain("pd-tiles");
    });

    it("gives each tile its shorter phone words (frame P01)", async () => {
      const out = text(await render({ ...full(), weekLine: { lead: "On track this week.", text: "3 days done." } }));
      expect(out).toContain('<span class="pd-stat-phone"><span class="pd-stat-label">This week</span><span class="pd-stat-value"><span class="pd-stat-n">3</span><span class="pd-stat-unit">of 5</span></span>');
      expect(out).toContain("1 new this week");
      expect(out).toContain("2 to practise");
      expect(out).toContain('<span class="pd-stat-phone"><span class="pd-stat-label">Next workbook</span><span class="pd-stat-value"><span class="pd-stat-n">Nov 26 – Dec 1</span></span><span class="pd-stat-note"><i aria-hidden="true"></i>Estimated date</span>');
      expect(out).not.toContain('<span class="pd-stat-n">Nov 26</span>');
      expect(out).toContain('<div class="pd-stat pd-stat-wide" data-tone="plain">');
      const css = readFileSync("src/components/parent-home.css", "utf8");
      expect(css.slice(css.indexOf("@media (max-width: 599px)"))).toMatch(/\.pd-tiles > \.pd-stat-wide \{ grid-column: 1 \/ -1; \}/);
    });

    it("lets a parent start an eligible v2 retake beside an active workbook", async () => {
      family.report = true;
      family.reportVersion = 2;
      family.retakeReport = true;
      start.state = { kind: "start", retake: true };
      const out = text(await render(full()));
      expect(out).toContain("Workbook 2: 3 of 10 days done");
      expect(out).toContain('href="/account/test/c1"');
      expect(out).toContain("The next test is open. It has new questions.");
    });

    it("offers the shipped child's retake without loading a sibling's report", async () => {
      start.state = { kind: "start", retake: true };
      mayaNotice.books = [{ id: "w2", childId: "c1", number: 2, status: "shipped" }];
      reportRows.push({ ...shippedReport, working: null }, { ...shippedReport, id: "sibling", child_id: "z-old" });
      const load = vi.spyOn(reportLoading, "loadReportView");
      const out = await render(full());
      expect(load).not.toHaveBeenCalled();
      expect(out).toContain("please have Asha take the test again.");
      expect(out).toContain('href="/account/test/c1"');
      expect(out).toContain(`href="/account/report/${shippedReport.id}"`);
    });

    it("links today's line to the Workbooks page at today's day (#1031), and leaves no link once the book's last day has passed", async () => {
      const out = text(await render(full()));
      expect(out).toContain('<a class="ph-today" href="/account/workbooks/c1?day=4#day-4">Today: Day 4, hundreds, tens and ones.</a>');
      expect(await render({ ...full(), workbook: { ...full().workbook!, today: null } })).not.toContain("/account/workbooks/c1?day=");
    });

    it("omits a missing day title while keeping the Today link", async () => {
      const value = full();
      value.workbook!.today!.title = null;
      const out = text(await render(value));
      expect(out).toContain('<a class="ph-today" href="/account/workbooks/c1?day=4#day-4">Today: Day 4.</a>');
      expect(out).not.toContain("Hundreds, tens and ones");
    });

    it("rings today when all of today's pages are scanned, as the circle says", async () => {
      const value = full();
      const out = await render({ ...value, week: value.week!.map((d) => (d.label === "Thu" ? { ...d, state: "today_done" as const } : d)) });
      expect(out).toContain('class="ph-day is-today_done"');
      expect(out).toContain("Thu: today, done");
    });

    it("puts the week line in the This week tile and card, and Highlights in one card after Needs help (#990)", async () => {
      const out = text(await render({ ...full(), weekLine: { lead: "On track this week.", text: "3 days done, and 3 new skills mastered since Monday." }, highlights: ["Asha mastered even and odd this week.", "Asha has done 3 days in a row."] }));
      expect(out).toContain('<div class="pd-stat" data-tone="good"><span class="pd-stat-full"><span class="pd-stat-label">This week</span>');
      expect(out).toContain("On track this week. 3 days done, and 3 new skills mastered since Monday.");
      expect(out).toContain('<h2 id="ph-hl-h">Highlights</h2>');
      expect(out).toContain('<span class="pd-row-title">Asha mastered even and odd this week.</span>');
      expect(out.indexOf("Needs help with")).toBeLessThan(out.indexOf("Highlights"));
      const hl = out.slice(out.indexOf('id="ph-hl-h"'));
      expect(hl).not.toMatch(/pd-tag|pill|badge/);
    });

    it("with nothing to say there is no line and no Highlights section", async () => {
      const out = await render(full());
      expect(out).not.toContain('<span class="pd-stat-label">This week</span>');
      expect(out).not.toContain("Highlights");
    });

    it("Highlights still show when the skills cannot be read", async () => {
      const out = await render({ ...full(), skills: null, highlights: ["Asha has done 3 days in a row."] });
      expect(out).toContain("Highlights");
      expect(out).not.toContain("Needs help");
    });

    it("before the first scan: no tiles and one prompt to scan the first pages, with the Scan button", async () => {
      const value = full();
      const out = text(await render({ ...value, workbook: { ...value.workbook!, doneDays: 0 }, scanPrompt: { day: 1, pages: 8 }, skills: null }));
      expect(out).not.toContain("pd-tiles");
      expect(out).toContain('<h2 id="ph-week-h">Workbook 2</h2>');
      expect(out).toContain("Scan the first pages when they&#x27;re done.");
      expect(out).toContain("Day 1 has 8 pages. Any order is fine.");
      expect(out).toContain('<a class="btn sm" href="/account/scan">Scan pages</a>');
      expect(await render(full())).not.toContain("Scan the first pages");
    });

    it("a part with no data does not appear", async () => {
      const out = await render({ ...full(), week: null, workbook: null, skills: null, scanPrompt: { day: 1, pages: 8 } });
      for (const absent of ['class="ph-week"', "pd-tiles", "Needs help", "Highlights"]) expect(out).not.toContain(absent);
      expect(out).toContain("<h1>Home</h1>");
      expect(out).toContain("Scan the first pages");
      expect(out).not.toContain('id="pd-test"');
    });

    it("never renders empty: with no week, workbook, scan prompt or skills it keeps the old rows (test, desk, Maya, scan link)", async () => {
      scanning.enabled = true;
      chats.value.set("c1", { used: 7, left: 53, backAt: "midnight on November 9", resetsAt: Date.parse("2026-11-09T07:00:00Z") });
      mayaNotice.books = [{ id: "w1", childId: "c1", number: 1, status: "shipped" }];
      try {
        const out = await render({ ...full(), week: null, workbook: null, scanPrompt: null, skills: null }, ["overview", "workbooks", "assessment", "account"]);
        expect(out).toMatch(/<div class="pd-topbar-acts"><form class="pd-desk-form" action="\/api\/desk\/open" method="post">/);
        expect(out.match(/action="\/api\/desk\/open"/g)).toHaveLength(1);
        expect(out).toContain('id="pd-test"');
        expect(out).toContain("On the desk");
        expect(out).toContain("Asha used 7 of 60 chat messages today.");
        expect(out).toContain('href="/account/scan"');
        expect(out).not.toContain('class="ph-week"');
      } finally { mayaNotice.books = []; }
    });

    it("says the next workbook is on its way in a banner above the week, and again when it is the only thing to say", async () => {
      const out = text(await render({ ...full(), onTheWay: 3 }));
      expect(out).toContain('<div class="pd-banner" data-tone="info" role="status"><i aria-hidden="true"></i><span class="pd-banner-text">Workbook 3 is on its way.</span><a class="pd-banner-action" href="/account/workbooks/c1">See Workbooks</a></div>');
      expect(out.indexOf("pd-banner")).toBeLessThan(out.indexOf('class="ph-week"'));
      expect(await render(full())).not.toContain("is on its way");
      const only = text(await render({ ...full(), week: null, workbook: null, skills: null, onTheWay: 1 }));
      expect(only).toContain("Workbook 1 is on its way.");
      expect(only).toContain('id="pd-test"');
    });

    it("the card after the book is over has no Today line and still shows the book and its completed days", async () => {
      const value = full();
      const out = text(await render({ ...value, workbook: { ...value.workbook!, doneDays: 10, today: null }, week: value.week!.map((d) => ({ ...d, state: "done" as const })) }));
      expect(out).toContain("Workbook 2: 10 of 10 days done");
      expect(out).not.toContain("ph-today");
      expect(out).not.toContain("is-today");
    });

    it("says a new result is being prepared, and keeps the rest of the Home", async () => {
      const out = text(await render({ ...full(), resultPreparing: true }));
      expect(out).toContain("Asha&#x27;s new result is being prepared.");
      expect(out).toContain('class="ph-week"');
      expect(out).not.toMatch(/\b(?:she|her)\b/i);
      expect(await render(full())).not.toContain("being prepared");
    });

    it("asks the parent to email us when the new result is late, once", async () => {
      const out = text(await render({ ...full(), workbook: null, resultPreparing: true, resultLate: true }));
      expect(out.match(/taking longer than it should/g)).toHaveLength(1);
      expect(out).toContain('<div class="pd-banner" data-tone="attention" role="status"><i aria-hidden="true"></i><span class="pd-banner-text">Asha&#x27;s new result is taking longer than it should.');
      expect(out).toContain("mailto:");
      expect(out).toContain("Email us");
      expect(out).not.toContain("being prepared");
    });

    it("tells a family whose plan ended that the past stays, and shows the last workbook with no next date", async () => {
      const value = full();
      const out = text(await render({ ...value, child: { ...asha(), readOnly: true }, next: null }));
      expect(out).toContain('data-tone="ended"');
      expect(out).toContain("Asha&#x27;s plan has ended. Past workbooks and progress stay here.");
      expect(out).toContain('href="/account/plan">See plans</a>');
      expect(out).toContain("Last workbook");
      expect(out).not.toContain("Next workbook");
    });

    it("lists today's scan and the PIN in To do, with a soft tag for each", async () => {
      const withScan = ["overview", "workbooks", "scan_pages", "assessment", "account"] as const;
      const out = text(await render(full(withScan), withScan));
      expect(out).toContain('<a class="pd-row" data-lead="check" href="/account/scan">');
      expect(out).toContain("Scan Day 4 when Asha finishes");
      expect(out).toContain('<span class="pd-tag" data-tone="attention">Today</span>');
      expect(out).toContain('<a class="btn sm" href="/account/scan">Scan today&#x27;s pages</a>');
      expect(out).toContain('<div class="pd-row" data-lead="done">');
    });

    it("keeps the test row when the Overview cannot be read, so the page is never empty", async () => {
      const out = await render(null);
      expect(out).toMatch(/<div class="pd-topbar-acts"><form class="pd-desk-form" action="\/api\/desk\/open" method="post">/);
      expect(out).toContain('id="pd-test"');
    });

    it("shows nothing of the Home for another child than the one read", async () => {
      const out = await render({ ...full(), child: { ...asha(), id: "z-old" } });
      for (const absent of ['class="ph-week"', "pd-tiles", "ph-grid", "pd-banner"]) expect(out).not.toContain(absent);
    });
  });
});

it("tells a closed family why the product is closed; a family with no plan reads the page as before, in the golden file above", async () => {
  planNote.closed = { reason: "ended", child: "Leah" };
  const out = renderToStaticMarkup(createElement("div", null, await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })));
  planNote.closed = null;
  expect(out).toContain("Your plan is closed, on home");
});

it("shows a v2 retake on Parent home after a workbook has shipped", async () => {
  reportRows.push({ ...shippedReport, working: null, mastered: false });
  start.state = { kind: "start", retake: true };
  mayaNotice.books = [{ id: "w1", childId: "c1", number: 1, status: "shipped" }];
  try {
    const page = await Account({ params: Promise.resolve({}), searchParams: Promise.resolve({}) });
    const out = renderToStaticMarkup(createElement("div", null, page));
    expect(out).toContain("please have Asha take the test again.");
    expect(out).toContain(`href="/account/report/${shippedReport.id}"`);
    expect(out).not.toContain("We can help");
    expect(out).toContain('href="/account/test/c1"');
    const screen = await StartScreen({ params: Promise.resolve({ child: "c1" }), searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(screen);
    expect(html).toContain('href="/account/test/c1"');
    expect(html).toContain("The next test is open. It has new questions.");
  } finally {
    mayaNotice.books = [];
  }
});
