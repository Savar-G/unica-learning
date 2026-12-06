import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/assessment-store";
import type { Database } from "@/lib/database";
import type { REPORT_PAGE_EVENTS } from "@/lib/report-events";

type ReportEvent = (typeof REPORT_PAGE_EVENTS)[number];

/** Analytics availability never decides whether the report or checkout works. */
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

/** An event takes an opaque key, never a Stripe payload or any display text. */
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
