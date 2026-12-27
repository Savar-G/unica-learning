import { expect, it, vi } from "vitest";
import type { AdminSession } from "@/lib/admin-store";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: vi.fn() }));
const { loadProblems, reportProblem, updateProblem } = await import("@/lib/problems-server");
const { problemRecorder } = await import("@/lib/problem-record");

const ROW = { id: "p1", source: "app", area: "photos", title: "T", what: null, status: "fixing", owner_id: "me", owner_name: "Ana", reporter_name: null, seen: "12",
  first_seen_at: "a", last_seen_at: "b", fixed_at: null, reopened_at: "c", affects: null, cause: null, fix: null, fix_url: null };
const session = (answer: unknown) => {
  const rpc = vi.fn().mockResolvedValue(answer);
  return { rpc, admin: { db: { rpc }, userId: "me", email: "a@example.com" } as unknown as AdminSession };
};

it("reads the list and knows which problems are mine", async () => {
  const { admin } = session({ data: [ROW, { ...ROW, owner_id: null, owner_name: null, reopened_at: null, area: "unknown" }], error: null });
  expect(await loadProblems(admin)).toEqual([
    expect.objectContaining({ id: "p1", mine: true, owner: "Ana", seen: 12, cameBack: true, area: "photos" }),
    expect.objectContaining({ mine: false, owner: null, cameBack: false, area: "website" }),
  ]);
});

it("throws when the database refuses, instead of showing an empty list", async () => {
  const { admin } = session({ data: null, error: { message: "not_admin" } });
  await expect(loadProblems(admin)).rejects.toThrow(/not_admin/);
  await expect(updateProblem(admin, "p1", "take")).rejects.toThrow(/not_admin/);
  await expect(reportProblem(admin, { title: "x", what: null, area: "photos" })).rejects.toThrow(/not_admin/);
});

it("records one failure and answers whether to alert; an unusable database answers nothing", async () => {
  const found = { fingerprint: "scan.check_failed", source: "app" as const, area: "photos" as const, title: "T", what: "W", count: 2 };
  const rpc = vi.fn().mockResolvedValueOnce({ data: [{ problem_id: "p1", alert: true, was_held: 3 }], error: null }).mockResolvedValueOnce({ data: null, error: { message: "down" } });
  const recorder = problemRecorder(() => ({ rpc }) as never);
  expect(await recorder.record(found)).toEqual({ id: "p1", alert: true, held: 3 });
  expect(rpc).toHaveBeenCalledWith("record_problem", { p_fingerprint: "scan.check_failed", p_source: "app", p_area: "photos", p_title: "T", p_what: "W", p_count: 2 });
  expect(await recorder.record(found)).toBeNull();
  expect(await problemRecorder(() => null).record(found)).toBeNull();
});
