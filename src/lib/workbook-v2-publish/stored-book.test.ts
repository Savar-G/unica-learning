import { describe, expect, it } from "vitest";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { readSealedSnapshot } from "@/lib/workbook-v2/bank/sealed-snapshot";
import { buildBook, planBook, wholeBook } from "@/lib/workbook-v2/build/build-book";
import { bookInputHash } from "@/lib/workbook-v2/build/book-input";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { TEMPLATES } from "@/lib/workbook-v2/layout/templates";
import { PRINT_RULES } from "@/lib/workbook-v2/contract";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { NATIVE_ONLY_TEMPLATE, TWO_LINE_INSTRUCTION, nativeApprovedInput, withFirstFront } from "@/lib/workbook-v2/testing/native-saved-input";
import type { Renderer } from "@/lib/workbook-v2/renderer";
import { allocationOf, type SavedInput } from "./input";
import { CONFORMANCE_SNAPSHOT } from "./conformance-book.fixtures";
import { PARENT, fullRequest } from "./publish.fixtures";
import { readSavedInput, STORED_BOOK } from "./replay";
import { readSealedBook, SEALED_APPROVAL_MISMATCH, SEALED_INPUT_MISMATCH, SEALED_SNAPSHOT_MISMATCH } from "./stored-book";

// An issued book is read as its publisher sealed it: when the snapshot, the input hash and the approval of its saved input
// match its book row, no print rule runs again. A new book keeps every rule.
const native = nativeApprovedInput();
const row = (o: Partial<{ snapshotId: string; snapshotHash: string; inputHash: string }> = {}) =>
  ({ snapshotId: native.snapshotId, snapshotHash: native.snapshotHash, inputHash: native.inputHash, ...o });
const asSaved = (raw: unknown): SavedInput => {
  const saved = readSavedInput(structuredClone(raw));
  if (typeof saved === "string") throw new Error(saved);
  return saved;
};
/** The saved input after a change to its snapshot or book, with the hashes of its row still those of the issued book. */
const changed = (change: (copy: typeof native.saved) => void) => {
  const copy = structuredClone(native.saved);
  change(copy);
  return asSaved(copy);
};

describe("the saved input of an issued book of the native publisher", () => {
  it("has a proof-only side with an instruction of two lines over 80 characters, and a side on a template this code does not have", () => {
    const [first, second] = native.saved.snapshot.sheets as Record<string, Record<string, unknown>>[];
    expect(TWO_LINE_INSTRUCTION.length).toBeGreaterThan(PRINT_RULES.maxInstructionCharacters);
    expect(first.back).toMatchObject({ proofOnly: true, instruction: TWO_LINE_INSTRUCTION });
    expect(second.front).toMatchObject({ proofOnly: true, template: NATIVE_ONLY_TEMPLATE });
    expect(TEMPLATES.has(NATIVE_ONLY_TEMPLATE)).toBe(false);
  });

  it("is read as it was sealed, with the snapshot and input hashes of its book row unchanged", () => {
    const read = readSealedBook(asSaved(native.saved), row());
    if (!read.ok) throw new Error(read.reason);
    expect([read.book.snapshotHash, read.book.inputHash]).toEqual([native.snapshotHash, native.inputHash]);
    expect(read.book.snapshotHash).toBe(sha256(canonicalJson(native.saved.snapshot)));
    expect(read.book.sheets.map((s) => [s.sheet.id, s.attempt, s.startsDay])).toEqual(
      (native.saved.book.sheets as { sheetId: string; attempt: number; startsDay: boolean }[]).map((s) => [s.sheetId, s.attempt, s.startsDay]));
    expect(read.book.snapshot.level).toEqual({ id: "level-5", name: "5" });
    const sealed = readSealedSnapshot(native.saved.snapshot);
    expect(sealed.ok && sealed.hash).toBe(native.snapshotHash);
  });

  it("is refused by every reader of a new book: the bank, planning, building and the stored-book plan that redraws pages", () => {
    const tooLong = `instruction has ${TWO_LINE_INSTRUCTION.length} characters and the limit is ${PRINT_RULES.maxInstructionCharacters}`;
    const noTemplate = `there is no template "${NATIVE_ONLY_TEMPLATE}"`;
    for (const options of [{}, STORED_BOOK]) {
      const bank = validateSnapshot(native.saved.snapshot, SHAPES, TEMPLATES, options);
      expect(!bank.ok && bank.problems.join("\n")).toContain(tooLong);
      expect(!bank.ok && bank.problems.join("\n")).toContain(noTemplate);
    }
    const plan = planBook({ snapshot: native.saved.snapshot, book: native.saved.book });
    expect(!plan.ok && plan.problems.join("\n")).toMatch(/unknown field "proofOnly"/);
    const stored = planBook({ snapshot: native.saved.snapshot, book: native.saved.book }, SHAPES, TEMPLATES, STORED_BOOK);
    expect(!stored.ok && stored.problems.join("\n")).toContain(tooLong);
    expect(!stored.ok && stored.problems.join("\n")).toContain(noTemplate);
  });

  it("is refused by a build, before anything is drawn", async () => {
    const renderer = { render: () => { throw new Error("nothing is drawn"); } } as unknown as Renderer;
    const built = await buildBook({ snapshot: native.saved.snapshot, book: native.saved.book }, renderer, wholeBook(native.pagesPerDay), SHAPES, STORED_BOOK);
    expect(built.status === "failed" && built.problems.join("\n")).toMatch(/limit is 80/);
  });

  it.each([
    ["another snapshot hash", row({ snapshotHash: "0".repeat(64) }), SEALED_SNAPSHOT_MISMATCH],
    ["another snapshot ID", row({ snapshotId: "another-snapshot" }), SEALED_SNAPSHOT_MISMATCH],
    ["another input hash", row({ inputHash: "0".repeat(64) }), SEALED_INPUT_MISMATCH],
  ])("is refused when its book row has %s", (_, other, reason) => {
    expect(readSealedBook(asSaved(native.saved), other)).toEqual({ ok: false, reason });
  });

  it("is refused when its snapshot or book changed after the row was written, a sealed field or the long instruction included", () => {
    expect(readSealedBook(asSaved(withFirstFront(native.saved, (front) => ({ ...front, presentationRecipeId: "f".repeat(64) }))), row()))
      .toEqual({ ok: false, reason: SEALED_SNAPSHOT_MISMATCH });
    expect(readSealedBook(changed((s) => { (s.snapshot.sheets[0].back as Record<string, unknown>).instruction = `${TWO_LINE_INSTRUCTION} More.`; }), row()))
      .toEqual({ ok: false, reason: SEALED_SNAPSHOT_MISMATCH });
    expect(readSealedBook(changed((s) => { s.book.sheets[0].startsDay = false; }), row())).toEqual({ ok: false, reason: SEALED_INPUT_MISMATCH });
  });

  it.each([
    ["no approval", (s: typeof native.saved) => { delete (s as Partial<typeof s>).approval; }, /has no approval/],
    ["a composition of another snapshot", (s: typeof native.saved) => { (s.approval.composition as Record<string, unknown>).snapshotHash = "0".repeat(64); }, SEALED_APPROVAL_MISMATCH],
    ["its sheets in another order", (s: typeof native.saved) => { (s.approval.composition as { pairs: unknown[] }).pairs.reverse(); }, SEALED_APPROVAL_MISMATCH],
    ["a sheet fewer", (s: typeof native.saved) => { (s.approval.composition as { pairs: unknown[] }).pairs.pop(); }, SEALED_APPROVAL_MISMATCH],
    ["no composition", (s: typeof native.saved) => { delete s.approval.composition; }, SEALED_APPROVAL_MISMATCH],
    ["no issue", (s: typeof native.saved) => { delete s.approval.issue; }, SEALED_APPROVAL_MISMATCH],
    ["no approver", (s: typeof native.saved) => { s.approval.approvedBy = ""; }, SEALED_APPROVAL_MISMATCH],
  ])("is refused when its approval has %s", (_, change, reason) => {
    expect(readSealedBook(changed(change), row())).toEqual({ ok: false, reason: typeof reason === "string" ? reason : expect.stringMatching(reason) });
  });

  it("still refuses any other unknown field, on a sealed side, a sheet, a row, the snapshot or the book, when its hashes match", () => {
    const resealed = (change: (copy: typeof native.saved) => void) => {
      const copy = structuredClone(native.saved);
      change(copy);
      const snapshotHash = sha256(canonicalJson(copy.snapshot));
      (copy.approval.composition as Record<string, unknown>).snapshotHash = snapshotHash;
      const read = readSealedBook(asSaved(copy), { snapshotId: native.snapshotId, snapshotHash, inputHash: bookInputHash(snapshotHash, copy.book) });
      return read.ok ? "read" : read.reason;
    };
    const first = (s: typeof native.saved) => s.snapshot.sheets[0] as Record<string, Record<string, unknown> & { rows: Record<string, unknown>[] }>;
    expect(resealed(() => {})).toBe("read");
    expect(resealed((s) => { first(s).front.proofNote = "invented"; })).toMatch(/front side: unknown field "proofNote"/);
    expect(resealed((s) => { (first(s) as Record<string, unknown>).printNote = "invented"; })).toMatch(/unknown field "printNote"/);
    expect(resealed((s) => { first(s).back.rows[0].fit = "invented"; })).toMatch(/unknown field "fit"/);
    expect(resealed((s) => { (s.snapshot as Record<string, unknown>).publisher = "invented"; })).toMatch(/unknown field "publisher"/);
    expect(resealed((s) => { (s.book.sheets[0] as Record<string, unknown>).recipe = "invented"; })).toMatch(/unknown field "recipe"/);
    expect(resealed((s) => { first(s).front.proofOnly = false as unknown as Record<string, unknown>; })).toMatch(/proofOnly must be true/);
    expect(resealed((s) => { delete first(s).front.proofOnly; })).toMatch(/presentation recipe ID/);
  });
});

describe("a new book keeps every print rule", () => {
  it("refuses an instruction over 80 characters and a template this code does not have when a book is published", () => {
    const tokens = (count: number) => Array.from({ length: 2 * count }, (_, i) => `rule${String(i).padStart(20, "0")}`);
    const publish = (change: (front: Record<string, unknown>) => void) => {
      const snapshot = structuredClone(CONFORMANCE_SNAPSHOT) as unknown as { sheets: { front: Record<string, unknown> }[] };
      for (const sheet of snapshot.sheets) change(sheet.front);
      const request = fullRequest({ snapshot });
      const made = allocationOf(request, { workbookId: "77777777-7777-4777-8777-777777777777", qrTokens: tokens(request.sheets.length), allocatedAt: "2026-12-01T00:00:00Z", parentId: PARENT });
      return made.ok ? "" : made.problems.join("\n");
    };
    expect(publish(() => {})).toBe("");
    expect(publish((f) => { f.instruction = TWO_LINE_INSTRUCTION; })).toMatch(/instruction has \d+ characters and the limit is 80/);
    expect(publish((f) => { f.template = NATIVE_ONLY_TEMPLATE; })).toContain(`there is no template "${NATIVE_ONLY_TEMPLATE}"`);
    expect(publish((f) => { f.proofOnly = true; })).toContain('unknown field "proofOnly"');
  });
});
