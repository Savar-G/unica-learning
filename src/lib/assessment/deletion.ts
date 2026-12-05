import { copyFamilyTests, type FamilyCopyStore } from "./anonymous-copy";

/** A saved card or an uncertain payment state keeps a family out of automatic deletion. */
export type RetentionCardState = "clear" | "saved" | "unknown";

/** A thrown external operation has an uncertain outcome. Only a settled result releases its own hold. */
export async function withFamilyCardOperation<T>(store: { begin(): Promise<boolean>; end(): Promise<void> }, action: () => Promise<T>): Promise<T> {
  const held = await store.begin();
  const result = await action();
  if (held) await store.end();
  return result;
}

/**
 * `copies`: the copies without names this run wrote (#201); a retry after an earlier run's copies writes 0. `plan_start`: the family is
 * kept, as Stripe may still make a plan for it (#554).
 */
export type FamilyDeletionResult = { state: "deleted"; images: number; copies: number } | { state: "busy" | "excluded" | "plan_start" };

export interface ImageEntry { name: string; folder: boolean }

/**
 * The private Storage buckets that hold a family's files under `<parent id>/`: the whiteboard drawings and the
 * workbook page images and PDFs (#299). A deletion empties the family's folder in each; complete_family_deletion checks
 * the same buckets.
 */
export const FAMILY_BUCKETS = ["shown-work", "workbook-pages", "scan-photos"] as const;
export type FamilyBucket = (typeof FAMILY_BUCKETS)[number];

/**
 * External boundary. The database must freeze writes for this family before this interface is used. The copy half
 * (#201) saves each test's copy without names under the same lease.
 */
export interface FamilyDeletionStore extends FamilyCopyStore {
  listImages(prefix: string, offset: number, limit: number, bucket: FamilyBucket): Promise<ImageEntry[]>;
  removeImages(paths: string[], bucket: FamilyBucket): Promise<void>;
  renew(): Promise<void>;
  /**
   * UNI-345, D-349: every address of the family, lower case: its parent row's and its Auth user's (they can differ when
   * the parent changed the Auth address). Read before Auth goes; a family with no address left has none.
   */
  familyEmails(): Promise<string[]>;
  /**
   * Deletes the open pending report claims (assessment_v2_pending_claims) that hold any of these addresses, so no emailed
   * save link of the family outlives it. Idempotent.
   */
  dropPendingClaims(emails: string[]): Promise<number>;
  removeAuth(): Promise<void>;
  complete(): Promise<void>;
}

/** Drain bounded pages from offset zero. Each removal persists progress and cannot shift an unread offset. */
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
    // A short page is not an end marker. Continue until the exact family folder is empty.
    page = next;
  }
  return removed;
}

/**
 * Idempotent ordered deletion. A failed step leaves the durable request for a later retry. The copy without names
 * comes first (#201): nothing is removed until the database confirms a copy of every test of the frozen family, so a
 * failed copy stops the deletion. A retry finds the saved copies and writes none twice.
 */
export async function deleteFamily(store: FamilyDeletionStore, parentId: string): Promise<{ images: number; copies: number }> {
  parentId = parentId.toLowerCase();
  await store.renew();
  const copies = await copyFamilyTests(store);
  let images = 0;
  for (const bucket of FAMILY_BUCKETS) images += await removeDeletionImages(store, parentId, bucket);
  await store.renew();
  // The addresses are read before Auth goes (the parent row and the Auth user are both gone after). The drop runs before
  // Auth and again after it: a send recorded in between (assessment_v2_record_report_claim's deletion fence refuses it
  // since migration 20261205230000; the second drop covers what no fence saw) cannot outlive the family.
  const emails = await store.familyEmails();
  await store.dropPendingClaims(emails);
  await store.removeAuth();
  await store.dropPendingClaims(emails);
  await store.complete();
  return { images, copies };
}
