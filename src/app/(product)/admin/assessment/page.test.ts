import { beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Assessment > Overview: admins only, the range from the address, and a short note (never a crash) while the database
// functions are missing or unreadable.
const state = vi.hoisted(() => ({ allowed: true, withTests: false, load: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin-store", () => ({ requireAdmin: async () => { if (!state.allowed) throw Error("notFound"); return { db: {}, email: "admin@example.invalid" }; } }));
vi.mock("@/lib/admin-test-families-server", () => ({ showTestFamilies: async () => state.withTests }));
vi.mock("@/lib/admin-assessment-server", () => ({ loadAssessment: state.load }));
vi.mock("@/components/admin-frame", () => ({ AdminFrame: ({ children }: { children: ReactNode }) => children }));
import AssessmentPage from "./page";

const render = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup(await AssessmentPage({ searchParams: Promise.resolve(query) } as Parameters<typeof AssessmentPage>[0]));

beforeEach(() => { state.allowed = true; state.withTests = false; state.load.mockReset(); });

it("runs requireAdmin before any read", async () => {
  state.allowed = false;
  await expect(render()).rejects.toThrow("notFound");
  expect(state.load).not.toHaveBeenCalled();
});

it("says the numbers are not ready while the migration is not applied", async () => {
  state.load.mockResolvedValue({ ok: false, reason: "not_ready" });
  const html = await render({ range: "7d" });
  expect(html).toContain("not ready yet");
  const [, from, withTests] = state.load.mock.calls[0];
  expect(from).toBeInstanceOf(Date);
  expect(Date.now() - (from as Date).getTime()).toBeGreaterThan(6.9 * 86_400_000);
  expect(withTests).toBe(false);
});

it("says the numbers cannot be read on another failure", async () => {
  state.load.mockResolvedValue({ ok: false, reason: "unavailable" });
  expect(await render()).toContain("cannot be read right now");
});

it("reads all time with the switch on, and says so truthfully when nothing is there", async () => {
  state.withTests = true;
  state.load.mockResolvedValue({ ok: true, attempts: [], waitlist: [], cut: false });
  expect(await render({ range: "all" })).toContain("No tests in this range.");
  expect(state.load.mock.calls[0].slice(1)).toEqual([null, true]);
});

const MIN = 60_000;
const row = (over: Record<string, unknown>) => ({
  id: "a", grade: 4, status: "completed", startedAt: "2026-12-07T10:00:00Z", completedAt: "2026-12-07T10:20:00Z", resumeUntil: "2099-01-01T00:00:00Z",
  parentId: "p1", childId: "c1", parentName: "R. Singh", childName: "Leah", isTest: false, reportOnly: false, resultStatus: "placed",
  startLevelId: "level-4", startTopicId: "4-3", liveLower: 3, questionCount: 24, activeMs: 18 * MIN, wallMs: 20 * MIN, rushed: false, waitlistAt: null, ...over,
});

it("draws the funnel, a card per grade (one with no finished test) and both lists", async () => {
  state.load.mockResolvedValue({
    ok: true, cut: false,
    attempts: [row({ id: "a1", waitlistAt: "2026-12-07T11:00:00Z" }), row({ id: "a2", grade: 5, status: "in_progress", completedAt: null, activeMs: null, wallMs: null })],
    waitlist: [{ id: "w1", createdAt: "2026-12-07T11:00:00Z", parentId: "p1", childId: "c1", parentName: "R. Singh", childName: "Leah", province: "ON", isTest: false, attemptId: "a1", grade: 4, resultStatus: "placed", startLevelId: "level-4", startTopicId: "4-3", liveLower: 3 }],
  });
  const html = await render({ range: "7d" });
  expect(html).toContain("Joined the waitlist");
  expect(html).toContain("50% of started");
  expect(html).toContain("100% of completed");
  expect(html).toContain("1 of 1 finished");
  expect(html).toContain("0 of 1 finished");
  expect(html).toContain("No finished tests yet.");
  expect(html).toContain("Recent completed tests");
  expect(html).toContain("Waitlist sign-ups");
  expect(html).toContain('href="/admin/parents/p1"');
  expect(html).toContain("Leah, Grade 4 · Ontario");
});

it("pages each list on its own and keeps the range in the links", async () => {
  const many = Array.from({ length: 12 }, (_, i) => row({ id: `a${String(i).padStart(2, "0")}`, completedAt: `2026-12-07T10:${String(10 + i)}:00Z` }));
  state.load.mockResolvedValue({ ok: true, cut: false, attempts: many, waitlist: [] });
  const first = await render({ range: "30d" });
  expect(first).toContain("1 to 10 of 12.");
  expect(first).toContain('href="/admin/assessment?range=30d&amp;recent=2"');
  expect(first).toContain("No waitlist sign-ups from new test reports in this range.");
  const second = await render({ range: "30d", recent: "2" });
  expect(second).toContain("11 to 12 of 12.");
  expect(second).toContain('href="/admin/assessment?range=30d"');
});

it("says when the read stopped before the end of the range", async () => {
  state.load.mockResolvedValue({ ok: true, cut: true, attempts: [row({})], waitlist: [] });
  expect(await render({ range: "all" })).toContain("count only its newest tests");
});

it("marks an inferred credit in both lists and says the sign-ups are by join date", async () => {
  state.load.mockResolvedValue({
    ok: true, cut: false,
    attempts: [row({ id: "a1", waitlistAt: "2026-12-07T11:00:00Z", waitlistInferred: true })],
    waitlist: [{ id: "w1", createdAt: "2026-12-07T11:00:00Z", parentId: "p1", childId: "c1", parentName: "R. Singh", childName: "Leah", province: "ON", isTest: false, attemptId: "a1", inferred: true, grade: 4, resultStatus: "placed", startLevelId: "level-4", startTopicId: "4-3", liveLower: 3 }],
  });
  const html = await render();
  expect(html.match(/>inferred</g)).toHaveLength(2);
  expect(html).toContain("By the date they joined");
});
