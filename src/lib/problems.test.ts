import { describe, expect, it } from "vitest";
import { PRODUCT_EVENTS, productEvent, type ProductCode } from "@/lib/product-monitoring";
import { demoProblems } from "@/lib/problems-demo";
import { linearLink, morningText, openLine, problemFor, problemLine, type MorningProblem } from "@/lib/problems";

const now = new Date("2026-12-26T20:00:00Z");
const found = (code: ProductCode, input: Record<string, unknown> = {}) => problemFor(productEvent(code, input)!);

describe("what becomes a problem", () => {
  it("covers every alert except the ones that are not about something broken", () => {
    const alerts = (Object.keys(PRODUCT_EVENTS) as ProductCode[]).filter((c) => PRODUCT_EVENTS[c].alert);
    expect(alerts.filter((code) => !problemFor({ code, attributes: {} })).sort())
      .toEqual(["feedback.received", "maya.safety_flagged", "report_rushed_retake", "scan.marking_team_pending", "workbook.start_recovered"]);
  });

  it("groups one failure under one plain title, adds its count, and keeps no id", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(found("workbook.job_failed", { count: 3 })).toMatchObject({ fingerprint: "workbook.job_failed", source: "app", area: "workbooks", title: "Workbook jobs are failing", count: 3 });
    expect(JSON.stringify(found("scan.check_failed", { photoId: id }))).not.toContain(id);
    expect(JSON.stringify(found("billing.lower_placement_hold", { cardId: id }))).not.toContain(id);
  });

  it.each([
    ["/admin/health", "admin"], ["/api/admin/cards/[id]/start", "admin"], ["/api/stripe-webhook", "payments"], ["/api/desk/chat", "maya"],
    ["/account/scans/[id]", "photos"], ["/api/next-book-prepare", "workbooks"], ["/account/report/[id]", "tests"], ["/account/settings", "dashboard"], ["/pricing", "website"],
  ])("puts a crash on %s under %s, one problem for each page", (route, area) => {
    expect(found("app.crashed", { route })).toMatchObject({ fingerprint: `app.crashed ${route}`, source: "crash", area, title: `The site crashes on ${route}` });
  });

  it("still records a crash whose address is not safe to keep", () => {
    expect(found("app.crashed", { route: "/people/parent@example.test" })).toMatchObject({ fingerprint: "app.crashed", title: "The site is crashing", area: "website" });
  });
});

describe("the words on the page", () => {
  const [photos, , , print, saved] = demoProblems(now);

  it("says how often, when and who", () => {
    expect(problemLine(photos, now)).toMatch(/^14 times, last today at 1[12]:36 [AP]M$/);
    expect(problemLine({ ...photos, seen: 1, lastSeen: "2026-12-26T06:00:00Z" }, now)).toMatch(/^Once, yesterday at 1[01]:00 PM$/);
    expect(problemLine(print, now)).toMatch(/^Reported by Cedric yesterday at [67]:00 AM$/);
    expect(problemLine(saved, now)).toBe("Fixed Dec 22");
  });

  it("counts open and new problems", () => {
    expect(openLine(demoProblems(now))).toBe("4 open problems, 2 new");
    expect(openLine([{ status: "fixing" }])).toBe("1 open problem");
    expect(openLine([{ status: "fixed" }])).toBe("Nothing is broken right now.");
  });

  it("opens a filled-in Linear issue", () => {
    const url = new URL(linearLink(photos));
    expect(url.origin + url.pathname).toBe("https://linear.app/team/UNI/new");
    expect(url.searchParams.get("title")).toBe("Photo checks are failing");
    expect(url.searchParams.get("description")).toContain("Likely cause: The check runs out of time on large photos.");
  });
});

describe("the morning message", () => {
  const one: MorningProblem = { title: "Photo checks are failing", status: "new", seen: 1400, source: "app", owner: null, firstSeen: "2026-12-24T10:00:00Z" };

  it("says nothing when nothing is open", () => { expect(morningText([], now)).toBeNull(); });

  it("lists the open problems, and keeps typed words from becoming a link or a mention", () => {
    expect(morningText([one, { title: "Print <!channel>\n& more", status: "fixing", seen: 1, source: "team", owner: "Cedric", firstSeen: now.toISOString() }], now)).toBe([
      ":clipboard: 2 things to fix, 1 new. <https://unicalearning.com/admin/health|Open the list>",
      "• Photo checks are failing (nobody has taken it, 1,400 times, open 2 days)",
      "• Print &lt;!channel&gt; &amp; more (Cedric is on it)",
    ].join("\n"));
  });

  it("says when a fix is waiting for approval", () => {
    expect(morningText([{ ...one, fixReady: true }], now)).toContain("(a fix is ready for you to review, 1,400 times");
  });

  it("stays short", () => {
    const text = morningText(Array.from({ length: 9 }, () => one), now)!;
    expect(text.split("\n")).toHaveLength(8);
    expect(text).toMatch(/• and 3 more$/);
  });
});
