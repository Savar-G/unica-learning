import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "./database";
import { parentSheetProgress } from "./parent-sheet-progress";
import { inventedSnapshotFile } from "./workbook-v2/testing/sample";

const snapshot = inventedSnapshotFile();

vi.mock("server-only", () => ({}));
vi.mock("./sheet-help-server", () => ({ parentSheetHelp: async () => [] }));
vi.mock("./workbook-v2-bank/snapshot-read", () => ({
  readSnapshot: async (_store: unknown, id: string) => ({ ok: id === "frozen-row", snapshot }),
}));

function database(generator: string, pending = false, reads: string[] = [], issued = 2, repeatIndex = 1) {
  const sheets = snapshot.sheets.slice(0, issued);
  const book = { id: "book", generator, levels: [3], bank_snapshot_id: snapshot.id, bank_snapshot_hash: "hash",
    number: 1, pages_per_day: 4, parent_id: "family", printed_revision: "rev" };
  const rows: Record<string, object[]> = {
    workbooks: [book],
    bank_snapshots: [{ id: "frozen-row" }],
    scan_marking_revisions: [{ revision: 2, sheet_results_revision: pending ? 1 : 2 }],
    child_bank_state: [], workbook_scan_receipts: [], workbook_pages: [],
    workbook_sheets: sheets.map((sheet, i) => ({ id: String(i), workbook_id: book.id, sheet_id: sheet.id,
      attempt: 1, front_page_number: i * 2 + 1, back_page_number: i * 2 + 2, queue_reason: "new" })),
    child_sheet_results: sheets.map((sheet, i) => ({ id: String(i), workbook_id: book.id, sheet_id: sheet.id,
      attempt: 1, printed_revision: "rev", items_total: 10, items_scored: 10, mistakes: i === repeatIndex ? 3 : 0, result: i === repeatIndex ? "repeat" : "mastered", marks_version: 2 })),
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").at(-1)!;
    reads.push(table);
    const params = url.searchParams;
    if (table === "workbooks") {
      expect(params.get("parent_id")).toBe("eq.family");
      expect(params.get("child_id")).toBe("eq.child");
      expect(params.get("status")).toBe("eq.shipped");
    }
    if (table === "bank_snapshots") {
      expect(params.get("name")).toBe(`eq.${snapshot.id}`);
      expect(params.get("content_hash")).toBe("eq.hash");
    }
    const data = rows[table];
    const single = new Headers(init?.headers).get("accept") === "application/vnd.pgrst.object+json";
    return Response.json(single ? data[0] : data, { headers: { "Content-Range": `*/${data.length}` } });
  };
  return createClient<Database>("https://fixture.invalid", "synthetic", { global: { fetch }, auth: { persistSession: false } });
}

describe("parent sheet progress", () => {
  it("uses the printed snapshot and latest sheet results to show mastery and the queued repeat", async () => {
    const { firstPage } = snapshot.sheets[1];
    expect(await parentSheetProgress(database("v2"), "family", "child")).toMatchObject({
      level: "Level 3", mastered: 1, topic: { code: snapshot.topics[0].code, title: snapshot.topics[0].title },
      pages: [`Pages ${firstPage}–${firstPage + 1}`], notices: [],
    });
  });

  it("distinguishes a final pending repeat from a completed level", async () => {
    const count = snapshot.sheets.length;
    await expect(parentSheetProgress(database("v2", false, [], count), "family", "child")).rejects.toThrow("Next book unavailable");
    expect(await parentSheetProgress(database("v2", false, [], count, -1), "family", "child"))
      .toMatchObject({ mastered: count, pages: [] });
  });

  it("leaves v1 history available and withholds a v2 count while marks are rebuilding", async () => {
    expect(await parentSheetProgress(database("v1"), "family", "child")).toBeNull();
    const reads: string[] = [];
    await expect(parentSheetProgress(database("v2", true, reads), "family", "child")).rejects.toThrow("marks unavailable");
    expect(reads.sort()).toEqual(["scan_marking_revisions", "workbooks"]);
  });
});
