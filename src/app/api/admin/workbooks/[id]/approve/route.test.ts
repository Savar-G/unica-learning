import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// UNI-408: "Approve" on a v2 draft, through the real ship module and its Supabase store, over a stand-in for the one
// service function it calls (approve_v2_workbook). Admins only (404), the site's own origin, refusals as 409.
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

import { POST } from "./route";

const BOOK = "00000000-0000-4000-8000-0000000000B2";
const AT = "2026-12-08T18:00:00.000Z";
const approve = (o: { origin?: string; id?: string } = {}) => POST(new Request(`https://unicalearning.com/api/admin/workbooks/${o.id ?? BOOK}/approve`, {
  method: "POST", headers: { origin: o.origin ?? "https://unicalearning.com", "content-type": "application/json" }, body: "{}",
}), { params: Promise.resolve({ id: o.id ?? BOOK }) } as never);

beforeEach(() => {
  h.admin = true; h.calls = [];
  h.answer = { data: { status: "approved", workbookId: BOOK.toLowerCase(), at: AT }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("approves a v2 draft with the admin as the actor", async () => {
  const res = await approve();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, at: AT });
  expect(h.calls).toEqual([{ name: "approve_v2_workbook", args: { p_workbook: BOOK.toLowerCase(), p_by: "00000000-0000-4000-8000-0000000000ad", p_by_email: "admin@example.com" } }]);
});

it("is a 404 for anyone who is not an admin, and for a bad id, and calls nothing", async () => {
  h.admin = false;
  expect((await approve()).status).toBe(404);
  h.admin = true;
  expect((await approve({ id: "not-a-book" })).status).toBe(404);
  expect(h.calls).toEqual([]);
});

it("refuses another origin", async () => {
  expect((await approve({ origin: "https://evil.example" })).status).toBe(403);
  expect(h.calls).toEqual([]);
});

it("answers the database's refusal as 409, and an unknown book as 404", async () => {
  for (const reason of ["the workbook is not a v2 book: approve its draft on the run page", "the workbook is approved, not a draft", "the workbook has no PDF"]) {
    h.answer = { data: { status: "refused", reason }, error: null };
    const res = await approve();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, reason });
  }
  h.answer = { data: { status: "refused", reason: "the workbook is not known" }, error: null };
  expect((await approve()).status).toBe(404);
});

it("answers 503 on a database error or an answer of another shape", async () => {
  h.answer = { data: null, error: { message: "down" } };
  expect((await approve()).status).toBe(503);
  h.answer = { data: { status: "approved", workbookId: "another-book", at: AT }, error: null };
  expect((await approve()).status).toBe(503);
  h.answer = { data: { status: "approved", workbookId: BOOK.toLowerCase() }, error: null };
  expect((await approve()).status).toBe(503);
});
