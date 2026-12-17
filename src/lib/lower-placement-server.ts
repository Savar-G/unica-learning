import "server-only";
import { newestLower } from "@/lib/lower-placement";
import { readOlderReport, type OlderReport } from "@/lib/older-report";
import { adminClient } from "@/lib/supabase-auth";

/** Whether a report is older than a newest placement below the levels sold, and which one. "unread" sells nothing. */
export async function olderReport(childId: string, reportId: string): Promise<OlderReport | null> {
  return readOlderReport(async () => {
    const admin = adminClient();
    if (!admin) throw new Error("no admin client");
    return newestLower(admin, childId);
  }, reportId);
}
