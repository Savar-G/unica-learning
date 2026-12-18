import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ReminderKind } from "@/lib/reminders";

export async function recordReminderClick(admin: SupabaseClient<Database>, parentId: string, childId: string, kind: ReminderKind, assessmentId: string | null): Promise<void> {
  const { error } = await admin.rpc("record_reminder_click", { p_parent: parentId, p_child: childId, p_kind: kind, p_assessment: assessmentId });
  if (error) console.error("[email] reminder click not counted", kind, error.message);
}

export async function recordReportEmailClick(admin: SupabaseClient<Database>, parentId: string, reportId: string): Promise<void> {
  const { error } = await admin.rpc("record_report_email_click", { p_parent: parentId, p_report: reportId });
  if (error) console.error("[email] report email click not counted", error.message);
}
