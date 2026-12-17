// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
import { PlansView } from "@/components/admin-plans";
import { PlacedLowerFollowUp } from "@/components/admin-placed-lower-follow-up";
import { PlacedLowerList } from "@/components/admin-placed-lower-list";
import type { PlacedLowerLoad, PlacedLowerRow } from "@/lib/admin-placed-lower";

// Made-up families only.
const RESULT = "00000000-0000-4000-8000-000000000101";
const DONE = "00000000-0000-4000-8000-000000000201";
const row = (over: Partial<PlacedLowerRow> = {}): PlacedLowerRow => ({ resultId: RESULT, childId: "leah", parentId: "fam", child: "Leah", parent: { name: "Pat", email: "pat@example.invalid", phone: "555-0100" },
  completedAt: "2026-12-10T20:00:00Z", placed: { level: "Level 2", topic: "2-7" }, has: ["Ended plan", "Saved card"], waitlist: { kind: "not-joined" }, followUp: null, reopened: null, otherContact: null, ...over });
const done = row({ resultId: "00000000-0000-4000-8000-000000000102", childId: "sam", child: "Sam", followUp: { id: DONE, at: "2026-12-11T20:00:00Z", by: "Staff", text: "Called Pat." } });
const list = (load: PlacedLowerLoad) => renderToStaticMarkup(createElement(PlacedLowerList, { load, isTest: (id) => id === "test" })).replaceAll("<!-- -->", "");
const page = (load: PlacedLowerLoad) => renderToStaticMarkup(createElement(PlansView, { cards: [], waitlist: [], holds: { rows: [], unavailable: false, more: false },
  baselines: { rows: [], unavailable: false, more: false }, placedLower: load, show: true, isTest: (id) => id === "test", now: new Date("2026-12-18T20:00:00Z"), cardsMore: false, waitMore: false }));

beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); router.refresh.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

it("shows the child, the parent's contact, the result and its date, what they have, and whether staff followed up", () => {
  const html = list({ rows: [row(), done], unavailable: false });
  for (const text of ["/admin/children/leah", "/admin/parents/fam", "mailto:pat@example.invalid", "tel:555-0100", "Level 2 result, starts at 2-7", "2026-12-10", "Has: Ended plan, Saved card",
    "Not followed up", "Save follow-up", "Followed up (1)", "by Staff: Called Pat."]) expect(html).toContain(text);
  // A family already followed up is not asked about again: its one form only undoes a mistake.
  expect(html.split("Save follow-up").length - 1).toBe(1);
  expect(html.split("Saved by mistake?").length - 1).toBe(1);
  expect(html.indexOf("Saved by mistake?")).toBeGreaterThan(html.indexOf("Followed up (1)"));
  // Both folds keep the browser's arrow, and the box inside has the same style as the other note box.
  expect(html.match(/<details class="adm-pl-emails adm-pl-fold"><summary>/g)).toHaveLength(2);
  expect(html).toMatch(/Saved by mistake\?<\/summary><div class="adm-pl-act"><form/);
});

it("shows joined, confirmed absent, and unread waitlist status distinctly", () => {
  const one = (waitlist: PlacedLowerRow["waitlist"]) => list({ rows: [row({ waitlist })], unavailable: false });
  const joined = one({ kind: "joined", at: "2026-12-11T20:00:00Z" });
  expect(joined).toContain("Joined the waitlist: 2026-12-11");
  expect(joined).not.toContain("Not joined");
  expect(one({ kind: "not-joined" })).toContain("Waitlist: Not joined");
  const unread = one({ kind: "unread" });
  expect(unread).toContain("The waitlist status could not be checked.");
  expect(unread).not.toContain("Not joined");
});

it("warns about another contact and about notes that could not be read", () => {
  expect(list({ rows: [row({ otherContact: { at: "2026-12-11T20:00:00Z", by: null } })], unavailable: false })).toContain("/admin/customer-activity?family=fam&amp;type=note&amp;from=2026-12-11&amp;to=2026-12-12");
  const unread = list({ rows: [row({ followUp: "unread", placed: null })], unavailable: false });
  expect(unread).toContain("Reload before you contact this family");
  expect(unread).toContain("The newest result could not be read");
  expect(unread).not.toContain("<form");
});

it("bounds contact notes by UTC dates even across a year boundary", () => {
  const html = list({ rows: [row({ otherContact: { at: "2026-12-30T17:30:00-08:00", by: null } })], unavailable: false });
  expect(html).toContain("from=2026-12-31&amp;to=2027-01-01");
});

it("shows why a row was reopened, and asks for the follow-up again", () => {
  const html = list({ rows: [row({ reopened: { id: DONE, at: "2026-12-12T20:00:00Z", by: "Staff", text: "Meant Sam." } })], unavailable: false });
  expect(html).toContain("by Staff: Meant Sam.");
  expect(html).toContain("Save follow-up");
  expect(html).not.toContain("Saved by mistake?");
});

it("counts only real families still waiting, and is never calm when the list could not be read", () => {
  expect(page({ rows: [row(), done, row({ resultId: "00000000-0000-4000-8000-000000000103", childId: "t", parentId: "test" })], unavailable: false })).toMatch(/id="pl-you">Needs you<\/h2><span class="adm-pl-count">1</);
  expect(page({ rows: [], unavailable: false })).toContain("Nothing waits for us.");
  expect(page({ rows: [done], unavailable: false })).toContain("Nothing waits for us.");
  const down = page({ rows: [], unavailable: true });
  expect(down).toContain("could not be read. Reload to try again.");
  expect(down).not.toContain("Nothing waits for us.");
});

it("shows a real zero but omits the Needs you count when the placement list could not be read", () => {
  const count = /id="pl-you">Needs you<\/h2><span class="adm-pl-count">0</;
  expect(page({ rows: [], unavailable: false })).toMatch(count);
  const unavailable = page({ rows: [], unavailable: true });
  expect(unavailable).toContain('id="pl-you">Needs you</h2>');
  expect(unavailable).not.toMatch(/id="pl-you">Needs you<\/h2><span class="adm-pl-count">/);
});

it("saves the follow-up as a private contact note, once, and keeps the text when a save is not confirmed", async () => {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  let status = 503;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return Response.json({ ok: status === 200 }, { status });
  });
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  await act(async () => root.render(createElement(PlacedLowerFollowUp, { parentId: "fam", childId: "leah", child: "Leah", resultId: RESULT })));
  const box = host.querySelector("textarea")!, button = host.querySelector("button")!;
  expect(button.disabled).toBe(true);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Called Pat.");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const save = () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await save();
  expect(host.textContent).toContain("The save was not confirmed.");
  expect(box.value).toBe("Called Pat.");
  expect(router.refresh).not.toHaveBeenCalled();
  status = 200;
  await save();
  expect(router.refresh).toHaveBeenCalledOnce();
  expect(sent.map(({ url }) => url)).toEqual(["/api/admin/customer-activity", "/api/admin/customer-activity"]);
  expect(sent[1].body).toEqual({ parent: "fam", child: "leah", note: "Called Pat.", request: sent[0].body.request, followUp: { resultId: RESULT } });
  // The same form, as "Saved by mistake?", saves the note that puts the row back.
  await act(async () => root.render(createElement(PlacedLowerFollowUp, { key: "back", parentId: "fam", childId: "leah", child: "Leah", resultId: RESULT, reopenId: DONE })));
  const reason = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(reason, "Meant Sam.");
    reason.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await save();
  expect(sent[2].body).toMatchObject({ parent: "fam", child: "leah", note: "Meant Sam.", followUp: { resultId: RESULT, reopenId: DONE } });
  router.refresh.mockClear();
  status = 409;
  await save();
  expect(router.refresh).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("This follow-up changed.");
  expect(reason.value).toBe("Meant Sam.");
  await act(async () => root.unmount());
});
