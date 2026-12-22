// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { setConsent } from "./consent";
import { captureAssessmentSource, assessmentSourceHeader, readAssessmentSource } from "./assessment-acquisition";
import { startAttempt, submitAnswer } from "./assessment-v2-attempt/test-client";
import { isAdVisit } from "./visit-source";

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

it("keeps the first consented landing through redirects, with no raw URL or personal fields", () => {
  history.replaceState({}, "", "/math-assessment?utm_source=chatgpt.com&email=private&answer=14");
  const stop = captureAssessmentSource("/math-assessment");
  expect(assessmentSourceHeader()).toEqual({});
  setConsent("granted");
  stop();
  history.replaceState({}, "", "/start/test?utm_source=google");
  const off = captureAssessmentSource("/start/test");
  expect(assessmentSourceHeader()).toEqual({ "x-assessment-source": "chatgpt:tag:assessment" });
  expect(readAssessmentSource(new Headers({cookie: document.cookie, ...assessmentSourceHeader()}))).toEqual({
    channel: "chatgpt", evidence: "tag", landing: "assessment",
  });
  setConsent("denied");
  expect(assessmentSourceHeader()).toEqual({});
  expect(sessionStorage.length).toBe(0);
  off();
});

it.each([
  ["https://chatgpt.com/c/private", "chatgpt:referrer:sample"],
  ["https://www.perplexity.ai/search/hidden", "perplexity:referrer:sample"],
  ["https://chatgpt.com.example.invalid/c", "other:referrer:sample"],
  ["", "unknown:none:sample"],
])("only classifies exact external hosts from %s", (referrer, expected) => {
  history.replaceState({}, "", "/sample-report");
  vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);
  setConsent("granted");
  captureAssessmentSource("/sample-report")();
  expect(assessmentSourceHeader()).toEqual({ "x-assessment-source": expected });
});

it("drops untrusted fields, missing consent and blocked storage", () => {
  for (const [cookie, value] of [["", "chatgpt:tag:home"], ["denied", "chatgpt:tag:home"], ["granted", "other:tag:home:name"], ["granted", "chatgpt:tag:private"]]) {
    expect(readAssessmentSource(new Headers({cookie: "unica_activity_consent=" + cookie, "x-assessment-source": value}))).toBeNull();
  }
  setConsent("granted");
  vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => { throw Error(); });
  captureAssessmentSource("/")();
  expect(assessmentSourceHeader()).toEqual({});
});

it("keeps assistant tags out of the ad funnel unless the visit also carries paid evidence", () => {
  expect(isAdVisit({ utm_source: "chatgpt.com" })).toBe(false);
  expect(isAdVisit({ utm_source: "chatgpt.com", gclid: "click" })).toBe(true);
});

it("sends a consented source on the start request and keeps the body grade-only", async () => {
  history.replaceState({}, "", "/math-assessment?utm_source=chatgpt.com&name=private");
  const send = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}, { status: 400 }));
  setConsent("granted");
  const stop = captureAssessmentSource("/math-assessment");
  await startAttempt(4);
  setConsent("denied");
  await startAttempt(4);
  stop();
  expect(send).toHaveBeenCalledTimes(2);
  for (const [url, init] of send.mock.calls) {
    expect(url).toBe("/api/assessment-v2/attempts");
    expect(init?.body).toBe(JSON.stringify({ grade: 4 }));
  }
  expect(new Headers(send.mock.calls[0][1]?.headers).get("x-assessment-source")).toBe("chatgpt:tag:assessment");
  expect(new Headers(send.mock.calls[1][1]?.headers).has("x-assessment-source")).toBe(false);
});

it("withholds consent on later answers when a stale cookie survives rejection", async () => {
  const send = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}, { status: 400 }));
  const answer = () => submitAnswer({ attemptId: "a", token: "t" }, {
    questionId: "q1", boxes: ["1"], timeMs: 300, awayCount: 0, awayMs: 0,
  });
  setConsent("granted");
  await answer();
  setConsent("denied");
  document.cookie = "unica_activity_consent=granted; Path=/";
  await answer();
  expect(new Headers(send.mock.calls[0][1]?.headers).get("x-assessment-consent")).toBe("granted");
  expect(new Headers(send.mock.calls[1][1]?.headers).has("x-assessment-consent")).toBe(false);
});

it.each([
  ["/math-assessment/us", "/math-assessment/us"],
  ["/math-assessment/ontario-grade-5", "/math-assessment/ontario-grade-5"],
  ["/resources/math-workbook-placement", "/resources/math-workbook-placement"],
  ["/math-gap-checker", "/math-gap-checker"],
  ["/resources/high-school-math-assessment", "/resources/high-school-math-assessment"],
  ["/resources/kumon-alternatives", "/resources/kumon-alternatives"],
  ["/resources/kumon-cost-bc", "/resources/kumon-cost-bc"],
  ["/blog/does-my-child-need-a-tutor", "/blog/does-my-child-need-a-tutor"],
  ["/resources/private-family-slug", "guide"],
  ["/compare", "/compare"],
])("retains only approved public landing paths from %s", (path, expected) => {
  history.replaceState({}, "", path + "?utm_source=chatgpt.com&email=private");
  setConsent("granted");
  captureAssessmentSource(path)();
  const legacy = "chatgpt:tag:" + (path.startsWith("/resources/") || path.startsWith("/blog/") ? "guide" : "other");
  expect(assessmentSourceHeader()["x-assessment-source"]).toBe(legacy);
  expect(sessionStorage.getItem("unica:assessment-source")).toBe(legacy);
  expect(readAssessmentSource(new Headers({cookie: document.cookie, ...assessmentSourceHeader()}))?.landing).toBe(expected);
});

it("preserves the original page across navigation and discards detail on consent withdrawal", () => {
  history.replaceState({}, "", "/resources/kumon-alternatives?utm_source=chatgpt.com");
  setConsent("granted");
  captureAssessmentSource("/resources/kumon-alternatives")();
  const stop = captureAssessmentSource("/pricing");
  const headers = new Headers({ cookie: document.cookie, ...assessmentSourceHeader() });
  expect(readAssessmentSource(headers)?.landing).toBe("/resources/kumon-alternatives");
  headers.set("x-assessment-page", "/private/secret");
  expect(readAssessmentSource(headers)?.landing).toBe("guide");
  setConsent("denied");
  expect(sessionStorage.length).toBe(0);
  stop();
});

it("counts every public page in the sitemap by name, in the browser and in the database", async () => {
  vi.stubEnv("NEXT_PUBLIC_ALLOW_INDEX", "true");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.resetModules();
  const { default: sitemap } = await import("@/app/sitemap");
  const pages = sitemap().map(({ url }) => new URL(url).pathname).filter((path) => !/^\/(?:blog|resources)\//.test(path));
  vi.unstubAllEnvs();
  expect(pages.length).toBeGreaterThan(10);
  const migrations = join(process.cwd(), "supabase/migrations");
  const latest = readdirSync(migrations).sort()
    .flatMap((file) => [...readFileSync(join(migrations, file), "utf8").matchAll(/add constraint sources_landing_check\b[^;]*?\)\s*\)/gi)]).at(-1)?.[0];
  for (const path of pages) {
    sessionStorage.clear();
    history.replaceState({}, "", path + "?utm_source=google");
    setConsent("granted");
    captureAssessmentSource(path)();
    const landing = readAssessmentSource(new Headers({ cookie: document.cookie, ...assessmentSourceHeader() }))?.landing;
    expect(landing, path + " is counted as other. Add it to publicPages and the landing constraint.").not.toBe("other");
    expect(latest, path + " is missing from the database constraint").toContain(`'${landing}'`);
  }
});
