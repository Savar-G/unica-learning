import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { nextBookKeys } from "./make-book";
import { scanCoverageNotices, v2ClaimReader } from "./make-book-server";

// The Supabase side of the next v2 book (UNI-260): the day-7 claim reader and the team notice, over a small fake of the
// PostgREST calls they make (select with an exact count, eq, in, order, limit, rpc).
type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>, o: { capCount?: string; rpc?: (name: string, args: Row) => { data: unknown; error: unknown } } = {}) {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let limit = Infinity;
    const query = {
      select: () => query,
      eq: (col: string, v: unknown) => { rows = rows.filter((r) => r[col] === v); return query; },
      in: (col: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[col])); return query; },
      order: (col: string, opts?: { ascending?: boolean }) => {
        rows.sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (opts?.ascending === false ? -1 : 1)); return query;
      },
      limit: (n: number) => { limit = n; return query; },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: rows.slice(0, limit), error: null, count: table === o.capCount ? rows.length + 1 : rows.length }),
    };
    return query;
  };
  return { from, rpc: async (name: string, args: Row) => o.rpc?.(name, args) ?? { data: null, error: { message: "no" } } } as unknown as SupabaseClient<Database>;
}

const claim = (n: number, child: string, number: number, at: string, parent = "p1") =>
  ({ id: `claim-${n}`, workbook_id: `book-${n}`, parent_id: parent, child_id: child, number, claimed_at: at });

describe("the day-7 claim reader", () => {
  it("reads nothing more when there is no test family", async () => {
    expect(await v2ClaimReader(fakeDb({ test_accounts: [] })).due()).toEqual([]);
  });

  it("takes each test child's newest claim whose next book is not out, oldest first", async () => {
    const out = nextBookKeys("c2", { workbookId: "book-3" });
    const half = nextBookKeys("c3", { workbookId: "book-4" });
    const db = fakeDb({
      test_accounts: [{ parent_id: "p1" }],
      workbook_scan_trigger_claims: [
        claim(1, "c1", 1, "2026-12-01T10:00:00Z"), claim(2, "c1", 2, "2026-12-03T10:00:00Z"),
        claim(3, "c2", 1, "2026-12-01T09:00:00Z"), claim(4, "c3", 1, "2026-12-02T09:00:00Z"),
        claim(5, "c4", 1, "2026-12-01T08:00:00Z", "real-parent"),
      ],
      workbook_v2_allocations: [
        { request_key: out.requestKey, workbook_id: "w-out" },
        { request_key: half.requestKey, workbook_id: "w-half-1" }, { request_key: half.secondRequestKey, workbook_id: "w-half-2" },
      ],
      workbooks: [{ id: "w-out" }, { id: "w-half-1" }],
    });
    const due = await v2ClaimReader(db).due();
    // c1: its newest claim (book 2); c2: its next book is out; c3: its second volume is not out yet; c4: not a test family.
    expect(due.map((d) => [d.childId, d.workbookId])).toEqual([["c3", "book-4"], ["c1", "book-2"]]);
  });

  it.each(["test_accounts", "workbook_scan_trigger_claims"])("throws, never cuts silently, when %s holds more rows than one read", async (capCount) => {
    const db = fakeDb({ test_accounts: [{ parent_id: "p1" }], workbook_scan_trigger_claims: [claim(1, "c1", 1, "t")] }, { capCount });
    await expect(v2ClaimReader(db).due()).rejects.toThrow("next v2 book");
  });
});

describe("the team notice", () => {
  it.each(["noted", "existing"])("gives back %s from note_v2_scan_coverage", async (status) => {
    const calls: unknown[] = [];
    const db = fakeDb({}, { rpc: (name, args) => { calls.push([name, args]); return { data: { status }, error: null }; } });
    expect(await scanCoverageNotices(db).scanCoverage("w", ["n"])).toBe(status);
    expect(calls).toEqual([["note_v2_scan_coverage", { p_workbook: "w", p_notices: ["n"] }]]);
  });

  it("throws on an error or a refusal, so makeBook reports the notice step", async () => {
    await expect(scanCoverageNotices(fakeDb({})).scanCoverage("w", ["n"])).rejects.toThrow("notice write");
    const refused = fakeDb({}, { rpc: () => ({ data: { status: "refused", reason: "not-v2-book" }, error: null }) });
    await expect(scanCoverageNotices(refused).scanCoverage("w", ["n"])).rejects.toThrow("notice refused");
  });
});
