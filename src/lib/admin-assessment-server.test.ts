import { describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/lib/admin-store";

// Assessment > Overview on the server: one read of each admin-only function per page load, with the switch, the range
// start and a hard row cap (newest first, in SQL), and a "not ready" answer (never a crash) while the migration that
// adds them is not applied. The lists page in memory from these rows, so there is no offset paging to drift.

vi.mock("server-only", () => ({}));
const { ASSESSMENT_CAP, loadAssessment } = await import("@/lib/admin-assessment-server");

type Answer = { data: unknown[] | null; error: { code?: string; message: string } | null };

function session(answer: (name: string) => Answer) {
  const calls: { name: string; args: unknown }[] = [];
  const rpc = vi.fn(async (name: string, args: unknown) => { calls.push({ name, args }); return answer(name); });
  return { a: { db: { rpc }, userId: "u", email: "admin@example.com" } as unknown as AdminSession, calls };
}

const ATTEMPT = { id: "a", grade: 4, status: "completed", started_at: "2026-12-07T10:00:00Z", completed_at: "2026-12-07T10:20:00Z", resume_until: "2026-12-14T10:00:00Z", active_ms: 1, wall_ms: 2 };
const JOIN = { id: "w", created_at: "2026-12-07T11:00:00Z", parent_id: "p", child_id: "c", attempt_id: "a", grade: 4 };

describe("loading the assessment overview", () => {
  it("asks each function once, with the range start, the test family switch and the cap plus one", async () => {
    const { a, calls } = session((name) => ({ data: name === "admin_assessment_v2_attempts" ? [ATTEMPT] : [JOIN], error: null }));
    const load = await loadAssessment(a, new Date("2026-12-01T18:00:00Z"), true);
    expect(load).toMatchObject({ ok: true, cut: false });
    if (!load.ok) throw new Error("expected rows");
    expect(load.attempts.map((r) => r.id)).toEqual(["a"]);
    expect(load.waitlist.map((r) => r.id)).toEqual(["w"]);
    const args = { p_from: "2026-12-01T18:00:00.000Z", p_to: null, p_with_tests: true, p_limit: ASSESSMENT_CAP + 1 };
    expect(calls).toEqual([{ name: "admin_assessment_v2_attempts", args }, { name: "admin_assessment_v2_waitlist", args }]);
  });

  it("sends a null start for all time, keeps the newest rows up to the cap and says when the range had more", async () => {
    const many = Array.from({ length: ASSESSMENT_CAP + 1 }, (_, i) => ({ ...ATTEMPT, id: `a${i}` }));
    const { a, calls } = session((name) => ({ data: name === "admin_assessment_v2_attempts" ? many : [], error: null }));
    const load = await loadAssessment(a, null, false);
    expect(load.ok && load.attempts.length).toBe(ASSESSMENT_CAP);
    expect(load.ok && load.attempts.at(-1)?.id).toBe(`a${ASSESSMENT_CAP - 1}`);
    expect(load).toMatchObject({ cut: true });
    expect(calls).toHaveLength(2);
    expect(calls[0].args).toEqual({ p_from: null, p_to: null, p_with_tests: false, p_limit: ASSESSMENT_CAP + 1 });
  });

  it("is not cut at exactly the cap", async () => {
    const full = Array.from({ length: ASSESSMENT_CAP }, (_, i) => ({ ...ATTEMPT, id: `a${i}` }));
    const { a } = session((name) => ({ data: name === "admin_assessment_v2_attempts" ? full : [], error: null }));
    expect(await loadAssessment(a, null, false)).toMatchObject({ ok: true, cut: false });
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
