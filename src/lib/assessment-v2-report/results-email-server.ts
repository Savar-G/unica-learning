import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import { SUPPORT_EMAIL, WEBSITE } from "@/lib/contact";
import type { Database } from "@/lib/database";
import { emailConfigProblem, sendEmail, type MailTransport } from "@/lib/email-delivery";
import { reportPath } from "@/lib/report-view";
import { supabaseV2ChildReader } from "./child-reader";
import { renderResultsEmail } from "./results-email";

type DB = SupabaseClient<Database>;
export interface ResultsEmailOwner { attemptId: string; parentId: string; childId: string }

const ownerArgs = ({ attemptId, parentId, childId }: ResultsEmailOwner) => ({ p_attempt: attemptId, p_parent: parentId, p_child: childId });
type EmailClaim = ReturnType<typeof ownerArgs> & { p_claimed_at: string };

async function settle(db: DB, claim: EmailClaim, emailId?: string) {
  try {
    const { data, error } = await db.rpc("settle_report_v2_results_email", {
      ...claim, ...(emailId && { p_email_id: emailId }),
    });
    if (error || !data) console.error("[v2 results email] could not settle claim");
  } catch {
    console.error("[v2 results email] could not settle claim");
  }
}

async function recipient(db: DB, parentId: string) {
  const [parent, auth] = await Promise.all([
    db.from("parents").select("name, email, deletion_requested_at").eq("id", parentId).maybeSingle(),
    db.auth.admin.getUserById(parentId),
  ]);
  const user = auth.data.user;
  if (parent.error || auth.error || !parent.data || parent.data.deletion_requested_at || !user?.email_confirmed_at
    || user.email?.toLowerCase() !== parent.data.email.toLowerCase()) return null;
  return { email: parent.data.email, name: parent.data.name };
}

interface VerifiedClaim {
  email: string;
  origin: string;
}

async function verifiedAddress(db: DB, { attemptId, parentId }: ResultsEmailOwner) {
  const { data, error } = await db.rpc("assessment_v2_report_email", { p_attempt_id: attemptId, p_parent_id: parentId });
  return error ? null : data;
}

async function claimRolloutLease(db: DB, owner: ResultsEmailOwner) {
  const args = ownerArgs(owner);
  const { data, error } = await db.rpc("claim_report_v2_results_email", args);
  if (error) throw error;
  return data ? { ...args, p_claimed_at: data } : null;
}

// This RPC admits and holds in one write. The attempt row fences recovery and the rollout lease.
async function claimPublicLease(db: DB, owner: ResultsEmailOwner) {
  const { data, error } = await db.rpc("assessment_v2_hold_report_email", {
    p_attempt_id: owner.attemptId, p_parent_id: owner.parentId, p_child_id: owner.childId,
  });
  if (error) throw error;
  return data ? { ...ownerArgs(owner), p_claimed_at: data } : null;
}

export interface DeliveryOptions { transport?: MailTransport; signal?: AbortSignal; verifiedClaim?: VerifiedClaim }

/** Verified claims, owned completion and recovery send the same message under the attempt's existing lease. */
export async function sendV2ResultsEmail(db: DB, owner: ResultsEmailOwner, options: DeliveryOptions = {}) {
  const { transport, signal, verifiedClaim } = options;
  if (signal?.aborted || (!transport && emailConfigProblem())) return;
  if (process.env.REPORT_V2_ENABLED === "on") {
    try {
      const claim = await claimRolloutLease(db, owner);
      if (claim && await deliver(db, owner, claim, true, options)) return;
    } catch {
      console.error("[v2 results email] could not claim the rollout lease");
    }
  }
  if (!verifiedClaim || signal?.aborted) return;
  try {
    const claim = await claimPublicLease(db, owner);
    if (claim) await deliver(db, owner, claim, false, options);
  } catch {
    console.error("[v2 results email] could not claim the public lease");
  }
}

/** Returns true once the message went or its transport outcome requires keeping the lease. */
async function deliver(db: DB, owner: ResultsEmailOwner, claim: EmailClaim, admitAtTransport: boolean, options: DeliveryOptions): Promise<boolean> {
  const { transport, signal, verifiedClaim } = options;
  const { parentId, childId, attemptId } = owner;
  let release = true;
  try {
    const [stored, child, to] = await Promise.all([
      supabaseAssessmentV2Store(db).readAttempt(attemptId),
      supabaseV2ChildReader(db)(parentId, childId),
      recipient(db, parentId),
    ]);
    const attempt = stored?.attempt;
    const email = admitAtTransport ? to?.email : verifiedClaim?.email;
    if (attempt?.parentId !== parentId || attempt.childId !== childId
      || attempt.status !== "completed" || !attempt.result || !attempt.completedAt || !email || !child) return false;
    if (!["placed", "early-sign", "clear"].includes(attempt.result.status)) return false;

    const origin = verifiedClaim?.origin ?? `https://${WEBSITE}`;
    const reportUrl = `${origin}${reportPath(attemptId)}?src=email`;
    const words = renderResultsEmail({ childName: child.firstName, parentName: to?.name ?? null, reportUrl });
    const result = await sendEmail({
      ...words, sender: { to: "parent", from: "results-founders" }, to: email, replyTo: SUPPORT_EMAIL,
      idempotencyKey: `report-v2-results/${attemptId}`,
      ...(!admitAtTransport && { log: { kind: "assessment_v2_report", parentId, childId } }),
    }, { transport, options: {
      signal,
      async admit() {
        if (!admitAtTransport) {
          const address = await verifiedAddress(db, owner);
          return address?.toLowerCase() === email.toLowerCase() && !signal?.aborted;
        }
        const current = await recipient(db, parentId);
        if (current?.email !== email || signal?.aborted) return false;
        const { data, error } = await db.rpc("admit_report_v2_results_email", claim);
        return !error && data === "admitted";
      },
    } });
    if (result.status === "unknown") {
      release = false;
      console.error("[v2 results email] transport outcome unknown");
      return true;
    }
    if (result.status === "sent") {
      release = false;
      await settle(db, claim, result.emailId);
      return true;
    }
  } catch {
    console.error("[v2 results email] could not prepare the message");
  } finally {
    if (release) await settle(db, claim);
  }
  return false;
}
