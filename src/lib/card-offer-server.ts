import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { AttemptV2Row } from "@/lib/assessment-v2-attempt/types";
import { attemptPurchase, opensCardPage, type V2Purchase } from "@/lib/assessment-v2-report/purchase";
import { supabaseV2ChildReader, type V2ReportChild } from "@/lib/assessment-v2-report/child-reader";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import { lowerPlacement } from "@/lib/lower-placement";
import type { CardEvidence } from "@/lib/saved-card";

// Whether a report offers the card step (#66, UNI-324), read with the secret key. The next step's routes ask it before
// Stripe's page opens (next-step-server.ts), and every path that records a card Stripe confirmed asks it again, inside
// the store's locked write (UNI-360): a child can move to a region without the card step while Stripe's page is open.
// The decision itself is attemptPurchase and opensCardPage (src/lib/assessment-v2-report/purchase.ts), the one source.

/** A finished v2 attempt this parent claimed, with its child and what the report offers. */
export interface V2Offer {
  attempt: AttemptV2Row & { childId: string };
  child: V2ReportChild;
  purchase: V2Purchase;
  /** The report opens the CAD card page: the only card page the site has. */
  card: boolean;
}

/**
 * The v2 report's offer for this parent's finished, claimed attempt, or null for any other id. A failed read throws.
 * A "Clear" child, a check-in and a US family (no USD price yet) get no card step. An earlier report that would sell asks
 * the child's newest result too: a child since placed below Level 3 gets the waitlist (UNI-383).
 */
export async function v2Offer(admin: SupabaseClient<Database>, parentId: string, attemptId: string): Promise<V2Offer | null> {
  const attempt = (await supabaseAssessmentV2Store(admin).readAttempt(attemptId))?.attempt;
  if (!attempt || attempt.parentId !== parentId || !attempt.childId || attempt.status !== "completed" || !attempt.result) return null;
  const child = await supabaseV2ChildReader(admin)(parentId, attempt.childId);
  if (!child) return null;
  const own = attemptPurchase({ ...attempt, result: attempt.result }, child);
  const purchase: V2Purchase = own.kind === "purchase" && await lowerPlacement(admin, attempt.childId) ? { kind: "waitlist" } : own;
  return { attempt: { ...attempt, childId: attempt.childId }, child, purchase, card: opensCardPage(purchase) };
}

/**
 * The decision for one card, with the inputs it read, so record_report_card_v1 can hold them still and compare: the
 * v2 attempt (its state) and the child's region. `region` null: the decision did not read the region (a v1 report's
 * stored call to action, which never changes). `detail`: a short code for the team when it is not offered.
 */
export interface CardDecision {
  offered: boolean;
  detail: string | null;
  attempt: { id: string; reportOnly: boolean } | null;
  region: { country: string | null; province: string | null } | null;
}

/** The decision for a card, or null when no card row has its ref and customer. Throws when a read fails. */
export type CardDecide = (evidence: CardEvidence) => Promise<CardDecision | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const refused = (detail: string): CardDecision => ({ offered: false, detail, attempt: null, region: null });

/**
 * The report's purchase decision for a card Stripe saved, as the card row's report reads now. A v2 card (the session
 * names `v2_attempt_id`) asks v2Offer, as the card routes do; a v1 card asks the stored v1 report's call to action. A
 * row with neither is from before reports named one, and is offered as before. Neither older card is taken for a child
 * whose newest v2 result is below Level 3 (UNI-383).
 */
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
