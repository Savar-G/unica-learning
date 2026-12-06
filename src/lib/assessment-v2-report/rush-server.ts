import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isClearlyRushed } from "@/lib/assessment-v2-attempt/report-reliability";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import { isUuid } from "@/lib/assessment-store";
import type { Database } from "@/lib/database";
import { fillWording, fixedWording } from "@/lib/report-wording";
import { monitorProduct } from "@/lib/product-monitoring";

type DB = SupabaseClient<Database>;

export interface ReportRetakeState { latest: string; openId: string | null; available: boolean; seen: boolean }

function readRetakeState(value: unknown): ReportRetakeState | null {
  if (typeof value !== "object" || value === null || !("latest" in value) || !isUuid(value.latest)
    || !("available" in value) || typeof value.available !== "boolean") return null;
  return {
    latest: value.latest,
    openId: "openId" in value && isUuid(value.openId) ? value.openId : null,
    available: value.available,
    seen: "seen" in value && value.seen === true,
  };
}

export async function readReportRetake(db: DB, parent: string, id: string): Promise<ReportRetakeState | null> {
  const { data, error } = await db.rpc("report_retake_status", { p_parent: parent, p_attempt: id });
  if (error) throw error;
  return readRetakeState(data);
}

export async function ownedRushedAttempt(db: DB, parent: string, id: string) {
  const stored = await supabaseAssessmentV2Store(db).readAttempt(id);
  if (!stored || stored.attempt.parentId !== parent || !stored.attempt.childId || stored.attempt.status !== "completed") return null;
  return isClearlyRushed(stored) ? stored.attempt : null;
}

export async function reportRushState(db: DB, parent: string, id: string) {
  try {
    const state = await readReportRetake(db, parent, id);
    if (!state || state.latest !== id) return { state, rushed: false };
    return { state, rushed: Boolean(await ownedRushedAttempt(db, parent, id)) };
  } catch {
    monitorProduct("report_text_missing");
    return { state: null, rushed: false, unavailable: true };
  }
}

export function rushPresentation(childName: string | null, state: ReportRetakeState) {
  const child = childName ?? "your child";
  return {
    gate: state.available && !state.seen,
    heading: fixedWording("rushed.title"),
    body: fillWording("rushed.body", { child }),
    caution: fillWording("where.caution", { child }),
    retake: state.available ? fixedWording("rushed.retake") : null,
    seeAnyway: fixedWording("rushed.seeAnyway"),
  };
}
