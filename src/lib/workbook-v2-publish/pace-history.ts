import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { TIME_LOG_MINUTES } from "@/lib/scan-marking-time-log";
import type { PaceHistory } from "./types";

// At most 116 practice pages and 58 logs per issued book. Limit the outer page separately.
const BOOKS_PER_READ = 50;

export async function readPaceHistory(db: SupabaseClient<Database>, childId: string, parentId: string): Promise<PaceHistory> {
  const history: PaceHistory = { priorPaces: [], readDays: [] };
  let before: number | null = null;
  for (;;) {
    const query = db.from("workbooks").select(
      "number,pages_per_day,times:workbook_time_logs!workbook_time_logs_workbook_child_fkey(day,page_id,minutes),pages:workbook_pages!workbook_pages_workbook_fkey(id,day_label)",
    ).eq("child_id", childId).eq("parent_id", parentId).eq("generator", "v2").eq("status", "shipped")
      .eq("times.reading_state", "read").eq("times.child_id", childId).eq("times.parent_id", parentId)
      .eq("pages.page_type", "practice").order("number", { ascending: false })
      .order("day", { referencedTable: "times" }).limit(BOOKS_PER_READ);
    if (before !== null) query.lt("number", before);
    const { data, error } = await query;
    if (error || !data) throw new Error(`v2 pace history: ${error?.message ?? "missing workbook rows"}`);

    for (const book of data) {
      history.priorPaces.push(book.pages_per_day);
      const days = new Map<string | null, Set<string>>();
      for (const page of book.pages) {
        const ids = days.get(page.day_label) ?? new Set<string>();
        ids.add(page.id);
        days.set(page.day_label, ids);
      }
      for (const { day, page_id, minutes } of book.times) {
        const pages = days.get(`Day ${day}`);
        if (!pages?.has(page_id) || minutes === null || !Number.isInteger(minutes)
          || minutes < TIME_LOG_MINUTES.min || minutes > TIME_LOG_MINUTES.max) continue;
        history.readDays.push({ minutes, pages: pages.size });
      }
    }
    if (data.length < BOOKS_PER_READ) return history;
    before = data[data.length - 1].number;
  }
}
