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
import { loadV2ReportView, loadV2TokenReport } from "@/lib/assessment-v2-report/server";
import { sendEmail } from "@/lib/email-delivery";
import type { ParentStartV2Deps } from "./parent-start";
import { supabaseReportDeliveryStore } from "./report-delivery-store";
import { supabaseReportClaimStore } from "./report-claim-store";
import type { ReportSendDeps, ReportSession } from "./report-send";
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

/** The claim deps, or null when the secret key is not set. */
export function claimV2ServerDeps(): ClaimDeps | null {
  const db = adminClient();
  return db ? { store: supabaseClaimV2Store(db, supabaseAssessmentV2Store(db)), now: Date.now } : null;
}

/** The deps of the report send (UNI-345), or null when the secret key is not set. */
export function reportSendServerDeps(): ReportSendDeps | null {
  const db = adminClient();
  const linkSecret = process.env.SUPABASE_SECRET_KEY;
  if (!db || !linkSecret) return null;
  return {
    claimStore: supabaseClaimV2Store(db, supabaseAssessmentV2Store(db)),
    reportStore: supabaseReportClaimStore(db),
    deliveryStore: supabaseReportDeliveryStore(db),
    liveAccountEmail: async (parentId) => {
      const { data, error } = await db.auth.admin.getUserById(parentId);
      return !error && data.user?.email_confirmed_at ? data.user.email ?? null : null;
    },
    tokenView: async (attemptId, token, child) => { const loaded = await loadV2TokenReport(db, attemptId, token, child); return loaded.status === "found" ? loaded.view : null; },
    accountView: async (parentId, attemptId) => { const loaded = await loadV2ReportView(db, parentId, attemptId); return loaded.status === "found" ? loaded.report.view : null; },
    now: Date.now,
    linkSecret,
    afterResponse: after,
    send: (message) => sendEmail(message),
  };
}

/**
 * The signed-in parent from the verified session (getUser, not the cookie claims), with a parent row, their email state
 * and their address (the report email of a signed-in parent goes there, UNI-345).
 */
export async function claimV2Session(): Promise<ClaimSession & ReportSession> {
  const { data: { user } } = await (await sessionClient()).auth.getUser();
  if (!user) return { parentId: null, emailVerified: false, email: null };
  const emailVerified = !!user.email && !!user.email_confirmed_at;
  const db = adminClient();
  if (!db) throw new Error("assessment v2 claim: the secret key is not set");
  const [parent, team] = await Promise.all([
    db.from("parents").select("id").eq("id", user.id).maybeSingle(),
    db.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle(),
  ]);
  if (parent.error || team.error) throw new Error("assessment v2 claim: account could not be read");
  return { parentId: parent.data ? user.id.toLowerCase() : null, emailVerified, email: user.email ?? null, restricted: !!team.data };
}

/**
 * The account the parent card shows read-only (UNI-345): a signed-in parent with a confirmed email gets the report at its
 * address, so the card asks for no email. The card sends this id and address back with the report, and the send refuses
 * when the live session no longer matches them. Null for anyone else, or when the session cannot be read (the card asks).
 */
export async function reportAccount(): Promise<ReportAccount | null> {
  try {
    const who = await claimV2Session();
    return !who.restricted && who.parentId && who.emailVerified && who.email ? { parentId: who.parentId, email: who.email } : null;
  } catch {
    return null;
  }
}
