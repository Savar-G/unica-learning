import { assembleSnapshot, hashOf } from "./snapshot-items";
import type { BankStore, SnapshotItemRow, SnapshotManifestEntry, SnapshotMeta } from "./types";

export interface WholeSnapshot { id: string; hash: string; partHash: string }

export type SnapshotRead =
  | { ok: true; meta: SnapshotMeta; snapshot: Record<string, unknown>; hash: string; whole: WholeSnapshot }
  | { ok: false; problem: string; notFound?: true };

const found = (meta: SnapshotMeta, snapshot: Record<string, unknown>, partHash: string): SnapshotRead =>
  ({ ok: true, meta, snapshot, hash: meta.content_hash, whole: { id: meta.name, hash: meta.content_hash, partHash } });

const missing = (snapshotId: string): SnapshotRead => ({ ok: false, problem: `There is no snapshot "${snapshotId}".`, notFound: true });

export async function readSnapshot(store: BankStore, snapshotId: string): Promise<SnapshotRead> {
  const meta = await store.readSnapshotMeta(snapshotId);
  if (!meta) return missing(snapshotId);
  return checkedSnapshot(meta, await store.readSnapshotItems(snapshotId));
}

function checkedSnapshot(meta: SnapshotMeta, items: SnapshotItemRow[]): SnapshotRead {
  const assembled = assembleSnapshot(meta, items);
  return assembled.ok ? found(meta, assembled.snapshot, meta.content_hash) : assembled;
}

export async function readSnapshotGroup(store: BankStore, ids: string[]): Promise<SnapshotRead[]> {
  if (!store.readSnapshotBatch) {
    const reads: SnapshotRead[] = [];
    for (const id of ids) reads.push(await readSnapshot(store, id));
    return reads;
  }
  const rows = await store.readSnapshotBatch([...new Set(ids)]);
  return ids.map(id => {
    const row = rows.get(id);
    return row ? checkedSnapshot(row.meta, row.items) : missing(id);
  });
}

const bookRows = (store: BankStore, snapshotId: string, sheetIds: readonly string[], signal?: AbortSignal): Promise<[SnapshotItemRow[], SnapshotManifestEntry[]]> =>
  Promise.all([store.readSnapshotItems(snapshotId, sheetIds, signal), store.readSnapshotManifest(snapshotId, signal)]);

export async function readBookSnapshot(store: BankStore, snapshotId: string, sheetIds: readonly string[]): Promise<SnapshotRead> {
  const meta = await store.readSnapshotMeta(snapshotId);
  if (!meta) return missing(snapshotId);
  const [items, manifest] = await bookRows(store, snapshotId, sheetIds);
  const assembled = assembleSnapshot(meta, items, { sheetIds, manifest });
  return assembled.ok ? found(meta, assembled.snapshot, hashOf(assembled.snapshot)) : assembled;
}

export interface BookReadRecord {
  httpStatus: number;
  snapshotId: string;
  sheetCount: number;
  rowCount: number;
  payloadBytes: number;
  totalMs: number;
  parts: { snapshotMetaMs: number; itemsReadMs: number; assembleMs: number; overheadMs: number };
}

export type TimedBookRead =
  | { ok: true; record: BookReadRecord; snapshot: Record<string, unknown> }
  | { ok: false; httpStatus: 404 | 422; problem: string };

export async function timedBookRead(store: BankStore, snapshotId: string, sheetIds: readonly string[], clock: () => number, signal?: AbortSignal): Promise<TimedBookRead> {
  const started = clock();
  const meta = await store.readSnapshotMeta(snapshotId, signal);
  if (!meta) return { ok: false, httpStatus: 404, problem: `There is no snapshot "${snapshotId}".` };
  const metaRead = clock();
  const [items, manifest] = await bookRows(store, snapshotId, sheetIds, signal);
  const itemsRead = clock();
  const payloadBytes = Buffer.byteLength(JSON.stringify(items)) + Buffer.byteLength(JSON.stringify(manifest));
  const assembled = assembleSnapshot(meta, items, { sheetIds, manifest });
  if (!assembled.ok) return { ok: false, httpStatus: 422, problem: assembled.problem };
  const done = clock();
  const totalMs = Math.max(0, Math.ceil(done - started));
  const steps = { snapshotMetaMs: Math.floor(metaRead - started), itemsReadMs: Math.floor(itemsRead - metaRead), assembleMs: Math.floor(done - itemsRead) };
  const overheadMs = totalMs - steps.snapshotMetaMs - steps.itemsReadMs - steps.assembleMs;
  return {
    ok: true,
    snapshot: assembled.snapshot,
    record: { httpStatus: 200, snapshotId, sheetCount: sheetIds.length, rowCount: items.length, payloadBytes, totalMs, parts: { ...steps, overheadMs } },
  };
}
