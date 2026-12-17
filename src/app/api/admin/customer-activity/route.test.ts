import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { followUpNote, reopenNote } from "@/lib/admin-placed-lower";
import { POST } from "./route";

const fixture = vi.hoisted(() => ({ db: null as ReturnType<typeof createClient<Database>> | null }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/admin-store", () => ({ adminSession: async () => ({ db: fixture.db, userId: user, email: "staff@example.invalid" }) }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => fixture.db }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = id(1), parent = id(2), child = id(3), resultId = id(4), otherChild = id(5), request = id(6);
const firstNote = id(7), newerNote = id(8), newerResult = id(9);
const writes: Record<string, unknown>[] = [];
const testRow = (id: string, child_id = child, completed_at = "2026-12-10T20:00:00Z") => ({
  id, child_id, parent_id: parent, status: "completed", completed_at,
});
const historyRow = (noteId: string, note: string, at = "2026-12-11T20:00:00Z") => ({
  key: `activity:${noteId}`, at, parent_id: parent, child_id: child, workbook_id: null, type: "note",
  actor: "team", actor_name: "Staff", label: "Contact note", href: "/admin", note, family_name: "Example", child_name: "Nora", test: false,
});
let results: ReturnType<typeof testRow>[];
let history: ReturnType<typeof historyRow>[];

beforeEach(() => {
  writes.length = 0;
  results = [testRow(resultId)];
  history = [];
  fixture.db = createClient<Database>("https://fixture.invalid", "fixture", {
    auth: { persistSession: false },
    global: { fetch: async (request, init) => {
      const url = new URL(String(request));
      const target = url.pathname.split("/").at(-1);
      if (target === "assessment_v2_attempts") {
        const rows = results.filter((row) => [row.id, row.child_id, row.parent_id, row.status]
          .every((value, i) => {
            const filter = url.searchParams.get(["id", "child_id", "parent_id", "status"][i]);
            return filter === null || filter === `eq.${value}`;
          }));
        return Response.json(rows.sort((a, b) => b.completed_at.localeCompare(a.completed_at)).slice(0, 1));
      }
      if (target === "admin_customer_history") return Response.json(history);
      if (target === "record_customer_activity") {
        writes.push(JSON.parse(String(init?.body)));
        return Response.json("saved");
      }
      throw new Error(`Unexpected fixture request: ${target}`);
    } },
  });
});

const save = (body: Record<string, unknown>) => POST(new Request("https://unica.test/api/admin/customer-activity", {
  method: "POST", headers: { "Content-Type": "application/json", origin: "https://unica.test" },
  body: JSON.stringify({ parent, child, request, note: "Called the family.", ...body }),
}));

it("binds a contact note to the submitted result of this child even after a newer test", async () => {
  results.push(testRow(newerResult, child, "2026-12-13T20:00:00Z"));
  expect((await save({ followUp: { resultId } })).status).toBe(200);
  expect(writes).toEqual([expect.objectContaining({ p_parent: parent, p_child: child, p_event: "contact_note", p_note: followUpNote(resultId, "Called the family.") })]);
});

it("refuses a result belonging to a different child", async () => {
  results = [testRow(resultId, otherChild)];
  expect((await save({ followUp: { resultId } })).status).toBe(409);
  expect(writes).toEqual([]);
});

it("keeps plain legacy-looking notes as text and refuses a forged bound note", async () => {
  expect((await save({ note: "Level follow-up: General contact." })).status).toBe(200);
  expect((await save({ note: followUpNote(resultId, "Forged action.") })).status).toBe(400);
  expect(writes.map(({ p_note }) => p_note)).toEqual(["Level follow-up: General contact."]);
});

it("checks the latest follow-up before reopening and keeps writes idempotent on a retry", async () => {
  const undo = { followUp: { resultId, reopenId: firstNote }, note: "Saved by mistake." };
  const first = historyRow(firstNote, followUpNote(resultId, "First note."));
  history = [historyRow(newerNote, followUpNote(resultId, "Newer note."), "2026-12-12T20:00:00Z"), first];
  expect((await save(undo)).status).toBe(409);
  expect(writes).toEqual([]);

  history = [first];
  const recorded = reopenNote(resultId, firstNote, request, undo.note);
  expect((await save(undo)).status).toBe(200);
  expect(writes.map(({ p_note }) => p_note)).toEqual([recorded]);
  history.unshift(historyRow(id(10), recorded, "2026-12-12T20:00:00Z"));
  expect((await save(undo)).status).toBe(200);
  expect(writes).toHaveLength(1);
});

it("refuses to reopen a follow-up on a superseded result", async () => {
  results.push(testRow(newerResult, child, "2026-12-13T20:00:00Z"));
  history = [historyRow(firstNote, followUpNote(resultId, "Old follow-up."))];
  expect((await save({ followUp: { resultId, reopenId: firstNote } })).status).toBe(409);
  expect(writes).toEqual([]);
});
