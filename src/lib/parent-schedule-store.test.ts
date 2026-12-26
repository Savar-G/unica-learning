import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { parentScheduleStore } from "@/lib/parent-schedule-store";
vi.mock("server-only", () => ({}));

function database(tables: Record<string, Record<string, unknown>[]>, deleted = false, cap = 1000) {
  const reads: { table: string; filters: [string, unknown][]; signal?: AbortSignal }[] = [];
  let fail = "";
  let later: "empty" | "error" | "missing-count" | "changed-count" | undefined;
  const client = {
    rpc: (name: string) => { expect(name).toBe("my_family_deletion_state"); return { abortSignal: () => Promise.resolve({ data: deleted, error: null }) }; },
    from(table: string) {
      const filters: [string, unknown][] = [];
      let after: [string, string] | null = null, offset = 0, limit = 1000, single = false, counted = false, signal: AbortSignal | undefined;
      const query = {
        select: (_: string, options?: { count: string }) => { counted = options?.count === "exact"; return query; },
        abortSignal: (value: AbortSignal) => { signal = value; return query; },
        eq: (key: string, value: unknown) => { filters.push([key, value]); return query; },
        in: (key: string, value: unknown[]) => { filters.push([key, value]); return query; },
        gt: (key: string, value: string) => { after = [key, value]; return query; }, order: () => query,
        limit: (n: number) => { limit = n; return query; },
        range: (from: number, to: number) => { offset = from; limit = to - from + 1; return query; },
        maybeSingle: () => { single = true; return query; },
        then(resolve: (value: unknown) => unknown) {
          reads.push({ table, filters: [...filters], signal });
          const rows = (tables[table] ?? []).filter(r => filters.every(([k, v]) => Array.isArray(v) ? v.includes(r[k]) : r[k] === v))
            .filter(r => !after || String(r[after[0]]) > after[1]).sort((a, b) => String(a.id).localeCompare(String(b.id)));
          const fault = table === "scan_marking_items" && (after || offset > 0) ? later : undefined;
          const page = fault === "empty" ? [] : rows.slice(offset, offset + Math.min(cap, limit));
          return Promise.resolve({ data: single ? page[0] ?? null : page,
            count: counted && fault !== "missing-count" ? rows.length + Number(fault === "changed-count") : null,
            error: table === fail || fault === "error" ? { message: "failed" } : null }).then(resolve);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient<Database>;
  return { client, reads, fail: (table: string) => { fail = table; }, breakLater: (problem: typeof later) => { later = problem; } };
}

it("uses the owned session child and removes pending child deletions before any schedule read", async () => {
  const db = database({ children: [{ id: "c1", parent_id: "p1", first_name: "Leah" }, { id: "c2", parent_id: "p2", first_name: "Other" }], child_deletions: [{ child_id: "c1", parent_id: "p1" }] });
  const store = parentScheduleStore(db.client, db.client, "p1");
  expect(await store.children("p1")).toEqual([]);
  await expect(store.children("p2")).rejects.toThrow("family refused");
  expect(db.reads.every(r => r.filters.some(([key, value]) => key === "parent_id" && value === "p1"))).toBe(true);
  const fenced = database({}, true);
  await expect(parentScheduleStore(fenced.client, fenced.client, "p1").children("p1")).rejects.toThrow("family unavailable");
  expect(fenced.reads).toEqual([]);
});

it.each([1, 2])("allows the original draft fallback only for revision 1 on schema %i", async schema => {
  const db = database({ workbook_drafts: [{ id: "b1", parent_id: "p1", child_id: "c1", number: 1, schema_version: schema, draft: { id: "frozen-original" } }],
    workbook_draft_revisions: [{ draft_id: "b1", revision: 1, content: null, rendering: null }, { draft_id: "b1", revision: 2, content: { id: "edited" } }, { draft_id: "b1", revision: 3, content: null }] });
  const store = parentScheduleStore(db.client, db.client, "p1");
  expect(await store.revision("p1", "c1", "b1", 1)).toMatchObject({ draft: { id: "frozen-original" } });
  expect(db.reads.find(r => r.table === "workbook_draft_revisions")?.filters).toEqual([["draft_id", "b1"], ["revision", 1]]);
  expect(await store.revision("p1", "c1", "b1", 2)).toMatchObject({ draft: { id: "edited" } });
  expect(await store.revision("p1", "c1", "b1", 3)).toBeNull();
  expect(await store.revision("p1", "c1", "b1", 4)).toBeNull();
  expect(await store.revision("p1", "foreign", "b1", 1)).toBeNull();
  expect(await store.revision("p1", "foreign", "b1", 2)).toBeNull();
  await expect(store.revision("p2", "c1", "b1", 2)).rejects.toThrow("family refused");
});

it("prefers saved content on revision 1 and never substitutes the original for a failed read", async () => {
  const db = database({ workbook_drafts: [{ id: "b1", parent_id: "p1", child_id: "c1", number: 1, schema_version: 1, draft: { id: "original" } }],
    workbook_draft_revisions: [{ draft_id: "b1", revision: 1, content: { id: "saved" } }] });
  const store = parentScheduleStore(db.client, db.client, "p1");
  expect(await store.revision("p1", "c1", "b1", 1)).toMatchObject({ draft: { id: "saved" } });
  db.fail("workbook_draft_revisions");
  await expect(store.revision("p1", "c1", "b1", 1)).rejects.toThrow("Schedule read failed");
});

it("checks the draft schema before trusting a saved edit", async () => {
  const db = database({ workbook_drafts: [{ id: "b1", parent_id: "p1", child_id: "c1", number: 1, schema_version: 3 }],
    workbook_draft_revisions: [{ draft_id: "b1", revision: 2, content: { id: "edited" } }] });
  const store = parentScheduleStore(db.client, db.client, "p1");
  expect(await store.revision("p1", "c1", "b1", 2)).toBeNull();
});

it("rejects missing and non-string question IDs without coercing JSON values", async () => {
  for (const package_id of [undefined, null, 42, true, ["q1"], { id: "q1" }]) {
    const db = database({ workbook_pages: [{ parent_id: "p1", workbook_id: "b1", "workbook_questions.parent_id": "p1",
      workbook_questions: [{ question_number: 1, package_id }] }] });
    const store = parentScheduleStore(db.client, db.client, "p1");
    await expect(store.pages("p1", "c1", "b1")).rejects.toThrow("Schedule question identity unavailable");
  }
});

it("reads every immutable receipt with exact family, child, book and revision scope", async () => {
  const receipts = Array.from({ length: 101 }, (_, i) => ({ id: String(i).padStart(4, "0"), parent_id: "p1", child_id: "c1", workbook_id: "b1", page_id: "page1", printed_revision: "r1", status: "accepted" }));
  const foreign = [
    { ...receipts[0], id: "foreign", parent_id: "p2" }, { ...receipts[0], id: "sibling", child_id: "c2" },
    { ...receipts[0], id: "book", workbook_id: "b2" }, { ...receipts[0], id: "revision", printed_revision: "r2" },
  ];
  const db = database({ workbook_scan_receipts: [...receipts, ...foreign],
    scan_photos: [{ id: "unrecorded", state: "saved", sent_at: "then" }], scan_calibrations: [{ state: "ready", result: { sheetCheck: 1 } }] });
  const store = parentScheduleStore(db.client, db.client, "p1");
  expect(await store.receipts("p1", "c1", "b1", "r1")).toHaveLength(101);
  expect(db.reads).toHaveLength(3);
  for (const read of db.reads) {
    expect(read.table).toBe("workbook_scan_receipts");
    expect(read.filters).toEqual([["parent_id", "p1"], ["child_id", "c1"], ["workbook_id", "b1"], ["printed_revision", "r1"], ["status", "accepted"]]);
  }
  db.fail("workbook_scan_receipts"); await expect(store.receipts("p1", "c1", "b1", "r1")).rejects.toThrow("read failed");
});

it.each([500, 73])("reads all 501 effective marks with a server cap of %i", async cap => {
  const identity = (i: number, workbookId = "b1", printedRevision = "r1") => ({ workbookId, printedRevision, pageId: "page1", itemId: `q${i}` });
  const row = (id: string, i: number, over: Record<string, unknown> = {}) => {
    const ident = identity(i, (over.workbook_id as string) ?? "b1", (over.printed_revision as string) ?? "r1");
    return { id, parent_id: "p1", child_id: "c1", workbook_id: ident.workbookId, printed_revision: ident.printedRevision, evidence_at: "2026-11-05T00:00:00Z",
      model: null, prompt: null, original_event: null, event_id: null,
      expected: { identity: ident, number: 1, method: "code", scoredRegions: ["a"], mastery: { eligible: false, reason: "no-teaching-context" }, teaching: null },
      observation: { version: 1, identity: ident, evidence: null, readAnswerText: "7", regions: [{ regionId: "a", text: "7", value: "7", certainty: "certain" }],
        certainty: "certain", state: "parent-checked", method: "parent", result: "right", teaching: null, mastery: { eligible: false, reason: "no-teaching-context" },
        help: "none", actor: "parent", resultVersion: 1 }, ...over };
  };
  const own = Array.from({ length: 501 }, (_, i) => row(String(i).padStart(4, "0"), i));
  const db = database({ scan_marking_items: [...own, row("x-book", 1, { workbook_id: "b2" }), row("x-print", 1, { printed_revision: "r2" }),
    row("x-family", 1, { parent_id: "p2" }), row("x-child", 1, { child_id: "c2" })] }, false, cap);
  const signal = new AbortController().signal;
  const store = parentScheduleStore(db.client, db.client, "p1", signal);
  const marks = await store.marks("p1", "c1", "b1", "r1");
  expect(marks).toHaveLength(501);
  expect(new Set(marks.map(m => m.expected.identity.itemId)).size).toBe(501);
  expect(marks.every(m => m.expected.identity.workbookId === "b1" && m.expected.identity.printedRevision === "r1")).toBe(true);
  for (const read of db.reads) {
    expect(read.table).toBe("scan_marking_items");
    expect(read.filters).toEqual([["parent_id", "p1"], ["child_id", "c1"], ["workbook_id", "b1"], ["printed_revision", "r1"]]);
    expect(read.signal).toBe(signal);
  }
  await expect(store.marks("p2", "c1", "b1", "r1")).rejects.toThrow("family refused");
  for (const fault of ["empty", "error", "missing-count", "changed-count"] as const) {
    db.breakLater(fault);
    await expect(store.marks("p1", "c1", "b1", "r1")).rejects.toThrow("read failed");
  }
  db.fail("scan_marking_items"); await expect(store.marks("p1", "c1", "b1", "r1")).rejects.toThrow("read failed");
});
