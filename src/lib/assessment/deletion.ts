import { copyFamilyTests, type FamilyCopyStore } from "./anonymous-copy";

export type RetentionCardState = "clear" | "saved" | "unknown";

export async function withFamilyCardOperation<T>(store: { begin(): Promise<boolean>; end(): Promise<void> }, action: () => Promise<T>): Promise<T> {
  const held = await store.begin();
  const result = await action();
  if (held) await store.end();
  return result;
}

export type FamilyDeletionResult = { state: "deleted"; images: number; copies: number } | { state: "busy" | "excluded" | "plan_start" };

export interface ImageEntry { name: string; folder: boolean }

export const FAMILY_BUCKETS = ["shown-work", "workbook-pages", "scan-photos"] as const;
export type FamilyBucket = (typeof FAMILY_BUCKETS)[number];

export interface FamilyDeletionStore extends FamilyCopyStore {
  listImages(prefix: string, offset: number, limit: number, bucket: FamilyBucket): Promise<ImageEntry[]>;
  removeImages(paths: string[], bucket: FamilyBucket): Promise<void>;
  renew(): Promise<void>;
  removeAuth(): Promise<void>;
  complete(): Promise<void>;
}

export async function removeDeletionImages(store: Pick<FamilyDeletionStore, "renew" | "listImages" | "removeImages">, prefix: string, bucket: FamilyBucket): Promise<number> {
  const read = async () => {
    await store.renew();
    return store.listImages(prefix, 0, 100, bucket);
  };
  let page = await read();
  let removed = 0;
  while (page.length) {
    for (const entry of page) {
      if (!entry.name || entry.name.includes("/") || entry.name === "." || entry.name === "..") throw new Error("Invalid storage name");
    }
    const before = removed;
    const files = page.filter((entry) => !entry.folder);
    if (files.length) {
      await store.renew();
      await store.removeImages(files.map((entry) => `${prefix}/${entry.name}`), bucket);
      removed += files.length;
    }
    for (const folder of page.filter((entry) => entry.folder)) removed += await removeDeletionImages(store, `${prefix}/${folder.name}`, bucket);
    const next = await read();
    if (next.some((entry) => !entry.folder && files.some((file) => file.name === entry.name))
      || (removed === before && next.some((entry) => page.some((old) => old.name === entry.name)))) throw new Error("Storage not empty");
    page = next;
  }
  return removed;
}

export async function deleteFamily(store: FamilyDeletionStore, parentId: string): Promise<{ images: number; copies: number }> {
  parentId = parentId.toLowerCase();
  await store.renew();
  const copies = await copyFamilyTests(store);
  let images = 0;
  for (const bucket of FAMILY_BUCKETS) images += await removeDeletionImages(store, parentId, bucket);
  await store.renew();
  await store.removeAuth();
  await store.complete();
  return { images, copies };
}
