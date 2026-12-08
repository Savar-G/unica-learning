import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isClearlyRushed } from "@/lib/assessment-v2-attempt/report-reliability";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import { BOOKING_URL, SUPPORT_EMAIL, WEBSITE, safeBookingUrl } from "@/lib/contact";
import type { Database } from "@/lib/database";
import { emailConfigProblem, sendEmail, type EmailMessage, type MailTransport } from "@/lib/email-delivery";
import { familyZone, formatInZone } from "@/lib/family-time";
import { childSwitchPath } from "@/lib/parent-shell";
import { childPlanAccess } from "@/lib/plan-access";
import { reportEventKey } from "@/lib/report-events-server";
import { reportPath, reportReturnPath, waitlistStep } from "@/lib/report-view";
import { curriculumOf } from "@/lib/signup";
import { signupPauseState } from "@/lib/signup-pause-server";
import { topicNames, type ReportState } from "@/lib/report-wording";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { reportCardView, schoolGradeLabel } from "./card-view";
import { supabaseV2ChildReader } from "./child-reader";
import { buildReportPlanning, reportPlanningMode, unresolvedFloorStart } from "./planning";
import { attemptPurchase } from "./purchase";
import { reportPlanningData } from "./planning-data";
import { renderResultsEmail } from "./results-email";
import { isCurrentPlacementRange } from "@/lib/assessment-v2-attempt/live-levels";
import { readReportRetake } from "./rush-server";
import { supabaseTopicTitles, titledSnapshotIds } from "./topic-titles";
import { floorRecommendation, liveFloorOf } from "./view";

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

/**
 * Whether the child's plan is open, by the same gate the report page uses. A read that failed, or a plan row the gate
 * cannot place, stops this send: it is retried, never sent as if the child had no plan.
 */
async function hasActivePlan(db: DB, owner: { parentId: string; childId: string }, now: () => number) {
  const access = await childPlanAccess(owner, { db, now });
  if (access.reason === "read_failed" || access.reason === "unknown") throw new Error("v2 results email: plan details unavailable");
  return access.open;
}

async function currentRetake(db: DB, { parentId, attemptId }: ResultsEmailOwner) {
  const state = await readReportRetake(db, parentId, attemptId);
  if (!state) throw new Error("v2 results email: retake availability unknown");
  return state.available;
}

async function prepareResults(db: DB, owner: ResultsEmailOwner, now: () => number): Promise<{ message: EmailMessage; retakeAvailable: boolean | null } | null> {
  const { parentId, childId, attemptId } = owner;
  const [stored, to, child] = await Promise.all([
    supabaseAssessmentV2Store(db).readAttempt(attemptId),
    recipient(db, parentId),
    supabaseV2ChildReader(db)(parentId, childId),
  ]);
  const attempt = stored?.attempt;
  if (!stored || !attempt || attempt.parentId !== parentId || attempt.childId !== childId
    || attempt.status !== "completed" || !attempt.result || !attempt.completedAt || !to || !child) return null;
  if (!["placed", "early-sign", "clear"].includes(attempt.result.status)) return null;

  const origin = `https://${WEBSITE}`;
  const report = `${origin}${reportPath(attemptId)}?src=email`;
  const links = { report, retake: `${report}#report-rush-title`, dashboard: `${origin}${childSwitchPath(childId)}`, call: "" };
  let state: ReportState = { status: "placed", fit: null, start: "new", rush: "rushed" };
  let retakeAvailable: boolean | null = null;
  let v2Book = false;
  let card = null;
  let strength = null;
  let waitlist = null;

  if (isClearlyRushed(stored)) {
    retakeAvailable = await currentRetake(db, owner);
  } else {
    const booking = safeBookingUrl(BOOKING_URL);
    const pins = [...attempt.ladderVersions].sort((a, b) => a.position - b.position);
    const readTitles = supabaseTopicTitles(db);
    const baseline = titledSnapshotIds(attempt.result, pins);
    const extras = titledSnapshotIds(attempt.result, pins, true).filter((id) => !baseline.includes(id));
    const [topicTitles, extraTitles, key, latest] = await Promise.all([
      readTitles(baseline),
      readTitles(extras).catch(() => ({})),
      booking ? reportEventKey(db, parentId, attemptId) : null,
      attempt.result.status === "clear" && isCurrentPlacementRange(attempt.rules.liveLevels)
        ? readReportRetake(db, parentId, attemptId).catch(() => null) : null,
    ]);
    links.call = key ? `${origin}/r/call?key=${key}` : booking;

    const floor = liveFloorOf(attempt.result.start, attempt.rules.liveLevels);
    const mode = reportPlanningMode(floor, attempt.reportOnly);
    const planning = await buildReportPlanning(reportPlanningData(db, supabaseBankStore(db), (childOwner) => hasActivePlan(db, childOwner, now)), {
      attemptId, parentId, childId, result: attempt.result, pins, topicTitles, schoolGrade: attempt.grade, postal: child.postal,
    }, mode);
    if (planning.enrolment === null) return null;
    const view = reportCardView({
      attempt: { result: attempt.result, grade: attempt.grade, levels: pins, liveLevels: attempt.rules.liveLevels, higherLevelsComing: latest?.latest === attemptId, topicTitles: { ...topicTitles, ...extraTitles } },
      planning, questions: new Map(), childName: child.firstName,
      regionLabel: null,
      dateLabel: formatInZone(attempt.completedAt, familyZone({ timeZone: child.timeZone, postal: child.postal, country: child.country, subdivision: child.subdivision, province: child.province }), { dateStyle: "long" }),
      schoolGrade: schoolGradeLabel(attempt.grade, child.subdivision),
      subdivision: child.subdivision, dashboardHref: links.dashboard, startPlanHref: null, callHref: links.call,
    });
    if (!view) return null;
    const unresolvedStart = unresolvedFloorStart(floor, planning, attempt.reportOnly, mode);
    card = unresolvedStart ? {
      ...view,
      emailComparison: floorRecommendation(unresolvedStart, attempt.result.status),
      emailPlacementDetails: [],
      reach: view.reach ? { ...view.reach, start: null } : null,
    } : view;
    state = card.state;
    v2Book = planning.enrolment === "v2-book";
    // The report and the join route hide the waitlist from a paused family; so does the email.
    if (planning.enrolment === "none" && attemptPurchase({ result: attempt.result, reportOnly: attempt.reportOnly }, child).kind === "waitlist"
      && await signupPauseState(parentId, { db }) === "open") {
      const { email } = waitlistStep(child.firstName ?? "your child", curriculumOf(child.province));
      waitlist = { label: email.label, href: `${origin}${reportReturnPath(attemptId, { src: "email", step: email.step })}` };
    }
    const row = card.found.strong[0];
    if (row) strength = topicNames({ [row.id]: row.title }, { testData: false }).name(row.id);
  }

  const words = renderResultsEmail({ childName: child.firstName, parentName: to.firstName, state,
    facts: { retakeAvailable: retakeAvailable === true, v2Book }, card, strength, links, waitlist });
  return words && {
    retakeAvailable,
    message: {
      ...words, sender: { to: "parent", from: "results-founders" }, to: to.email, replyTo: SUPPORT_EMAIL,
      idempotencyKey: `report-v2-results/${attemptId}`,
    },
  };
}

interface DeliveryOptions { transport?: MailTransport; signal?: AbortSignal; now?: () => number }

/** Verified claims and completed attempts use the same lease and admission as scheduled recovery. */
export async function sendV2ResultsEmail(db: DB, owner: ResultsEmailOwner, { transport, signal, now = Date.now }: DeliveryOptions = {}) {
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
      const prepared = await prepareResults(db, owner, now);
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
