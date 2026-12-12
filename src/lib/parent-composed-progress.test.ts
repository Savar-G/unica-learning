import { describe, expect, it, vi } from "vitest";
import { composedProgressFixture } from "./parent-composed-progress.fixtures";
import { parentSheetProgress } from "./parent-sheet-progress";
import { nextBookSheets } from "./workbook-v2/assemble/plan-book";
import { validateSnapshot } from "./workbook-v2/bank/snapshot";
import { childHistory, childPosition } from "./workbook-v2-results/progress";
import { scanMarkSource } from "./workbook-v2-results/server";
import { supabaseBookStore } from "./workbook-v2-results/supabase-store";
import { CHILD, PARENT, SECOND_CHILD } from "./workbook-v2-publish/publish.fixtures";

vi.mock("server-only", () => ({}));
vi.mock("./sheet-help-server", () => ({ parentSheetHelp: async () => [] }));

describe("progress for a shipped composed workbook", () => {
  it("reads progress from a frozen source with an unknown layout and a long instruction", async () => {
    const { filePage, progress } = await composedProgressFixture(source => {
      source.sheets[0].front.template = "legacy-test-layout";
      source.sheets[0].back.instruction = "Divide each number and write your answer. ".repeat(3).trim();
      const last = source.topics[1].sheets.pop()!;
      source.topics.push({ id: "review", code: "5-3", title: "Division review", sheets: [last] });
      source.sheets.reverse();
      return source;
    });
    filePage(1);
    await expect(progress()).resolves.toMatchObject({
      unavailable: false, sheets: { level: "Level 5", mastered: 0, topic: { code: "5-2" } },
    });
    filePage(3);
    await expect(progress()).resolves.toMatchObject({
      unavailable: false, sheets: { level: "Level 5", mastered: 1,
        topic: { code: "5-2", title: "More dividing" }, pages: [] },
    });
  });

  it("withholds progress when the sealed release lacks a sheet named in its topic order", async () => {
    const { db, filePage } = await composedProgressFixture(source => {
      source.sheets.pop();
      return source;
    });
    filePage(1);
    await expect(parentSheetProgress(db, PARENT, SECOND_CHILD)).rejects.toThrow("Invalid workbook level");
  });

  it("reads the frozen ladder after the first filed regular page and counts mastery after its other face", async () => {
    const { filePage, progress } = await composedProgressFixture();
    filePage(1);
    await expect(progress()).resolves.toMatchObject({
      unavailable: false, sheets: { level: "Level 5", mastered: 0,
        topic: { code: "5-2", title: "More dividing" }, pages: [], notices: [] },
    });
    filePage(3);
    await expect(progress()).resolves.toMatchObject({
      unavailable: false, sheets: { mastered: 1, topic: { code: "5-2" }, pages: [] },
    });
  });

  it("keeps supplemental-only work at zero mastery and still queues the unscanned regular sheet", async () => {
    const { db, filePage, progress, snapshot, reservation } = await composedProgressFixture();
    filePage(2);
    filePage(4);
    await expect(progress()).resolves.toMatchObject({
      unavailable: false, sheets: { mastered: 0, topic: { code: "5-1" }, pages: ["Pages 1–2"] },
    });

    const parsed = validateSnapshot(snapshot);
    if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
    const store = supabaseBookStore(db, { parentId: PARENT, throughBook: 1 }, scanMarkSource(db).marks);
    const history = await childHistory(store, SECOND_CHILD, parsed.snapshot);
    expect(history.bookCoverage.get(reservation.workbook_id)).toEqual({ issuedPages: 2, scannedPages: 0 });
    const position = await childPosition(store, SECOND_CHILD, parsed.snapshot);
    if (!position.ok) throw new Error(position.problems.join("\n"));
    expect(nextBookSheets(position, { pagesPerDay: 2, days: 10 }).slice(0, 2)).toEqual([
      { sheetId: "source-sheet", reason: "unscanned", attempt: 2 },
      { sheetId: "next-sheet-1", reason: "new", attempt: 1 },
    ]);
  });

  it.each([
    ["the published snapshot hash differs", (f: Fixture) => { f.book.bank_snapshot_hash = "a".repeat(64); }],
    ["the independently verified release is another version", (f: Fixture) => { f.frozen.version++; }],
    ["the reserved release pin differs from the sealed input", (f: Fixture) => { f.reservation.allocation.approval!.release.id = CHILD; }],
    ["the frozen release is missing", (f: Fixture) => { f.rows.bank_snapshots.length = 0; }],
    ["the saved input digest differs", (f: Fixture) => { f.reservation.allocation.inputDigest = "b".repeat(64); }],
    ["the saved input bytes are tampered with", (f: Fixture) => { f.tamperSavedInput(); }],
    ["the allocation belongs to a sibling", (f: Fixture) => { f.reservation.child_id = CHILD; }],
    ["issued sheets are missing", (f: Fixture) => { f.rows.workbook_sheets.length = 0; }],
  ])("withholds progress when %s", async (_name, change) => {
    const fixture = await composedProgressFixture();
    fixture.filePage(1);
    fixture.filePage(3);
    change(fixture);
    const view = await fixture.progress();
    expect(view).toMatchObject({ unavailable: true, progress: null });
    expect(view?.sheets).toBeUndefined();
  });

  it("keeps a sibling's progress on history when only the other child has a composed book", async () => {
    const { filePage, progress, calls } = await composedProgressFixture();
    filePage(1);
    await expect(progress(CHILD)).resolves.toMatchObject({ unavailable: false, progress: null });
    expect(calls).not.toContain("/rest/v1/workbook_v2_allocations");
  });

  it("fails closed on a regular v2 book with a wrong frozen hash without trying a composition", async () => {
    const { book, frozen, progress, calls } = await composedProgressFixture();
    book.bank_snapshot_id = frozen.name;
    book.bank_snapshot_hash = "c".repeat(64);
    await expect(progress()).resolves.toMatchObject({ unavailable: true, progress: null });
    expect(calls).not.toContain("/rest/v1/workbook_v2_allocations");
  });

  it("leaves a v1 workbook on history even when its snapshot fields resemble a composed book", async () => {
    const { book, progress, calls } = await composedProgressFixture();
    book.generator = "v1";
    await expect(progress()).resolves.toMatchObject({ unavailable: false, progress: null });
    expect(calls).not.toContain("/rest/v1/workbook_v2_allocations");
    expect(calls).not.toContain("/rest/v1/bank_snapshots");
  });
});

type Fixture = Awaited<ReturnType<typeof composedProgressFixture>>;
