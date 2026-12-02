import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { bookLevelLabel } from "@/lib/parent-workbook-view";

export async function workbookEmailLevel(db: SupabaseClient<Database>, parent: string, child: string, number: number) {
  if (number < 1 || process.env.WORKBOOK_EMAIL_LEVEL !== "on") return;
  const { data, error } = await db.from("workbooks").select("generator, levels")
    .eq("parent_id", parent).eq("child_id", child).eq("number", number).maybeSingle();
  if (error) throw Error("store_failed");
  return data ? bookLevelLabel({ levelData: data }) : undefined;
}
