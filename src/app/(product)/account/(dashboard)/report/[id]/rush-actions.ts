"use server";

import { notFound, redirect } from "next/navigation";
import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { assessmentV2ServerDeps } from "@/lib/assessment-v2-attempt/server";
import { assessmentWaitlistPath, gradeIsLive, placementLiveGrades } from "@/lib/assessment-v2-attempt/live-levels";
import { prepareAttempt } from "@/lib/assessment-v2-attempt/service";
import { ownedRushedAttempt, readReportRetake } from "@/lib/assessment-v2-report/rush-server";
import { isUuid } from "@/lib/assessment-store";
import { toJson } from "@/lib/database";
import { reportPath } from "@/lib/report-view";
import { assessmentStartsPaused } from "@/lib/signup-pause-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";

async function owner(id: string) {
  if (!isUuid(id) || process.env.REPORT_V2_ENABLED !== "on") notFound();
  const parent = await parentId(await sessionClient());
  if (!parent) redirect(`/sign-in?next=${encodeURIComponent(reportPath(id))}`);
  const db = adminClient();
  if (!db) throw new Error("Report actions are unavailable.");
  const { data, error } = await db.from("test_accounts").select("parent_id").eq("parent_id", parent).maybeSingle();
  if (error || !data) notFound();
  return { db, parent };
}

export async function startReportRetake(id: string) {
  const { db, parent } = await owner(id);
  const access = await assessmentV2Access(process.env, { signedIn: async () => parent, db });
  if (!access.open) notFound();
  const [state, original] = await Promise.all([
    readReportRetake(db, parent, id),
    ownedRushedAttempt(db, parent, id),
  ]);
  if (!state) notFound();
  if (!state.available || !original) redirect(reportPath(state.latest));
  if (state.openId) redirect(`/start/resume?attempt=${state.openId}`);
  if (assessmentStartsPaused()) redirect(reportPath(state.latest));
  const grades = placementLiveGrades();
  if (!grades) throw new Error("The assessment's admission range is invalid.");
  if (!gradeIsLive(original.grade, grades)) redirect(assessmentWaitlistPath(original.grade));
  const deps = assessmentV2ServerDeps();
  if (!deps) throw new Error("Retaking the test is unavailable.");
  const prepared = await prepareAttempt(original.grade, deps);
  if (!prepared.ok) throw new Error(prepared.message);
  const { attempt } = prepared;
  const { data, error } = await db.rpc("start_report_retake", {
    p_parent: parent, p_attempt: id, p_access_token_hash: attempt.accessTokenHash, p_seed: attempt.seed,
    p_rules_version: attempt.rulesVersion, p_rules: toJson(attempt.rules), p_ladder_versions: toJson(attempt.ladderVersions),
  });
  if (error) throw error;
  if (data) redirect(`/start/resume?attempt=${data}`);
  redirect(reportPath((await readReportRetake(db, parent, id))?.latest ?? id));
}

export async function acknowledgeRushedReport(id: string) {
  const { db, parent } = await owner(id);
  const [state, original] = await Promise.all([
    readReportRetake(db, parent, id),
    ownedRushedAttempt(db, parent, id),
  ]);
  if (!state || !original) notFound();
  if (state.latest !== id) redirect(reportPath(state.latest));
  if (!state.seen) {
    const write = await db.from("assessment_v2_attempts").update({ rushed_seen_at: new Date().toISOString() })
      .eq("id", id).eq("parent_id", parent).is("rushed_seen_at", null);
    if (write.error) throw write.error;
  }
  redirect(reportPath(id));
}
