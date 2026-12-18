import { copyFamilyTests, type FamilyCopyStore } from "@/lib/assessment/anonymous-copy";
import { removeDeletionImages, type FamilyBucket, type FamilyDeletionStore } from "@/lib/assessment/deletion";

export interface ChildDeletionStore extends FamilyCopyStore, Pick<FamilyDeletionStore, "renew" | "listImages" | "removeImages"> {
  roots(): Promise<{ bucket: FamilyBucket; prefix: string }[]>;
  complete(): Promise<void>;
}

export async function deleteChild(store: ChildDeletionStore): Promise<{ images: number; copies: number }> {
  await store.renew();
  const copies = await copyFamilyTests(store);
  let images = 0;
  for (const root of await store.roots()) images += await removeDeletionImages(store, root.prefix, root.bucket);
  await store.renew();
  await store.complete();
  return { images, copies };
}
