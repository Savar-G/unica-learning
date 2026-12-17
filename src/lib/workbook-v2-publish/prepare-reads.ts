import "server-only";
// What "Prepare next workbook" reads to choose the test a child starts from (prepareTest in workbook-start.ts). The staff
// line about a start reads through the same functions, so both follow one test. These only read.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { START_OUTCOMES, type ChildAttempt, type ChildBooks, type StartOutcome } from "./workbook-start";

export function oneOf<T extends string>(list: readonly T[], value: unknown, what: string): T {
  if (typeof value !== "string" || !(list as readonly string[]).includes(value)) throw new Error(`next v2 book: unexpected ${what}`);
  return value as T;
}

export const isRow = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The status and start of a stored placement result, or null when it has neither (an older or damaged row). */
function placementOf(result: unknown): ChildAttempt["result"] | null {
  if (!isRow(result) || (result.status !== "placed" && result.status !== "early-sign" && result.status !== "clear")) return null;
  const start = result.start;
  if (start === null) return { status: result.status, start: null };
  if (!isRow(start) || typeof start.levelId !== "string" || typeof start.topicId !== "string") return null;
  return { status: result.status, start: { levelId: start.levelId, topicId: start.topicId } };
}

/** A finished attempt's row as Prepare reads it, or nothing when its result cannot be read. */
export function prepareAttempt(a: { id: string; result: unknown; start_outcome: string | null }): ChildAttempt[] {
  const result = placementOf(a.result);
  const outcome = a.start_outcome === null ? null : oneOf<StartOutcome>(START_OUTCOMES, a.start_outcome, "start outcome");
  return result ? [{ id: a.id, result, outcome }] : [];
}

/** The child's books and saved card now. */
export async function childBooks(db: SupabaseClient<Database>, childId: string, parentId: string): Promise<ChildBooks> {
  const [v1Books, v2Books, voided, cards] = await Promise.all([
    db.from("workbooks").select("id").eq("child_id", childId).eq("parent_id", parentId).neq("generator", "v2").neq("status", "voided").limit(1),
    db.from("workbooks").select("id").eq("child_id", childId).eq("parent_id", parentId).eq("generator", "v2").limit(1),
    db.from("workbooks").select("id").eq("child_id", childId).eq("parent_id", parentId).eq("status", "voided").limit(1),
    db.from("card_setups").select("child_id").eq("child_id", childId).not("card_saved_at", "is", null).limit(1),
  ]);
  if (v1Books.error || v2Books.error || voided.error || cards.error || !v1Books.data || !v2Books.data || !voided.data || !cards.data) {
    throw new Error("next v2 book: v1 facts read");
  }
  return { v1: v1Books.data.length > 0 || cards.data.length > 0, v2: v2Books.data.length > 0, voided: voided.data.length > 0 };
}

const PAGE = 500;

/** Every row of a query, in pages under PostgREST's 1,000-row cap. A failed read throws. */
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error || !data) throw new Error("prepare: read");
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

/** Which of these children have a v2 workbook reserved or made. Their start is settled: a check of it comes too late. */
export async function childrenWithReservedBook(db: SupabaseClient<Database>, childIds: readonly string[]): Promise<Set<string>> {
  const rows = await allRows((from, to) => db.from("workbook_v2_allocations").select("child_id").in("child_id", childIds).order("id").range(from, to));
  return new Set(rows.map((row) => row.child_id));
}
