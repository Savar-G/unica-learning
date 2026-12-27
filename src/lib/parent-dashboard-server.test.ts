import { beforeEach, expect, it, vi } from "vitest";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { listChildren } from "@/lib/parent-view";
import { childStage } from "@/lib/child-stage";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ parent: "p1" as string | null, open: true, fail: false, zone: "America/Vancouver" as string | null, cookie: "c2" as string | undefined, fenced: null as string | null, queued: false, attempts: null as { id: string; childId: string }[] | null }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (state.cookie ? { value: state.cookie } : undefined) }) }));
vi.mock("@/lib/parent-dashboard-access", () => ({ parentDashboardAccess: async () => state.open }));
vi.mock("@/lib/assessment-v2-attempt/account-state-server", () => ({ prefetchV2ChildAttempts: async () => state.attempts }));
vi.mock("@/lib/parent-pin-server", () => ({ pinIsSet: async () => true }));
vi.mock("@/lib/parent-view-server", () => ({ parentViewReader: () => ({}) }));
vi.mock("@/lib/parent-view", () => ({ listChildren: vi.fn(async () => { if (state.fail) throw new Error("read failed"); return [{ id: "c1" }]; }) }));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.queued ? { reason: "request" } : null, error: null }) }) }) }) }) }),
  parentId: async () => state.parent,
  sessionClient: async () => ({ from: () => ({ select: () => ({ maybeSingle: async () => ({ data: { name: "Ana Lopez", email: "ana@example.com", time_zone: state.zone, deletion_requested_at: state.fenced }, error: null }) }) }) }),
}));

beforeEach(() => { state.parent = "p1"; state.open = true; state.fail = false; state.zone = "America/Vancouver"; state.cookie = "c2"; state.fenced = null; state.queued = false; state.attempts = null; vi.spyOn(console, "error").mockImplementation(() => {}); });

it("gives a family the switch opens to its children, the remembered id, the time zone fact and the parent's name and email", async () => {
  expect(await parentDashboard()).toEqual({ children: [{ id: "c1" }], remembered: "c2", pinSet: true, timeZoneSaved: true, deletionRequested: false, parent: { name: "Ana Lopez", email: "ana@example.com" } });
  state.zone = null;
  state.cookie = undefined;
  expect(await parentDashboard()).toMatchObject({ remembered: null, timeZoneSaved: false });
});

it("gives each child only their own new-style reports, so a report address names the right child", async () => {
  state.attempts = [{ id: "a1", childId: "c1" }, { id: "a2", childId: "c2" }];
  expect((await parentDashboard())!.children).toEqual([{ id: "c1", attemptIds: ["a1"] }]);
});

it("marks a family whose deletion request is queued, and not a family only frozen by the retention check", async () => {
  state.fenced = "2026-11-05T00:00:00Z";
  state.queued = true;
  expect(await parentDashboard()).toMatchObject({ deletionRequested: true });
  state.queued = false;
  expect(await parentDashboard()).toMatchObject({ deletionRequested: false });
});

it("gives today's Parent home to a family the switch does not open to, to no one signed in, and on a failed read", async () => {
  state.open = false;
  expect(await parentDashboard()).toBeNull();
  state.open = true;
  state.parent = null;
  expect(await parentDashboard()).toBeNull();
  state.parent = "p1";
  state.fail = true;
  expect(await parentDashboard()).toBeNull();
});

it("has no Schedule tab, with or without a printed book: it moved into Workbooks (#1031), and shipment and stage stay unchanged", async () => {
  const child = { id: "c1", firstName: "Leah", schoolGrade: 3 as const, currentWorkbook: null, reportIds: [], finishedTests: [],
    ...childStage({ test: { state: "none" }, cardSaved: true, delivered: false, plan: "not_started" }, { progress: false, maya: false, scanPages: false }) };
  vi.mocked(listChildren).mockResolvedValueOnce([child]);
  const shown = (await parentDashboard())!.children[0];
  expect(shown.tabs).toEqual(["overview", "workbooks", "assessment", "account"]);
  expect(shown.stage).toBe("first_book_coming"); expect(shown.currentWorkbook).toBeNull();
});
