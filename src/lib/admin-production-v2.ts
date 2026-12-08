// UNI-408: the earlier v2 volumes for the Production reader (admin-store.ts, readProductionSetNow). admin_production_books
// gives each child's books from its highest number up, so a v2 volume 1 not shipped yet is missing beside its volume 2,
// and the Production stage rules (admin-production.ts, rule 3) could never surface it. No database change: one batched
// read of the workbooks table (per CHUNK children), with the admin's session, adds them.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { WorkbookSummary } from "@/lib/workbook-content";

/** The v2 statuses that are not shipped yet: a volume the stage rules may put ahead of a later one. */
const V2_UNSHIPPED: WorkbookSummary["status"][] = ["draft", "approved", "printed"];
/** Children per `in` filter, so a request URL stays short. */
const CHUNK = 100;
/** Rows per read: each child has a few volumes in flight at most, so a full page means the read could be cut. */
const ROWS_MAX = 500;

type BookRowLike = { id: string; child_id: string; generator?: string | null };

/**
 * The unshipped v2 books of the children with a v2 book in `rows` that `rows` does not hold yet, read with `columns`
 * (the reader's own book columns, so each row has the shape of `rows`). Throws on a failed or full read, never a silent cut.
 */
export async function earlierV2Volumes<T extends BookRowLike>(db: SupabaseClient<Database>, rows: readonly T[], columns: string): Promise<T[]> {
  const children = [...new Set(rows.filter((w) => w.generator === "v2").map((w) => w.child_id))];
  const have = new Set(rows.map((w) => w.id));
  const out: T[] = [];
  for (let i = 0; i < children.length; i += CHUNK) {
    const { data, error } = await db.from("workbooks").select(columns).in("child_id", children.slice(i, i + CHUNK))
      .eq("generator", "v2").in("status", V2_UNSHIPPED).order("child_id").order("number").range(0, ROWS_MAX - 1);
    if (error) throw new Error(`[admin] earlier v2 volumes: ${error.message}`);
    const part = (data ?? []) as unknown as T[];
    if (part.length >= ROWS_MAX) throw new Error("[admin] earlier v2 volumes: more rows than the read takes");
    out.push(...part.filter((w) => !have.has(w.id)));
  }
  return out;
}
