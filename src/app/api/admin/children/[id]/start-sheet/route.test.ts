import { beforeEach, expect, it, vi } from "vitest";
import { FULL_BOOK_SNAPSHOT } from "@/lib/workbook-v2-publish/full-book";
import type { LiveSnapshot } from "@/lib/workbook-v2-publish/workbook-start";

vi.mock("server-only", () => ({}));

// UNI-407: "Set start sheet" for a test family's child, through the real control module and its Supabase store, over a
// stand-in for the level's live snapshot and the one database function it calls (admin_set_child_start_sheet). Admins
// only (404), the site's own origin (403), a level and topic (400), refusals (a real family among them) as 409.
const h = vi.hoisted(() => ({
  admin: true as boolean,
  answers: [] as { data: unknown; error: { message: string } | null }[],
  snapshot: null as unknown,
  calls: [] as { name: string; args: Record<string, unknown> }[],
}));
vi.mock("@/lib/admin-store", () => ({
  adminSession: async () => (h.admin ? { userId: "00000000-0000-4000-8000-0000000000ad", email: "admin@example.com" } : null),
}));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: () => ({ rpc: async (name: string, args: Record<string, unknown>) => { h.calls.push({ name, args }); return h.answers.shift(); } }),
}));
vi.mock("@/lib/workbook-v2-publish/make-book-server", () => ({ workbookStartStore: () => ({ liveSnapshot: async () => h.snapshot }) }));

import { POST } from "./route";

const CHILD = "00000000-0000-4000-8000-0000000000C1";
const LEVEL = (FULL_BOOK_SNAPSHOT as unknown as { level: { id: string } }).level.id;
const HASH = "c".repeat(64);
const start = (o: { origin?: string; id?: string; body?: string } = {}) => POST(new Request(`https://unicalearning.com/api/admin/children/${o.id ?? CHILD}/start-sheet`, {
  method: "POST", headers: { origin: o.origin ?? "https://unicalearning.com", "content-type": "application/json" },
  body: o.body ?? JSON.stringify({ levelId: LEVEL, topicId: "3-7" }),
}), { params: Promise.resolve({ id: o.id ?? CHILD }) } as never);

beforeEach(() => {
  h.admin = true; h.calls = [];
  h.snapshot = { ok: true, snapshot: structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>, hash: HASH } satisfies LiveSnapshot;
  h.answers = [{ data: { status: "set" }, error: null }];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("sets the first sheet of the topic in the live snapshot, with its hash and the admin as the actor", async () => {
  const res = await start();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, already: false, line: "The start sheet is set: the first sheet of topic 3-7. Prepare the child's next workbook to make Book 1." });
  expect(h.calls).toEqual([{ name: "admin_set_child_start_sheet", args: {
    p_child: CHILD.toLowerCase(), p_level: LEVEL, p_topic: "3-7", p_start_sheet: "times-facts-3", p_snapshot_hash: HASH,
    p_by: "00000000-0000-4000-8000-0000000000ad", p_by_email: "admin@example.com",
  } }]);
});

it("is a 404 for anyone who is not an admin, and for a bad id, and calls nothing", async () => {
  h.admin = false;
  expect((await start()).status).toBe(404);
  h.admin = true;
  expect((await start({ id: "not-a-child" })).status).toBe(404);
  expect(h.calls).toEqual([]);
});

it("refuses another origin", async () => {
  expect((await start({ origin: "https://evil.example" })).status).toBe(403);
  expect(h.calls).toEqual([]);
});

it("needs a level and a topic, and no other fields", async () => {
  for (const body of ["", "{}", JSON.stringify({ levelId: LEVEL }), JSON.stringify({ levelId: LEVEL, topicId: "3-7", sheetId: "x" })]) {
    expect((await start({ body })).status).toBe(400);
  }
  expect(h.calls).toEqual([]);
});

it("answers a real family's child as a 409 refusal from the database", async () => {
  h.answers = [{ data: { status: "refused", code: "not-test-family", reason: "the child is not in a test family" }, error: null }];
  const res = await start();
  expect(res.status).toBe(409);
  expect((await res.json()).line).toMatch(/^The start sheet was not set: the child is not in a test family/);
});

it("refuses a level that is not live without calling the database, and answers a failure as 503", async () => {
  h.snapshot = { ok: false, problem: "none", notLive: true } satisfies LiveSnapshot;
  const res = await start();
  expect(res.status).toBe(409);
  expect(h.calls).toEqual([]);
  h.snapshot = { ok: true, snapshot: structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>, hash: HASH };
  h.answers = [{ data: null, error: { message: "boom" } }];
  expect((await start()).status).toBe(503);
});
