import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { DeliveryOptions } from "./results-email-server";

/** The reminders cron lists a bounded batch, including attempts with no request callback. */
export async function recoverV2ResultsEmails(db: SupabaseClient<Database>, options: DeliveryOptions) {
  if (process.env.REPORT_V2_ENABLED !== "on" || options.signal?.aborted) return { due: 0 };
  try {
    const { data, error } = await db.rpc("due_report_v2_results_emails");
    if (error) throw error;
    if (!data?.length || options.signal?.aborted) return { due: data?.length ?? 0 };
    const { sendV2ResultsEmail } = await import("./results-email-server");
    for (const attempt of data) {
      if (options.signal?.aborted) break;
      await sendV2ResultsEmail(db, { attemptId: attempt.attempt_id, parentId: attempt.parent_id, childId: attempt.child_id }, options);
    }
    return { due: data.length };
  } catch {
    console.error("[v2 results email] recovery unavailable");
    return { error: "run_failed" as const };
  }
}
