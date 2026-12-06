// The attempt service's server dependencies: the Supabase attempt store and the frozen bank, both with the secret key.
import "server-only";
import { after } from "next/server";
import { randomInt } from "node:crypto";
import * as Sentry from "@sentry/nextjs";
import { adminClient } from "@/lib/supabase-admin";
import { sessionClient } from "@/lib/supabase-auth";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import type { ClaimDeps, ClaimSession } from "./claim-route";
import { supabaseClaimV2Store } from "./claim-store";
import { loadV2ReportView } from "@/lib/assessment-v2-report/server";
import { emailSavedReport } from "./report-send";
import { sendEmail } from "@/lib/email-delivery";
import type { ParentStartV2Deps } from "./parent-start";
import type { ReportAccount } from "./test-client";
import { supabaseParentStartV2Store } from "./parent-start-store";
import { supabaseAssessmentV2Store } from "./supabase-store";
import { generateAttemptToken } from "./token";
import type { ReportDamagedFacts } from "./service";
import type { AssessmentV2Store } from "./types";

export interface AssessmentV2ServerDeps { store: AssessmentV2Store; bankStore: BankStore; now: () => number; newSeed: () => number; newToken: () => string; reportDamagedFacts: ReportDamagedFacts }

/** One Sentry message with the attempt id only: the facts data never leaves the database. */
const reportDamagedFacts: ReportDamagedFacts = (attemptId) => {
  Sentry.captureMessage("assessment_v2.facts_damaged", { level: "error", fingerprint: ["assessment_v2", "facts_damaged"], tags: { attempt_id: attemptId } });
};

/** The deps, or null when the secret key is not set. */
export function assessmentV2ServerDeps(): AssessmentV2ServerDeps | null {
  const db = adminClient();
  if (!db) return null;
  return {
    store: supabaseAssessmentV2Store(db),
    bankStore: supabaseBankStore(db),
    now: Date.now,
    newSeed: () => randomInt(0, 2_147_483_647),
    newToken: generateAttemptToken,
    reportDamagedFacts,
  };
}

/** The deps of a signed-in parent's start, or null when the secret key is not set. */
export function parentStartServerDeps(): ParentStartV2Deps | null {
  const db = adminClient();
  const deps = assessmentV2ServerDeps();
  return db && deps ? { ...deps, store: supabaseParentStartV2Store(db) } : null;
}

/** Claim and email run in order. Email delivery cannot hold up opening the saved report. */
export function claimV2ServerDeps(origin: string): ClaimDeps | null {
  const db = adminClient();
  if (!db) return null;
  return {
    store: supabaseClaimV2Store(db, supabaseAssessmentV2Store(db)),
    now: Date.now,
    afterSave: (claim, account) => after(() => emailSavedReport(claim, account, origin, {
      loadReport: async (parentId, attemptId) => {
        const loaded = await loadV2ReportView(db, parentId, attemptId);
        return loaded.status === "found" ? loaded.report : null;
      },
      confirmedEmail: async (parentId, attemptId) => {
        const { data, error } = await db.rpc("assessment_v2_report_email", { p_parent_id: parentId, p_attempt_id: attemptId });
        return error ? null : data;
      },
      send: sendEmail,
    })),
  };
}

/** The Auth identity may have proved its address before it has a family row. */
export async function claimV2Session(): Promise<ClaimSession> {
  const { data: { user } } = await (await sessionClient()).auth.getUser();
  if (!user) return { parentId: null, emailVerified: false };
  const db = adminClient();
  if (!db) throw new Error("assessment v2 claim: the secret key is not set");
  const team = await db.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
  if (team.error) throw new Error("assessment v2 claim: account could not be read");
  return { parentId: user.id, emailVerified: !!user.email && !!user.email_confirmed_at, email: user.email, restricted: !!team.data };
}

export async function reportAccount(): Promise<ReportAccount | null> {
  try {
    const who = await claimV2Session();
    return who.parentId && who.emailVerified && who.email ? { parentId: who.parentId, email: who.email } : null;
  } catch {
    return null;
  }
}
