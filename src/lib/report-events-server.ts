import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/assessment-store";
import type { Database } from "@/lib/database";
import type { ReportEvent } from "@/lib/report-events";

/** A failed analytics lookup leaves the report and booking link usable. */
export async function reportEventKey(db: SupabaseClient<Database>, parent: string, attempt: string): Promise<string | null> {
  try {
    const { data, error } = await db.rpc("report_event_key_for", { p_parent: parent, p_attempt: attempt });
    if (error) throw error;
    return isUuid(data) ? data : null;
  } catch {
    console.error("[report events] key lookup failed");
    return null;
  }
}

/** The ledger accepts an opaque key and a fixed event name. */
export async function recordReportEvent(db: SupabaseClient<Database>, parent: string, key: string, event: ReportEvent): Promise<boolean> {
  try {
    const { data, error } = await db.rpc("record_report_event", { p_parent: parent, p_key: key, p_event: event });
    if (error) throw error;
    return data === true;
  } catch {
    console.error("[report events] write failed", event);
    return false;
  }
}

/** A checkout diagnostic uses the same owner and cohort checks as the report. */
export async function recordReportCheckoutFailure(db: SupabaseClient<Database>, parent: string, key: string): Promise<void> {
  try {
    const { error } = await db.rpc("record_report_checkout_failure", { p_parent: parent, p_key: key });
    if (error && error.code !== "PGRST202") throw error;
  } catch {
    console.error("[report events] checkout failure write failed");
  }
}
