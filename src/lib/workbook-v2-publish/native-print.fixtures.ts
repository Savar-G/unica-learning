import { bookInputHash } from "@/lib/workbook-v2/build/book-input";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { nativeApprovedInput, nativeSavedInput } from "@/lib/workbook-v2/testing/native-saved-input";
import { approvalForAllocation } from "./allocation-approval";
import { IMAGE, writeBook } from "./contract-writer";
import { pageLink } from "./input";
import { CHILD, fakeSupabase, PARENT } from "./publish.fixtures";
import { planStoredBook } from "./replay";
import type { Allocation, ApprovalBinding, BookInputJson } from "./types";

function imageBytes(number: number): Uint8Array {
  const bytes = new Uint8Array(25);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const header = new DataView(bytes.buffer);
  header.setUint32(16, IMAGE.width);
  header.setUint32(20, IMAGE.height);
  bytes[24] = number;
  return bytes;
}

export async function nativePrintFixture(withItems = true) {
  const native = nativeApprovedInput();
  const drawable = nativeSavedInput();
  const plan = planStoredBook(drawable.saved);
  if (!plan.ok) throw new Error(plan.problems.join(" "));
  const saved = native.saved;
  const workbookId = "77777777-7777-4777-8777-777777777777";
  const childId = CHILD;
  const qrTokens = plan.pages.map((_, i) => `native${String(i).padStart(18, "0")}`);
  const book = { ...saved.book };
  delete book.compositionHash;
  book.sheets = book.sheets.map((sheet, i) => ({
    ...sheet, qr: { front: pageLink(qrTokens[2 * i]), back: pageLink(qrTokens[2 * i + 1]) },
  }));
  const request = { ...book, bookId: workbookId, childId };
  saved.book = { ...request, compositionHash: sha256(canonicalJson(request)) };
  const composition = saved.approval.composition as { pairs: { id: string; front: unknown; back: unknown }[] };
  composition.pairs = composition.pairs.map((pair) => {
    const sheet = native.saved.snapshot.sheets.find((s) => s.id === pair.id)!;
    const face = (side: "front" | "back") => {
      const { exampleSource } = sheet[side] as { exampleSource: { sheetId: string; side: string } };
      return { sheetId: exampleSource.sheetId, faceId: exampleSource.side, questions: pair[side] };
    };
    return { id: pair.id, front: face("front"), back: face("back") };
  });
  const inputHash = bookInputHash(native.snapshotHash, saved.book);
  const inputPath = `${PARENT}/${workbookId}/${inputHash}.json`;
  const input = new TextEncoder().encode(canonicalJson(saved));
  const inputDigest = sha256(input);
  const allocation: Allocation = {
    workbookId, childId, parentId: PARENT, workbookNumber: 1, requestKey: "invented-native-print", inputHash, inputPath,
    allocatedAt: "2026-12-20T00:00:00Z",
    allocation: {
      format: 1, snapshotId: native.snapshotId, snapshotHash: native.snapshotHash, inputDigest,
      approval: approvalForAllocation(saved.approval as unknown as ApprovalBinding),
      levels: [5], pagesPerDay: native.pagesPerDay, qrTokens, days: [1, 1, 2, 2, 2], book: saved.book as unknown as BookInputJson,
      ...(withItems && { historyVersion: "invented" }),
    },
  };
  const models = plan.pages.map((model) => {
    const face = saved.snapshot.sheets.find((sheet) => sheet.id === model.sheetId)?.[model.side] as { template: string; instruction: string } | undefined;
    if (!face) throw new Error("missing native fixture face");
    return { ...model, template: face.template, instruction: face.instruction, qr: pageLink(qrTokens[model.page - 1]) };
  });
  const { payload, files } = writeBook({
    status: "built", pdf: new TextEncoder().encode("invented stored PDF bytes"),
    pages: models.map((model, i) => ({ model, image: imageBytes(i + 1) })), items: plan.items, positions: [], notices: [],
    record: { ...fakeRenderer().identity, bookId: workbookId, engine: ENGINE_VERSION, snapshot: { id: native.snapshotId, hash: native.snapshotHash }, inputHash },
  }, allocation);
  const supabase = fakeSupabase();
  const storage = supabase.memory.files;
  for (const file of [...files, { path: inputPath, bytes: input, contentType: "application/json" as const }]) await storage.put(file);
  supabase.memory.store.tables.allocations.push(allocation);
  supabase.memory.store.tables.books.push({ parentId: PARENT, payload });
  const { workbook } = payload;
  const row = {
    workbookId, parentId: PARENT, number: 1, inputPath, inputHash,
    snapshotId: native.snapshotId, snapshotHash: native.snapshotHash, engineVersion: workbook.engineVersion,
    pdfPath: workbook.pdfPath, pdfSha256: workbook.pdfSha256, printManifest: workbook.printManifest, printedRevision: workbook.printedRevision,
  };
  return { ...supabase, storage, saved, payload, row, childId, models };
}
