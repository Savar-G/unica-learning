import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isClearlyRushed } from "@/lib/assessment-v2-attempt/report-reliability";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import { BOOKING_URL, SUPPORT_EMAIL, WEBSITE, safeBookingUrl } from "@/lib/contact";
import type { Database } from "@/lib/database";
import { sendEmailOnce, type MailTransport, type SendLedger } from "@/lib/email-delivery";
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

function resultsLedger(db: DB): SendLedger<ResultsEmailOwner, ResultsEmailOwner & { claimedAt: string }> {
  const args = ({ attemptId, parentId, childId }: ResultsEmailOwner) => ({ p_attempt: attemptId, p_parent: parentId, p_child: childId });
  const settle = async (owner: ResultsEmailOwner & { claimedAt: string }, emailId?: string) => {
    try {
      const { data, error } = await db.rpc("settle_report_v2_results_email", {
        ...args(owner), p_claimed_at: owner.claimedAt, ...(emailId && { p_email_id: emailId }),
      });
      if (error || !data) console.error("[v2 results email] could not settle claim");
    } catch {
      console.error("[v2 results email] could not settle claim");
    }
  };
  return {
    async claim(owner) {
      const { data, error } = await db.rpc("claim_report_v2_results_email", args(owner));
      if (error) throw new Error("v2 results email: claim failed");
      return data ? { ...owner, claimedAt: data } : null;
    },
    sent: settle,
    refused: (owner) => settle(owner),
    unknown: async () => { console.error("[v2 results email] transport outcome unknown"); },
  };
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
  const plan = data && planFromColumns(data);
  return plan?.kind === "free_month" || plan?.kind === "paying"
    || (plan?.kind === "ending" && plan.endsOn !== null && Date.parse(plan.endsOn) > Date.now());
}

/** The verified owner's results. Scheduling runs outside the test/claim response. */
export async function sendV2ResultsEmail(db: DB, owner: ResultsEmailOwner, transport?: MailTransport) {
  if (process.env.REPORT_V2_ENABLED !== "on") return;
  const { parentId, childId, attemptId } = owner;
  try {
    const [pilot, stored, to, child] = await Promise.all([
      db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle(),
      supabaseAssessmentV2Store(db).readAttempt(attemptId),
      recipient(db, parentId),
      supabaseV2ChildReader(db)(parentId, childId),
    ]);
    const attempt = stored?.attempt;
    if (!pilot.data || !stored || !attempt || attempt.parentId !== parentId || attempt.childId !== childId
      || attempt.status !== "completed" || !attempt.result || !attempt.completedAt || !to || !child) return;

    const origin = `https://${WEBSITE}`;
    const report = `${origin}${reportPath(attemptId)}?src=email`;
    const links = { report, retake: `${report}#report-rush-title`, dashboard: `${origin}${childSwitchPath(childId)}`, call: "" };
    let state: ReportState = { status: "placed", fit: null, start: "new", rush: "rushed" };
    let retakeAvailable = false;
    let v2Book = false;
    let card = null;
    let strength = null;

    if (isClearlyRushed(stored)) {
      retakeAvailable = (await readReportRetake(db, parentId, attemptId))?.available === true;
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
      card = reportCardView({
        attempt: { result: attempt.result, grade: attempt.grade, levels: pins, topicTitles: { ...topicTitles, ...extraTitles } },
        planning, questions: new Map(), childName: child.firstName,
        regionLabel: null,
        dateLabel: formatInZone(attempt.completedAt, familyZone({ timeZone: child.timeZone, postal: child.postal, province: child.province }), { dateStyle: "long" }),
        schoolGrade: schoolGradeLabel(attempt.grade, child.subdivision),
        subdivision: child.subdivision, dashboardHref: links.dashboard, startPlanHref: null, callHref: links.call,
      });
      if (!card) return;
      state = card.state;
      v2Book = planning.enrolment === "v2-book";
      const row = card.found.strong[0];
      if (row) strength = topicNames({ [row.id]: row.title }, { testData: false }).name(row.id);
    }

    const words = renderResultsEmail({ childName: child.firstName, parentName: to.firstName, state,
      facts: { retakeAvailable, v2Book }, card, strength, links });
    if (!words) return;
    await sendEmailOnce(resultsLedger(db), owner, {
      ...words, sender: { to: "parent", from: "results-founders" }, to: to.email, replyTo: SUPPORT_EMAIL,
      idempotencyKey: `report-v2-results/${attemptId}`,
    }, { transport, admit: async () => (await recipient(db, parentId))?.email === to.email });
  } catch {
    console.error("[v2 results email] could not prepare or claim the message");
  }
}
