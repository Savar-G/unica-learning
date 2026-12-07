// Two frozen versions of a level, compared item by item (architecture spec 9.2, UNI-270): a reviewer reads only the items
// whose hash differs. It reads the manifests (bank_snapshot_items without their content), whose hash of each item is the
// SHA-256 of its canonical JSON, so equal hashes are equal content. A change of place alone is not listed: the order of
// a topic's sheets is in the topic's own content, so a reorder shows as a changed topic.
import { SNAPSHOT_ITEM_KINDS, type SnapshotItemKind, type SnapshotManifestEntry } from "./types";

export type ItemChange = "added" | "removed" | "changed";

export interface ChangedItem {
  kind: SnapshotItemKind;
  key: string;
  change: ItemChange;
  /** The hash in the older and in the newer version; null where the item is not there. */
  from: string | null;
  to: string | null;
}

const RANK = new Map<SnapshotItemKind, number>(SNAPSHOT_ITEM_KINDS.map((kind, i) => [kind, i]));
const idOf = (item: Pick<SnapshotManifestEntry, "kind" | "key">): string => `${item.kind}\u0000${item.key}`;

/**
 * Every item added, removed, or with another hash from `older` to `newer`, by kind (the level header, topics, sheets,
 * questions, scenarios, region packs) and then by its place in the version that has it (the newer one if both do).
 */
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
