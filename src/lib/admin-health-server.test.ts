import { describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/lib/admin-store";

// What to fix on the server (UNI-360): one call to admin_health_v2 with the "Show test families" switch, and the old
// function while the new one is not applied yet. Test families are left out inside the database unless the switch is on.

vi.mock("server-only", () => ({}));
const { loadHealth } = await import("@/lib/admin-health-server");

const ROWS = [
  { key: "feedback_new", n7: 1, d7: 1, n30: 1, d30: 1, at: "2026-12-06T10:00:00Z" },
  { key: "card_refused", n7: "2", d7: "2", n30: "2", d30: "3", at: "2026-12-06T09:00:00Z" },
];

function session(answers: Record<string, { data: unknown; error: { code: string; message: string } | null }>) {
  const rpc = vi.fn(async (name: string, args: unknown) => { void args; return answers[name] ?? { data: null, error: { code: "PGRST202", message: "missing" } }; });
  return { a: { db: { rpc }, userId: "u", email: "admin@example.com" } as unknown as AdminSession, rpc };
}

describe("loading What to fix", () => {
  it("asks admin_health_v2 once, passing the test family switch, and reads the card alerts measure", async () => {
    const { a, rpc } = session({ admin_health_v2: { data: ROWS, error: null } });
    const rows = await loadHealth(a, false);
    expect(rpc.mock.calls).toEqual([["admin_health_v2", { p_with_tests: false }]]);
    expect(rows.find((r) => r.key === "card_refused")).toEqual({ key: "card_refused", n7: 2, d7: 2, n30: 2, d30: 3, at: "2026-12-06T09:00:00Z" });
    await loadHealth(a, true);
    expect(rpc.mock.calls[1]).toEqual(["admin_health_v2", { p_with_tests: true }]);
  });

  it("falls back to admin_health_v1 only while admin_health_v2 does not exist yet", async () => {
    const { a, rpc } = session({ admin_health_v1: { data: ROWS.slice(0, 1), error: null } });
    expect((await loadHealth(a, true)).map((r) => r.key)).toEqual(["feedback_new"]);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["admin_health_v2", "admin_health_v1"]);
    expect(rpc.mock.calls[1][1]).toEqual({ p_with_tests: true });
  });

  it("throws on any other failure, so the page does not show a partial list", async () => {
    const { a } = session({ admin_health_v2: { data: null, error: { code: "42501", message: "not_admin" } } });
    await expect(loadHealth(a, false)).rejects.toThrow(/not_admin/);
  });
});
