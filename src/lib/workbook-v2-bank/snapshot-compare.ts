import { SNAPSHOT_ITEM_KINDS, type SnapshotItemKind, type SnapshotManifestEntry } from "./types";

export type ItemChange = "added" | "removed" | "changed";

export interface ChangedItem {
  kind: SnapshotItemKind;
  key: string;
  change: ItemChange;
  from: string | null;
  to: string | null;
}

const RANK = new Map<SnapshotItemKind, number>(SNAPSHOT_ITEM_KINDS.map((kind, i) => [kind, i]));
const idOf = (item: Pick<SnapshotManifestEntry, "kind" | "key">): string => `${item.kind}\u0000${item.key}`;

export function compareSnapshots(older: readonly SnapshotManifestEntry[], newer: readonly SnapshotManifestEntry[]): ChangedItem[] {
  const before = new Map(older.map((item) => [idOf(item), item]));
  const after = new Map(newer.map((item) => [idOf(item), item]));
  const changes: { position: number; item: ChangedItem }[] = [];
  const add = (one: SnapshotManifestEntry, change: ItemChange, from: string | null, to: string | null) =>
    changes.push({ position: one.position, item: { kind: one.kind, key: one.key, change, from, to } });
  for (const [id, item] of after) {
    const was = before.get(id);
    if (!was) add(item, "added", null, item.hash);
    else if (was.hash !== item.hash) add(item, "changed", was.hash, item.hash);
  }
  for (const [id, item] of before) if (!after.has(id)) add(item, "removed", item.hash, null);
  const rank = (one: ChangedItem) => RANK.get(one.kind) ?? 0;
  changes.sort((a, b) => rank(a.item) - rank(b.item) || a.position - b.position || (a.item.key < b.item.key ? -1 : a.item.key > b.item.key ? 1 : 0));
  return changes.map(({ item }) => item);
}
