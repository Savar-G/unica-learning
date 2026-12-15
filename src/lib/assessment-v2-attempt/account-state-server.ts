// The family's own v2 attempts of their children, for the account pages and the v1 start request (UNI-333). Read with
// the secret key, filtered by the parent from the verified session, and checked as unknown like supabase-store.ts.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StartState } from "@/lib/assessment";
import type { Database } from "@/lib/database";
import { adminClient } from "@/lib/supabase-auth";
import { assessmentV2Access } from "./access-server";
import { foldV2States, hasOpenV2, type AccountTestStates, type V2ChildAttempt } from "./account-state";

const STATUSES = new Set(["in_progress", "completed", "expired"]);

/** The parent's v2 attempts of one child, or of all their children, newest first. Throws when they cannot be read. */
export async function readV2ChildAttempts(db: SupabaseClient<Database>, parentId: string, childId?: string): Promise<V2ChildAttempt[]> {
  let query = db.from("assessment_v2_attempts").select("id, child_id, status, resume_until, completed_at").eq("parent_id", parentId).not("child_id", "is", null);
  if (childId !== undefined) query = query.eq("child_id", childId);
  const { data, error } = await query.order("started_at", { ascending: false });
  if (error) throw new Error(`assessment v2 child attempts: ${error.message}`);
  const rows: unknown[] = Array.isArray(data) ? data : [];
  return rows.map((row): V2ChildAttempt => {
    const r = row as Record<string, unknown>;
    const resumeUntil = typeof r.resume_until === "string" ? Date.parse(r.resume_until) : NaN;
    const completedAt = typeof r.completed_at === "string" ? Date.parse(r.completed_at) : r.completed_at === null ? null : NaN;
    if (typeof r.id !== "string" || typeof r.child_id !== "string" || typeof r.status !== "string" || !STATUSES.has(r.status) || Number.isNaN(resumeUntil) || Number.isNaN(completedAt)) {
      throw new Error("assessment v2 child attempt row is malformed");
    }
    return { id: r.id, childId: r.child_id, status: r.status as V2ChildAttempt["status"], resumeUntil, completedAt };
  });
}

/** Starts reading the parent's v2 attempts in parallel with a page's first batch; returns null on failure so display falls back to v1. */
export async function prefetchV2ChildAttempts(parentId: string, childId?: string): Promise<V2ChildAttempt[] | null> {
  const db = adminClient();
  if (!db) return null;
  try {
    return await readV2ChildAttempts(db, parentId, childId);
  } catch (e) {
    console.error("[account] v2 attempts read failed", e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * Folds the children's v2 attempts into their v1 start states (account-state.ts). Only for showing: when the v2
 * attempts cannot be read, the v1 states stay as they are, and the test page (/account/test, cutover.ts) reads and
 * checks again before it starts anything. Pass `prefetched` to avoid a sequential round trip after a page's first batch.
 */
export async function accountTestStates(
  parentId: string,
  childIds: readonly string[],
  v1: ReadonlyMap<string, StartState>,
  now = Date.now(),
  prefetched?: Promise<V2ChildAttempt[] | null> | V2ChildAttempt[] | null,
): Promise<AccountTestStates> {
  const unchanged = (): AccountTestStates => ({ states: new Map(v1), v2Reports: new Map() });
  const db = adminClient();
  if (!db || childIds.length === 0) return unchanged();
  const attempts = prefetched !== undefined
    ? await prefetched
    : await prefetchV2ChildAttempts(parentId, childIds.length === 1 ? childIds[0] : undefined);
  if (!attempts || attempts.length === 0) return unchanged();
  const resumable = hasOpenV2(attempts, now) && (await assessmentV2Access(process.env, { signedIn: async () => parentId, db })).open;
  return foldV2States(childIds, v1, attempts, now, { resumable });
}
