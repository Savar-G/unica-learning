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
