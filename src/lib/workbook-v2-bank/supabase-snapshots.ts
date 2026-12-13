// Reviews and snapshots in Supabase (migrations 20261127205833_bank_freeze_snapshots, 20261127231335_bank_freeze_integrity;
// page decisions with their inputs hash: 20261205230126_bank_sheet_review; the scope of a snapshot:
// 20261207200000_bank_test_only_freeze; the freeze of the word problems in use: 20261213193612_bank_freeze_story_dependencies).
// The tables are insert only and service-only; the service role only reads snapshots, and bank_freeze_level_v2 writes one
// in one transaction. bank_freeze_level stays for the code deployed before UNI-404, which writes every live item; this
// code never calls it, so a database without bank_freeze_level_v2 refuses the freeze instead of applying the old rules. Item reads page past PostgREST's 1,000-row cap, and a caller's signal stops them.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database";
import { isSameDecision, REQUEST_USED } from "./reviews";
import type { BankStore, JsonObject, ReviewDecision, ReviewKind, ReviewResult, ReviewRow, SnapshotItemKind, SnapshotItemRow, SnapshotManifestEntry, SnapshotMeta, SnapshotScope, SnapshotWriteResult } from "./types";
import { REVIEW_DECISIONS, REVIEW_KINDS, SNAPSHOT_ITEM_KINDS, SNAPSHOT_SCOPES } from "./types";

type SnapshotMethods = Pick<BankStore, "readReviews" | "addReview" | "readSnapshots" | "readSnapshotsForLevels" | "readSnapshotBatch" | "readSnapshotMeta" | "readSnapshotItems" | "readSnapshotManifest" | "writeSnapshot">;
type Page<T> = (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
type AllPages = <T>(what: string, page: Page<T>, signal?: AbortSignal) => Promise<T[]>;

const SNAPSHOT_BATCH_SIZE = 16;
const SNAPSHOT_COLUMNS = "id, level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by, frozen_at, scope";
const ITEM_COLUMNS = "kind, key, position, content, hash";
const MANIFEST_COLUMNS = "kind, key, position, hash";
const NON_SHEET_KINDS = SNAPSHOT_ITEM_KINDS.filter((kind) => kind !== "sheet");

/**
 * A refusal of bank_freeze_level_v2 (a stale read, a taken version, an item not approved, or items that are not the working
 * copy) or of a review insert (an item that is not live at that revision).
 */
const REFUSED = "PT409";
/** PostgREST's answer for a function that the database does not have. */
const NO_FUNCTION = "PGRST202";
/** The freeze function of UNI-404 (20261213193612_bank_freeze_story_dependencies). */
export const FREEZE_FUNCTION = "bank_freeze_level_v2";

function oneOf<T extends string>(list: readonly T[], value: string, what: string): T {
  if ((list as readonly string[]).includes(value)) return value as T;
  throw new Error(`bank read: unknown ${what} "${value}"`);
}

const isObject = (value: Json): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);

type SnapshotRecord = Omit<SnapshotMeta, "scope"> & { scope: string };
const metaOf = (row: SnapshotRecord): SnapshotMeta => ({ ...row, scope: oneOf<SnapshotScope>(SNAPSHOT_SCOPES, row.scope, "snapshot scope") });

interface ItemRecord { kind: string; key: string; position: number; content: Json; hash: string }
function itemOf(row: ItemRecord): SnapshotItemRow {
  if (!isObject(row.content)) throw new Error(`bank read: snapshot item ${row.kind} "${row.key}" is not an object`);
  return { kind: oneOf<SnapshotItemKind>(SNAPSHOT_ITEM_KINDS, row.kind, "item kind"), key: row.key, position: row.position, content: row.content, hash: row.hash };
}
const entryOf = (row: Omit<ItemRecord, "content">): SnapshotManifestEntry =>
  ({ kind: oneOf<SnapshotItemKind>(SNAPSHOT_ITEM_KINDS, row.kind, "item kind"), key: row.key, position: row.position, hash: row.hash });

/** The query with the caller's signal, so an abort stops the request that is running. */
const stoppable = <Q extends { abortSignal(signal: AbortSignal): Q }>(query: Q, signal?: AbortSignal): Q => (signal ? query.abortSignal(signal) : query);

interface ReviewRecord { id: number; level_id: string; item_kind: string; item_key: string; revision: number; reviewer: string; decision: string; comment: string | null; created_at: string }
const reviewOf = (row: ReviewRecord): ReviewRow => ({
  ...row, item_kind: oneOf<ReviewKind>(REVIEW_KINDS, row.item_kind, "review kind"), decision: oneOf<ReviewDecision>(REVIEW_DECISIONS, row.decision, "decision"),
});

const REVIEW_COLUMNS = "id, level_id, item_kind, item_key, revision, reviewer, decision, comment, created_at";
/** A review with the hash of its page decision, in one query, so a decision is never read without its hash. */
const REVIEW_WITH_HASH = `${REVIEW_COLUMNS}, bank_sheet_decisions(inputs_hash)`;
/** A page decision as its review: both rows are written in one statement, so they have the same time (now()). */
const DECISION_COLUMNS = "review_id, level_id, sheet_id, revision, reviewer, decision, comment, inputs_hash, created_at";
const UNIQUE = "23505";

/** The hash of an embedded page decision: PostgREST gives a one-to-one embed as an object, or null. */
function embeddedHash(embed: unknown): string | null {
  const one: unknown = Array.isArray(embed) ? embed[0] : embed;
  const hash = typeof one === "object" && one !== null ? (one as { inputs_hash?: unknown }).inputs_hash : null;
  return typeof hash === "string" ? hash : null;
}

interface DecisionRecord { review_id: number | null; level_id: string; sheet_id: string; revision: number; reviewer: string; decision: string; comment: string | null; inputs_hash: string; created_at: string }
function decisionReview(row: DecisionRecord): ReviewRow {
  if (row.review_id === null) throw new Error("bank sheet decision: no review was written");
  const { review_id, sheet_id, inputs_hash, ...rest } = row;
  return { ...reviewOf({ ...rest, id: review_id, item_kind: "sheet", item_key: sheet_id }), inputs_hash };
}

export function supabaseSnapshotStore(db: SupabaseClient<Database>, allPages: AllPages): SnapshotMethods {
  return {
    readReviews: async (levelId) => {
      const rows = await allPages("reviews", (from, to) => db.from("bank_reviews").select(REVIEW_WITH_HASH).eq("level_id", levelId).order("id").range(from, to));
      return rows.map(({ bank_sheet_decisions: decision, ...row }) => {
        const hash = embeddedHash(decision);
        return hash ? { ...reviewOf(row), inputs_hash: hash } : reviewOf(row);
      });
    },

    addReview: async ({ inputs_hash, level_version, request_key, ...review }) => {
      // A page decision goes through bank_sheet_decisions, whose trigger writes the review in the same statement and
      // refuses it when the level has another version than the one its hash was checked against. The insert answers the
      // decision itself, so nothing is read after it.
      if (inputs_hash != null) {
        if (!level_version || !request_key) return { ok: false, problem: "A page decision names the level version it was checked against and the key of its request." };
        // A request key that is stored already (a retry after a lost answer) answers the stored decision only when the
        // request is that decision in full; otherwise it is refused.
        const storedAnswer = async (): Promise<ReviewResult | null> => {
          const { data: stored, error: readError } = await db.from("bank_sheet_decisions").select(DECISION_COLUMNS).eq("request_key", request_key).maybeSingle();
          if (readError) throw new Error(`bank sheet decision request: ${readError.message}`);
          if (!stored) return null;
          const row = decisionReview(stored);
          return isSameDecision(row, { ...review, inputs_hash }) ? { ok: true, review: row } : { ok: false, problem: REQUEST_USED };
        };
        const before = await storedAnswer();
        if (before) return before;
        const { data, error } = await db.from("bank_sheet_decisions").insert({
          level_id: review.level_id, sheet_id: review.item_key, revision: review.revision, reviewer: review.reviewer, decision: review.decision, comment: review.comment,
          inputs_hash, level_version, request_key,
        }).select(DECISION_COLUMNS).single();
        if (!error) return { ok: true, review: decisionReview(data) };
        if (error.code === REFUSED) return { ok: false, problem: error.message };
        if (error.code !== UNIQUE) throw new Error(`bank sheet decision: ${error.message}`);
        // Another request with the same key was stored between the read and the insert.
        const after = await storedAnswer();
        if (!after) throw new Error(`bank sheet decision: ${error.message}`);
        return after;
      }
      const { data, error } = await db.from("bank_reviews").insert(review).select(REVIEW_COLUMNS).single();
      if (error) {
        // bank_review_current_revision: the item is retired, unknown or at another revision under the level lock.
        if (error.code === REFUSED) return { ok: false, problem: error.message };
        throw new Error(`bank review: ${error.message}`);
      }
      return { ok: true, review: reviewOf(data) };
    },

    readSnapshots: async (levelId) => (await allPages("snapshots", (from, to) => db.from("bank_snapshots")
      .select(SNAPSHOT_COLUMNS).eq("level_id", levelId).order("version").range(from, to))).map(metaOf),

    async readSnapshotsForLevels(levelIds) {
      const rows: SnapshotMeta[] = [];
      for (let i = 0; i < levelIds.length; i += SNAPSHOT_BATCH_SIZE) {
        const page = await allPages("snapshots", (from, to) => db.from("bank_snapshots").select(SNAPSHOT_COLUMNS)
          .in("level_id", levelIds.slice(i, i + SNAPSHOT_BATCH_SIZE)).order("id").range(from, to));
        rows.push(...page.map(metaOf));
      }
      return rows;
    },

    async readSnapshotBatch(ids) {
      const snapshots = new Map<string, { meta: SnapshotMeta; items: SnapshotItemRow[] }>();
      // Bound the size of each IN filter and keep the order stable across PostgREST pages.
      for (let i = 0; i < ids.length; i += SNAPSHOT_BATCH_SIZE) {
        const batch = ids.slice(i, i + SNAPSHOT_BATCH_SIZE);
        const [metadata, items] = await Promise.all([
          allPages("snapshots", (from, to) => db.from("bank_snapshots").select(SNAPSHOT_COLUMNS)
            .in("id", batch).order("id").range(from, to)),
          allPages("snapshot items", (from, to) => db.from("bank_snapshot_items").select(`snapshot_id, ${ITEM_COLUMNS}`)
            .in("snapshot_id", batch).order("snapshot_id").order("kind").order("key").range(from, to)),
        ]);
        for (const row of metadata) snapshots.set(row.id, { meta: metaOf(row), items: [] });
        for (const row of items) snapshots.get(row.snapshot_id)?.items.push(itemOf(row));
      }
      return snapshots;
    },

    readSnapshotMeta: async (snapshotId, signal) => {
      const { data, error } = await stoppable(db.from("bank_snapshots").select(SNAPSHOT_COLUMNS).eq("id", snapshotId), signal).maybeSingle();
      if (error) throw new Error(`bank read snapshot: ${error.message}`);
      return data ? metaOf(data) : null;
    },

    readSnapshotItems: async (snapshotId, sheetIds, signal) => {
      const items = () => db.from("bank_snapshot_items").select(ITEM_COLUMNS).eq("snapshot_id", snapshotId);
      if (!sheetIds) return (await allPages("snapshot items", (from, to) => stoppable(items().order("kind").order("key").range(from, to), signal), signal)).map(itemOf);
      const [rest, sheets] = await Promise.all([
        allPages("snapshot items", (from, to) => stoppable(items().in("kind", NON_SHEET_KINDS).order("kind").order("key").range(from, to), signal), signal),
        sheetIds.length === 0 ? Promise.resolve([]) : allPages("snapshot sheets", (from, to) => stoppable(items().eq("kind", "sheet").in("key", [...sheetIds]).order("key").range(from, to), signal), signal),
      ]);
      return [...rest, ...sheets].map(itemOf);
    },

    readSnapshotManifest: async (snapshotId, signal) => (await allPages("snapshot manifest", (from, to) =>
      stoppable(db.from("bank_snapshot_items").select(MANIFEST_COLUMNS).eq("snapshot_id", snapshotId).order("kind").order("key").range(from, to), signal), signal)).map(entryOf),

    writeSnapshot: async (write): Promise<SnapshotWriteResult> => {
      // The items are plain JSON already; the round trip drops nothing.
      const payload: Json = JSON.parse(JSON.stringify(write));
      const { data, error } = await db.rpc("bank_freeze_level_v2", { p_freeze: payload });
      if (error) {
        if (error.code === REFUSED) return { ok: false, problem: error.message };
        // No fallback to bank_freeze_level: it asks for other approvals and other items, so it would refuse this snapshot
        // or freeze under rules this code does not check.
        if (error.code === NO_FUNCTION) throw new Error(`bank freeze: the database has no ${FREEZE_FUNCTION}; apply migration 20261213193612_bank_freeze_story_dependencies before this code freezes a level (${error.message})`);
        throw new Error(`bank freeze: ${error.message}`);
      }
      const answer = isObject(data) ? data : {};
      if (typeof answer.snapshotId !== "string" || typeof answer.version !== "number") throw new Error("bank freeze: unexpected answer");
      return { ok: true, snapshotId: answer.snapshotId, version: answer.version };
    },
  };
}
