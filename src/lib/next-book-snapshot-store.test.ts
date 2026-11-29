import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database";
import { nextBookSnapshotStore } from "./next-book-snapshot-store";

// #476 review: the Supabase store sends the admission's test-family rule to admit_next_book_run (migration
// 20261109192936_next_book_admit_test_only.sql), and reads its refusal back.

const ID = "00000000-0000-4000-8500-000000000001";

function evidenceDb(problem?: "empty" | "error" | "missing-count" | "changed-count" | "bound") {
  const pages = Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, print_contract: { day: i + 1 } }));
  const marks = pages.flatMap(p => Array.from({ length: 3 }, (_, i) => ({
    id: `${p.id}-${i}`, page_id: p.id, item_id: `q${i}`, printed_revision: "print", result_version: 2, observation: { state: "scored" },
  })));
  const db = createClient<Database>("https://next-book.example.test", "synthetic-key", {
    auth: { persistSession: false },
    global: { fetch: async input => {
      const url = new URL(String(input)), query = url.searchParams;
      if (url.pathname.endsWith("/next_book_snapshots")) return Response.json([{
        id: ID, trigger_reason: "admin_prepare", revision: 1, receipt_ids: [], frozen_at: null, plan_hash: null,
        parent_id: "parent", child_id: "child", workbook_id: "book", printed_revision: "print",
        held_reason: null, actor_id: null, trigger_at: "2026-11-05", prepare_from: "2026-11-05", created_at: "2026-11-05",
      }]);
      const isMarks = url.pathname.endsWith("/scan_marking_items"), rows = isMarks ? marks : pages;
      const offset = Number(query.get("offset") ?? 0);
      expect(query.get("order")).toBe("id.asc");
      expect(query.get("parent_id")).toBe("eq.parent");
      expect(query.get("workbook_id")).toBe("eq.book");
      if (isMarks) {
        expect(query.get("child_id")).toBe("eq.child");
        expect(query.get("printed_revision")).toBe("eq.print");
      }
      const fault = isMarks && offset > 0 ? problem : undefined;
      if (fault === "error") return Response.json({ message: "later page failed" }, { status: 500 });
      const chunk = fault === "empty" ? [] : rows.slice(offset, offset + 2);
      const count = isMarks && problem === "bound" ? 20_001 : rows.length + Number(fault === "changed-count");
      return Response.json(chunk, { headers: { "Content-Range": `*/${fault === "missing-count" ? "*" : count}` } });
    } },
  });
  return db;
}

it("reads all next-book pages and marks through a reduced server page size", async () => {
  const evidence = await nextBookSnapshotStore(evidenceDb()).evidence(ID);
  expect(evidence.map(e => e.day)).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5]);
  expect(new Set(evidence.map(e => e.key)).size).toBe(15);
});

it.each(["empty", "error", "missing-count", "changed-count", "bound"] as const)("refuses next-book evidence on %s", async problem => {
  await expect(nextBookSnapshotStore(evidenceDb(problem)).evidence(ID)).rejects.toThrow(
    problem === "bound" ? "next_book_snapshot_read_bound" : "next_book_snapshot_read",
  );
});

function fakeDb(data: unknown) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const db = { rpc: async (name: string, args: Record<string, unknown>) => { calls.push({ name, args }); return { data, error: null }; } };
  return { calls, db: db as unknown as SupabaseClient<Database> };
}

describe("the next-book store's admission", () => {
  // Falsifier: p_test_only is not sent as given (false when absent), or the refusal is not read back.
  it("sends p_test_only and reads test-families-only back as a refusal", async () => {
    const refused = fakeDb({ status: "refused", reason: "test-families-only" });
    expect(await nextBookSnapshotStore(refused.db).admit(ID, null, { maxAttempts: 2, staleSeconds: 360, testOnly: true }))
      .toEqual({ status: "refused", reason: "test-families-only" });
    expect(refused.calls).toEqual([{ name: "admit_next_book_run", args: { p_snapshot: ID, p_by: null, p_email: null, p_max_attempts: 2,
      p_stale_seconds: 360, p_test_only: true } }]);
    const old = fakeDb({ status: "started", run: ID, existing: false });
    expect(await nextBookSnapshotStore(old.db).admit(ID, null, { maxAttempts: 2, staleSeconds: 360 })).toEqual({ status: "started", runId: ID, existing: false });
    expect(old.calls[0].args.p_test_only).toBe(false);
  });
});
