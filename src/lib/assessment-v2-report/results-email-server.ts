import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isClearlyRushed } from "@/lib/assessment-v2-attempt/report-reliability";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import { BOOKING_URL, SUPPORT_EMAIL, WEBSITE, safeBookingUrl } from "@/lib/contact";
import type { Database } from "@/lib/database";
import { emailConfigProblem, sendEmail, type EmailMessage, type MailTransport } from "@/lib/email-delivery";
import { familyZone, formatInZone } from "@/lib/family-time";
import { childSwitchPath } from "@/lib/parent-shell";
import { planFromColumns } from "@/lib/plan-state";
import { reportEventKey } from "@/lib/report-events-server";
import { reportPath } from "@/lib/report-view";
import { topicNames, type ReportState } from "@/lib/report-wording";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { reportCardView, schoolGradeLabel } from "./card-view";
import { supabaseV2ChildReader } from "./child-reader";
import { buildReportPlanning } from "./planning";
import { reportPlanningData } from "./planning-data";
import { renderResultsEmail } from "./results-email";
import { readReportRetake } from "./rush-server";
import { supabaseTopicTitles, titledSnapshotIds } from "./topic-titles";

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
  return { email: parent.data.email, firstName: parent.data.name.trim().split(/\s+/)[0] || null };
}

/** Read billing facts for the email's wording. Results still send for every enrolment state. */
async function hasActivePlan(db: DB, { parentId, childId }: { parentId: string; childId: string }) {
  const { data, error } = await db.from("child_plan_states").select("kind, next_charge_at, ends_at, monthly_cents, ending_free")
    .eq("parent_id", parentId).eq("child_id", childId).maybeSingle();
  if (error) throw new Error("v2 results email: plan details unavailable");
  if (!data) return false;
  const plan = planFromColumns(data);
  const ending = plan?.kind === "ending" ? Date.parse(plan.endsOn ?? "") : null;
  if (!plan || plan.kind === "unknown" || (ending !== null && !Number.isFinite(ending))) {
    throw new Error("v2 results email: plan details unknown");
  }
  return plan.kind === "free_month" || plan.kind === "paying" || (ending !== null && ending > Date.now());
}

async function currentRetake(db: DB, { parentId, attemptId }: ResultsEmailOwner) {
  const state = await readReportRetake(db, parentId, attemptId);
  if (!state) throw new Error("v2 results email: retake availability unknown");
  return state.available;
}

async function prepareResults(db: DB, owner: ResultsEmailOwner): Promise<{ message: EmailMessage; retakeAvailable: boolean | null } | null> {
  const { parentId, childId, attemptId } = owner;
  const [stored, to, child] = await Promise.all([
    supabaseAssessmentV2Store(db).readAttempt(attemptId),
    recipient(db, parentId),
    supabaseV2ChildReader(db)(parentId, childId),
  ]);
  const attempt = stored?.attempt;
  if (!stored || !attempt || attempt.parentId !== parentId || attempt.childId !== childId
    || attempt.status !== "completed" || !attempt.result || !attempt.completedAt || !to || !child) return null;

  const origin = `https://${WEBSITE}`;
  const report = `${origin}${reportPath(attemptId)}?src=email`;
  const links = { report, retake: `${report}#report-rush-title`, dashboard: `${origin}${childSwitchPath(childId)}`, call: "" };
  let state: ReportState = { status: "placed", fit: null, start: "new", rush: "rushed" };
  let retakeAvailable: boolean | null = null;
  let v2Book = false;
  let card = null;
  let strength = null;

  if (isClearlyRushed(stored)) {
    retakeAvailable = await currentRetake(db, owner);
  } else {
    const booking = safeBookingUrl(BOOKING_URL);
    const pins = [...attempt.ladderVersions].sort((a, b) => a.position - b.position);
    const readTitles = supabaseTopicTitles(db);
    const baseline = titledSnapshotIds(attempt.result, pins);
    const extras = titledSnapshotIds(attempt.result, pins, true).filter((id) => !baseline.includes(id));
    const [topicTitles, extraTitles, key] = await Promise.all([
      readTitles(baseline),
      readTitles(extras).catch(() => ({})),
      booking ? reportEventKey(db, parentId, attemptId) : null,
    ]);
    links.call = key ? `${origin}/r/call?key=${key}` : booking;

    const planning = await buildReportPlanning(reportPlanningData(db, supabaseBankStore(db), (childOwner) => hasActivePlan(db, childOwner)), {
      attemptId, parentId, childId, result: attempt.result, pins, topicTitles, schoolGrade: attempt.grade, postal: child.postal,
    });
    if (planning.enrolment === null) return null;
    card = reportCardView({
      attempt: { result: attempt.result, grade: attempt.grade, levels: pins, topicTitles: { ...topicTitles, ...extraTitles } },
      planning, questions: new Map(), childName: child.firstName,
      regionLabel: null,
      dateLabel: formatInZone(attempt.completedAt, familyZone({ timeZone: child.timeZone, postal: child.postal, province: child.province }), { dateStyle: "long" }),
      schoolGrade: schoolGradeLabel(attempt.grade, child.subdivision),
      subdivision: child.subdivision, dashboardHref: links.dashboard, startPlanHref: null, callHref: links.call,
    });
    if (!card) return null;
    state = card.state;
    v2Book = planning.enrolment === "v2-book";
    const row = card.found.strong[0];
    if (row) strength = topicNames({ [row.id]: row.title }, { testData: false }).name(row.id);
  }

  const words = renderResultsEmail({ childName: child.firstName, parentName: to.firstName, state,
    facts: { retakeAvailable: retakeAvailable === true, v2Book }, card, strength, links });
  return words && {
    retakeAvailable,
    message: {
      ...words, sender: { to: "parent", from: "results-founders" }, to: to.email, replyTo: SUPPORT_EMAIL,
      idempotencyKey: `report-v2-results/${attemptId}`,
    },
  };
}

interface DeliveryOptions { transport?: MailTransport; signal?: AbortSignal }

/** Verified claims and completed attempts use the same lease and admission as scheduled recovery. */
export async function sendV2ResultsEmail(db: DB, owner: ResultsEmailOwner, { transport, signal }: DeliveryOptions = {}) {
  if (process.env.REPORT_V2_ENABLED !== "on" || signal?.aborted || (!transport && emailConfigProblem())) return;
  let claim: EmailClaim | undefined;
  try {
    const args = ownerArgs(owner);
    const { data, error } = await db.rpc("claim_report_v2_results_email", args);
    if (error) throw error;
    if (!data) return;
    const held = claim = { ...args, p_claimed_at: data };

    // One rebuild when observed availability changed while the message was waiting for transport.
    for (let pass = 0; pass < 2 && !signal?.aborted; pass++) {
      const prepared = await prepareResults(db, owner);
      if (!prepared) break;
      const { message, retakeAvailable } = prepared;
      let rebuild = false;
      const result = await sendEmail(message, { transport, options: {
        signal,
        async admit() {
          const to = await recipient(db, owner.parentId);
          if (to?.email !== message.to || signal?.aborted) return false;
          const { data, error } = await db.rpc("admit_report_v2_results_email", {
            ...held, ...(retakeAvailable !== null && { p_retake_available: retakeAvailable }),
          });
          rebuild = !error && data === "retake_changed";
          return !error && data === "admitted";
        },
      } });
      if (result.status === "sent") {
        await settle(db, held, result.emailId);
        return;
      }
      if (result.status === "unknown") {
        console.error("[v2 results email] transport outcome unknown");
        return;
      }
      if (!rebuild) break;
    }
  } catch {
    console.error("[v2 results email] could not prepare or claim the message");
  }
  // Preparation failed or transport confirmed it did not send. A new run can rebuild the message.
  if (claim) await settle(db, claim);
}

/** The reminders cron lists a bounded batch, including attempts with no request callback. */
export async function recoverV2ResultsEmails(db: DB, options: DeliveryOptions) {
  if (process.env.REPORT_V2_ENABLED !== "on" || options.signal?.aborted) return { due: 0 };
  try {
    const { data, error } = await db.rpc("due_report_v2_results_emails");
    if (error) throw error;
    for (const attempt of data ?? []) {
      if (options.signal?.aborted) break;
      await sendV2ResultsEmail(db, { attemptId: attempt.attempt_id, parentId: attempt.parent_id, childId: attempt.child_id }, options);
    }
    return { due: data?.length ?? 0 };
  } catch {
    console.error("[v2 results email] recovery unavailable");
    return { error: "run_failed" as const };
  }
}
