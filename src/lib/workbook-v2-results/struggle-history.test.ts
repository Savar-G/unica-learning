import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { nativeSavedInput, withFirstFront } from "@/lib/workbook-v2/testing/native-saved-input";
import type { BookRow } from "./types";

// The struggle list reads the level of a printed book from its saved input when the bank has no row for its snapshot. It
// checks the snapshot by its hash, not its fields, so a book the native publisher made is read as it was sealed.
const stored = vi.hoisted(() => ({ bytes: null as Uint8Array | null }));
vi.mock("@/lib/workbook-v2-publish/supabase-store", () => ({ v2Files: () => ({ get: async () => stored.bytes }) }));
const { supabaseStruggleStore } = await import("./struggle-history");

const native = nativeSavedInput();
const PARENT = "invented-parent";
const bookId = String(native.saved.book.bookId);
const childId = String(native.saved.book.childId);
const book: BookRow = {
  workbookId: bookId, parentId: PARENT, number: 1, printedRevision: "invented-revision", levels: [5],
  publication: { snapshotId: native.snapshotId, snapshotHash: native.snapshotHash, inputHash: native.inputHash, inputPath: `${PARENT}/${bookId}/${native.inputHash}.json` },
};
/** A database with no bank snapshot row, so the level comes from the saved input. */
const db = {
  from: () => {
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: null }) };
    return query;
  },
} as unknown as SupabaseClient<Database>;
const save = (saved: unknown) => { stored.bytes = new TextEncoder().encode(JSON.stringify(saved)); };

describe("the printed level of a book of the native publisher", () => {
  beforeEach(() => save(native.saved));

  it("is read from its saved input with the snapshot hash of its row", async () => {
    const levels = await supabaseStruggleStore(db).printedLevelIds(childId, [book]);
    expect(levels.get(bookId)).toBe("level-5");
  });

  it("is refused when a sealed side changed, an added field included", async () => {
    save(withFirstFront(native.saved, (front) => ({ ...front, proofNote: "invented" })));
    await expect(supabaseStruggleStore(db).printedLevelIds(childId, [book])).rejects.toThrow("printed level unavailable for workbook 1");
  });
});
