import { describe, expect, it, vi } from "vitest";
import { composedProgressFixture } from "./parent-composed-progress.fixtures";
import { parentSheetProgress } from "./parent-sheet-progress";
import { nextBookSheets } from "./workbook-v2/assemble/plan-book";
import { validateSnapshot } from "./workbook-v2/bank/snapshot";
import { childHistory, childPosition } from "./workbook-v2-results/progress";
import { scanMarkSource } from "./workbook-v2-results/server";
import { supabaseBookStore } from "./workbook-v2-results/supabase-store";
import { makeBook } from "./workbook-v2-publish/make-book";
import { CHILD, deps, memory, PARENT, SECOND_CHILD } from "./workbook-v2-publish/publish.fixtures";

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

  it("downloads and verifies the compact input once per progress view", async () => {
    const fixture = await composedProgressFixture();
    expect(fixture.reservation.allocation.approval?.composition).toHaveProperty("pairsSha256");
    fixture.filePage(1);
    await expect(fixture.progress()).resolves.toMatchObject({ unavailable: false, sheets: { mastered: 0 } });
    expect(fixture.calls.filter(path => path.startsWith("/storage/"))).toHaveLength(1);
    fixture.tamperSavedInput();
    await expect(fixture.progress()).resolves.toMatchObject({ unavailable: true, progress: null });
    expect(fixture.calls.filter(path => path.startsWith("/storage/"))).toHaveLength(2);
  });

  it("retries one transient Storage read in the same view", async () => {
    const fixture = await composedProgressFixture();
    fixture.filePage(1);
    fixture.failStorage(1);
    await expect(fixture.progress()).resolves.toMatchObject({ unavailable: false, sheets: { mastered: 0 } });
    expect(fixture.calls.filter(path => path.startsWith("/storage/"))).toHaveLength(2);
  });

  it.each([
    ["a missing object", 1, (f: Fixture) => f.removeSavedInput()],
    ["tampered bytes", 1, (f: Fixture) => f.tamperSavedInput()],
    ["a wrong pairs reference", 1, (f: Fixture) => {
      const composition = f.reservation.allocation.approval?.composition;
      if (!composition || !("pairsSha256" in composition)) throw new Error("expected pairs reference");
      composition.pairsSha256 = "0".repeat(64);
    }],
    ["a repeated transient error", 2, (f: Fixture) => f.failStorage(2)],
  ] as const)("withholds progress and blocks next-book history on %s", async (_condition, reads, change) => {
    const fixture = await composedProgressFixture();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      fixture.filePage(1);
      change(fixture);
      const view = await fixture.progress();
      expect(view).toMatchObject({ unavailable: true, progress: null });
      expect(view?.sheets).toBeUndefined();
      expect(log).toHaveBeenCalledWith("[parent-view] sheet progress read failed", expect.any(String));
      expect(fixture.calls.filter(path => path.startsWith("/storage/"))).toHaveLength(reads);
      if (reads === 2) fixture.failStorage(2);
      const { store, files } = memory();
      const allocate = vi.spyOn(store, "allocate");
      const publish = vi.spyOn(store, "publish");
      const report = vi.fn();
      const scanCoverage = vi.fn();
      const next = await makeBook({
        enabled: true, job: deps(store, files), report, notices: { scanCoverage },
        source: {
          books: async () => [{ workbookId: fixture.reservation.workbook_id, number: 1, status: "shipped" }],
          savedPace: async () => "keep",
          levels: async () => [{ levelId: "level-5", startSheetId: null, levelTestState: "not-due", pagesRequest: "same" }],
          snapshot: async () => ({ ok: true, snapshot: fixture.snapshot }),
          results: supabaseBookStore(fixture.db, undefined, scanMarkSource(fixture.db).marks),
          resultsCurrent: async () => true, placement: async () => ({ status: "v1" }), placedLower: async () => null, startStop: async () => null, newestEligibleTestId: async () => null, interests: async () => [],
        },
      }, SECOND_CHILD);
      expect(next).toMatchObject({ status: "failed", step: "position" });
      expect(report).toHaveBeenCalledWith("position");
      expect(allocate).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
      expect(scanCoverage).not.toHaveBeenCalled();
      expect(fixture.rows.child_sheet_results).toEqual([]);
      expect(fixture.calls).not.toContain("/rest/v1/rpc/write_child_sheet_results");
    } finally {
      log.mockRestore();
    }
  });

  it("keeps legacy inline composition readable", async () => {
    const fixture = await composedProgressFixture();
    fixture.useFullApproval();
    fixture.filePage(1);
    await expect(fixture.progress()).resolves.toMatchObject({ unavailable: false, sheets: { mastered: 0 } });
    expect(fixture.calls.filter(path => path.startsWith("/storage/"))).toHaveLength(1);
  });

  it("keeps a sibling's progress on history when only the other child has a composed book", async () => {
    const { filePage, progress, calls } = await composedProgressFixture();
    filePage(1);
    await expect(progress(CHILD)).resolves.toMatchObject({ unavailable: false, progress: null });
    expect(calls).not.toContain("/rest/v1/workbook_v2_allocations");
  });

  it("keeps a regular v2 book on the frozen snapshot path without a saved-input download", async () => {
    const { book, frozen, rows, progress, calls } = await composedProgressFixture();
    book.bank_snapshot_id = frozen.name;
    book.bank_snapshot_hash = frozen.content_hash;
    const regular = { ...rows.workbook_sheets[0], sheet_id: "source-sheet", front_page_number: 1, back_page_number: 2 };
    rows.workbook_sheets.splice(0, rows.workbook_sheets.length, regular);
    await expect(progress()).resolves.toMatchObject({ unavailable: false, sheets: { level: "Level 5", mastered: 0 } });
    expect(calls).not.toContain("/rest/v1/workbook_v2_allocations");
    expect(calls.filter(path => path.startsWith("/storage/"))).toEqual([]);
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
