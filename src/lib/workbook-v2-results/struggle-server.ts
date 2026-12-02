import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { scanMarkSource } from "./server";
import { childStruggleList, type StruggleList } from "./struggle";
import { readStruggleLevel, supabaseStruggleStore } from "./struggle-history";

/** Pass the authorized child and their current level from server-side placement or planning. Requires a service-role client. */
export async function readV2StruggleList(db: SupabaseClient<Database>, childId: string, currentLevelId: string): Promise<StruggleList> {
  const level = await readStruggleLevel(db, currentLevelId);
  return childStruggleList(supabaseStruggleStore(db), scanMarkSource(db), childId, level);
}
