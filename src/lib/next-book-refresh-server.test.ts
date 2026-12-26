import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database";
import { approveCheckingNewMarks } from "./next-book-refresh";
import { approvalCheckDeps, draftNewMarksOnServer } from "./next-book-refresh-server";
import { itemKey } from "./next-book-snapshot";
import { nextBookSnapshotStore } from "./next-book-snapshot-store";

const mark = { page_id: "page", item_id: "item", printed_revision: "print", result_version: 2, state: "scored" };
const key = itemKey({ workbookId: "book", printedRevision: "print", pageId: "page", itemId: "item" });
const used = { key, version: 1, day: 7, pageId: "page" };
const drawn = {
  id: "drawn", revision: 1, trigger_reason: "day7_scanned", receipt_ids: [], held_reason: null,
  parent_id: "parent", child_id: "child", workbook_id: "book", printed_revision: "print",
  trigger_at: "2026-11-05", prepare_from: "2026-11-05", created_at: "2026-11-05", frozen_at: "2026-11-05",
  scope: { cutoff: 1 }, consumed_ledger: [used], held_for_later: [], plan_hash: "hash",
  sources: { version: 2 }, plan_input: { grade: 4 }, progress_history: { originals: [] },
};
const later = { ...drawn, id: "later", revision: 2, consumed_ledger: [{ ...used, version: 2 }] };

function draftDb(options: {
  latest?: Record<string, unknown>;
  snapshot?: (read: number) => Record<string, unknown>;
  marks?: (read: number) => unknown[];
  day?: unknown;
} = {}) {
  const snapshots: string[][] = [];
  let checks = 0;
  const db = createClient<Database>("https://next-book.example.test", "synthetic-key", {
    auth: { persistSession: false }, db: { retry: false },
    global: { fetch: async input => {
      const url = new URL(String(input)), q = url.searchParams;
      if (url.pathname.endsWith("/workbook_runs")) return Response.json([{ draft_id: "draft", snapshot_id: "drawn" }]);
      if (url.pathname.endsWith("/next_book_snapshots")) {
        const fields = q.get("select")!.split(",");
        snapshots.push(fields);
        const source = q.has("workbook_id") || q.get("id") === "eq.later" ? options.latest ?? drawn : drawn;
        const row: Record<string, unknown> = { ...source, ...options.snapshot?.(snapshots.length) };
        return Response.json([fields.includes("*") ? row : Object.fromEntries(fields.map(k => [k, row[k]]))]);
      }
      const rows = url.pathname.endsWith("/workbook_pages") ? [{ id: "page", day: options.day ?? 7 }] : options.marks?.(++checks) ?? [mark];
      return Response.json(rows, { headers: { "Content-Range": `*/${rows.length}` } });
    } },
  });
  return { db, snapshots };
}

it("checks the drawn and updated plans independently without downloading either plan or its sources", async () => {
  const { db, snapshots } = draftDb({ latest: later, marks: read => [{ ...mark, result_version: read === 1 ? 2 : 3 }] });
  expect(await draftNewMarksOnServer(db, "draft")).toEqual({ kind: "new", snapshotId: "drawn", revision: 1,
    days: [7], pages: 1, items: 1, line: "New marks since this draft: Day 7 (1 page)", updated: 2, unfinished: null, canUpdate: true });
  expect(snapshots.flat()).not.toContainEqual(expect.stringMatching(/^(\*|sources|progress_snapshot|progress_history|plan_input|planner_consumed|planner_held)$/));
  for (const field of ["consumed_ledger", "held_for_later"]) {
    expect(snapshots.map(s => s.includes(field))).toEqual([false, false, false, true, false, true, false]);
  }
  expect(await nextBookSnapshotStore(db).read("drawn")).toMatchObject({
    frozen: { sources: drawn.sources, history: drawn.progress_history, ledger: [used] }, plan: { planInput: drawn.plan_input },
  });
});

it("distinguishes a caught-up plan from an unfinished update and refuses a regressed mark", async () => {
  const check = (latest: Record<string, unknown>) => draftNewMarksOnServer(draftDb({ latest }).db, "draft");
  expect(await check(later)).toMatchObject({ updated: 2, canUpdate: false });
  expect(await check({ ...later, plan_hash: null })).toMatchObject({ updated: null, unfinished: 2, canUpdate: true });
  expect(await check({ ...later, consumed_ledger: [{ ...used, version: 3 }] })).toEqual({ kind: "unavailable" });
});

it("counts only held marks outside the sample as already seen", async () => {
  const check = (reason: string) => draftNewMarksOnServer(draftDb({
    snapshot: () => ({ consumed_ledger: [], held_for_later: [{ ...used, version: 2, reason }] }),
  }).db, "draft");
  expect(await check("outside-sample")).toMatchObject({ kind: "current" });
  expect(await check("outside-days")).toMatchObject({ kind: "new", items: 1 });
});

it("skips nonnumeric days and pending states while counting legacy marks without a state", async () => {
  expect(await draftNewMarksOnServer(draftDb({ day: "7" }).db, "draft")).toMatchObject({ kind: "current" });
  const { db } = draftDb({ marks: () => [null, "pending", "parent-pending"].map(state => ({ ...mark, state })) });
  expect(await draftNewMarksOnServer(db, "draft")).toMatchObject({ kind: "new", items: 1 });
});

it.each([
  [1, { receipt_ids: null }], [2, { trigger_at: "bad" }], [3, { prepare_from: null }], [4, { scope: {} }],
  [4, { consumed_ledger: null }], [4, { held_for_later: null }],
  [5, { created_at: "bad" }], [5, { held_reason: "held", held_at: null }],
] as const)("holds approval on malformed snapshot read %i with %o", async (point, invalid) => {
  const { db, snapshots } = draftDb({ snapshot: n => n === point ? invalid : {} });
  const o = { runId: "run", revision: 1, actor: { id: "admin", email: "admin@example.invalid" }, despiteNewMarks: false };
  const approve = vi.fn(async () => ({ status: "not-found" as const }));
  expect(await approveCheckingNewMarks(o, { ...approvalCheckDeps(db, o), approve })).toEqual({
    status: "check-unavailable", line: "The new marks could not be checked",
  });
  expect(approve).not.toHaveBeenCalled();
  expect(snapshots).toHaveLength(point);
  expect(snapshots.flat()).not.toContain("*");
});
