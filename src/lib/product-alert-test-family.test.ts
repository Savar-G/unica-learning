import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rows: {} as Record<string, Record<string, unknown> | null>, reads: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-admin", () => ({
  adminClient: () => ({ from: (table: string) => ({ select: () => ({ eq: (_: string, id: string) => ({ maybeSingle: async () => {
    h.reads.push(`${table}:${id}`);
    return { data: h.rows[`${table}:${id}`] ?? null, error: null };
  } }) }) }) }),
}));
import { isTestEvent } from "./product-alert-test-family";

const id = "11111111-1111-4111-8111-111111111111";
beforeEach(() => { h.rows = {}; h.reads = []; });

it("finds a test family from a photo, a Maya session or a saved card", async () => {
  h.rows = { [`scan_photos:${id}`]: { parent_id: "p1" }, [`maya_calls:${id}`]: { parent_id: "p2" }, [`card_setups:${id}`]: { parent_id: "p1" }, "test_accounts:p1": { parent_id: "p1" }, "admin_users:p2": { user_id: "p2" } };
  expect(await isTestEvent({ code: "scan.upload_failed", attributes: { photoId: id } })).toBe(true);
  expect(await isTestEvent({ code: "maya.failed", attributes: { callId: id } })).toBe(true);
  expect(await isTestEvent({ code: "billing.lower_placement_hold", attributes: { cardId: id, reason: "retry" } })).toBe(true);
});

it("treats a real family, an unknown photo and an event without an id as real", async () => {
  h.rows = { [`scan_photos:${id}`]: { parent_id: "p3" } };
  expect(await isTestEvent({ code: "scan.upload_failed", attributes: { photoId: id } })).toBe(false);
  expect(await isTestEvent({ code: "maya.failed", attributes: { callId: id } })).toBe(false);
  h.reads = [];
  expect(await isTestEvent({ code: "feedback.failed", attributes: {} })).toBe(false);
  expect(h.reads).toEqual([]);
});

it("trusts an event already marked as a test", async () => {
  expect(await isTestEvent({ code: "family.deleted", attributes: { kind: "admin_test" } })).toBe(true);
  expect(h.reads).toEqual([]);
});
