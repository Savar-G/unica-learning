import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { AttemptV2Row } from "@/lib/assessment-v2-attempt/types";
import { attemptPurchase, opensCardPage, type V2Purchase } from "@/lib/assessment-v2-report/purchase";
import { supabaseV2ChildReader, type V2ReportChild } from "@/lib/assessment-v2-report/child-reader";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import { lowerPlacement } from "@/lib/lower-placement";
import type { CardEvidence } from "@/lib/saved-card";

export interface V2Offer {
  attempt: AttemptV2Row & { childId: string };
  child: V2ReportChild;
  purchase: V2Purchase;
  card: boolean;
}

export async function v2Offer(admin: SupabaseClient<Database>, parentId: string, attemptId: string): Promise<V2Offer | null> {
  const attempt = (await supabaseAssessmentV2Store(admin).readAttempt(attemptId))?.attempt;
  if (!attempt || attempt.parentId !== parentId || !attempt.childId || attempt.status !== "completed" || !attempt.result) return null;
  const child = await supabaseV2ChildReader(admin)(parentId, attempt.childId);
  if (!child) return null;
  const own = attemptPurchase({ ...attempt, result: attempt.result }, child);
  const purchase: V2Purchase = own.kind === "purchase" && await lowerPlacement(admin, attempt.childId) ? { kind: "waitlist" } : own;
  return { attempt: { ...attempt, childId: attempt.childId }, child, purchase, card: opensCardPage(purchase) };
}

export interface CardDecision {
  offered: boolean;
  detail: string | null;
  attempt: { id: string; reportOnly: boolean } | null;
  region: { country: string | null; province: string | null } | null;
}

export type CardDecide = (evidence: CardEvidence) => Promise<CardDecision | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const refused = (detail: string): CardDecision => ({ offered: false, detail, attempt: null, region: null });

export function cardDecision(admin: SupabaseClient<Database>): CardDecide {
  return async (evidence) => {
    const { data: row, error } = await admin.from("card_setups").select("parent_id, child_id, report_id")
      .eq("id", evidence.ref).eq("stripe_customer_id", evidence.customer).maybeSingle();
    if (error) throw new Error(`Card row read failed: ${error.message}`);
    if (!row) return null;
    const attemptId = evidence.metadata.v2_attempt_id;
    if (attemptId) {
      const offer = UUID.test(attemptId) ? await v2Offer(admin, row.parent_id, attemptId) : null;
      if (!offer || offer.attempt.childId !== row.child_id) return refused("no-report");
      return {
        offered: offer.card,
        detail: offer.card ? null : offer.purchase.kind === "purchase" ? offer.purchase.currency.toLowerCase()
          : offer.purchase.kind === "waitlist" ? "waitlist" : offer.purchase.reason,
        attempt: { id: offer.attempt.id, reportOnly: offer.attempt.reportOnly },
        region: { country: offer.child.country, province: offer.child.province },
      };
    }
    if (row.child_id && await lowerPlacement(admin, row.child_id)) return refused("waitlist");
    const reportId = evidence.metadata.report_id || row.report_id;
    if (!reportId) return { offered: true, detail: null, attempt: null, region: null };
    if (!UUID.test(reportId)) return refused("no-report");
    const { data: report, error: reportError } = await admin.from("reports").select("child_id, cta:model->>callToAction")
      .eq("id", reportId).eq("parent_id", row.parent_id).maybeSingle();
    if (reportError) throw new Error(`Report read failed: ${reportError.message}`);
    if (!report || report.child_id !== row.child_id) return refused("no-report");
    return report.cta === "card" ? { offered: true, detail: null, attempt: null, region: null } : refused("v1-no-card");
  };
}
