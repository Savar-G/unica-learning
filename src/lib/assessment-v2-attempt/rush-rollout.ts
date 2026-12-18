import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { isClearlyRushed } from "./report-reliability";
import type { AttemptStartDeps } from "./start";

export function rushDuringReportRollout(db: SupabaseClient<Database>): AttemptStartDeps["isRushed"] {
  return async (stored) => {
    const parent = stored.attempt.parentId;
    if (process.env.REPORT_V2_ENABLED !== "on" || !parent || !isClearlyRushed(stored)) return false;
    const { data, error } = await db.from("test_accounts").select("parent_id").eq("parent_id", parent).maybeSingle();
    if (error) throw error;
    return data?.parent_id === parent;
  };
}
