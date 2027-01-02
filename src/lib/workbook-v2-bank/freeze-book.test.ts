import { freezeContract, quickRenderer, type Rec, recs, freshTag, levelOf, importedLevel } from "./freeze-contract.fixtures";
import { expect, it } from "vitest";
import { buildBook, PART_OF_BOOK, type BuildResult } from "@/lib/workbook-v2/build/build-book";
import { canonicalJson } from "@/lib/workbook-v2/hash";
import { PINS } from "@/lib/workbook-v2/render/pins";
import { openRenderer } from "@/lib/workbook-v2/render/typst";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { testAssets } from "@/lib/workbook-v2/testing/typst";
import { windowsTestAssets, windowsTestPin } from "@/lib/workbook-v2/testing/windows-typst";
import { freezeLevel, snapshotName } from "./freeze-level";
import { LOW_CAPACITY_AT, QUICK_FREEZE, SENTINEL, sheetIdOf, STORY_AT } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { reviewItem } from "./reviews";
import { readBookSnapshot, readSnapshot } from "./snapshot-read";

function bookRenderer() {
  if (process.platform === "win32" && process.arch === "x64") {
    const assets = windowsTestAssets();
    return openRenderer(assets, { ...PINS, targets: { [assets.target]: windowsTestPin } });
  }
  return openRenderer(testAssets());
}

const bookRequest = (tag: string) => ({
  bookId: `book-${tag}`, childId: "invented-child",
  sheets: [[1, 1], [STORY_AT.topic, STORY_AT.sheet]].map(([t, s]) => ({
    sheetId: sheetIdOf(tag, t, s), attempt: 1, startsDay: true, qr: { front: `invented-${t}-${s}-front`, back: `invented-${t}-${s}-back` },
  })),
});

function built(result: BuildResult) {
  if (result.status !== "built") throw new Error(result.problems.join("\n"));
  return result;
}

freezeContract((makeStore) => {
  it("refuses until each edited item is approved at its new revision, then freezes content only and builds the same book from the stored snapshot", async () => {
    const { store } = makeStore();
    const tag = freshTag();
    const draft = await importedLevel(store, tag);
    const levelId = levelOf(draft);

    const edited = structuredClone(draft);
    const sheet = recs(edited.sheets)[0];
    (sheet.front as Rec).instruction = "Multiply. Begin with the ones.";
    recs(edited.questions)[0].difficulty = 2;
    expect(await importDraft(edited, store)).toMatchObject({ ok: true, counts: { changed: 2 } });
    const renderer = fakeRenderer();
    const refused = await freezeLevel(store, levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE });
    const question = String(recs(edited.questions)[0].id);
    expect(refused).toEqual({ ok: false, problems: [
      `Sheet "${String(sheet.id)}" was approved at revision 1 and changed to revision 2 since: approve revision 2.`,
      `Question "${question}" (revision 2) counts as approved only when every live sheet that draws on it is approved on pages that show this revision, and these are not: "${sheetIdOf(tag, STORY_AT.topic, STORY_AT.sheet)}". Open them on the review page and approve them.`,
    ] });
    expect(renderer.drawn.render).toEqual([]);
    expect(await store.readSnapshots(levelId)).toEqual([]);

    const review = (kind: "sheet" | "question", key: string) => reviewItem(store, { level_id: levelId, item_kind: kind, item_key: key, revision: 2, reviewer: "Test reviewer", decision: "approved", comment: "Checked again." });
    expect(await review("sheet", String(sheet.id))).toMatchObject({ ok: true });
    expect(await review("question", question)).toMatchObject({ ok: true });
    const frozen = await freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(frozen).toMatchObject({ version: 1, name: snapshotName(levelId, 1) });

    const topics = recs(frozen.snapshot.topics);
    expect(topics.map((t) => t.code)).toEqual(Array.from({ length: 20 }, (_, i) => `3-${i + 1}`));
    expect(recs(frozen.snapshot.sheets).find((s) => s.id === sheetIdOf(tag, 11, 3))?.firstPage).toBe(205);
    expect(recs(frozen.snapshot.sheets).map((s) => s.firstPage)).toEqual(Array.from({ length: 200 }, (_, i) => 2 * i + 1));
    expect(frozen.warnings).toContain(`Sheet "${sheetIdOf(tag, LOW_CAPACITY_AT.topic, LOW_CAPACITY_AT.sheet)}", back side, row "few-questions": its limits allow 3 questions for 2 places, so the next attempt of the sheet repeats questions of this row.`);
    expect(frozen.capacity).toHaveLength(200);

    const items = await store.readSnapshotItems(frozen.snapshotId);
    expect(frozen.snapshot.regionPacks).toEqual(recs(draft.regionPacks).map(({ id, units, coins, spelling }) => ({ id, units, coins, spelling })));
    expect(recs(frozen.snapshot.questions).map((q) => q.id)).toEqual(["muffin-boxes", "muffins-left"]);
    expect(recs(frozen.snapshot.scenarios).map((s) => s.id)).toEqual(["bakery-boxes", "station-crates"]);
    expect(items).toHaveLength(1 + 20 + 200 + 2 + 2 + recs(draft.regionPacks).length);
    for (const item of items) {
      expect(JSON.stringify(item)).not.toContain('"basis"');
      expect(JSON.stringify(item)).not.toContain(SENTINEL);
    }
    expect(JSON.stringify(frozen.snapshot)).not.toContain('"basis"');
    expect(JSON.stringify(frozen.snapshot)).not.toContain(SENTINEL);

    const whole = await readSnapshot(store, frozen.snapshotId);
    if (!whole.ok) throw new Error(whole.problem);
    expect(canonicalJson(whole.snapshot)).toBe(canonicalJson(frozen.snapshot));
    expect((whole.snapshot.level as Rec).groups).toEqual([{ keyTopic: 7 }, { keyTopic: 13 }, { keyTopic: 20 }]);
    expect(recs(whole.snapshot.topics).filter((t) => t.buildsOn).map((t) => [t.code, t.buildsOn])).toEqual([["3-2", ["3-1"]], ["3-8", ["3-7", "2-20"]]]);
    expect(whole.hash).toBe(frozen.hash);
    const request = bookRequest(tag);
    const part = await readBookSnapshot(store, frozen.snapshotId, request.sheets.map((s) => s.sheetId));
    if (!part.ok) throw new Error(part.problem);
    expect(recs(part.snapshot.sheets).map((s) => s.id)).toEqual(request.sheets.map((s) => s.sheetId));

    const drawer = await bookRenderer();
    expect(drawer.identity.typst).toBe(PINS.version);
    const fromFile = built(await buildBook({ snapshot: structuredClone(frozen.snapshot), book: request }, drawer, PART_OF_BOOK));
    const fromStore = built(await buildBook({ snapshot: whole.snapshot, book: request }, drawer, PART_OF_BOOK));
    const fromBookRows = built(await buildBook({ snapshot: part.snapshot, book: request, whole: part.whole }, drawer, PART_OF_BOOK));
    expect(fromStore.record).toEqual(fromFile.record);
    expect(fromBookRows.record).toEqual(fromFile.record);
    expect(fromFile.record.snapshot.hash).toBe(frozen.hash);
    expect(part.hash).toBe(fromFile.record.snapshot.hash);
    for (const other of [fromStore, fromBookRows]) {
      expect(Buffer.from(other.pdf).equals(Buffer.from(fromFile.pdf))).toBe(true);
      expect(other.pages).toHaveLength(fromFile.pages.length);
      other.pages.forEach((page, i) => expect(Buffer.from(page.image).equals(Buffer.from(fromFile.pages[i].image))).toBe(true));
    }

    const write = { levelId, version: 1, name: "other-name-v1", frozenBy: "Test admin", minEngineVersion: "x", contentHash: frozen.hash, manifestHash: frozen.manifestHash, items };
    const rows = await store.readLevel(levelId);
    expect(await store.writeSnapshot({ ...write, expected: String(rows.version) })).toMatchObject({ ok: false, problem: expect.stringContaining("version 1 is taken") });
    expect(await store.writeSnapshot({ ...write, version: 2, expected: "2000-01-01T00:00:00+00:00" })).toMatchObject({ ok: false, problem: expect.stringContaining("changed since it was read") });
    expect(await store.readSnapshots(levelId)).toHaveLength(1);
  }, 120_000);
});
