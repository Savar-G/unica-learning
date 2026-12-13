import { describe, expect, it } from "vitest";
import { nativeSavedInput, withFirstFront } from "@/lib/workbook-v2/testing/native-saved-input";
import type { V2Storage } from "./types";
import { legacyPlan } from "./verify-history";

// The answer history replans an issued book from its saved input when its print contract has no item fingerprint. A book
// the native publisher made is read with its sealed proof sides, and gives the input hash of its book row.
const native = nativeSavedInput();
const PARENT = "invented-parent";
const bookId = String(native.saved.book.bookId);
const childId = String(native.saved.book.childId);
const book = {
  workbookId: bookId, number: 1, printedRevision: "invented-revision", parentId: PARENT, inputHash: native.inputHash,
  inputPath: `${PARENT}/${bookId}/${native.inputHash}.json`, engineVersion: "invented-engine", pdfPath: null, pdfSha256: null, printManifest: null,
};
const filesOf = (saved: unknown): V2Storage => ({
  put: async () => "stored",
  get: async (path: string) => (path === book.inputPath ? new TextEncoder().encode(JSON.stringify(saved)) : null),
} as unknown as V2Storage);

describe("the answer history of a book of the native publisher", () => {
  it("replans the issued book with the snapshot and input hashes of its row", async () => {
    const plan = await legacyPlan(book, childId, filesOf(native.saved));
    expect([plan.snapshot.hash, plan.inputHash]).toEqual([native.snapshotHash, native.inputHash]);
    expect(plan.items.length).toBeGreaterThan(0);
  });

  it("still refuses another unknown field on a sealed side", async () => {
    const extra = withFirstFront(native.saved, (front) => ({ ...front, proofNote: "invented" }));
    await expect(legacyPlan(book, childId, filesOf(extra))).rejects.toThrow("the saved input does not match the issued book");
  });
});
