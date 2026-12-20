import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ReplayExpected, StoredReplayEvidence } from "./replay";
import { v2Files, v2PublishStore } from "./supabase-store";
import { readPrintReservation, verifyIssuedPrint } from "./verify-history";

export interface StoredReplayBundle { saved: unknown; expected: ReplayExpected; evidence?: StoredReplayEvidence }

export async function readStoredReplayBundle(db: SupabaseClient<Database>, id: string): Promise<StoredReplayBundle> {
  const book = await v2PublishStore(db).storedBook(id);
  if (!book) throw new Error(`No v2 book ${id}.`);
  if (!book.pdfSha256 || book.pages.some((p) => !p.imageSha256)) throw new Error(`The book ${id} has no fingerprint of its PDF or of a page.`);
  const files = v2Files(db);
  const bytes = await files.get(book.inputPath);
  if (!bytes) throw new Error(`The input file ${book.inputPath} is not in Storage.`);
  const issued = book.issued;
  const expected: ReplayExpected = {
    inputHash: book.inputHash, engineVersion: book.engineVersion, rendererVersion: book.rendererVersion, fontHashes: book.fontHashes,
    pdfSha256: book.pdfSha256, pageSha256s: book.pages.map((p) => p.imageSha256 ?? ""),
    ...(issued && { expectedSnapshotHash: issued.snapshotHash }),
  };
  const saved = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  if (!issued) return { saved, expected };
  const prior = { ...book, ...issued };
  return { saved, expected, evidence: {
    snapshotId: issued.snapshotId,
    reservation: () => readPrintReservation(db, prior),
    pdf: () => issued.pdfPath ? files.get(issued.pdfPath) : Promise.resolve(null),
    pages: book.pages.map(({ number, imagePath }) => ({ number, image: () => imagePath ? files.get(imagePath) : Promise.resolve(null) })),
    print: async (layout) => (await verifyIssuedPrint(db, files, issued.childId, prior, (run) => run(), layout)).imageHashes,
  } };
}
