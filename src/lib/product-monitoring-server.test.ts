import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@sentry/nextjs", { spy: true });
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: vi.fn() }));
import * as Sentry from "@sentry/nextjs";
import { productAlertText, productObserver, PRODUCT_ALERT_TIMEOUT_MS, reportCrash } from "./product-monitoring-server";
import type { ProblemRecorder } from "./problem-record";
import { TEST_MARK } from "./product-monitoring-delivery";
import { monitorProduct, PRODUCT_EVENTS, setProductObserver, type ProductCode, type ProductEvent } from "./product-monitoring";
const webhook = "https://hooks.slack.com/services/TEXAMPLE/BEXAMPLE/synthetic-secret";
const success: ProductEvent = { code: "contact.received", attributes: { pending: 2, text: "PRIVATE CHILD WORDS", photoId: "11111111-1111-4111-8111-111111111111" } };
beforeEach(() => { vi.clearAllMocks(); setProductObserver(null); });
afterEach(() => {
  setProductObserver(null);
  Sentry.getIsolationScope().setUser(null);
  Sentry.getIsolationScope().setContext("secret", null);
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
});

function setup(env: Record<string, string> = { VERCEL_ENV: "production", SLACK_PRODUCT_ALERTS_WEBHOOK_URL: webhook }, problems?: ProblemRecorder) {
  const tasks: (() => Promise<void>)[] = [], fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response("ok"));
  const issue = vi.fn(), log = vi.fn(), isTest = vi.fn(async () => false);
  const observer = productObserver({ env, schedule: (work) => { tasks.push(work); }, fetch, issue, log, problems, isTest });
  return { observer, tasks, fetch, issue, log, isTest };
}

it.each(["preview", "development", "", "production-local"])("sends no Slack request outside exact Vercel production: %s", (VERCEL_ENV) => {
  const s = setup({ VERCEL_ENV, NODE_ENV: "production", SLACK_PRODUCT_ALERTS_WEBHOOK_URL: webhook });
  s.observer(success);
  expect(s.tasks).toHaveLength(0); expect(s.fetch).not.toHaveBeenCalled(); expect(s.log).toHaveBeenCalledOnce();
});

it("records an alert as structured info and sends only plain words, counts and protected links after the response", async () => {
  const s = setup(); s.observer(success);
  expect(s.log).toHaveBeenCalledWith({ code: success.code, attributes: { pending: 2, photoId: success.attributes.photoId } });
  expect(s.issue).not.toHaveBeenCalled(); expect(s.fetch).not.toHaveBeenCalled();
  await s.tasks[0]();
  expect(s.fetch).toHaveBeenCalledOnce();
  const body = JSON.parse(String(s.fetch.mock.calls[0][1]?.body));
  expect(body).toEqual({ text: "✉️ Someone sent us a message from the contact page. It is in the team inbox. <https://unicalearning.com/admin|Open admin>", unfurl_links: false, unfurl_media: false });
  expect(s.fetch.mock.calls[0][1]?.redirect).toBe("error");
  expect(productAlertText({ code: "maya.failed", attributes: { callId: "11111111-1111-4111-8111-111111111111", text: "PRIVATE" } }))
    .toBe("⚠️ A Maya session hit a technical problem. <https://unicalearning.com/admin/maya/11111111-1111-4111-8111-111111111111|Open the call>");
});

it("creates fixed issue codes for real failures and does not turn safety signals or budget outcomes into errors", () => {
  const s = setup();
  s.observer({ code: "maya.failed", attributes: { error: "PRIVATE" } });
  s.observer({ code: "maya.safety_flagged", attributes: {} });
  s.observer({ code: "scan.marking_deferred", attributes: { status: "budget" } });
  expect(s.issue).toHaveBeenCalledExactlyOnceWith("maya.failed", {});
  expect(s.log).toHaveBeenCalledTimes(2); expect(s.tasks).toHaveLength(1);
});

it("sends one workbook alert with a count and admin link, without creating a second Sentry alert", async () => {
  const s = setup();
  s.observer({ code: "workbook.job_failed", attributes: { count: 2, jobId: "PRIVATE", error: "PRIVATE" } });
  expect(s.issue).not.toHaveBeenCalled();
  expect(s.log).toHaveBeenCalledExactlyOnceWith({ code: "workbook.job_failed", attributes: { count: 2 } });
  expect(s.tasks).toHaveLength(1);
  await s.tasks[0]();
  expect(s.fetch).toHaveBeenCalledOnce();
  expect(JSON.parse(String(s.fetch.mock.calls[0][1]?.body))).toEqual({
    text: "⚠️ 2 workbook jobs failed. <https://unicalearning.com/admin/workbooks|Open workbooks>",
    unfurl_links: false, unfurl_media: false,
  });
});

it.each(["network", "refused", "timeout"])("contains %s delivery failure, without a recursive Slack send or private diagnostics", async (failure) => {
  vi.useFakeTimers(); const s = setup();
  if (failure === "network") s.fetch.mockRejectedValue(Error(webhook + " PRIVATE"));
  if (failure === "refused") s.fetch.mockResolvedValue(new Response("PRIVATE", { status: 429 }));
  if (failure === "timeout") s.fetch.mockImplementation(() => new Promise(() => {}));
  s.observer(success); const task = s.tasks[0]();
  await vi.advanceTimersByTimeAsync(PRODUCT_ALERT_TIMEOUT_MS);
  await expect(task).resolves.toBeUndefined();
  expect(s.issue).toHaveBeenCalledExactlyOnceWith("monitoring.delivery_failed", { count: 1 });
  expect(s.tasks).toHaveLength(1); expect(s.fetch).toHaveBeenCalledOnce();
  if (failure === "timeout") expect(s.fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
});

it("contains scheduler failure and rejects destinations that can expose the webhook", () => {
  const issue = vi.fn();
  const observer = productObserver({ env: { VERCEL_ENV: "production", SLACK_PRODUCT_ALERTS_WEBHOOK_URL: webhook }, schedule: () => { throw Error("PRIVATE"); }, issue, log: () => {} });
  expect(() => observer(success)).not.toThrow();
  expect(issue).toHaveBeenCalledExactlyOnceWith("monitoring.schedule_failed", {});
  for (const url of ["https://attacker.test/services/x", webhook + "?private=1", "http://hooks.slack.com/services/x"]) {
    const s = setup({ VERCEL_ENV: "production", SLACK_PRODUCT_ALERTS_WEBHOOK_URL: url });
    s.observer(success); expect(s.tasks).toHaveLength(0); expect(s.issue).toHaveBeenCalledWith("monitoring.configuration_failed", {});
  }
});

it("uses a cleared Sentry scope, a stable fingerprint, and the allowlisted payload for a handled issue", () => {
  const scopes: unknown[] = [];
  const capture = vi.mocked(Sentry.captureMessage).mockImplementation(() => {
    const current = Sentry.getCurrentScope().getScopeData();
    scopes.push(current.eventProcessors[0]({ message: "PRIVATE", user: { email: "PRIVATE" },
      contexts: { request: { text: "PRIVATE" } }, request: { data: "PRIVATE" }, extra: { text: "PRIVATE" }, breadcrumbs: [{ message: "PRIVATE" }] }, {}));
    return "event-id";
  });
  setProductObserver(productObserver({ env: {} }));
  Sentry.withIsolationScope((isolation) => {
    isolation.setUser({ email: "PRIVATE" }); isolation.setContext("secret", { text: "PRIVATE" });
    Sentry.withScope((scope) => {
      scope.setExtra("request", "PRIVATE"); scope.addBreadcrumb({ message: "PRIVATE" });
      monitorProduct("feedback.failed", { count: 1, text: "PRIVATE", request: { email: "PRIVATE" } });
    });
  });
  expect(JSON.stringify(scopes)).not.toContain("PRIVATE");
  expect(capture).toHaveBeenCalledExactlyOnceWith("feedback.failed", expect.objectContaining({
    level: "error", fingerprint: ["product", "feedback.failed"], extra: { count: 1 },
  }));
});

it("sends only a count and an age bucket for a stalled start, and no identifiers on recovery", async () => {
  const s = setup();
  const attributes = { count: 2, oldestMinutes: 60, name: "PRIVATE", callId: "11111111-1111-4111-8111-111111111111" };
  s.observer({ code: "workbook.start_stalled", attributes });
  s.observer({ code: "workbook.start_recovered", attributes });
  s.observer({ code: "workbook.start_stalled", attributes: { ...attributes, oldestMinutes: 39 } });
  expect(s.tasks).toHaveLength(2);
  for (const task of s.tasks) await task();
  expect(s.fetch.mock.calls.map(call => JSON.parse(String(call[1]?.body)).text)).toEqual([
    "⚠️ 2 children are still waiting for a first workbook to start. The longest wait is over 1 hour. <https://unicalearning.com/admin/workbooks|Open workbooks>",
    "✅ Workbook starts are working again. <https://unicalearning.com/admin/workbooks|Open workbooks>",
  ]);
});

const textOf = (call: Parameters<typeof globalThis.fetch>) => JSON.parse(String(call[1]?.body)).text as string;

it("keeps routine activity out of Slack", () => {
  const s = setup();
  for (const code of ["scan.upload_committed", "scan.send_accepted", "scan.marking_complete", "scan.team_mark_saved", "maya.started", "maya.ended", "scan.marking_team_pending", "maya.safety_flagged", "feedback.received"] as const) s.observer({ code, attributes: {} });
  expect(s.tasks).toHaveLength(0); expect(s.log).toHaveBeenCalledTimes(9);
});

it("writes every alert in plain words, never as its code", () => {
  for (const code of (Object.keys(PRODUCT_EVENTS) as ProductCode[]).filter((c) => PRODUCT_EVENTS[c].alert)) {
    const text = productAlertText({ code, attributes: code === "workbook.start_stalled" ? { count: 1, oldestMinutes: 15 } : {} });
    expect(text, code).toMatch(/^\S+ .+\. <https:\/\/[^|]+\|Open [^>]+>$/);
    expect(text).not.toContain(code); expect(text).not.toContain("undefined");
  }
});

it("sends a repeating failure once an hour with the number held back, and still records each one", async () => {
  vi.useFakeTimers(); const s = setup();
  for (let i = 0; i < 14; i++) s.observer({ code: "scan.check_failed", attributes: {} });
  s.observer({ code: "scan.marking_failed", attributes: {} });
  for (const task of s.tasks.splice(0)) await task();
  expect(s.issue).toHaveBeenCalledTimes(15); expect(s.fetch).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(3_600_000);
  s.observer({ code: "scan.check_failed", attributes: {} });
  for (const task of s.tasks) await task();
  expect(s.fetch.mock.calls.map(textOf)).toEqual([
    "⚠️ The automatic check on a parent’s photo failed. <https://unicalearning.com/admin/scans|Open marking>",
    "⚠️ Marking failed on a parent’s photo. <https://unicalearning.com/admin/scans|Open marking>",
    "⚠️ The automatic check on a parent’s photo failed. It happened 13 more times since the last message. <https://unicalearning.com/admin/scans|Open marking>",
  ]);
});

it("never holds back a contact message, an account deletion or a billing hold", async () => {
  const s = setup();
  for (const code of ["contact.received", "family.deleted", "billing.lower_placement_hold"] as const) for (let i = 0; i < 2; i++) s.observer({ code, attributes: {} });
  for (const task of s.tasks) await task();
  expect(s.fetch).toHaveBeenCalledTimes(6);
});

it("marks a test family's problem, and still sends it unmarked when the lookup fails", async () => {
  const s = setup();
  s.isTest.mockResolvedValueOnce(true).mockRejectedValueOnce(Error("PRIVATE"));
  s.observer(success); s.observer(success);
  for (const task of s.tasks) await task();
  const [marked, plain] = s.fetch.mock.calls.map(textOf);
  expect(marked.startsWith(`${TEST_MARK}✉️`)).toBe(true); expect(plain.startsWith("✉️")).toBe(true);
  expect(s.issue).not.toHaveBeenCalled();
});

it("never lets a test family's problem hold back the same problem for a real family", async () => {
  const problems = { record: vi.fn<ProblemRecorder["record"]>().mockResolvedValue(null), unsent: vi.fn<ProblemRecorder["unsent"]>() };
  const s = setup(undefined, problems);
  s.isTest.mockResolvedValueOnce(true);
  for (let i = 0; i < 3; i++) s.observer({ code: "scan.upload_failed", attributes: {} });
  for (const task of s.tasks) await task();
  expect(s.fetch.mock.calls.map(textOf).map((text) => text.startsWith(TEST_MARK))).toEqual([true, false]);
  expect(problems.record.mock.calls.map(([found]) => [found.fingerprint, found.title])).toEqual([
    ["scan.upload_failed test", "Test account: Photo uploads are failing"],
    ["scan.upload_failed", "Photo uploads are failing"], ["scan.upload_failed", "Photo uploads are failing"],
  ]);
});

it("sends the next failure at once when Slack refused the last message", async () => {
  const s = setup(); s.fetch.mockResolvedValueOnce(new Response("no", { status: 500 }));
  s.observer({ code: "scan.check_failed", attributes: {} }); await s.tasks[0]();
  s.observer({ code: "scan.check_failed", attributes: {} }); await s.tasks[1]();
  expect(s.fetch).toHaveBeenCalledTimes(2);
});

it("reports a server crash once per page, by its address pattern only, and ignores a closed connection or a Next signal", async () => {
  const tasks: (() => Promise<void>)[] = [], fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response("ok")), issue = vi.fn();
  const deps = { env: { VERCEL_ENV: "production", SLACK_PRODUCT_ALERTS_WEBHOOK_URL: webhook }, schedule: (work: () => Promise<void>) => { tasks.push(work); }, fetch, issue, log: vi.fn(), repeats: new Map(), problems: undefined };
  reportCrash(Error("PRIVATE"), "/(product)/account/(dashboard)/scans/[id]/page", deps);
  reportCrash(Error("PRIVATE"), "/(product)/account/(dashboard)/scans/[id]/page", deps);
  reportCrash(Error("PRIVATE"), "/api/account/scans/route", deps);
  reportCrash(Error("PRIVATE"), "/people/parent@example.test", deps);
  reportCrash(Object.assign(Error("gone"), { name: "ResponseAborted" }), "/api/desk/chat/route", deps);
  reportCrash(Object.assign(Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/x;307;" }), "/account/page", deps);
  for (const task of tasks) await task();
  const link = "<https://unica-learning.sentry.io/issues/|Open crash reports>";
  expect(fetch.mock.calls.map(textOf)).toEqual([
    `⚠️ The site crashed on /account/scans/[id]. ${link}`,
    `⚠️ The site crashed on /api/account/scans. ${link}`,
    `⚠️ The site crashed. ${link}`,
  ]);
  expect(issue).not.toHaveBeenCalled();
});

const saved = (answer: Awaited<ReturnType<ProblemRecorder["record"]>>) => ({ record: vi.fn<ProblemRecorder["record"]>().mockResolvedValue(answer), unsent: vi.fn<ProblemRecorder["unsent"]>().mockResolvedValue() });

it("adds every failure to What to fix and lets the list decide which one alerts", async () => {
  const problems = saved({ id: "p1", alert: true, held: 0 }), s = setup(undefined, problems);
  problems.record.mockResolvedValueOnce({ id: "p1", alert: false, held: 0 });
  for (let i = 0; i < 3; i++) s.observer({ code: "scan.check_failed", attributes: {} });
  await s.tasks[0]();
  expect(s.fetch).not.toHaveBeenCalled();
  problems.record.mockResolvedValueOnce({ id: "p1", alert: true, held: 4 }).mockResolvedValueOnce({ id: "p1", alert: false, held: 0 });
  await s.tasks[1](); await s.tasks[2]();
  expect(problems.record).toHaveBeenCalledTimes(3);
  expect(s.fetch.mock.calls.map(textOf)).toEqual([
    "⚠️ The automatic check on a parent’s photo failed. It happened 4 more times since the last message. <https://unicalearning.com/admin/health?problem=p1|Open the problem>",
  ]);
});

it("still alerts, once an hour, when the list cannot be reached or never answers", async () => {
  vi.useFakeTimers();
  const problems = saved(null), s = setup(undefined, problems);
  problems.record.mockRejectedValueOnce(Error("PRIVATE")).mockImplementationOnce(() => new Promise(() => {}));
  for (let i = 0; i < 2; i++) s.observer({ code: "scan.check_failed", attributes: {} });
  const work = Promise.all(s.tasks.map((task) => task()));
  await vi.advanceTimersByTimeAsync(PRODUCT_ALERT_TIMEOUT_MS); await work;
  expect(s.fetch.mock.calls.map(textOf)).toEqual(["⚠️ The automatic check on a parent’s photo failed. <https://unicalearning.com/admin/scans|Open marking>"]);
  expect(s.issue).toHaveBeenCalledWith("monitoring.record_failed", {});
  expect(JSON.stringify(s.issue.mock.calls)).not.toContain("PRIVATE");
});

it("asks the list to alert again when Slack refused the message", async () => {
  const problems = saved({ id: "p1", alert: true, held: 0 }), s = setup(undefined, problems);
  s.fetch.mockResolvedValueOnce(new Response("no", { status: 500 }));
  s.observer({ code: "scan.check_failed", attributes: {} }); await s.tasks[0]();
  expect(problems.unsent).toHaveBeenCalledExactlyOnceWith("p1");
});

it("lists a billing hold but always sends it with its own link, and never lists a contact message, an account deletion or anything outside the real site", async () => {
  const problems = saved({ id: "p1", alert: false, held: 2 }), s = setup(undefined, problems);
  s.observer({ code: "billing.lower_placement_hold", attributes: {} });
  s.observer({ code: "contact.received", attributes: {} });
  s.observer({ code: "family.deleted", attributes: {} });
  for (const task of s.tasks) await task();
  expect(problems.record).toHaveBeenCalledOnce(); expect(s.fetch).toHaveBeenCalledTimes(3);
  expect(textOf(s.fetch.mock.calls[0])).toMatch(/Open next steps>$/);
  const preview = setup({ VERCEL_ENV: "preview" }, problems);
  preview.observer({ code: "scan.check_failed", attributes: {} });
  expect(preview.tasks).toHaveLength(0);
});

it("lists a failure even when Slack is not connected", async () => {
  const problems = saved({ id: "p1", alert: true, held: 0 }), s = setup({ VERCEL_ENV: "production" }, problems);
  s.observer({ code: "scan.check_failed", attributes: {} }); await s.tasks[0]();
  expect(problems.record).toHaveBeenCalledOnce(); expect(s.fetch).not.toHaveBeenCalled(); expect(s.issue).toHaveBeenCalledExactlyOnceWith("scan.check_failed", {});
});
