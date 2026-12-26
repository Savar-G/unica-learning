import { expect, it, vi } from "vitest";
import { waitingItems } from "@/lib/admin-health";
import type { AdminSession } from "@/lib/admin-store";

vi.mock("server-only", () => ({}));
const { loadHealth } = await import("@/lib/admin-health-server");

it("lists only what waits on the team, in plain words, from the right window", () => {
  expect(waitingItems([
    { key: "maya_flagged", n7: 0, n30: 4 }, { key: "email_failed", n7: "2", n30: "9" }, { key: "gate_flags", n7: 40, n30: 40 },
    { key: "marking_waiting", n7: 1, n30: 6 }, { key: "feedback_new", n7: 0, n30: 1 },
  ])).toEqual([
    { key: "marking_waiting", text: "6 answers to mark", href: "/admin/scans" },
    { key: "feedback_new", text: "1 feedback message to read", href: "/admin/feedback" },
    { key: "email_failed", text: "2 bounced emails this week", href: "/admin/emails" },
  ]);
  expect(waitingItems([])).toEqual([]);
});

it("passes the test family switch on, and throws when the counts cannot be read", async () => {
  const rpc = vi.fn().mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce({ data: null, error: { message: "not_admin" } });
  const admin = { db: { rpc }, userId: "u", email: "a@example.com" } as unknown as AdminSession;
  expect(await loadHealth(admin, true)).toEqual([]);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("admin_health_v2", { p_with_tests: true });
  await expect(loadHealth(admin, false)).rejects.toThrow(/not_admin/);
});
