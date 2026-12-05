import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Province } from "@/lib/assessment";
import type { Database } from "@/lib/database";
import { attemptPurchase, opensCardPage } from "@/lib/assessment-v2-report/purchase";
import { supabaseV2ChildReader } from "@/lib/assessment-v2-report/server";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import type { CardEvidence, CardOffer } from "@/lib/saved-card";
import { curriculumOf } from "@/lib/signup";

// Whether a report offers the card step (#66, UNI-324), read with the secret key for one parent. The next step's routes
// ask it before Stripe's page opens (next-step-server.ts), and every path that records a card Stripe confirmed asks it
// again before the record (cardOffer, UNI-346): a child can move to a region without the card step while the page is open.

/** The report with what the next step needs, read with the secret key for this parent only. */
export interface ReportRow {
  id: string;
  child_id: string;
  /** Null for a v2 report, whose id is the attempt's (UNI-324). */
  assessment_id: string | null;
  cta: string | null;
  assessment: { province: Province; grade: number } | null;
  child: { first_name: string } | null;
  v2?: boolean;
}

/**
 * UNI-324: a finished v2 attempt this parent claimed, as the next step reads a report. Its cta is "card" only when the
 * v2 report offers Workbook 1 on a CAD card page (attemptPurchase, opensCardPage), so a "Clear" child, a check-in and a
 * US family (no USD price yet) are refused. Null for any other id. A failed read throws.
 */
export async function v2ReportRow(admin: SupabaseClient<Database>, parentId: string, attemptId: string): Promise<ReportRow | null> {
  const attempt = (await supabaseAssessmentV2Store(admin).readAttempt(attemptId))?.attempt;
  if (!attempt || attempt.parentId !== parentId || !attempt.childId || attempt.status !== "completed" || !attempt.result) return null;
  const child = await supabaseV2ChildReader(admin)(parentId, attempt.childId);
  if (!child) return null;
  const purchase = attemptPurchase({ result: attempt.result, reportOnly: attempt.reportOnly }, child);
  return {
    id: attempt.id, child_id: attempt.childId, assessment_id: null, v2: true, cta: opensCardPage(purchase) ? "card" : null,
    assessment: { province: curriculumOf(child.province), grade: attempt.grade }, child: { first_name: child.firstName ?? "your child" },
  };
}

/**
 * The saved-card module's offer check (SavedCards.offer) on the live site. The card row is found by the evidence's ref
 * and customer. A row already saved stays offered. A v2 card (the session names `v2_attempt_id`) asks v2ReportRow, as
 * the card routes do; a v1 card asks the stored v1 report's call to action. A row with neither is from before reports
 * named one, and is offered as before. A read that fails, or a row that is not there, is unknown: nothing is recorded,
 * and a later check (the report, the sweep) asks again.
 */
export function cardOffer(admin: SupabaseClient<Database>): (evidence: CardEvidence) => Promise<CardOffer> {
  return async (evidence) => {
    const { data: row, error } = await admin.from("card_setups").select("parent_id, child_id, report_id, card_saved_at")
      .eq("id", evidence.ref).eq("stripe_customer_id", evidence.customer).maybeSingle();
    if (error || !row) return "unknown";
    if (row.card_saved_at) return "offered";
    const attemptId = evidence.metadata.v2_attempt_id;
    if (attemptId) {
      const report = await v2ReportRow(admin, row.parent_id, attemptId);
      return report?.child_id === row.child_id && report.cta === "card" ? "offered" : "not_offered";
    }
    const reportId = evidence.metadata.report_id || row.report_id;
    if (!reportId) return "offered";
    const { data: report, error: reportError } = await admin.from("reports").select("child_id, cta:model->>callToAction")
      .eq("id", reportId).eq("parent_id", row.parent_id).maybeSingle();
    if (reportError) return "unknown";
    return report?.child_id === row.child_id && report.cta === "card" ? "offered" : "not_offered";
  };
}
