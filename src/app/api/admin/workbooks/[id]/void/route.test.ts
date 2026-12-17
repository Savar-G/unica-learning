import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// UNI-407: "Void this workbook", through the real control module and its Supabase store, over a stand-in for the one
// database function it calls (admin_void_workbook). Admins only (404), the site's own origin (403), a reason (400),
// refusals as 409, a broken database as 503. Every id is invented.
const h = vi.hoisted(() => ({
  admin: true as boolean,
  db: true as boolean,
  answer: { data: null, error: null } as { data: unknown; error: { message: string } | null },
  calls: [] as { name: string; args: Record<string, unknown> }[],
}));
vi.mock("@/lib/admin-store", () => ({
  adminSession: async () => (h.admin ? { userId: "00000000-0000-4000-8000-0000000000ad", email: "admin@example.com" } : null),
}));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: () => (h.db ? { rpc: async (name: string, args: Record<string, unknown>) => { h.calls.push({ name, args }); return h.answer; } } : null),
}));
vi.mock("@/lib/workbook-v2-publish/make-book-server", () => ({ workbookStartStore: () => ({}) }));

import { POST } from "./route";

const BOOK = "00000000-0000-4000-8000-0000000000B1";
const AT = "2026-12-13T20:00:00.000Z";
const voidBook = (o: { origin?: string; id?: string; body?: string } = {}) => POST(new Request(`https://unicalearning.com/api/admin/workbooks/${o.id ?? BOOK}/void`, {
  method: "POST", headers: { origin: o.origin ?? "https://unicalearning.com", "content-type": "application/json" },
  body: o.body ?? JSON.stringify({ reason: "Replaced by a v2 book" }),
}), { params: Promise.resolve({ id: o.id ?? BOOK }) } as never);

beforeEach(() => {
  h.admin = true; h.db = true; h.calls = [];
  h.answer = { data: { status: "voided", at: AT, number: 1 }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("voids the book with the reason and the admin as the actor", async () => {
  const res = await voidBook();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, already: false, line: "Workbook 1 is voided. It stays in the history and no longer holds back a v2 book." });
  expect(h.calls).toEqual([{ name: "admin_void_workbook", args: {
    p_workbook: BOOK.toLowerCase(), p_reason: "Replaced by a v2 book", p_by: "00000000-0000-4000-8000-0000000000ad", p_by_email: "admin@example.com",
  } }]);
});

it("answers a retry of a void that happened as already", async () => {
  h.answer = { data: { status: "already", at: AT, number: 1 }, error: null };
  const res = await voidBook();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, already: true, line: "Workbook 1 was already voided." });
});

it("is a 404 for anyone who is not an admin, and for a bad id, and calls nothing", async () => {
  h.admin = false;
  expect((await voidBook()).status).toBe(404);
  h.admin = true;
  expect((await voidBook({ id: "not-a-book" })).status).toBe(404);
  expect(h.calls).toEqual([]);
});

it("refuses another origin", async () => {
  expect((await voidBook({ origin: "https://evil.example" })).status).toBe(403);
  expect(h.calls).toEqual([]);
});

it("needs a reason, in a small JSON body with no other fields", async () => {
  for (const body of ["", "not json", "{}", JSON.stringify({ reason: "   " }), JSON.stringify({ reason: "x".repeat(501) }),
    JSON.stringify({ reason: "ok", status: "voided" }), JSON.stringify({ reason: "x".repeat(5000) })]) {
    expect((await voidBook({ body })).status).toBe(400);
  }
  expect(h.calls).toEqual([]);
});

it("answers the database's refusal as 409, an unknown book as 404 and a failure as 503", async () => {
  h.answer = { data: { status: "refused", reason: "the workbook is shipped: only a draft or approved workbook can be voided" }, error: null };
  let res = await voidBook();
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ ok: false, line: "It was not voided: the workbook is shipped: only a draft or approved workbook can be voided." });
  h.answer = { data: { status: "not-found" }, error: null };
  expect((await voidBook()).status).toBe(404);
  h.answer = { data: null, error: { message: "boom" } };
  res = await voidBook();
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ ok: false, line: "We could not confirm the change. Reload the page to check before trying again." });
  h.answer = { data: { status: "deleted" }, error: null };
  expect((await voidBook()).status).toBe(503);
  h.db = false;
  expect((await voidBook()).status).toBe(503);
});
