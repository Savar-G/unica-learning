import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ReportEnrolment } from "@/lib/assessment-v2-report/planning";
import { newestLower } from "@/lib/lower-placement";
import { childPlanAccess } from "@/lib/plan-access";

type Owner = { parentId: string; childId: string };

/** Checks only the waitlist. The caller must already have read the report for this parent and child. */
export async function readWaitlistEligibility(
  db: SupabaseClient<Database>, owner: Owner, enrolment: ReportEnrolment,
): Promise<{ attemptId?: string } | null> {
  const { reason } = await childPlanAccess(owner, { db });
  if (reason === "read_failed") throw new Error("waitlist plan read failed");
  if (reason !== "ended" && reason !== "no_plan") return null;
  if (reason === "no_plan" && enrolment === "none") {
    // Report enrolment omits cards saved through v2 checkout. The waitlist treats every saved card as history.
    const { data, error } = await db.from("card_setups").select("id")
      .eq("parent_id", owner.parentId).eq("child_id", owner.childId).not("card_saved_at", "is", null).limit(1);
    if (error || !Array.isArray(data)) throw new Error("waitlist saved card read failed");
    if (data.length === 0) return {};
  }

  // A returning child can join only while the level in their latest finished test has no ready workbooks.
  const latest = await newestLower(db, owner.childId, { parentId: owner.parentId, requireDraft: true });
  return latest ? { attemptId: latest.attemptId } : null;
}
