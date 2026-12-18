import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { SUMMARY_TRIES, SUMMARY_WINDOW_MS, type SummaryQuota } from "@/lib/monthly-summary";

export function summaryQuota(admin: SupabaseClient<Database> | null): SummaryQuota {
  return {
    async claim(parent) {
      if (!admin) throw new Error("summary count: no secret key");
      const { data, error } = await admin.rpc("claim_monthly_summary_render", {
        p_parent: parent, p_max: SUMMARY_TRIES, p_window_seconds: SUMMARY_WINDOW_MS / 1000,
      });
      if (error) throw new Error(`summary count: ${error.message}`);
      return data === true;
    },
  };
}
