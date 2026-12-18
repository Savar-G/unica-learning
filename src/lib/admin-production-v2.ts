import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { WorkbookSummary } from "@/lib/workbook-content";

const V2_UNSHIPPED: WorkbookSummary["status"][] = ["draft", "approved", "printed"];
const CHUNK = 100;
const ROWS_MAX = 500;

type BookRowLike = { id: string; child_id: string; generator?: string | null };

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
