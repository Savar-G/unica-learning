import { describe, expect, it, vi } from "vitest";
import { nativeSavedInput, withFirstFront } from "@/lib/workbook-v2/testing/native-saved-input";
import type { V2Storage } from "./types";
import { nativePrintFixture } from "./native-print.fixtures";
import { canonicalJson } from "@/lib/workbook-v2/hash";
import { legacyPlan, verifiedAnswers } from "./verify-history";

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

describe("sealed native answer history", () => {
  const verify = ({ db, storage, childId, row }: Awaited<ReturnType<typeof nativePrintFixture>>) =>
    verifiedAnswers(db, storage, childId, row, (read) => read());

  it.each([true, false])("verifies all pinned answers and print contracts with items fingerprint %s", async (items) => {
    const fixture = await nativePrintFixture(items);
    const answers = await verify(fixture);
    expect(answers).toHaveLength(fixture.payload.itemAnswers.length);
    expect(answers.map((a) => [a.itemId, a.params, a.shapeVersion])).toEqual(
      fixture.payload.itemAnswers.map((a) => [a.itemId, a.params, a.shapeVersion]));
  });

  it("verifies native answer history with only the saved input download", async () => {
    const fixture = await nativePrintFixture();
    const get = vi.spyOn(fixture.storage, "get");

    expect(await verify(fixture)).toHaveLength(fixture.payload.itemAnswers.length);
    expect(get.mock.calls).toEqual([[fixture.row.inputPath]]);
  });

  it("refuses history with no matching print reservation", async () => {
    const fixture = await nativePrintFixture();
    fixture.memory.store.tables.allocations[0].inputPath += ".different";

    await expect(verify(fixture)).rejects.toThrow("the issued book has no matching print reservation");
  });

  it.each([true, false])("refuses changed parameters with items fingerprint present = %s", async (items) => {
    const fixture = await nativePrintFixture(items);
    fixture.payload.itemAnswers[0].params = { changed: true };
    await expect(verify(fixture)).rejects.toThrow(/answers disagree/);
  });

  it("refuses a changed stored answer value even though membership is unchanged", async () => {
    const fixture = await nativePrintFixture();
    fixture.payload.itemAnswers[0].answerValue += "0";
    await expect(verify(fixture)).rejects.toThrow(/answer differs/);
  });

  it("refuses a changed print revision after content and answer verification", async () => {
    const fixture = await nativePrintFixture();
    fixture.payload.questions[0].box.x++;
    await expect(verify(fixture)).rejects.toThrow(/print revision does not match/);
  });

  it.each([
    ["snapshot", (saved: Awaited<ReturnType<typeof nativePrintFixture>>["saved"]) => { saved.snapshot.id = "other"; }],
    ["has no approval", (saved: Awaited<ReturnType<typeof nativePrintFixture>>["saved"]) => { Reflect.deleteProperty(saved, "approval"); }],
    ["approval", (saved: Awaited<ReturnType<typeof nativePrintFixture>>["saved"]) => { saved.approval.id = "other"; }],
    ["unknown field", (saved: Awaited<ReturnType<typeof nativePrintFixture>>["saved"]) => { Object.assign(saved, { unexpected: 1 }); }],
  ] as const)("refuses a changed %s even with item fingerprints present", async (problem, mutate) => {
    const fixture = await nativePrintFixture();
    mutate(fixture.saved);
    fixture.storage.files.get(fixture.row.inputPath)!.bytes = new TextEncoder().encode(canonicalJson(fixture.saved));
    await expect(verify(fixture)).rejects.toThrow(new RegExp(problem));
  });
});
