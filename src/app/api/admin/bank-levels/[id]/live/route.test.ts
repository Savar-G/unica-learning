import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// UNI-407: "Make this level live", through the real control module and its Supabase store, over a stand-in for the one
// database function it calls (admin_make_bank_level_live). Admins only (404), the site's own origin (403), the time the
// page read the level (400), refusals as 409, a broken database as 503. Every id is invented.
const h = vi.hoisted(() => ({
  admin: true as boolean,
  answer: { data: null, error: null } as { data: unknown; error: { message: string } | null },
  calls: [] as { name: string; args: Record<string, unknown> }[],
}));
vi.mock("@/lib/admin-store", () => ({
  adminSession: async () => (h.admin ? { userId: "00000000-0000-4000-8000-0000000000ad", email: "admin@example.com" } : null),
}));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: () => ({ rpc: async (name: string, args: Record<string, unknown>) => { h.calls.push({ name, args }); return h.answer; } }),
}));
vi.mock("@/lib/workbook-v2-publish/make-book-server", () => ({ workbookStartStore: () => ({}) }));

import { POST } from "./route";

const LEVEL = "level-9";
const READ = "2026-12-13T19:00:00.000Z";
const SNAP = "00000000-0000-4000-8000-00000000005a";
const live = (o: { origin?: string; id?: string; body?: string } = {}) => POST(new Request(`https://unicalearning.com/api/admin/bank-levels/${o.id ?? LEVEL}/live`, {
  method: "POST", headers: { origin: o.origin ?? "https://unicalearning.com", "content-type": "application/json" },
  body: o.body ?? JSON.stringify({ expected: READ, snapshotId: SNAP, snapshotVersion: 3 }),
}), { params: Promise.resolve({ id: o.id ?? LEVEL }) } as never);

beforeEach(() => {
  h.admin = true; h.calls = [];
  h.answer = { data: { status: "live", version: 4, snapshotVersion: 3 }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("makes the level live with the time the page read it, the frozen version it showed and the admin as the actor", async () => {
  const res = await live();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, already: false, line: "The level is live, from frozen version 3." });
  expect(h.calls).toEqual([{ name: "admin_make_bank_level_live", args: {
    p_level: LEVEL, p_expected: READ, p_snapshot: SNAP, p_snapshot_version: 3, p_by: "00000000-0000-4000-8000-0000000000ad", p_by_email: "admin@example.com",
  } }]);
});

it("answers a level live already as already", async () => {
  h.answer = { data: { status: "already" }, error: null };
  expect(await (await live()).json()).toEqual({ ok: true, already: true, line: "The level is already live." });
});

it("is a 404 for anyone who is not an admin, and for a bad level id, and calls nothing", async () => {
  h.admin = false;
  expect((await live()).status).toBe(404);
  h.admin = true;
  expect((await live({ id: "Level 9; drop" })).status).toBe(404);
  expect(h.calls).toEqual([]);
});

it("refuses another origin", async () => {
  expect((await live({ origin: "https://evil.example" })).status).toBe(403);
  expect(h.calls).toEqual([]);
});

it("needs the time the page read the level and the frozen version it showed", async () => {
  for (const body of ["", "{}", JSON.stringify({ expected: "yesterday", snapshotId: SNAP, snapshotVersion: 3 }), JSON.stringify({ expected: READ }),
    JSON.stringify({ expected: READ, snapshotId: SNAP }), JSON.stringify({ expected: READ, snapshotVersion: 3 }),
    JSON.stringify({ expected: READ, snapshotId: SNAP, snapshotVersion: 3, status: "live" })]) {
    expect((await live({ body })).status).toBe(400);
  }
  expect(h.calls).toEqual([]);
});

it("answers a refusal as 409, an unknown level as 404 and a failure as 503", async () => {
  h.answer = { data: { status: "refused", reason: "the newest frozen version covers the placement test only: freeze the whole workbook level first" }, error: null };
  let res = await live();
  expect(res.status).toBe(409);
  expect((await res.json()).line).toMatch(/^The level did not go live: the newest frozen version covers the placement test only/);
  h.answer = { data: { status: "not-found" }, error: null };
  expect((await live()).status).toBe(404);
  h.answer = { data: null, error: { message: "boom" } };
  res = await live();
  expect(res.status).toBe(503);
});
