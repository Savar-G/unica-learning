import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { isUuid } from "@/lib/uuid";
import type { WorkbookSummary } from "@/lib/workbook-content";

export type CurrentWorkbook = Pick<WorkbookSummary, "number">;

export async function currentWorkbooks(db: SupabaseClient<Database>, childIds: readonly string[]): Promise<Map<string, CurrentWorkbook>> {
  try {
    const books = await Promise.all(childIds.filter(isUuid).map(async (id) => {
      const { data, error } = await db.from("workbooks").select("number")
        .eq("child_id", id).eq("status", "shipped")
        .order("number", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(`child workbooks load: ${error.message}`);
      return data ? [id, data] as const : null;
    }));
    return new Map(books.filter((book) => book !== null));
  } catch (error) {
    console.error("[account] workbooks load failed", error instanceof Error ? error.message : error);
    return new Map();
  }
}
