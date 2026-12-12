// The attempt service's server dependencies: the Supabase attempt store and the frozen bank, both with the secret key.
import "server-only";
import { after } from "next/server";
import { randomInt, randomUUID } from "node:crypto";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import * as Sentry from "@sentry/nextjs";
import { checkFamilyFinishSession, clearUnprovedPassword, hasFamilyFinishProof } from "@/lib/account-finish-server";
import { claimFamilyFinish, releaseFamilyFinish } from "@/lib/account-server";
import { adminClient } from "@/lib/supabase-admin";
import { sessionClient } from "@/lib/supabase-auth";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { queueWorkbookPreview } from "@/lib/assessment-v2-report/preview-server";
import { sendV2ResultsEmail } from "@/lib/assessment-v2-report/results-email-server";
import { workbookStartStore } from "@/lib/workbook-v2-publish/make-book-server";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import type { ClaimDeps, ClaimSession } from "./claim-route";
import { supabaseClaimV2Store, type FinishReportFamily } from "./claim-store";
import { sendSavedReportEmail } from "./report-send-server";
import type { ParentStartV2Deps } from "./parent-start";
import type { ReportAccount } from "./test-client";
import { supabaseParentStartV2Store } from "./parent-start-store";
import type { AttemptStartDeps } from "./start";
import { isClearlyRushed } from "./report-reliability";
import { supabaseAssessmentV2Store } from "./supabase-store";
import { generateAttemptToken } from "./token";
import type { OnCompleted, ReportDamagedFacts } from "./service";
import type { AssessmentV2Store } from "./types";

export interface AssessmentV2ServerDeps { store: AssessmentV2Store; bankStore: BankStore; now: () => number; newSeed: () => number; newToken: () => string; reportDamagedFacts: ReportDamagedFacts; start: AttemptStartDeps; onCompleted?: OnCompleted }

/** One Sentry message with the attempt id only: the facts data never leaves the database. */
const reportDamagedFacts: ReportDamagedFacts = (attemptId) => {
  Sentry.captureMessage("assessment_v2.facts_damaged", { level: "error", fingerprint: ["assessment_v2", "facts_damaged"], tags: { attempt_id: attemptId } });
};

/**
 * Only a test family's rushed attempt waits for a retake: the report page shows the retake to test families alone, so a
 * real family's rushed attempt records its start as before.
 */
function rushDuringReportRollout(db: NonNullable<ReturnType<typeof adminClient>>): AttemptStartDeps["isRushed"] {
  return async (stored) => {
    const parent = stored.attempt.parentId;
    if (process.env.REPORT_V2_ENABLED !== "on" || !parent || !isClearlyRushed(stored)) return false;
    const { data, error } = await db.from("test_accounts").select("parent_id").eq("parent_id", parent).maybeSingle();
    // A failed lookup throws into the start's own error boundary: the next read of the attempt tries again.
    if (error) throw error;
    return data?.parent_id === parent;
  };
}

function scheduleResultsEmail(db: NonNullable<ReturnType<typeof adminClient>>): OnCompleted {
  return (owner) => {
    if (process.env.REPORT_V2_ENABLED === "on") after(() => sendV2ResultsEmail(db, owner));
  };
}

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
    onCompleted: scheduleResultsEmail(db),
    start: { store: workbookStartStore(db), isRushed: rushDuringReportRollout(db) },
  };
}

/** The deps of a signed-in parent's start, or null when the secret key is not set. */
export function parentStartServerDeps(): ParentStartV2Deps | null {
  const db = adminClient();
  const deps = assessmentV2ServerDeps();
  return db && deps ? { ...deps, store: supabaseParentStartV2Store(db) } : null;
}

function finishReportFamily(db: NonNullable<ReturnType<typeof adminClient>>): FinishReportFamily {
  return async (parentId, save) => {
    const session = await sessionClient();
    const checked = await checkFamilyFinishSession(session, parentId);
    if (checked !== "verified") return { status: checked === "signed_out" ? "session_changed" : "unavailable" };
    const jwt = (await session.auth.getSession()).data.session?.access_token;
    if (!jwt || !hasFamilyFinishProof(jwt)) return { status: "session_changed" };

    const claim = randomUUID();
    const held = await claimFamilyFinish(db, parentId, claim);
    if (held === "exists") return save(null);
    if (held !== "claimed") {
      if (held === "failed") await releaseFamilyFinish(db, parentId, claim);
      return { status: held === "busy" ? "busy" : "unavailable" };
    }
    try {
      const { error } = await clearUnprovedPassword(session);
      if (error) {
        if (isAuthSessionMissingError(error) || error.code === "session_not_found" || error.code === "reauthentication_needed") {
          return { status: "session_changed" };
        }
        console.error("[assessment v2] first family password reset failed", error.code);
        return { status: "unavailable" };
      }
      const current = await checkFamilyFinishSession(session, parentId);
      if (current !== "verified") return { status: current === "signed_out" ? "session_changed" : "unavailable" };
      return await save(claim);
    } finally {
      await releaseFamilyFinish(db, parentId, claim);
    }
  };
}

/**
 * The claim deps, or null when the secret key is not set. After the response, in order: the Report v2 results email,
 * then the saved report email, then the Workbook 1 preview. Both emails hold the attempt's one report email lease
 * (results_email_*), so a parent gets at most one of them and the results email recovery never sends a second.
 */
export function claimV2ServerDeps(origin: string): ClaimDeps | null {
  const db = adminClient();
  if (!db) return null;
  const attempts = supabaseAssessmentV2Store(db);
  return {
    store: supabaseClaimV2Store(db, attempts, finishReportFamily(db)),
    async hasMobile(parentId) {
      const { data, error } = await db.from("parents").select("phone").eq("id", parentId).maybeSingle();
      if (error) throw new Error("Unable to read parent mobile status");
      return !!data?.phone;
    },
    saveMobile: async (parentId, mobile) => (await import("@/lib/parent-mobile-server")).storeParentMobile(db, parentId, mobile, true),
    now: Date.now,
    start: { store: workbookStartStore(db), attempts, isRushed: rushDuringReportRollout(db) },
    onClaim(owner, reportOnly, saved) {
      const reportV2 = process.env.REPORT_V2_ENABLED === "on";
      if (!reportV2 && !saved) return;
      after(async () => {
        try {
          if (reportV2) await sendV2ResultsEmail(db, owner);
          if (saved) await sendSavedReportEmail(db, owner, saved, origin);
        } finally {
          // Both jobs can plan Workbook 1. Let the preview reuse the email's saved plan.
          if (reportV2 && !reportOnly) await queueWorkbookPreview(owner.parentId, owner.attemptId);
        }
      });
    },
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
    const { data: { user } } = await (await sessionClient()).auth.getUser();
    return user?.id && user.email && user.email_confirmed_at ? { parentId: user.id, email: user.email } : null;
  } catch {
    return null;
  }
}
