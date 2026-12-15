import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { isUuid } from "@/lib/assessment-store";
import { WORKBOOK_FILES_BUCKET } from "@/lib/workbook-content";

// The reads of a v2 book's cover for the admin area (UNI-252), with the admin's own session: the book row with the
// child's first name (through admin_children), and the stored files of the book under the bucket's admin read policy.

/** What a v2 book's cover is made from: the book row, with the child's first name. */
export interface WorkbookCoverRow {
  id: string;
  generator: string;
  number: number;
  childName: string;
  levels: number[];
  levelName: string | null;
  pdfPath: string | null;
  pdfSha256: string | null;
  inputPath: string | null;
  inputHash: string | null;
  snapshotId: string | null;
  snapshotHash: string | null;
  pagesPerDay: number | null;
}

/** The book row of a cover and the child's first name, or null for an unknown book. Throws on a failed read. */
export async function workbookCoverRow(a: AdminSession, id: string): Promise<WorkbookCoverRow | null> {
  if (!isUuid(id)) return null;
  const { data: book, error } = await a.db.from("workbooks")
    .select("id, generator, number, child_id, levels, level_name, pdf_path, pdf_sha256, input_path, input_hash, bank_snapshot_id, bank_snapshot_hash, pages_per_day")
    .eq("id", id).maybeSingle();
  if (error) throw new Error(`[admin] workbook cover: ${error.message}`);
  if (!book) return null;
  const { data: child, error: childError } = await a.db.rpc("admin_children").select("first_name").eq("id", book.child_id).maybeSingle();
  if (childError) throw new Error(`[admin] workbook cover child: ${childError.message}`);
  return {
    id: book.id, generator: book.generator, number: book.number, childName: child?.first_name ?? "", levels: book.levels, levelName: book.level_name,
    pdfPath: book.pdf_path, pdfSha256: book.pdf_sha256, inputPath: book.input_path, inputHash: book.input_hash,
    snapshotId: book.bank_snapshot_id, snapshotHash: book.bank_snapshot_hash, pagesPerDay: book.pages_per_day,
  };
}

/** The bytes of a stored workbook file (a PDF or a saved input), or null when it cannot be read. */
export async function workbookFile(a: AdminSession, path: string): Promise<Uint8Array | null> {
  const { data, error } = await a.db.storage.from(WORKBOOK_FILES_BUCKET).download(path);
  if (error || !data) {
    if (error) console.error("[admin] workbook file read failed", error.message);
    return null;
  }
  return new Uint8Array(await data.arrayBuffer());
}
