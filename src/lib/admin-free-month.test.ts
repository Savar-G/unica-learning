import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
vi.mock("server-only", () => ({}));
import { freeMonthState, setFreeMonth } from "@/lib/admin-free-month";

const PARENT = "00000000-0000-4000-8000-0000000000f1";
const calls: { path: string; body: unknown }[] = [];
const session = (answer: unknown, status = 200) => ({ userId: "admin", email: "admin@example.invalid", db: createClient<Database>("https://fixture.invalid", "synthetic", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: async (input, init) => { calls.push({ path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)) }); return Response.json(answer, { status }); } },
}) });

it("reads who gave the free month and when", async () => {
  expect(await freeMonthState(session({ given: true, source: "founder", given_at: "2026-12-22T18:00:00Z", given_by: "admin@example.invalid", promised: false, taken_back_at: null, taken_back_by: null, plan_started: false }), PARENT))
    .toEqual({ given: true, source: "founder", givenAt: "2026-12-22T18:00:00Z", givenBy: "admin@example.invalid", promised: false, takenBackAt: null, takenBackBy: null, planStarted: false });
});

it.each([[null, 200], [{}, 200], [{ message: "Synthetic failure" }, 500]])("shows no state when it cannot be read: %j", async (answer, status) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await freeMonthState(session(answer, status), PARENT)).toBeNull();
});

it("sends one family and one choice, and passes the answer on", async () => {
  calls.length = 0;
  expect(await setFreeMonth(session("promised"), PARENT, false)).toBe("promised");
  expect(calls).toEqual([{ path: "/rest/v1/rpc/admin_set_family_free_month", body: { p_parent: PARENT, p_on: false } }]);
});

it.each([["other", 200], [null, 200], [{ message: "admin_required", code: "42501" }, 403]])("never reports a change the database did not confirm: %j", async (answer, status) => {
  await expect(setFreeMonth(session(answer, status), PARENT, true)).rejects.toThrow("Free month");
});
