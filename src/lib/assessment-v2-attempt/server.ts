// The attempt service's server dependencies: the Supabase attempt store and the frozen bank, both with the secret key.
import "server-only";
import { randomInt } from "node:crypto";
import { after } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { adminClient } from "@/lib/supabase-admin";
import { sessionClient } from "@/lib/supabase-auth";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { queueWorkbookPreview } from "@/lib/assessment-v2-report/preview-server";
import { sendV2ResultsEmail } from "@/lib/assessment-v2-report/results-email-server";
import { workbookStartStore } from "@/lib/workbook-v2-publish/make-book-server";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import type { ClaimDeps, ClaimSession } from "./claim-route";
import { supabaseClaimV2Store } from "./claim-store";
import type { ParentStartV2Deps } from "./parent-start";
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
function rushDuringReportRollout(db: NonNullable<ReturnType<typeof adminClient>>): NonNullable<AttemptStartDeps["isRushed"]> {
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

/** The claim deps, or null when the secret key is not set. */
export function claimV2ServerDeps(): ClaimDeps | null {
  const db = adminClient();
  if (!db) return null;
  const attempts = supabaseAssessmentV2Store(db);
  return {
    store: supabaseClaimV2Store(db, attempts), now: Date.now,
    start: { store: workbookStartStore(db), attempts, isRushed: rushDuringReportRollout(db) },
    onClaim(owner, reportOnly) {
      if (process.env.REPORT_V2_ENABLED !== "on") return;
      after(async () => {
        try {
          await sendV2ResultsEmail(db, owner);
        } finally {
          // Both jobs can plan Workbook 1. Let the preview reuse the email's saved plan.
          if (!reportOnly) await queueWorkbookPreview(owner.parentId, owner.attemptId);
        }
      });
    },
  };
}

/** The signed-in parent from the verified session (getUser, not the cookie claims), with a parent row, and their email state. */
export async function claimV2Session(): Promise<ClaimSession> {
  const { data: { user } } = await (await sessionClient()).auth.getUser();
  if (!user?.email) return { parentId: null, emailVerified: false };
  const emailVerified = !!user.email_confirmed_at;
  const db = adminClient();
  if (!db) throw new Error("assessment v2 claim: the secret key is not set");
  const { data, error } = await db.from("parents").select("id").eq("id", user.id).maybeSingle();
  if (error) throw new Error(`assessment v2 claim read parent: ${error.message}`);
  return { parentId: data ? user.id.toLowerCase() : null, emailVerified };
}
