import { freezeContract, quickRenderer, type Rec, freshTag, levelOf } from "./freeze-contract.fixtures";
import { expect, it } from "vitest";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import { canonicalJson } from "@/lib/workbook-v2/hash";
import { freezeLevel } from "./freeze-level";
import { approveAll, fullLevelDraft, QUICK_FREEZE, sheetIdOf, withSentinelNotes } from "./freeze.fixtures";
import { draftFromRows } from "./draft";
import { importDraft } from "./import-draft";
import { assembleSnapshot, hashOf, manifestHash, snapshotItems } from "./snapshot-items";
import { readSnapshot } from "./snapshot-read";
import type { BankStore, SnapshotMeta } from "./types";

const level = (snapshot: unknown) => (snapshot as { level: Rec }).level;

async function frozenWith(store: BankStore, regionalSpelling: boolean) {
  const tag = freshTag();
  const draft = withSentinelNotes(fullLevelDraft(tag));
  if (regionalSpelling) level(draft).regionalSpelling = true;
  const imported = await importDraft(draft, store);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
  const levelId = levelOf(draft);
  await approveAll(store, levelId);
  const rows = await store.readLevel(levelId);
  const frozen = await freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
  if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
  const whole = await readSnapshot(store, frozen.snapshotId);
  if (!whole.ok) throw new Error(whole.problem);
  return { tag, rows, frozen, whole };
}

freezeContract((makeStore) => {
  it("keeps a level's regional spelling opt-in through import, rows, freeze, stored items and the read back snapshot", async () => {
    const { store } = makeStore();
    const { tag, rows, frozen, whole } = await frozenWith(store, true);
    expect(level(draftFromRows(rows)).regionalSpelling).toBe(true);
    expect(level(frozen.snapshot).regionalSpelling).toBe(true);
    expect(level(whole.snapshot).regionalSpelling).toBe(true);
    expect(canonicalJson(whole.snapshot)).toBe(canonicalJson(frozen.snapshot));
    expect(whole.hash).toBe(frozen.hash);

    const book = (snapshot: unknown, region: string) => planBook({ snapshot, book: {
      bookId: `qa-regional-${region}`, childId: "invented-child", region,
      sheets: [{ sheetId: sheetIdOf(tag, 1, 1), attempt: 1, startsDay: true, qr: { front: "qa-front", back: "qa-back" } }],
    } });
    for (const region of ["CA", "US"]) {
      const made = book(whole.snapshot, region);
      if (!made.ok) throw new Error(made.problems.join("\n"));
      expect(made.source.snapshot.level.regionalSpelling).toBe(true);
      expect(made.source.region).toBe(region);
    }
  });

  it("freezes a level that does not opt in exactly as before, with no opt-in field anywhere", async () => {
    const { store } = makeStore();
    const { rows, frozen, whole } = await frozenWith(store, false);
    expect(Object.hasOwn(level(draftFromRows(rows)), "regionalSpelling")).toBe(false);
    expect(Object.hasOwn((rows.level?.config.draft ?? {}) as Rec, "regionalSpelling")).toBe(false);
    expect(Object.hasOwn(level(frozen.snapshot), "regionalSpelling")).toBe(false);
    expect(Object.hasOwn(level(whole.snapshot), "regionalSpelling")).toBe(false);
  });
});

it("serializes the opt-in into the level header item and assembles it back unchanged", () => {
  const snapshot = { id: "qa-level-8-v1", level: { id: "qa-level-8", name: "8", regionalSpelling: true }, topics: [], sheets: [] };
  const items = snapshotItems(snapshot);
  expect(items[0]).toMatchObject({ kind: "level", content: { level: { regionalSpelling: true } } });
  const meta: SnapshotMeta = {
    id: "qa-snapshot", level_id: "qa-level-8", version: 1, name: "qa-level-8-v1", content_hash: hashOf(snapshot), manifest_hash: manifestHash(items),
    min_engine_version: "0.0.0", item_count: items.length, frozen_by: "Test admin", frozen_at: "", scope: "full",
  };
  const again = assembleSnapshot(meta, JSON.parse(JSON.stringify(items)));
  if (!again.ok) throw new Error(again.problem);
  expect(level(again.snapshot).regionalSpelling).toBe(true);
  expect(canonicalJson(again.snapshot)).toBe(canonicalJson(snapshot));
  const dropped = items.map(item => (item.kind === "level" ? { ...item, content: { ...item.content, level: { id: "qa-level-8", name: "8" } } } : item));
  expect(assembleSnapshot(meta, dropped)).toMatchObject({ ok: false });
});
