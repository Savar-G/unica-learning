import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { nextBookKeys } from "./make-book";
import { fitNotices, NOTICE_BYTES_MAX, NOTICES_MAX, scanCoverageNotices, v2ClaimReader, workbookStartStore } from "./make-book-server";

// The Supabase side of the next v2 book (UNI-260): the day-7 claim reader and the team notice, over a small fake of the
// PostgREST calls they make (select with an exact count, eq, in, gt, order, limit, rpc). Like PostgREST, one answer holds
// at most 1,000 rows.
type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>, o: { capCount?: string; rpc?: (name: string, args: Row) => { data: unknown; error: unknown } } = {}) {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let limit = Infinity;
    const query = {
      select: () => query,
      eq: (col: string, v: unknown) => { rows = rows.filter((r) => r[col] === v); return query; },
      in: (col: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[col])); return query; },
      gt: (col: string, v: unknown) => { rows = rows.filter((r) => String(r[col]) > String(v)); return query; },
      order: (col: string, opts?: { ascending?: boolean }) => {
        rows.sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (opts?.ascending === false ? -1 : 1)); return query;
      },
      limit: (n: number) => { limit = n; return query; },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: rows.slice(0, Math.min(limit, 1000)), error: null, count: table === o.capCount ? rows.length + 1 : rows.length }),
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

  it("throws, never cuts silently, when there are more test families than one read", async () => {
    const db = fakeDb({ test_accounts: [{ parent_id: "p1" }], workbook_scan_trigger_claims: [claim(1, "c1", 1, "t")] }, { capCount: "test_accounts" });
    await expect(v2ClaimReader(db).due()).rejects.toThrow("next v2 book");
  });

  it("reads every claim past the 1,000-row cap, so old claims never stop the day-7 books", async () => {
    // 2,500 old claims of c1, and the newest claims of c1 and c2 sorting last by id.
    const old = Array.from({ length: 2500 }, (_, i) => ({ ...claim(i, "c1", 1, "2026-11-01T00:00:00Z"), id: `a-${String(i).padStart(5, "0")}` }));
    const db = fakeDb({
      test_accounts: [{ parent_id: "p1" }],
      workbook_scan_trigger_claims: [...old, { ...claim(9001, "c1", 7, "2026-12-03T10:00:00Z"), id: "z-1" }, { ...claim(9002, "c2", 2, "2026-12-02T10:00:00Z"), id: "z-2" }],
      workbook_v2_allocations: [], workbooks: [],
    });
    expect((await v2ClaimReader(db).due()).map((d) => [d.childId, d.workbookId])).toEqual([["c2", "book-9002"], ["c1", "book-9001"]]);
  });
});

describe("the team notice", () => {
  it("fits any notices into what note_v2_scan_coverage takes: 1 to 50 notices of 1 to 240 bytes", () => {
    fc.assert(fc.property(fc.array(fc.string({ unit: "binary", maxLength: 400 }), { maxLength: 120 }), (notices) => {
      const fitted = fitNotices(notices);
      const given = notices.filter((n) => n.length > 0);
      expect(fitted).toHaveLength(Math.min(given.length, NOTICES_MAX));
      for (const n of fitted) expect(new TextEncoder().encode(n).length).toBeGreaterThan(0);
      for (const n of fitted) expect(new TextEncoder().encode(n).length).toBeLessThanOrEqual(NOTICE_BYTES_MAX);
    }));
    const short = ['Sheet "a", attempt 1 (book 1): 0 of 4 pages of the book were scanned, so attempt 2 repeats the sheet one time.'];
    expect(fitNotices(short)).toEqual(short);
    expect(fitNotices(Array.from({ length: 60 }, (_, i) => `n${i}`)).at(-1)).toBe("11 more sheets also repeat because too few pages of the book were scanned.");
  });

  it.each(["noted", "existing"])("gives back %s from note_v2_scan_coverage", async (status) => {
    const calls: unknown[] = [];
    const db = fakeDb({}, { rpc: (name, args) => { calls.push([name, args]); return { data: { status }, error: null }; } });
    expect(await scanCoverageNotices(db).scanCoverage("w", ["n"])).toBe(status);
    expect(calls).toEqual([["note_v2_scan_coverage", { p_workbook: "w", p_notices: ["n"] }]]);
    calls.length = 0;
    await scanCoverageNotices(db).scanCoverage("w", Array.from({ length: 80 }, () => "x".repeat(500)));
    expect((calls[0] as [string, { p_notices: string[] }])[1].p_notices).toHaveLength(NOTICES_MAX);
  });

  it("throws on an error or a refusal, so makeBook reports the notice step", async () => {
    await expect(scanCoverageNotices(fakeDb({})).scanCoverage("w", ["n"])).rejects.toThrow("notice write");
    const refused = fakeDb({}, { rpc: () => ({ data: { status: "refused", reason: "not-v2-book" }, error: null }) });
    await expect(scanCoverageNotices(refused).scanCoverage("w", ["n"])).rejects.toThrow("notice refused");
  });
});

describe("the workbook start store", () => {
  const family = async () => ({ status: "test" as const, parentId: "p1" });
  const state = { childId: "c1", levelId: "level-3", startSheetId: "times-facts-3", levelTestState: "not-due" as const, pagesRequest: "same" as const };

  it("counts the child's v1 and v2 books and names its start levels", async () => {
    const db = fakeDb({
      workbooks: [{ child_id: "c1", parent_id: "p1", generator: "v1" }, { child_id: "c1", parent_id: "p1", generator: "v1" }, { child_id: "c1", parent_id: "p1", generator: "v2" }, { child_id: "c2", parent_id: "p1", generator: "v2" }],
      child_bank_state: [{ child_id: "c1", parent_id: "p1", level_id: "level-4", start_sheet_id: null, level_test_state: "not-due", pages_request: "same" }],
    });
    expect(await workbookStartStore(db, family).history("c1", "p1")).toEqual({ v1Books: 2, v2Books: 1, startLevels: ["level-4"] });
  });

  it("writes the start through the one atomic RPC and passes its answer on", async () => {
    const sent: [string, Row][] = [];
    for (const answer of ["written", "exists", "has-start", "has-v2-book", "v1-child"]) {
      const db = fakeDb({}, { rpc: (name, args) => { sent.push([name, args]); return { data: answer, error: null }; } });
      expect(await workbookStartStore(db, family).insertStart("p1", state)).toBe(answer);
    }
    expect(sent[0]).toEqual(["record_workbook_start", {
      p_child: "c1", p_parent: "p1", p_level: "level-3", p_start_sheet: "times-facts-3", p_level_test_state: "not-due", p_pages_request: "same",
    }]);
  });

  it.each<[string, { data: unknown; error: unknown }]>([
    ["an error", { data: null, error: { message: "family_unavailable" } }],
    ["an answer it does not know", { data: "moved", error: null }],
    ["no answer", { data: null, error: null }],
  ])("throws on %s from the start write", async (_name, answer) => {
    await expect(workbookStartStore(fakeDb({}, { rpc: () => answer }), family).insertStart("p1", state)).rejects.toThrow();
  });
});
