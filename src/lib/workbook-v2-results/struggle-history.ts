import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { readSavedInput } from "@/lib/workbook-v2-publish/replay";
import { v2Files } from "@/lib/workbook-v2-publish/supabase-store";
import type { QueueReason } from "@/lib/workbook-v2/assemble/position";
import { isId } from "@/lib/workbook-v2/bank/fields";
import { bookInputHash } from "@/lib/workbook-v2/build/book-input";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import { sheetAttemptKey } from "./issuance";
import { readStruggleThresholds, type StruggleLevel, type StruggleStore } from "./struggle";
import { supabaseBookStore } from "./supabase-store";
import type { BookRow, IssuedSheetRow } from "./types";

export async function readStruggleLevel(db: SupabaseClient<Database>, levelId: string): Promise<StruggleLevel> {
  const { data, error } = await db.from("bank_levels").select("config").eq("id", levelId).maybeSingle();
  if (error) throw new Error(`struggle level: ${error.message}`);
  if (!data) throw new Error("struggle level: current level unavailable");
  return { id: levelId, thresholds: readStruggleThresholds(data.config.struggle) };
}

function matchesBook(input: unknown, childId: string, book: BookRow): boolean {
  const printed = book.publication;
  return !!printed?.inputHash && isRecord(input) && input.bookId === book.workbookId && input.childId === childId
    && bookInputHash(printed.snapshotHash, input) === printed.inputHash;
}

async function levelFromSavedInput(db: SupabaseClient<Database>, childId: string, book: BookRow): Promise<string> {
  const unavailable = () => new Error(`struggle list: printed level unavailable for workbook ${book.number}`);
  const printed = book.publication;
  if (!printed?.inputHash || printed.inputPath !== `${book.parentId}/${book.workbookId}/${printed.inputHash}.json`) throw unavailable();
  const bytes = await v2Files(db).get(printed.inputPath);
  if (!bytes) throw unavailable();
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw unavailable(); }
  const saved = readSavedInput(raw);
  if (typeof saved === "string" || !matchesBook(saved.book, childId, book)) throw unavailable();
  const snapshot = saved.snapshot;
  if (!isRecord(snapshot) || snapshot.id !== printed.snapshotId || !isRecord(snapshot.level) || !isId(snapshot.level.id)
    || sha256(canonicalJson(snapshot)) !== printed.snapshotHash) throw unavailable();
  return snapshot.level.id;
}

async function allocationFor(db: SupabaseClient<Database>, childId: string, book: BookRow) {
  const printed = book.publication;
  if (!printed?.inputHash || !printed.inputPath) return null;
  const { data, error } = await db.from("workbook_v2_allocations").select("allocation")
    .eq("workbook_id", book.workbookId).eq("child_id", childId).eq("parent_id", book.parentId)
    .eq("workbook_number", book.number).eq("input_hash", printed.inputHash).eq("input_path", printed.inputPath).maybeSingle();
  if (error) throw new Error(`struggle list allocation: ${error.message}`);
  const allocation = data?.allocation;
  if (!isRecord(allocation) || allocation.format !== 1 || allocation.snapshotId !== printed.snapshotId || allocation.snapshotHash !== printed.snapshotHash
    || !isRecord(allocation.book) || !Array.isArray(allocation.book.sheets) || !Array.isArray(allocation.reasons)
    || allocation.reasons.length !== allocation.book.sheets.length || !matchesBook(allocation.book, childId, book)) return null;
  return { sheets: allocation.book.sheets, reasons: allocation.reasons };
}

function allocatedReason(allocation: NonNullable<Awaited<ReturnType<typeof allocationFor>>>, row: IssuedSheetRow): QueueReason | null {
  // The publisher numbers the front and back of each allocated sheet in order, starting at page 1.
  const index = (row.frontPage - 1) / 2;
  if (!Number.isInteger(index) || index < 0 || row.backPage !== row.frontPage + 1) return null;
  const sheet: unknown = allocation.sheets[index];
  const reason: unknown = allocation.reasons[index];
  if (!isRecord(sheet) || sheet.sheetId !== row.sheetId || sheet.attempt !== row.attempt) return null;
  return reason === "repeat" || reason === "unscanned" ? reason : null;
}

export function supabaseStruggleStore(db: SupabaseClient<Database>): StruggleStore {
  return {
    ...supabaseBookStore(db),
    async parentId(childId) {
      const { data, error } = await db.from("workbooks").select("parent_id").eq("child_id", childId).eq("generator", "v2").limit(1).maybeSingle();
      if (error) throw new Error(`struggle list parent: ${error.message}`);
      return data?.parent_id ?? null;
    },
    async completedResultsRevision(parentId, childId) {
      const { data, error } = await db.from("scan_marking_revisions").select("sheet_results_revision")
        .eq("parent_id", parentId).eq("child_id", childId).maybeSingle();
      if (error) throw new Error(`struggle list results revision: ${error.message}`);
      if (!data || data.sheet_results_revision === -1) return null;
      if (!Number.isSafeInteger(data.sheet_results_revision) || data.sheet_results_revision < 0) throw new Error("struggle list: invalid results revision");
      return data.sheet_results_revision;
    },
    async hasSheetResults(parentId, childId) {
      const { data, error } = await db.from("child_sheet_results").select("id")
        .eq("parent_id", parentId).eq("child_id", childId).limit(1);
      if (error || !data) throw new Error(`struggle list results lookup: ${error?.message ?? "missing rows"}`);
      return data.length > 0;
    },
    async printedLevelIds(childId, books) {
      const frozen = new Map<string, string | null>();
      const levels = new Map<string, string>();
      for (const book of books) {
        const printed = book.publication;
        if (!printed) throw new Error(`struggle list: printed level unavailable for workbook ${book.number}`);
        const key = JSON.stringify([printed.snapshotId, printed.snapshotHash]);
        if (!frozen.has(key)) {
          const { data, error } = await db.from("bank_snapshots").select("level_id")
            .eq("name", printed.snapshotId).eq("content_hash", printed.snapshotHash).maybeSingle();
          if (error) throw new Error(`struggle list snapshot: ${error.message}`);
          frozen.set(key, data?.level_id ?? null);
        }
        levels.set(book.workbookId, frozen.get(key) ?? await levelFromSavedInput(db, childId, book));
      }
      return levels;
    },
    async legacyReasons(childId, books, issued) {
      const legacy = Map.groupBy(issued.filter((row) => row.reason === null && row.attempt > 1), (row) => row.workbookId);
      const reasons = new Map<string, QueueReason>();
      for (const book of books) {
        const rows = legacy.get(book.workbookId);
        if (!rows) continue;
        const allocation = await allocationFor(db, childId, book);
        if (!allocation) continue;
        for (const row of rows) {
          const reason = allocatedReason(allocation, row);
          if (reason) reasons.set(sheetAttemptKey(row), reason);
        }
      }
      return reasons;
    },
  };
}
