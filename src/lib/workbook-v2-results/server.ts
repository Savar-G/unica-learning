import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { readMarkHistory } from "@/lib/mark-history";
import { markingCommand } from "@/lib/scan-marking-reader";
import { childMarksFrom } from "./marks";
import { rebuildSheetResults, type RebuildOutcome } from "./rebuild";
import { supabaseBookStore } from "./supabase-store";
import type { MarkSource } from "./types";

export function scanMarkSource(db: SupabaseClient<Database>): MarkSource {
  const command = markingCommand(db);
  return {
    async version(parentId, childId) {
      const value = await command("revision", parentId, null, null, { child: childId });
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("marking_revision_shape");
      return value;
    },
    async marks(parentId, childId) {
      const items = await readMarkHistory(db, parentId, childId, { retryPending: true });
      if (!items) throw new Error("marking_store");
      return childMarksFrom(items);
    },
  };
}

export async function hasV2Books(db: SupabaseClient<Database>, childId: string): Promise<boolean> {
  const { data, error } = await db.from("workbooks").select("id").eq("child_id", childId).eq("generator", "v2").limit(1);
  if (error) throw new Error("marking_sheet_results_lookup");
  return (data?.length ?? 0) > 0;
}

export function rebuildV2SheetResults(db: SupabaseClient<Database>, childId: string): Promise<RebuildOutcome> {
  return rebuildSheetResults({ books: supabaseBookStore(db), marks: scanMarkSource(db) }, childId);
}
