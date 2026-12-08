import { describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/lib/admin-store";

// Assessment > Overview on the server: one read of each admin-only function with the switch and the range start, paged,
// and a "not ready" answer (never a crash) while the migration that adds them is not applied.

vi.mock("server-only", () => ({}));
const { ASSESSMENT_PAGE, loadAssessment } = await import("@/lib/admin-assessment-server");

type Answer = { data: unknown[] | null; error: { code?: string; message: string } | null };

function session(answer: (name: string, from: number) => Answer) {
  const calls: { name: string; args: unknown; from: number; to: number }[] = [];
  const rpc = vi.fn((name: string, args: unknown) => ({
    range: async (from: number, to: number) => { calls.push({ name, args, from, to }); return answer(name, from); },
  }));
  return { a: { db: { rpc }, userId: "u", email: "admin@example.com" } as unknown as AdminSession, calls };
}

const ATTEMPT = { id: "a", grade: 4, status: "completed", started_at: "2026-12-07T10:00:00Z", completed_at: "2026-12-07T10:20:00Z", resume_until: "2026-12-14T10:00:00Z", active_ms: 1, wall_ms: 2 };
const JOIN = { id: "w", created_at: "2026-12-07T11:00:00Z", parent_id: "p", child_id: "c", attempt_id: "a", grade: 4 };

describe("loading the assessment overview", () => {
  it("asks both functions with the range start and the test family switch", async () => {
    const { a, calls } = session((name) => ({ data: name === "admin_assessment_v2_attempts" ? [ATTEMPT] : [JOIN], error: null }));
    const load = await loadAssessment(a, new Date("2026-12-01T18:00:00Z"), true);
    expect(load).toMatchObject({ ok: true, cut: false });
    if (!load.ok) throw new Error("expected rows");
    expect(load.attempts.map((r) => r.id)).toEqual(["a"]);
    expect(load.waitlist.map((r) => r.id)).toEqual(["w"]);
    expect(calls.map((c) => [c.name, c.args, c.from])).toEqual([
      ["admin_assessment_v2_attempts", { p_from: "2026-12-01T18:00:00.000Z", p_to: null, p_with_tests: true }, 0],
      ["admin_assessment_v2_waitlist", { p_from: "2026-12-01T18:00:00.000Z", p_to: null, p_with_tests: true }, 0],
    ]);
  });

  it("sends a null start for all time and reads every page", async () => {
    const full = Array.from({ length: ASSESSMENT_PAGE }, (_, i) => ({ ...ATTEMPT, id: `a${i}` }));
    const { a, calls } = session((name, from) => ({ data: name === "admin_assessment_v2_attempts" && from === 0 ? full : [], error: null }));
    const load = await loadAssessment(a, null, false);
    expect(load.ok && load.attempts.length).toBe(ASSESSMENT_PAGE);
    expect(calls.filter((c) => c.name === "admin_assessment_v2_attempts").map((c) => [c.from, c.to])).toEqual([[0, ASSESSMENT_PAGE - 1], [ASSESSMENT_PAGE, 2 * ASSESSMENT_PAGE - 1]]);
    expect(calls[0].args).toEqual({ p_from: null, p_to: null, p_with_tests: false });
  });

  it("says the numbers are not ready while the functions do not exist yet (PGRST202)", async () => {
    const { a } = session(() => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }));
    expect(await loadAssessment(a, null, false)).toEqual({ ok: false, reason: "not_ready" });
  });

  it("says the numbers cannot be read on any other failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { a } = session((name) => (name === "admin_assessment_v2_waitlist" ? { data: null, error: { code: "42501", message: "not_admin" } } : { data: [], error: null }));
    expect(await loadAssessment(a, null, false)).toEqual({ ok: false, reason: "unavailable" });
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/not_admin/));
    error.mockRestore();
  });
});
