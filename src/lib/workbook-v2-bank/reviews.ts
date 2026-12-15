// Reviews of the working copy (architecture spec 9.2): an approval belongs to one exact revision of a sheet, question,
// scenario or region pack. An edit makes a new revision (import-draft.ts), which needs a new approval. A freeze needs the
// latest review of the current revision of every sheet that is not retired to be an approval. A word problem (question),
// scenario or region pack has no screen of its own (UNI-404): it counts as approved when every live sheet that draws on
// it (story-uses.ts) has a current approval, either on pages whose hash is the current one (they showed this revision of
// the item) or, for an approval recorded with no hash, together with an approval of the item's own current revision.
// A rejection or request for changes of the item's own current revision still refuses it. An item that no live sheet
// draws on is not part of the freeze at all. bank_freeze_level_v2 checks the same rule again inside its transaction. A
// sheet approval made on the review page also names the hash of the page inputs that the reviewer saw (sheet-inputs.ts):
// it counts only while the inputs give that hash (or the hash recorded before UNI-404, while the inputs still give it:
// acceptedInputsOf), since a word problem that a sheet draws can change without a new sheet revision. The hash covers
// only what the sheet draws on, so an edit of an item no sheet draws on makes no approval stale. bank_freeze_level_v2
// cannot draw, so it does not check the hash; its stale-read check makes it write only the rows that this check read. A page decision also names the level
// version that its hash was checked against, and the store refuses it when the level changed before the write.
import { acceptedInputsOf, INPUTS_HASH } from "./sheet-inputs";
import { storyUses, type StoryUses } from "./story-uses";
import type { BankStore, LevelRows, NewReview, ReviewKind, ReviewResult, ReviewRow } from "./types";
import { REVIEW_DECISIONS, REVIEW_KINDS } from "./types";

/** An item that a freeze copies, at its current revision. */
export interface LiveItem { kind: ReviewKind; key: string; revision: number }

const LABELS: Record<ReviewKind, string> = { sheet: "Sheet", question: "Question", scenario: "Scenario", region_pack: "Region pack" };
const ITEM_KEY = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
/** The key of one decision request, made by the page (crypto.randomUUID). */
export const REQUEST_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The refusal of a request key that a stored decision has, when the request is not that decision. */
export const REQUEST_USED = "This request key was used for another decision, note or set of pages. Reload the sheet to see what was saved, then decide again.";

/**
 * True when a stored page decision is the decision of this request in full: level, sheet, revision, reviewer, decision,
 * note and inputs hash. Only then does a retry with the same request key answer the stored decision.
 */
export const isSameDecision = (stored: ReviewRow, review: Omit<NewReview, "level_version" | "request_key">): boolean =>
  stored.level_id === review.level_id && stored.item_kind === review.item_kind && stored.item_key === review.item_key && stored.revision === review.revision
  && stored.reviewer === review.reviewer && stored.decision === review.decision && stored.comment === review.comment && stored.inputs_hash === review.inputs_hash;
const notRetired = <T extends { status: string }>(rows: readonly T[]): T[] => rows.filter((row) => row.status !== "retired");

/** Every item of the level that is not retired, with its current revision. */
export function liveItems(rows: LevelRows): LiveItem[] {
  return [
    ...notRetired(rows.sheets).map((r) => ({ kind: "sheet" as const, key: r.sheet_id, revision: r.revision })),
    ...notRetired(rows.questions).map((r) => ({ kind: "question" as const, key: r.id, revision: r.revision })),
    ...notRetired(rows.scenarios).map((r) => ({ kind: "scenario" as const, key: r.id, revision: r.revision })),
    ...notRetired(rows.regionPacks).map((r) => ({ kind: "region_pack" as const, key: r.id, revision: r.revision })),
  ];
}

const itemKey = (kind: string, key: string) => `${kind}/${key}`;

/** The reviews of each item, the latest first. */
function reviewsByItem(reviews: readonly ReviewRow[]): Map<string, ReviewRow[]> {
  const byItem = new Map<string, ReviewRow[]>();
  for (const review of [...reviews].sort((a, b) => b.id - a.id)) {
    const key = itemKey(review.item_kind, review.item_key);
    byItem.set(key, [...(byItem.get(key) ?? []), review]);
  }
  return byItem;
}

/** The latest review of each current revision, with one index per level. */
export function latestReviewOf(reviews: readonly ReviewRow[]): (item: LiveItem) => ReviewRow | undefined {
  const byItem = reviewsByItem(reviews);
  return (item) => byItem.get(itemKey(item.kind, item.key))?.find((r) => r.revision === item.revision);
}

/**
 * The items that a full freeze copies, at their current revision: every live sheet, and every word problem, scenario and
 * region pack that a live sheet draws on. The others stay in the working copy and never reach the snapshot.
 */
export function freezeItems(rows: LevelRows, uses: StoryUses = storyUses(rows)): LiveItem[] {
  return liveItems(rows).filter((item) => item.kind === "sheet" || uses.isUsed(item.kind, item.key));
}

/**
 * Why a freeze of these rows needs a default region first, or null: it copies a word problem, scenario or region pack and
 * the level names no default region. `items` are the items that the freeze copies (freezeItems; every live item for the
 * freeze of bank_freeze_level, which deployed code from before UNI-404 still calls).
 */
export function storyRegionProblem(rows: LevelRows, items: readonly LiveItem[] = freezeItems(rows)): string | null {
  if (rows.level?.default_region !== null || !items.some((item) => item.kind !== "sheet")) return null;
  return `For level "${rows.level.id}", set a default region or retire its questions, scenarios and region packs before it can freeze.`;
}

/**
 * An approval made on pages that have changed since: its hash is not a hash of the current inputs (acceptedInputsOf: the
 * inputs hash, or a hash recorded before UNI-404 that the rows still give). The freeze and the review page use this one
 * rule. An approval with no hash (one recorded outside the page) is not stale.
 */
export const isStaleApproval = (review: Pick<ReviewRow, "decision" | "inputs_hash">, currentHashes: string | null | readonly string[]): boolean =>
  review.decision === "approved" && review.inputs_hash != null
  && !(typeof currentHashes === "string" || currentHashes === null ? [currentHashes] : currentHashes).includes(review.inputs_hash);

/** The most sheet ids that one problem names; the rest are counted. */
const MOST_NAMED = 5;
const namedSheets = (ids: readonly string[]): string => {
  const sorted = [...ids].sort();
  const shown = sorted.slice(0, MOST_NAMED).map((id) => `"${id}"`).join(", ");
  return sorted.length > MOST_NAMED ? `${shown} and ${sorted.length - MOST_NAMED} more` : shown;
};

/** An item that a freeze copies, with the problem that stops the freeze for it, or null when it counts as approved. */
export interface ItemApproval { item: LiveItem; problem: string | null }

/**
 * Each item that a full freeze copies (freezeItems), with why it does not count as approved at its current revision.
 * A sheet needs its own latest review to be an approval whose hash, if it names one, is the hash of the current pages.
 * A word problem, scenario or region pack needs every live sheet that draws on it to have such an approval, and an
 * approval with no hash counts for it only with an approval of the item's own current revision.
 */
export function itemApprovals(rows: LevelRows, reviews: readonly ReviewRow[]): ItemApproval[] {
  const byItem = reviewsByItem(reviews);
  const inputsOf = acceptedInputsOf(rows);
  const uses = storyUses(rows);
  const items = freezeItems(rows, uses);
  const revisionOf = new Map(items.filter((item) => item.kind === "sheet").map((item) => [item.key, item.revision]));
  const latestOf = (kind: ReviewKind, key: string, revision: number | undefined) => byItem.get(itemKey(kind, key))?.find((r) => r.revision === revision);
  const sheetProblem = (item: LiveItem, name: string): string | null => {
    const all = byItem.get(itemKey(item.kind, item.key)) ?? [];
    const latest = all.find((r) => r.revision === item.revision);
    if (latest && isStaleApproval(latest, inputsOf(item.key))) {
      return `${name} (revision ${item.revision}) was approved by ${latest.reviewer} on pages that have changed since (a word problem, scenario or region pack it draws from, or its level or topic): open the sheet again and decide.`;
    }
    if (latest?.decision === "approved") return null;
    if (latest) return `${name} (revision ${item.revision}) ${latest.decision === "rejected" ? "was rejected" : "needs changes, asked"} by ${latest.reviewer}: fix it, then approve revision ${item.revision}.`;
    const older = all.find((r) => r.revision < item.revision && r.decision === "approved");
    if (older) return `${name} was approved at revision ${older.revision} and changed to revision ${item.revision} since: approve revision ${item.revision}.`;
    return `${name} (revision ${item.revision}) is not approved.`;
  };
  return items.map((item) => {
    const name = `${LABELS[item.kind]} "${item.key}"`;
    if (item.kind === "sheet") return { item, problem: sheetProblem(item, name) };
    const own = latestOf(item.kind, item.key, item.revision);
    if (own && own.decision !== "approved") {
      return { item, problem: `${name} (revision ${item.revision}) ${own.decision === "rejected" ? "was rejected" : "needs changes, asked"} by ${own.reviewer}: fix it, then approve revision ${item.revision}.` };
    }
    const uncovered = uses.sheetsUsing(item.kind, item.key).filter((sheetId) => {
      const approval = latestOf("sheet", sheetId, revisionOf.get(sheetId));
      if (approval?.decision !== "approved" || isStaleApproval(approval, inputsOf(sheetId))) return true;
      return approval.inputs_hash == null && own?.decision !== "approved";
    });
    return {
      item,
      problem: uncovered.length === 0 ? null
        : `${name} (revision ${item.revision}) counts as approved only when every live sheet that draws on it is approved on pages that show this revision, and these are not: ${namedSheets(uncovered)}. Open them on the review page and approve them.`,
    };
  });
}

/**
 * The items that bank_freeze_level_v2 refuses as not approved, at their current revision (the memory store runs the same
 * rule): the rule of itemApprovals without the inputs hashes, which the database cannot compute. A sheet approval that
 * names a hash counts there; freezeLevel has checked that hash against the rows, and the stale-read check makes the
 * database write only those rows.
 */
export function unapprovedInStore(rows: LevelRows, reviews: readonly ReviewRow[]): LiveItem[] {
  const latest = latestReviewOf(reviews);
  const uses = storyUses(rows);
  const items = freezeItems(rows, uses);
  const sheets = new Map(items.filter((item) => item.kind === "sheet").map((item) => [item.key, item]));
  return items.filter((item) => {
    const own = latest(item);
    if (item.kind === "sheet") return own?.decision !== "approved";
    if (own && own.decision !== "approved") return true;
    return uses.sheetsUsing(item.kind, item.key).some((sheetId) => {
      const sheet = sheets.get(sheetId);
      const approval = sheet ? latest(sheet) : undefined;
      return approval?.decision !== "approved" || (approval.inputs_hash == null && own?.decision !== "approved");
    });
  });
}

/** One problem in plain words for each item that is not approved at its current revision; none when the level may freeze. */
export function approvalProblems(rows: LevelRows, reviews: readonly ReviewRow[]): string[] {
  return itemApprovals(rows, reviews).flatMap(({ problem }) => (problem ? [problem] : []));
}

/**
 * Why a review of these rows cannot be recorded, or null: the level does not have the item, the item is retired, the
 * revision is not the current one, or a sheet's inputs hash is not the hash of these rows. The review page checks its
 * pages against the same rows with this rule (actions.ts), so a page check can never pass on rows the write does not use.
 */
export function rowsProblem(rows: LevelRows, review: Pick<NewReview, "level_id" | "item_kind" | "item_key" | "revision" | "inputs_hash">): string | null {
  if (rows.level?.id !== review.level_id) return `There is no bank level "${review.level_id}".`;
  const name = `${LABELS[review.item_kind]} "${review.item_key}"`;
  const item = liveItems(rows).find((one) => one.kind === review.item_kind && one.key === review.item_key);
  if (!item) return `${name} is not an item of level "${review.level_id}" that is not retired.`;
  if (item.revision !== review.revision) return `${name} is at revision ${item.revision}, not revision ${review.revision}: review the current revision.`;
  if (review.inputs_hash != null && !acceptedInputsOf(rows)(review.item_key).includes(review.inputs_hash)) {
    return `The pages of ${name.toLowerCase()} have changed since they were shown (a word problem, scenario or region pack it draws from, or its level or topic): reload the sheet and decide again.`;
  }
  return null;
}

/**
 * Records a review of one item. It refuses an item that the level does not have, a retired item, and a revision that is
 * not the current one: an approval of an old revision would never count. The store checks the same rule again under the
 * lock of the level, so an edit between this read and the write cannot make the review count for other content. `read`
 * is a read of the level that the caller has checked already (the pages of an approval): the review is checked and
 * written against those rows and their level version, and the level is not read again.
 */
export async function reviewItem(store: BankStore, review: NewReview, read?: LevelRows): Promise<ReviewResult> {
  if (!(REVIEW_KINDS as readonly string[]).includes(review.item_kind)) return { ok: false, problem: `"${review.item_kind}" is not a kind of item that is reviewed.` };
  if (!(REVIEW_DECISIONS as readonly string[]).includes(review.decision)) return { ok: false, problem: `A review is "approved", "changes_requested" or "rejected", not "${review.decision}".` };
  if (!ITEM_KEY.test(review.item_key)) return { ok: false, problem: `"${review.item_key}" is not the id of an item.` };
  const reviewer = review.reviewer.trim();
  if (reviewer.length === 0 || reviewer.length > 200) return { ok: false, problem: "A review names its reviewer, in 1 to 200 characters." };
  if (review.comment !== null && review.comment.length > 4000) return { ok: false, problem: "A comment has 4,000 characters at most." };
  if (review.inputs_hash != null && (review.item_kind !== "sheet" || !INPUTS_HASH.test(review.inputs_hash))) return { ok: false, problem: "Only a sheet's review names the hash of its pages, in 64 hex digits." };
  if (review.inputs_hash != null && !REQUEST_KEY.test(review.request_key ?? "")) return { ok: false, problem: "A decision on the pages of a sheet names the key of its request." };
  const rows = read ?? await store.readLevel(review.level_id);
  const problem = rowsProblem(rows, review);
  if (problem) return { ok: false, problem };
  // The level version of the rows that the hash was checked against: the store refuses the decision if it has changed.
  return store.addReview({ ...review, reviewer, level_version: review.inputs_hash != null ? rows.version : null });
}
