import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { nextBookKeys } from "./make-book";
import { fitNotices, nextBookSource, NOTICE_BYTES_MAX, NOTICES_MAX, scanCoverageNotices, v2ClaimReader, workbookStartStore } from "./make-book-server";

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>, o: { rpc?: (name: string, args: Row) => { data: unknown; error: unknown }; onAttemptRead?: (order: string[], ids: unknown[]) => void } = {}) {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let limit = Infinity, start = 0, end = Infinity;
    const orderBy: { column: string; direction: number }[] = [];
    const read = () => {
      const selected = rows.sort((a, b) => {
        for (const { column, direction } of orderBy) {
          const comparison = String(a[column]).localeCompare(String(b[column])) * direction;
          if (comparison) return comparison;
        }
        return 0;
      }).slice(start, Math.min(start + limit, end, start + 1000));
      if (table === "assessment_v2_attempts") o.onAttemptRead?.(orderBy.map(({ column, direction }) => `${column}.${direction === 1 ? "asc" : "desc"}`), selected.map(({ id }) => id));
      return selected;
    };
    const query = {
      select: () => query,
      not: (col: string, op: string, v: unknown) => { rows = rows.filter((r) => op !== "is" || r[col] !== v); return query; },
      eq: (col: string, v: unknown) => { rows = rows.filter((r) => r[col] === v); return query; },
      neq: (col: string, v: unknown) => { rows = rows.filter((r) => r[col] !== v); return query; },
      in: (col: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[col])); return query; },
      gt: (col: string, v: unknown) => { rows = rows.filter((r) => String(r[col]) > String(v)); return query; },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orderBy.push({ column: col, direction: opts?.ascending === false ? -1 : 1 }); return query;
      },
      limit: (n: number) => { limit = n; return query; },
      range: (from: number, to: number) => { start = from; end = to + 1; return query; },
      maybeSingle: async () => ({ data: read()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: read(), error: null }),
    };
    return query;
  };
  return { from, rpc: async (name: string, args: Row) => o.rpc?.(name, args) ?? { data: null, error: { message: "no" } } } as unknown as SupabaseClient<Database>;
}

const claim = (n: number, child: string, number: number, at: string, parent = "p1") =>
  ({ id: `claim-${n}`, workbook_id: `book-${n}`, parent_id: parent, child_id: child, number, claimed_at: at });

describe("the saved next-book pace", () => {
  const row = { id: "c", parent_id: "p", next_pace_book: 2, next_pace_choice: "more" };

  it("uses only the named child, parent and book", async () => {
    const source = nextBookSource(fakeDb({ children: [
      { ...row, id: "sibling", next_pace_choice: "fewer" },
      { ...row, parent_id: "other", next_pace_choice: "fewer" }, row,
    ] }));
    expect(await source.savedPace("c", "p", 2)).toBe("more");
    expect(await source.savedPace("c", "p", 3)).toBe("keep");
    await expect(source.savedPace("c", "missing", 2)).rejects.toThrow("saved pace read");
  });

  it.each([
    ["workbooks", { number: 2, status: "voided" }],
    ["workbook_v2_allocations", { workbook_number: 2 }],
    ["workbook_runs", { number: 2, status: "queued" }],
  ] as const)("does not carry a choice past a number taken in %s", async (table, entry) => {
    const source = nextBookSource(fakeDb({ children: [row], [table]: [{ child_id: "c", parent_id: "p", ...entry }] }));
    expect(await source.savedPace("c", "p", 2)).toBe("keep");
  });
});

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
    expect(due.map((d) => [d.childId, d.workbookId])).toEqual([["c3", "book-4"], ["c1", "book-2"]]);
  });

  it("takes the claims of a real family on the v2 list (UNI-408) as well as the test families', once each", async () => {
    const db = fakeDb({
      test_accounts: [{ parent_id: "p1" }],
      workbook_v2_families: [{ parent_id: "listed" }, { parent_id: "p1" }],
      workbook_scan_trigger_claims: [
        claim(1, "c1", 1, "2026-12-01T10:00:00Z"),
        claim(2, "c5", 1, "2026-12-02T10:00:00Z", "listed"),
        claim(3, "c6", 1, "2026-12-01T09:00:00Z", "real-parent"),
      ],
      workbook_v2_allocations: [], workbooks: [],
    });
    expect((await v2ClaimReader(db).due()).map((d) => [d.childId, d.parentId])).toEqual([["c1", "p1"], ["c5", "listed"]]);
  });

  it("reads every family of the v2 group past the 1,000-row cap, and the claims of each batch of families", async () => {
    const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => ({ parent_id: `${prefix}-${String(i).padStart(5, "0")}` }));
    const db = fakeDb({
      test_accounts: ids("test", 1500),
      workbook_v2_families: ids("listed", 2100),
      workbook_scan_trigger_claims: [
        claim(1, "c-first", 1, "2026-12-01T10:00:00Z", "test-00000"),
        claim(2, "c-test", 1, "2026-12-02T10:00:00Z", "test-01499"),
        claim(3, "c-listed", 1, "2026-12-03T10:00:00Z", "listed-02099"),
        claim(4, "c-out", 1, "2026-12-01T09:00:00Z", "real-parent"),
      ],
      workbook_v2_allocations: [], workbooks: [],
    });
    expect((await v2ClaimReader(db).due()).map((d) => d.childId)).toEqual(["c-first", "c-test", "c-listed"]);
  });

  it("reads every claim past the 1,000-row cap, so old claims never stop the day-7 books", async () => {
    const old = Array.from({ length: 2500 }, (_, i) => ({ ...claim(i, "c1", 1, "2026-11-01T00:00:00Z"), id: `a-${String(i).padStart(5, "0")}` }));
    const db = fakeDb({
      test_accounts: [{ parent_id: "p1" }],
      workbook_scan_trigger_claims: [...old, { ...claim(9001, "c1", 7, "2026-12-03T10:00:00Z"), id: "z-1" }, { ...claim(9002, "c2", 2, "2026-12-02T10:00:00Z"), id: "z-2" }],
      workbook_v2_allocations: [], workbooks: [],
    });
    expect((await v2ClaimReader(db).due()).map((d) => [d.childId, d.workbookId])).toEqual([["c2", "book-9002"], ["c1", "book-9001"]]);
  });
});

describe("the placement read", () => {
  const attempt = (id: string, outcome: string | null, o: Row = {}) => ({
    id, child_id: "c1", parent_id: "p1", status: "completed", completed_at: `2026-12-0${id.length}T10:00:00Z`,
    result: { status: "placed", start: { levelId: "level-3", topicId: "3-7" } }, start_outcome: outcome, ...o,
  });

  it("breaks timestamp ties by attempt ID at the 50-attempt boundary", async () => {
    const early = "2026-12-01T10:00:00Z", tied = "2026-12-02T10:00:00Z";
    const clear = { status: "clear", start: null };
    const older = Array.from({ length: 49 }, (_, i) =>
      attempt(`old-${String(i).padStart(2, "0")}`, "clear", { completed_at: early, result: clear }));
    const cutoff = attempt("a-tied", "clear", { completed_at: tied, result: clear });
    const written = attempt("b-tied", "written", { completed_at: tied });
    const onAttemptRead = vi.fn();
    const placement = (attempts: Row[]) => nextBookSource(fakeDb({ assessment_v2_attempts: attempts }, { onAttemptRead })).placement("c1", "p1");
    const unsorted = [...older].reverse();
    expect(await placement([written, ...unsorted, cutoff])).toEqual({ status: "none", problem: "The child's placement test found no start topic." });
    expect(await placement([cutoff, ...unsorted, { ...written, id: "0-tied" }])).toEqual({ status: "started" });
    const olderIds = older.map(({ id }) => id);
    expect(onAttemptRead.mock.calls).toEqual([
      [["completed_at.asc", "id.asc"], [...olderIds, "a-tied"]],
      [["completed_at.asc", "id.asc"], [...olderIds, "0-tied"]],
    ]);
  });

  it("keeps skipping malformed results in Prepare and stops at 50 raw attempts", async () => {
    const malformed = attempt("bad", "not-test-family", { result: {} });
    const clear = Array.from({ length: 49 }, (_, i) =>
      attempt(`clear-${i}`, "clear", { completed_at: "2026-12-02T10:00:00Z", result: { status: "clear", start: null } }));
    const written = attempt("saved", "written");
    const placement = (attempts: Row[]) => nextBookSource(fakeDb({ assessment_v2_attempts: attempts })).placement("c1", "p1");
    expect(await placement([malformed])).toEqual({ status: "none", problem: "The child has no finished placement test." });
    expect(await placement([...clear, malformed, written])).toEqual({ status: "none", problem: "The child's placement test found no start topic." });
    expect(await placement([...clear, written])).toEqual({ status: "started" });
  });

  it("keeps a child on v1 by its stored decision, or with no placement test by a v1 book or a saved card", async () => {
    expect(await nextBookSource(fakeDb({ assessment_v2_attempts: [attempt("a", "v1-card")] })).placement("c1", "p1")).toEqual({ status: "v1" });
    expect(await nextBookSource(fakeDb({ workbooks: [{ id: "w1", child_id: "c1", parent_id: "p1", generator: "v1" }], card_setups: [] })).placement("c1", "p1")).toEqual({ status: "v1" });
    expect(await nextBookSource(fakeDb({ workbooks: [], card_setups: [{ child_id: "c1", card_saved_at: "2026-12-01T10:00:00Z" }] })).placement("c1", "p1")).toEqual({ status: "v1" });
    expect(await nextBookSource(fakeDb({ workbooks: [], card_setups: [{ child_id: "c1", card_saved_at: null }] })).placement("c1", "p1"))
      .toEqual({ status: "none", problem: "The child has no finished placement test." });
  });

  it("keeps a child with a v1 book on v1 after a finished test, and keeps a child with a v2 book or a v2 start on v2", async () => {
    const clear = attempt("a", "clear", { result: { status: "clear", start: null } });
    const v1Book = { id: "w1", child_id: "c1", parent_id: "p1", generator: "v1" };
    const v2Book = { id: "w2", child_id: "c1", parent_id: "p1", generator: "v2" };
    expect(await nextBookSource(fakeDb({ assessment_v2_attempts: [clear], workbooks: [v1Book], card_setups: [] })).placement("c1", "p1")).toEqual({ status: "v1" });
    expect(await nextBookSource(fakeDb({ assessment_v2_attempts: [clear], workbooks: [v1Book, v2Book], card_setups: [] })).placement("c1", "p1"))
      .toEqual({ status: "none", problem: "The child's placement test found no start topic." });
    expect(await nextBookSource(fakeDb({ assessment_v2_attempts: [clear, attempt("bb", "written")], workbooks: [v1Book], card_setups: [] })).placement("c1", "p1"))
      .toEqual({ status: "started" });
  });

  it("reads only the child's finished attempts, and leaves out a result it cannot read", async () => {
    const db = fakeDb({
      assessment_v2_attempts: [
        attempt("a", "clear", { result: { status: "clear", start: null } }),
        attempt("bb", "v1-child", { child_id: "other" }),
        attempt("ccc", "v1-child", { status: "in_progress" }),
        attempt("dddd", "v1-child", { result: { status: "placed", start: { levelId: 3 } } }),
      ],
    });
    expect(await nextBookSource(db).placement("c1", "p1")).toEqual({ status: "none", problem: "The child's placement test found no start topic." });
  });

  it("decides a stored v1-child again once the child's only v1 book is voided", async () => {
    const voided = { id: "w1", child_id: "c1", parent_id: "p1", generator: "v1", status: "voided" };
    const open = { id: "w2", child_id: "c1", parent_id: "p1", generator: "v1", status: "approved" };
    const asked: string[] = [];
    const rpc = (name: string) => {
      asked.push(name);
      if (name === "is_v2_family") return { data: true, error: null };
      if (name === "assessment_v2_commit_start") return { data: { status: "decided", committed: true, outcome: "written", already: false }, error: null };
      return { data: null, error: { message: "no" } };
    };
    const old = { ...attempt("a", "v1-child"), committed_start: false };
    expect(await nextBookSource(fakeDb({ assessment_v2_attempts: [old], workbooks: [voided], card_setups: [] }, { rpc })).placement("c1", "p1"))
      .toEqual({ status: "started" });
    expect(asked).toContain("assessment_v2_commit_start");
    asked.length = 0;
    expect(await nextBookSource(fakeDb({ assessment_v2_attempts: [old], workbooks: [voided, open], card_setups: [] }, { rpc })).placement("c1", "p1"))
      .toEqual({ status: "v1" });
    expect(asked).toEqual([]);
  });
});

describe("the results revision read", () => {
  const row = (revision: number, sheetResults: number, child = "c1") => ({ child_id: child, parent_id: "p1", revision, sheet_results_revision: sheetResults });
  it.each([
    ["no revision row", [], true],
    ["revision 0 with no results revision (-1)", [row(0, -1)], false],
    ["results behind a newer mark", [row(3, 2)], false],
    ["results at the marks revision", [row(3, 3)], true],
    ["another child's row only", [row(3, -1, "c2")], true],
  ])("with %s is current: %s", async (_, rows, current) => {
    expect(await nextBookSource(fakeDb({ scan_marking_revisions: rows })).resultsCurrent("c1", "p1")).toBe(current);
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
  const attempts = [
    { id: "a-new", committed_start: null, start_outcome: null },
    { id: "a-wrote", committed_start: true, start_outcome: "written" },
    { id: "a-later", committed_start: false, start_outcome: "has-start" },
  ];

  it("reads the attempt's stored decision, and none when it has none", async () => {
    const store = workbookStartStore(fakeDb({ assessment_v2_attempts: attempts }));
    expect(await store.decision("a-new")).toBeNull();
    expect(await store.decision("a-missing")).toBeNull();
    expect(await store.decision("a-wrote")).toEqual({ committed: true, outcome: "written" });
    expect(await store.decision("a-later")).toEqual({ committed: false, outcome: "has-start" });
  });

  it("gives no stored decision for a 'not-test-family' of a family now in the v2 group, and keeps it otherwise", async () => {
    const early = [{ id: "a-early", committed_start: false, start_outcome: "not-test-family", parent_id: "p-early" }];
    const asked: Row[] = [];
    const v2 = (on: boolean) => fakeDb({ assessment_v2_attempts: early }, { rpc: (name, args) => { asked.push({ name, ...args }); return { data: on, error: null }; } });
    expect(await workbookStartStore(v2(true)).decision("a-early")).toBeNull();
    expect(await workbookStartStore(v2(false)).decision("a-early")).toEqual({ committed: false, outcome: "not-test-family" });
    expect(asked).toEqual([{ name: "is_v2_family", p: "p-early" }, { name: "is_v2_family", p: "p-early" }]);
    expect(await workbookStartStore(v2(true)).decision("a-missing")).toBeNull();
    expect(asked).toHaveLength(2);
  });

  it("gives no stored decision for a v1-child whose only v1 book is voided, in a v2 family", async () => {
    const old = [{ id: "a-old", committed_start: false, start_outcome: "v1-child", parent_id: "p1", child_id: "c1" }];
    const book = (id: string, status: string, generator = "v1") => ({ id, child_id: "c1", parent_id: "p1", generator, status });
    const store = (workbooks: Row[], v2 = true) => workbookStartStore(fakeDb({ assessment_v2_attempts: old, workbooks }, { rpc: () => ({ data: v2, error: null }) }));
    expect(await store([book("w1", "voided")]).decision("a-old")).toBeNull();
    const kept = { committed: false, outcome: "v1-child" };
    expect(await store([book("w1", "voided"), book("w2", "draft")]).decision("a-old")).toEqual(kept);
    expect(await store([book("w1", "voided"), book("w2", "draft", "v2")]).decision("a-old")).toEqual(kept);
    expect(await store([]).decision("a-old")).toEqual(kept);
    expect(await store([book("w1", "voided")], false).decision("a-old")).toEqual(kept);
  });

  it.each<[string, Row]>([
    ["a half-written decision", { id: "x", committed_start: true, start_outcome: null }],
    ["an unknown outcome", { id: "x", committed_start: false, start_outcome: "moved" }],
    ["a stored outcome wrapped in an array", { id: "x", committed_start: true, start_outcome: ["written"] }],
    ["an inconsistent decision", { id: "x", committed_start: true, start_outcome: "has-start" }],
  ])("throws on %s", async (_name, row) => {
    await expect(workbookStartStore(fakeDb({ assessment_v2_attempts: [row] })).decision("x")).rejects.toThrow();
  });

  it("commits through the one atomic RPC and passes its answer on", async () => {
    const sent: [string, Row][] = [];
    const answers: [unknown, unknown][] = [
      [{ status: "decided", committed: true, outcome: "written", already: false }, { status: "decided", already: false, committed: true, outcome: "written" }],
      [{ status: "decided", committed: false, outcome: "v1-card", already: true }, { status: "decided", already: true, committed: false, outcome: "v1-card" }],
      [{ status: "not_ready" }, { status: "not-ready" }],
      [{ status: "no_sheet" }, { status: "no-sheet" }],
      [{ status: "snapshot_changed" }, { status: "snapshot-changed" }],
    ];
    for (const [answer, expected] of answers) {
      const db = fakeDb({}, { rpc: (name, args) => { sent.push([name, args]); return { data: answer, error: null }; } });
      expect(await workbookStartStore(db).commit("a-new", { startSheetId: "times-facts-3", snapshotHash: "f".repeat(64) })).toEqual(expected);
    }
    expect(sent[0]).toEqual(["assessment_v2_commit_start", { p_attempt_id: "a-new", p_start_sheet: "times-facts-3", p_snapshot_hash: "f".repeat(64) }]);
    const clear = fakeDb({}, { rpc: (name, args) => { sent.push([name, args]); return { data: { status: "decided", committed: false, outcome: "clear", already: false }, error: null }; } });
    await workbookStartStore(clear).commit("a-new", null);
    expect(sent.at(-1)).toEqual(["assessment_v2_commit_start", { p_attempt_id: "a-new", p_start_sheet: null, p_snapshot_hash: null }]);
  });

  it.each<[string, { data: unknown; error: unknown }]>([
    ["an error", { data: null, error: { message: "family_unavailable" } }],
    ["an answer it does not know", { data: { status: "moved" }, error: null }],
    ["a write outcome wrapped in an array", { data: { status: "decided", committed: true, outcome: ["written"], already: false }, error: null }],
    ["a refusal wrapped in an array", { data: { status: ["no_sheet"] }, error: null }],
    ["a decision with no outcome", { data: { status: "decided", committed: true, already: false }, error: null }],
    ["a decision whose committed flag is not true or false", { data: { status: "decided", committed: "yes", outcome: "written", already: false }, error: null }],
    ["no answer", { data: null, error: null }],
  ])("throws on %s from the start write", async (_name, answer) => {
    await expect(workbookStartStore(fakeDb({}, { rpc: () => answer })).commit("a-new", null)).rejects.toThrow();
  });
});
