import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { bookInputHash } from "@/lib/workbook-v2/build/book-input";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import { readSavedInput } from "@/lib/workbook-v2-publish/replay";
import { v2Files } from "@/lib/workbook-v2-publish/supabase-store";

type PublishedBook = Pick<Database["public"]["Tables"]["workbooks"]["Row"],
  "id" | "number" | "printed_revision" | "input_hash" | "input_path" | "bank_snapshot_id" | "bank_snapshot_hash">;

const unavailable = () => new Error("Invalid composed workbook source");

export async function readComposedSnapshot(db: SupabaseClient<Database>, parent: string, child: string, book: PublishedBook) {
  const { id, number, printed_revision, input_hash, input_path, bank_snapshot_id, bank_snapshot_hash } = book;
  if (number !== 1 || !printed_revision || !input_hash || !bank_snapshot_hash ||
    input_path !== `${parent}/${id}/${input_hash}.json`) throw unavailable();

  // The allocator writes this row once. Its digest seals the saved input, including the approved source and pair map.
  const { data: row, error } = await db.from("workbook_v2_allocations")
    .select("workbook_number, input_hash, input_path, allocation")
    .eq("parent_id", parent).eq("child_id", child).eq("workbook_id", id).maybeSingle();
  if (error || !row || row.workbook_number !== number || row.input_hash !== input_hash || row.input_path !== input_path) throw unavailable();

  const allocation = row.allocation;
  if (!isRecord(allocation) || allocation.format !== 1 || typeof allocation.historyVersion !== "string" ||
    typeof allocation.inputDigest !== "string" || allocation.snapshotId !== bank_snapshot_id ||
    allocation.snapshotHash !== bank_snapshot_hash || !isRecord(allocation.book) ||
    allocation.book.bookId !== id || allocation.book.childId !== child || !isRecord(allocation.approval)) throw unavailable();

  const { approval } = allocation;
  if (!isRecord(approval.composition) || approval.composition.snapshotHash !== bank_snapshot_hash ||
    !isRecord(approval.release)) throw unavailable();
  const pin = approval.release;
  if (typeof pin.id !== "string" || !pin.id) throw unavailable();

  // Verify the saved bytes and their publication hash without replaying today's rendering or question selection.
  const bytes = await v2Files(db).get(input_path);
  if (!bytes || sha256(bytes) !== allocation.inputDigest) throw unavailable();
  const saved = readSavedInput(JSON.parse(new TextDecoder().decode(bytes)));
  if (typeof saved === "string" || saved.book.bookId !== id || saved.book.childId !== child ||
    canonicalJson(saved.approval) !== canonicalJson(approval) ||
    !isRecord(saved.snapshot) || saved.snapshot.id !== bank_snapshot_id ||
    sha256(canonicalJson(saved.snapshot)) !== bank_snapshot_hash ||
    bookInputHash(bank_snapshot_hash, saved.book) !== input_hash) throw unavailable();

  const read = await readSnapshot(supabaseBankStore(db), pin.id);
  if (!read.ok || read.meta.scope !== "full" || read.meta.id !== pin.id || read.meta.name !== pin.name ||
    read.meta.version !== pin.version || read.meta.content_hash !== pin.contentHash ||
    read.meta.manifest_hash !== pin.manifestHash || !isRecord(saved.snapshot.level) ||
    read.meta.level_id !== saved.snapshot.level.id) throw unavailable();
  return read;
}
