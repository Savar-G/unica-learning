// Deletion of Assessment v2 attempts no parent claimed, 7 days after they started (D-348, UNI-318). Claimed attempts are
// never touched here: they go with the family or the child (the foreign keys cascade). Each batch is one call of the
// service-only SQL function delete_expired_unclaimed_v2_attempts (migration 20261204172500), whose cascade removes the
// answers too. Batches run until a short batch or the deadline.
import { timingSafeEqual } from "node:crypto";
import type { MemoryAssessmentV2Store } from "./memory-store";
import type { SupabaseClient } from "@supabase/supabase-js";
import { V2_UNCLAIMED_RETENTION_DAYS } from "./types";

const DAY_MS = 86_400_000;
/** The SQL function deletes at most this many rows a call. */
export const UNCLAIMED_BATCH_MAX = 1000;
export const UNCLAIMED_BATCH_DEFAULT = 500;

export interface UnclaimedCleanupStore {
  countExpiredUnclaimed(cutoff: string): Promise<number>;
  /** Deletes up to `limit` unclaimed attempts started at or before `cutoff`, oldest first; the count deleted. */
  deleteExpiredUnclaimed(cutoff: string, limit: number): Promise<number>;
}

export const unclaimedCutoff = (nowMs: number): string => new Date(nowMs - V2_UNCLAIMED_RETENTION_DAYS * DAY_MS).toISOString();
const clampBatch = (n: number) => Math.min(Math.max(Math.trunc(n) || 1, 1), UNCLAIMED_BATCH_MAX);

export type UnclaimedCleanupResult =
  | { ok: true; dry: true; cutoff: string; due: number; deleted: 0 }
  | { ok: true; dry: false; cutoff: string; deleted: number; batches: number; done: boolean };

export async function deleteExpiredUnclaimedV2Attempts(input: {
  store: UnclaimedCleanupStore;
  now: () => number;
  dry?: boolean;
  /** Absolute time (ms, on `now`) after which no new batch starts. */
  deadlineMs: number;
  batchSize?: number;
}): Promise<UnclaimedCleanupResult> {
  const { store, now } = input;
  const cutoff = unclaimedCutoff(now());
  if (input.dry) return { ok: true, dry: true, cutoff, due: await store.countExpiredUnclaimed(cutoff), deleted: 0 };
  const limit = clampBatch(input.batchSize ?? UNCLAIMED_BATCH_DEFAULT);
  let deleted = 0;
  let batches = 0;
  for (;;) {
    // The deadline is checked before each batch, the first one too, so no batch starts once the time is up.
    if (now() >= input.deadlineMs) return { ok: true, dry: false, cutoff, deleted, batches, done: false };
    const n = await store.deleteExpiredUnclaimed(cutoff, limit);
    deleted += n;
    batches += 1;
    if (n < limit) return { ok: true, dry: false, cutoff, deleted, batches, done: true };
  }
}

const expired = (row: { parentId: string | null; startedAt: string }, cutoff: string) => row.parentId === null && Date.parse(row.startedAt) <= Date.parse(cutoff);

/** The SQL functions' rules over the memory attempt store. */
export function memoryUnclaimedCleanupStore(attempts: MemoryAssessmentV2Store): UnclaimedCleanupStore {
  return {
    countExpiredUnclaimed: async (cutoff) => [...attempts.attempts.values()].filter((row) => expired(row, cutoff)).length,
    async deleteExpiredUnclaimed(cutoff, limit) {
      const due = [...attempts.attempts.values()].filter((row) => expired(row, cutoff))
        .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)).slice(0, clampBatch(limit));
      for (const row of due) { attempts.attempts.delete(row.id); attempts.answers.delete(row.id); }
      return due.length;
    },
  };
}

const whole = (what: string, data: unknown): number => {
  if (typeof data !== "number" || !Number.isInteger(data) || data < 0) throw new Error(`assessment v2 cleanup ${what}: no count came back`);
  return data;
};

/** The cleanup over the two service-only SQL functions. Pass a client with the secret key. */
/** The one method of a Supabase client the cleanup uses. */
export type UnclaimedCleanupDb = Pick<SupabaseClient, "rpc">;

export function supabaseUnclaimedCleanupStore(db: UnclaimedCleanupDb): UnclaimedCleanupStore {
  const call = async (what: string, fn: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new Error(`assessment v2 cleanup ${what}: ${error.message}`);
    return whole(what, data);
  };
  return {
    countExpiredUnclaimed: (cutoff) => call("count", "count_expired_unclaimed_v2_attempts", { p_cutoff: cutoff }),
    deleteExpiredUnclaimed: (cutoff, limit) => call("delete", "delete_expired_unclaimed_v2_attempts", { p_cutoff: cutoff, p_limit: clampBatch(limit) }),
  };
}

/** The handler of /api/assessment-v2/cleanup: CRON_SECRET as a bearer token, `?dry=1` to count without deleting. */
export async function unclaimedCleanupRoute(
  request: Request,
  deps: { env: Readonly<Record<string, string | undefined>>; store: () => UnclaimedCleanupStore | null; now: () => number; budgetMs?: number },
): Promise<Response> {
  const secret = deps.env.CRON_SECRET;
  if (!secret) return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  const given = Buffer.from(request.headers.get("authorization") ?? ""), want = Buffer.from(`Bearer ${secret}`);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return new Response("Unauthorized", { status: 401 });
  const store = deps.store();
  if (!store) return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  const dry = new URL(request.url).searchParams.get("dry") === "1";
  try {
    const result = await deleteExpiredUnclaimedV2Attempts({ store, now: deps.now, dry, deadlineMs: deps.now() + (deps.budgetMs ?? 40_000) });
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  }
}
