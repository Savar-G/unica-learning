// Reviews and snapshots in memory, with the rules of migrations 20261127205833_bank_freeze_snapshots,
// 20261127224116_bank_freeze_review_repair, 20261127231335_bank_freeze_integrity and 20261203120000_bank_freeze_ladder: every table is insert only, a
// snapshot item never holds `basis`, a review names the current revision of a live item, and a snapshot write is refused
// (and writes nothing) for a stale read, a version that is not the next one, an item that is not approved at its current
// revision, a ladder that breaks a rule, items that are not exactly the items of the working copy, or a hash that is not the hash of the content. Each write checks and writes with no await in between, as the level lock of
// bank_freeze_level does, so two concurrent writes cannot both take one version.
import { ladderStoreProblem } from "./ladder";
import { latestReviewOf, liveItems, storyRegionProblem } from "./reviews";
import { frozenItems, frozenSnapshot, holdsBasis, itemsThatDiffer, snapshotWriteProblem } from "./snapshot-items";
import type { BankStore, LevelRows, NewReview, ReviewKind, ReviewResult, ReviewRow, SnapshotItemRow, SnapshotMeta, SnapshotWrite, SnapshotWriteResult } from "./types";

export interface MemorySnapshotTables {
  reviews: ReviewRow[];
  snapshots: Map<string, SnapshotMeta>;
  snapshotItems: Map<string, readonly SnapshotItemRow[]>;
}

type SnapshotMethods = Pick<BankStore, "readReviews" | "addReview" | "readSnapshots" | "readSnapshotMeta" | "readSnapshotItems" | "readSnapshotManifest" | "writeSnapshot">;

const copy = <T>(value: T): T => structuredClone(value);
/** A frozen copy: what goes into an insert-only table can never change. */
function frozen<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const one of Object.values(value)) frozen(one);
    Object.freeze(value);
  }
  return value;
}
const NON_SHEET = new Set(["level", "topic", "question", "scenario", "region_pack"]);
const LEVEL_NAME = /^[1-9]\d?$/;

/** Reads of the working copy that answer at once (no await), so each write checks the rows it writes against. */
export interface WorkingCopyReads {
  rowsOf: (levelId: string) => LevelRows;
  versionOf: (levelId: string) => string | null;
  /** The current revision of an item that is not retired, or null. */
  liveRevision: (levelId: string, kind: ReviewKind, key: string) => number | null;
}

export function memorySnapshotStore(tables: MemorySnapshotTables, { rowsOf, versionOf, liveRevision }: WorkingCopyReads, uuid: () => string): SnapshotMethods {
  let reviews = 0;
  let frozenAt = 0;

  const writeSnapshot = async (write: SnapshotWrite): Promise<SnapshotWriteResult> => {
    const { levelId } = write;
    const current = versionOf(levelId);
    if (current === null) throw new Error(`bank level ${levelId}: there is no such level`);
    if (current !== write.expected) return { ok: false, problem: `bank level ${levelId}: it changed since it was read` };
    const next = [...tables.snapshots.values()].filter((s) => s.level_id === levelId).reduce((top, s) => Math.max(top, s.version), 0) + 1;
    if (write.version !== next) return { ok: false, problem: `bank level ${levelId}: version ${write.version} is taken or skipped; the next version is ${next}` };
    const rows = rowsOf(levelId);
    if (!LEVEL_NAME.test(rows.level?.display_name ?? "")) return { ok: false, problem: `bank level ${levelId}: its name must be a number from 1 to 99` };
    const regionProblem = storyRegionProblem(rows);
    if (regionProblem) return { ok: false, problem: regionProblem };
    const latestReview = latestReviewOf(tables.reviews.filter((r) => r.level_id === levelId));
    const liveRows = liveItems(rows);
    const unapproved = liveRows.filter((item) => latestReview(item)?.decision !== "approved");
    if (unapproved.length > 0) {
      return { ok: false, problem: `bank level ${levelId}: these items are not approved at their current revision: ${unapproved.map((i) => `${i.kind} "${i.key}" (revision ${i.revision})`).join(", ")}` };
    }
    const ladder = ladderStoreProblem(levelId, frozenSnapshot(rows, write.name) ?? {});
    if (ladder) return { ok: false, problem: ladder };
    const live = new Set(liveRows.map((item) => `${item.kind}/${item.key}`));
    const given = new Set(write.items.filter((item) => item.kind !== "level" && item.kind !== "topic").map((item) => `${item.kind}/${item.key}`));
    const mismatch = [...live].filter((k) => !given.has(k)).concat([...given].filter((k) => !live.has(k)));
    if (mismatch.length > 0) return { ok: false, problem: `bank level ${levelId}: the snapshot items do not match the working copy: ${mismatch.join(", ")}` };
    if (write.items.some((item) => holdsBasis(item.content))) throw new Error('new row for relation "bank_snapshot_items" violates check constraint "bank_snapshot_items_content_check"');
    const differ = itemsThatDiffer(frozenItems(rows, write.name) ?? [], write.items);
    if (differ.length > 0) return { ok: false, problem: `bank level ${levelId}: the content of these snapshot items is not the approved working copy: ${differ.join(", ")}` };
    const hashes = snapshotWriteProblem(write);
    if (hashes) return { ok: false, problem: `bank level ${levelId}: ${hashes}` };
    const keys = new Set(write.items.map((item) => `${item.kind}/${item.key}`));
    if (keys.size !== write.items.length) throw new Error('duplicate key value violates unique constraint "bank_snapshot_items_pkey"');
    if ([...tables.snapshots.values()].some((s) => s.name === write.name)) throw new Error('duplicate key value violates unique constraint "bank_snapshots_name_key"');
    const id = uuid();
    tables.snapshots.set(id, frozen({
      id, level_id: levelId, version: next, name: write.name, content_hash: write.contentHash, manifest_hash: write.manifestHash,
      min_engine_version: write.minEngineVersion, item_count: write.items.length, frozen_by: write.frozenBy, frozen_at: new Date(Date.UTC(2026, 10, 27, 0, 0, ++frozenAt)).toISOString(),
    }));
    tables.snapshotItems.set(id, frozen(copy(write.items)));
    return { ok: true, snapshotId: id, version: next };
  };

  const addReview = async (review: NewReview): Promise<ReviewResult> => {
    if (liveRevision(review.level_id, review.item_kind, review.item_key) !== review.revision) {
      return { ok: false, problem: `bank level ${review.level_id}: ${review.item_kind} "${review.item_key}" is not a live item at revision ${review.revision}, so the review is refused` };
    }
    const row = frozen({ ...copy(review), id: ++reviews, created_at: new Date(Date.UTC(2026, 10, 27, 0, 0, reviews)).toISOString() });
    tables.reviews.push(row);
    return { ok: true, review: copy(row) };
  };

  return {
    readReviews: async (levelId) => tables.reviews.filter((r) => r.level_id === levelId).map(copy),
    addReview,
    readSnapshots: async (levelId) => [...tables.snapshots.values()].filter((s) => s.level_id === levelId).sort((a, b) => a.version - b.version).map(copy),
    readSnapshotMeta: async (snapshotId) => copy(tables.snapshots.get(snapshotId) ?? null),
    readSnapshotItems: async (snapshotId, sheetIds) => {
      const items = tables.snapshotItems.get(snapshotId) ?? [];
      const wanted = sheetIds ? new Set(sheetIds) : null;
      return items.filter((item) => !wanted || NON_SHEET.has(item.kind) || wanted.has(item.key)).map(copy);
    },
    readSnapshotManifest: async (snapshotId) => (tables.snapshotItems.get(snapshotId) ?? []).map(({ kind, key, position, hash }) => ({ kind, key, position, hash })),
    writeSnapshot,
  };
}
