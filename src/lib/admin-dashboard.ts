import { signupPauseAt, signupPauseCutoff } from "@/lib/signup-pause-server";
import { savedSignupPromoCode, type SignupPromoCode } from "@/lib/signup-promo";
import { formatCalendarDate, formatInZone, localDay, PACIFIC_ZONE } from "@/lib/family-time";
import { familyPlanWords } from "@/lib/family-plan-words";
// The admin dashboard and activity log (D-099) in plain data: every family with its stage, the KPIs of a date range,
// the daily series, the email log and the activity events. Pure: no network, database or clock (the caller passes
// `now`), so the pages only fetch (dashboardRows in admin-store) and show. Days are Pacific days.
import type { Province } from "@/lib/assessment";
import type { AssessmentStatus } from "@/lib/test-api";
import { canGetEmail, nextStartReminder, type StartKind } from "@/lib/reminder-schedule";
import type { LogKind, LogStatus } from "@/lib/email-log-kinds";
import { REMINDER_KINDS } from "@/lib/email-log-kinds";
import { keepsNoSendCopy, isSendKind, type SendKind, type SendOutcome } from "@/lib/email-send-kinds";
import type { WorkbookEmailKind, WorkbookEmailStatus } from "@/lib/workbook-email";
import type { DeliveryType } from "@/lib/resend-webhook";
import { DELIVERY_STATUS, logDeliveryState, reportAlertState, reportEmailState, type DeliveryState } from "@/lib/delivery-state";
import { PLAN_REMINDER_ADMIN } from "@/lib/plan-reminder";
import { signupSourceLabel } from "@/lib/visit-source";

// Rows, as admin-store reads them

export interface RawParent { id: string; created_at: string; name: string; email: string; postal: string | null; source: Record<string, string> | null }
export interface RawChild { id: string; created_at: string; parent_id: string; first_name: string; grade: number; province: Province }
export interface RawTest { id: string; created_at: string; status: AssessmentStatus; parent_id: string; child_id: string; grade: number; province: Province; started_at: string; completed_at: string | null; last_answer_at: string | null; answered: number }
export interface RawReport { id: string; created_at: string; assessment_id: string; parent_id: string; child_id: string; emailed_at: string | null; email_id: string | null; email_error: string | null; alerted_at: string | null; alert_error: string | null; email_clicks: number; email_first_clicked_at: string | null }
export interface RawCard {
  id: string; created_at: string; updated_at: string; parent_id: string; child_id: string; plan: "one" | "both"; price: number;
  stripe_customer_id: string | null; card_saved_at: string | null;
  /** Stripe has a finished card setup that the site did not record (the parent left before the thank-you page). */
  saved_in_stripe_only?: boolean;
}
export interface RawWaitlist { id: string; created_at: string; parent_id: string; child_id: string; province: Province }
export interface RawEmail { id: string; created_at: string; parent_id: string; child_id: string | null; assessment_id: string | null; kind: LogKind; status: LogStatus | null; attempts: number; sent_at: string | null; error: string | null; clicks: number; first_clicked_at: string | null }
/** A Stripe subscription of a saved card's customer. Times are ISO. `amount`: the price per unit, in cents. */
export interface RawSubscription {
  id: string;
  customer: string;
  status: string;
  created: string;
  /** When it ended or was cancelled; null while it runs. */
  endedAt: string | null;
  /** When its free trial ends (D-139): the first charge. Null when it had no trial. */
  trialEnd: string | null;
  amount: number | null;
  quantity: number;
  interval: "day" | "week" | "month" | "year" | null;
  intervalCount: number;
  currency: string | null;
}

/**
 * One row of the send log (public.email_sends): one send attempt of an email with no other durable row. `parent_id` is
 * null for a team email about no family. `subject` is null for the emails with a secret and the contact form.
 */
export interface RawSend { id: string; created_at: string; kind: SendKind; parent_id: string | null; child_id: string | null; outcome: SendOutcome; email_id: string | null; error: string | null; subject: string | null }
/** One row of public.workbook_emails: the workbook welcome, ready and dispatch notices, and the old plan start emails. */
export interface RawWorkbookEmail { id: string; created_at: string; parent_id: string; child_id: string; kind: WorkbookEmailKind; status: WorkbookEmailStatus; attempts: number; sent_at: string | null; email_id: string | null; error: string | null; subject: string | null }

/** The confirmation email kept on one plan-start generation. Null send status means no send attempt. */
export interface RawPlanStartEmail {
  card_setup_id: string; generation: number; parent_id: string; started_at: string;
  email_send_status: "sending" | "sent" | "failed" | "unknown" | null;
  email_attempts: number; email_claimed_at: string | null; email_sent_at: string | null;
  email_provider_id: string | null; email_error: string | null; email_subject: string | null;
}

/**
 * One delivery event from Resend's webhook (D-104), joined to its email: through the kept copy (a reminder or a report
 * email), or by `email_ref`, the email's id in the email list (a send log row or a workbook email).
 */
export interface RawDelivery { email_log_id: string | null; report_id: string | null; report_email: "parent" | "alert" | null; email_ref?: string | null; type: DeliveryType; occurred_at: string; detail: string | null }

export interface DashboardRows {
  parents: RawParent[];
  children: RawChild[];
  tests: RawTest[];
  reports: RawReport[];
  cards: RawCard[];
  waitlist: RawWaitlist[];
  emails: RawEmail[];
  /** The send log (public.email_sends): the families' emails, and the team emails about no family. */
  sends?: RawSend[];
  /** The workbook emails (public.workbook_emails). */
  workbookEmails?: RawWorkbookEmail[];
  /** Plan confirmation emails kept on public.plan_starts. */
  planStartEmails?: RawPlanStartEmail[];
  /** Resend's delivery events of the emails with a kept copy (D-104), each with the email it belongs to. */
  deliveries: RawDelivery[];
  subscriptions: RawSubscription[];
  /** Parents left out of the numbers: admin accounts and families marked as a test (D-099). */
  testIds: string[];
  /** Why payment status is unknown (no Stripe key, or Stripe failed); null when Stripe answered. */
  stripeNote: string | null;
  /** The mode of the Stripe key that answered; null when Stripe was not asked or failed. */
  stripeMode: "live" | "test" | null;
}


// Stages

/** The funnel, in order. A family's stage is the furthest one it reached. */
export const STAGES = ["account", "started", "finished", "card_started", "card_saved", "trial", "paying"] as const;
export type FunnelStage = (typeof STAGES)[number];
/**
 * Waitlist sits beside "finished": a non-BC family finished the test and joined the waitlist instead of a plan.
 * Cancelled sits beside "paying": the family had a subscription, and none is paying or in its free trial now.
 */
export type Stage = FunnelStage | "waitlist" | "cancelled";
export const ALL_STAGES: readonly Stage[] = [...STAGES, "cancelled", "waitlist"];

export const STAGE_TEXT: Record<Stage, string> = {
  account: "Signed up, no test", started: "Test started", finished: "Test finished", card_started: "Opened payment page",
  card_saved: "Card saved", trial: "In free trial", paying: "Paying", cancelled: "Cancelled", waitlist: "Waitlist",
};
export const STAGE_SHORT: Record<Stage, string> = {
  account: "Signed up", started: "Started test", finished: "Finished test", card_started: "Payment page",
  card_saved: "Card saved", trial: "Free trial", paying: "Paying", cancelled: "Cancelled", waitlist: "Waitlist",
};
/** What happens next for a family in this stage, or what Savar can do. */
export const STAGE_ACTION: Record<Stage, string> = {
  account: "Start reminders go out automatically: on day 1, and a last one on day 3.",
  started: "The continue reminder goes out automatically.",
  finished: "Report sent. Waiting for the parent to choose a plan.",
  card_started: "The parent left the payment page. Consider a personal email.",
  card_saved: `After you confirm the first workbook has arrived at the family's home, press "${familyPlanWords.adminAction}" under Plans and delivery.`,
  trial: `In the free first month. ${PLAN_REMINDER_ADMIN}.`,
  paying: "Nothing to do.",
  cancelled: "The Stripe subscription ended. Consider asking the parent why.",
  waitlist: "Not BC. Waiting for their curriculum.",
};
const RANK: Record<Stage, number> = { account: 0, started: 1, finished: 2, waitlist: 2, card_started: 3, card_saved: 4, trial: 5, paying: 6, cancelled: 6 };
/**
 * Stripe statuses that count as paying. past_due is still a subscriber whose last charge failed (shown in Needs you).
 * D-139: trialing is not paying: the free trial is its own stage, since paying after it is the test of the price.
 */
const PAYING = new Set(["active", "past_due"]);
/** Stripe statuses of a subscription that never started (the first payment did not go through): not counted at all. */
const NEVER_STARTED = new Set(["incomplete", "incomplete_expired"]);
/** A subscription's amount per month, in dollars: the price times the quantity, spread over its billing period. */
export function monthlyAmount(s: RawSubscription): number {
  if (s.amount === null || !s.interval) return 0;
  const months = { day: 12 / 365, week: 12 / 52, month: 1, year: 12 }[s.interval] * Math.max(1, s.intervalCount);
  return (s.amount * Math.max(1, s.quantity)) / 100 / months;
}

// Emails

/** The workbook emails' kinds in the admin's lists. A plan start row of public.workbook_emails is the kind "plan_start". */
export type WorkbookListKind = "workbook_welcome" | "workbook_ready" | "workbook_dispatch";
/** Every email kind the admin shows: email log kinds, the two report-row emails, send log kinds and workbook emails. */
export type EmailKind = LogKind | "report" | "alert" | SendKind | WorkbookListKind;
export interface EmailKindInfo { kind: EmailKind; label: string; subject: string; to: string; trigger: string }
/**
 * What the admin says about each kind, keyed by kind so a new kind in the email log fails the build until it has words
 * here. The order of the keys is the order of the admin's lists. The subjects follow reminder-email.ts, report-email.ts
 * and workbook-scan-reminder-email.ts.
 */
const EMAIL_KIND_INFO: { readonly [K in EmailKind]: Omit<EmailKindInfo, "kind"> } = {
  start: { label: "Start reminder", subject: "{child}'s free math check is ready", to: "Parent", trigger: "Account made, no test started" },
  start_followup: { label: "Last start reminder", subject: "A quick question about {child}'s math test", to: "Parent", trigger: "Day 3, still no test started" },
  continue: { label: "Continue reminder", subject: "{child}'s math test is saved", to: "Parent", trigger: "Test started, not finished" },
  come_back: { label: "Come back reminder", subject: "{child} can start the math test fresh", to: "Parent", trigger: "Test expired before the end" },
  report: { label: "Report email", subject: "{child}'s math report is ready", to: "Parent", trigger: "Test finished, report built" },
  alert: { label: "Report alert", subject: "Test finished: {child}, grade {grade}, working at ...", to: "You", trigger: "Test finished, report built" },
  unsubscribe: { label: "Unsubscribe", subject: "No email: the parent turned reminders off", to: "-", trigger: "Parent clicked unsubscribe" },
  maya_daily: { label: "Daily Maya email (retired)", subject: "{child} talked with Maya on ...", to: "Parent", trigger: "Replaced by the weekly Maya email" },
  maya_weekly: { label: "Weekly Maya email", subject: "Weekly Maya email", to: "Parent", trigger: "Monday at 7 a.m. family time, after a week with calls" },
  maya_unsubscribe: { label: "Maya unsubscribe", subject: "No email: the parent turned Maya emails off", to: "-", trigger: "Parent clicked unsubscribe in a Maya email" },
  monthly_summary: { label: "Monthly summary email", subject: "{month} summary: {child}", to: "Parent", trigger: "The 1st of the month at 7 a.m. family time, when a summary is offered" },
  monthly_summary_unsubscribe: { label: "Monthly summary unsubscribe", subject: "No email: the parent turned monthly summary emails off", to: "-", trigger: "Parent clicked unsubscribe in a monthly summary email" },
  scan_inactivity: { label: "Scan reminder", subject: "Ready to scan your next page?", to: "Parent", trigger: "Workbook delivered, then 4 days with no pages scanned (\"Ready to scan your first pages?\" if the family has never scanned)" },
  first_pages: { label: "First pages email", subject: "The first pages of {child}'s Workbook 1", to: "Parent", trigger: "Test finished, first pages ready, no card saved (switched off until approved)" },
  signup_welcome: { label: "Welcome email", subject: "Welcome to Unica Learning", to: "Parent", trigger: "Account made on a laptop or tablet" },
  phone_welcome: { label: "Phone welcome with sign-in link", subject: "Welcome to Unica Learning: open this on a laptop or tablet", to: "Parent", trigger: "Account made on a phone (holds a sign-in link: no copy kept)" },
  sign_in_link: { label: "Sign-in link", subject: "Open this on a laptop or tablet so {child} can start", to: "Parent", trigger: "Parent asked for the link again on a phone (no copy kept)" },
  family_delete_code: { label: "Family delete code", subject: "Your code to delete your Unica Learning family account", to: "Parent", trigger: "Parent asked to delete the family (no copy kept)" },
  child_delete_code: { label: "Child delete code", subject: "Your code to delete one child from Unica Learning", to: "Parent", trigger: "Parent asked to delete one child (no copy kept)" },
  waitlist_note: { label: "Waitlist email", subject: "You're on the list for ... workbooks", to: "Parent", trigger: "Parent outside BC joined the waitlist from the report" },
  scan_link: { label: "Scan pages link", subject: "Take pictures of {child}'s workbook pages", to: "Parent", trigger: "Parent pressed \"Email me the link\" on Scan pages" },
  plan_start: { label: "Plan start email", subject: "Welcome to Unica Learning: how {child}'s free month works", to: "Parent", trigger: "You started the plan after the first workbook arrived" },
  referral_reward: { label: "Referral reward email", subject: "You earned a referral reward", to: "Parent", trigger: "A family the parent referred paid its first month" },
  assessment_v2_resume_link: { label: "Finish-later test link", subject: "Finish the math test later", to: "Parent", trigger: "A visitor pressed \"Email me a link to finish later\" in the new test (no copy or address kept)" },
  assessment_v2_report: { label: "Placement report email", subject: "{child}'s placement report", to: "Parent", trigger: "A parent saved the placement report to their account" },
  workbook_welcome: { label: "Workbook welcome", subject: "Your first workbook with Unica Learning", to: "Parent", trigger: "Card saved: the first workbook is being made" },
  workbook_ready: { label: "Workbook ready", subject: "{child}'s workbook is ready", to: "Parent", trigger: "A workbook is ready to go out" },
  workbook_dispatch: { label: "Workbook on its way", subject: "{child}'s workbook is on its way", to: "Parent", trigger: "You marked a workbook as sent" },
  contact_message: { label: "Contact form message", subject: "Contact form: name not kept", to: "You", trigger: "Someone sent the contact form (no copy kept)" },
  waitlist_alert: { label: "Waitlist alert", subject: "Waitlist from a report: {parent}", to: "You", trigger: "Parent outside BC joined the waitlist" },
  card_link_alert: { label: "Card link alert", subject: "Card link needed: {parent}", to: "You", trigger: "Plan chosen from the report, but the payment page could not open" },
  report_failure_alert: { label: "Report failed alert", subject: "Report FAILED for assessment ...", to: "You", trigger: "The report step failed" },
  report_retry_alert: { label: "Report retries stopped", subject: "Report still not sent for assessment ...", to: "You", trigger: "The report retries ran out" },
  plan_start_alert: { label: "Plan start check", subject: "A plan start needs the team", to: "You", trigger: "A plan start got no answer from Stripe for 24 hours" },
  plan_cancel_alert: { label: "Plan cancel check", subject: "A plan cancellation needs a check", to: "You", trigger: "A parent's cancel did not close" },
  plan_cancelled_alert: { label: "Plan cancelled alert", subject: "Plan cancelled: {child}", to: "You", trigger: "A parent cancelled a plan from Account" },
  family_delete_alert: { label: "Family delete alert", subject: "Family deleted from Account", to: "You", trigger: "A parent deleted the family, or the delete did not finish" },
  maya_safety_alert: { label: "Maya safety alert", subject: "Maya safety flag: read the call today", to: "You", trigger: "A call with Maya was flagged" },
  maya_spend_alert: { label: "Maya spending alert", subject: "Maya's spending this month reached the alert amount", to: "You", trigger: "Maya's month reached the alert amount" },
  scan_team_daily: { label: "Daily scan email", subject: "... waiting for our team to mark", to: "You", trigger: "8 a.m. Pacific, when answers wait for a team mark" },
  team_digest: { label: "Daily digest", subject: "Unica daily digest ...", to: "You", trigger: "7 a.m. Pacific, every day" },
};
/** Every email the site logs, in the admin's order. */
export const EMAIL_KINDS: readonly EmailKindInfo[] = (Object.keys(EMAIL_KIND_INFO) as EmailKind[]).map((kind) => ({ kind, ...EMAIL_KIND_INFO[kind] }));
/** An unsubscribe row: no email went. */
export const isUnsubscribe = (kind: EmailKind) => kind === "unsubscribe" || kind === "maya_unsubscribe" || kind === "monthly_summary_unsubscribe";
export const EMAIL_LABEL = Object.fromEntries(EMAIL_KINDS.map((k) => [k.kind, k.label])) as Record<EmailKind, string>;
/** An email to the team (SIGNUP_NOTIFY_EMAIL), not to a parent. */
export const isTeamEmail = (kind: EmailKind) => EMAIL_KIND_INFO[kind].to === "You";
/** An email whose copy the site never keeps: it holds a sign-in link or a code, or it is a message from the public. */
export const keepsNoCopy = (kind: EmailKind) => isSendKind(kind) && keepsNoSendCopy(kind);

/** What Resend said happened to an email after it took it (D-104). */
export const DELIVERY_TEXT: Record<DeliveryType, string> = {
  delivered: "Delivered", delivery_delayed: "Delivery delayed", bounced: "Bounced", complained: "Marked as spam", failed: "Not delivered", suppressed: "Not sent: address on the suppression list",
};
/** The delivery events that mean the parent did not get the email, or did not want it. */
export const deliveryProblem = (type: DeliveryType | undefined) => type === "bounced" || type === "complained" || type === "failed" || type === "suppressed";
export interface Delivery { type: DeliveryType; at: string; detail: string | null }
/** An email that did not reach the parent: Resend refused it, or it bounced, failed or was marked as spam. */
export const emailFailed = (e: EmailEvent) => e.status === "failed" || deliveryProblem(e.delivery?.type);
/** Resend's newest delivery event of a sent email as one line, or null before one arrives (D-104). */
export function deliveryLine(e: EmailEvent): { text: string; bad: boolean } | null {
  if (e.status !== "sent" || !e.delivery) return null;
  const { type, detail } = e.delivery;
  return { text: `${DELIVERY_TEXT[type]}${detail ? `: ${detail}` : ""}`, bad: deliveryProblem(type) };
}
/** "Clicked 2 times" for an email the parent clicked (D-105), else null. */
export const clicksText = (e: EmailEvent) => (e.clicks ? `Clicked ${e.clicks.count === 1 ? "once" : `${e.clicks.count} times`}` : null);
/** The kinds whose clicks are counted (D-105): the four reminders and the report email. No other email counts a click. */
const CLICK_KINDS: ReadonlySet<EmailKind> = new Set<EmailKind>([...REMINDER_KINDS, "report"]);
export const countsClicks = (kind: EmailKind) => CLICK_KINDS.has(kind);
/** The emails whose clicks are counted. */
export const clickable = (e: EmailEvent) => countsClicks(e.kind);
/** The dot of an email in the lists: failed when it did not reach the parent. */
export const emailDot = (e: EmailEvent) => (emailFailed(e) ? "failed" : e.status);

/** The kept copy of a logged email (public.email_copies, D-103): what the site handed to Resend on the last attempt. */
export interface EmailCopyView {
  outcome: "sent" | "refused" | "unknown";
  from: string | null;
  to: string;
  replyTo: string | null;
  subject: string;
  text: string;
  html: string | null;
  /** When the last attempt's copy was kept. */
  keptAt: string;
  /** Resend's delivery events of the email, oldest first (D-104). */
  events: Delivery[];
}
/** The email list id of a report's emails: "<report id>:report" or "<report id>:alert". A reminder's id is its log id. */
export const reportEmailId = (reportId: string, which: "report" | "alert") => `${reportId}:${which}`;
/** The email list id of a send log row: "<row id>:send". */
export const sendEmailId = (id: string) => `${id}:send`;
/** The email list id of a workbook email: "<row id>:workbook". */
export const workbookEmailId = (id: string) => `${id}:workbook`;
/** A plan confirmation belongs to one card setup and one generation. */
export const planStartEmailId = (cardId: string, generation: number) => `${cardId}:${generation}:plan`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * An id in the email list: a reminder's log id, "<report id>:report" or "<report id>:alert", "<row id>:send" (the send
 * log), "<row id>:workbook" (a workbook email), or "<card id>:<generation>:plan". Null for anything else.
 */
export function parseEmailId(emailId: string): { id: string; which: "plan"; generation: number } | { id: string; which?: "report" | "alert" | "send" | "workbook"; generation?: never } | null {
  const parts = emailId.split(":");
  if (parts.length === 3 && UUID.test(parts[0]) && parts[2] === "plan" && /^[1-9][0-9]*$/.test(parts[1])) {
    const generation = Number(parts[1]);
    return Number.isSafeInteger(generation) && generation <= 2_147_483_647 ? { id: parts[0], which: "plan", generation } : null;
  }
  const [id, which, ...rest] = parts;
  if (!UUID.test(id ?? "") || rest.length > 0) return null;
  if (which === undefined) return { id };
  return which === "report" || which === "alert" || which === "send" || which === "workbook" ? { id, which } : null;
}

export interface EmailEvent {
  id: string;
  kind: EmailKind;
  /** When it was sent; for a failed or waiting email, when it was logged. */
  at: string;
  /** Where its send ledger stands (src/lib/delivery-state.ts). */
  state: DeliveryState;
  /** The state as the admin counts it: DELIVERY_STATUS[state]. */
  status: "sent" | "failed" | "pending";
  /** Null for a team email about no family (the daily digest, the contact form). */
  familyId: string | null;
  familyName: string | null;
  childName: string | null;
  subject: string;
  attempts: number;
  error: string | null;
  /** Resend's newest delivery event of the email (D-104); null before any arrives, or for an email without a copy. */
  delivery: Delivery | null;
  /** The parent's visits from the email's button (D-105): how many, and the first; null when never clicked. */
  clicks: { count: number; first: string } | null;
}

// Families

export interface FamilyTest { id: string; childId: string; childName: string; status: AssessmentStatus; startedAt: string; completedAt: string | null; lastAnswerAt: string | null; answered: number; reportId: string | null }

export interface Family {
  id: string;
  name: string;
  email: string;
  /** Null when the parent signed up on a phone (D-134). */
  postal: string | null;
  createdAt: string;
  /** utm_source, else the referrer's host; null when the signup did not say. */
  source: string | null;
  promoCode?: SignupPromoCode;
  children: { id: string; name: string; grade: number; province: Province }[];
  stage: Stage;
  /** When the family reached its stage. */
  stageAt: string;
  /** Every stage it reached, with when (the first time). */
  reached: Partial<Record<Stage, string>>;
  /** Newest first. */
  tests: FamilyTest[];
  /** Every test it started expired. */
  expired: boolean;
  /** The newest card setup, for display. */
  card: { plan: string; price: number; savedAt: string | null; updatedAt: string; customerId: string | null } | null;
  /**
   * Every card setup (one per child), oldest first. `foundInStripe`: the save is Stripe's alone (the site did not record
   * it; see confirmCardsInStripe in admin-store).
   */
  cards: { childId: string; savedAt: string | null; createdAt: string; customerId: string | null; foundInStripe: boolean }[];
  /** The paying subscription, else the newest ended one; null when the family never subscribed. */
  subscription: { status: string; since: string; endedAt: string | null; monthly: number } | null;
  /** Every subscription that started, on any of the family's customers, oldest first. */
  subscriptions: RawSubscription[];
  /** Newest first, including the report alerts to Savar. */
  emails: EmailEvent[];
  /** The newest email to the parent (not an alert, not an unsubscribe). */
  lastEmail: EmailEvent | null;
  unsubscribed: boolean;
  /**
   * The start reminder each child with no test gets next, by the job's own rules (D-102); empty when the parent
   * unsubscribed or the address cannot get email. `at` can be past: the job sends it on its next run (every 15 minutes).
   */
  nextReminders: { childName: string; kind: StartKind; at: string }[];
  lastActivityAt: string;
  /** An admin's own family or one marked as a test: left out of the numbers unless asked for. */
  test: boolean;
}

const latest = (xs: (string | null | undefined)[]) => xs.reduce<string>((m, x) => (x && x > m ? x : m), "");
const earliest = (xs: (string | null | undefined)[]) => xs.reduce<string | null>((m, x) => (x && (!m || x < m) ? x : m), null);
const newestFirst = <T extends { at: string }>(a: T, b: T) => b.at.localeCompare(a.at);

function subjectFor(kind: EmailKind, child: string | null, grade: number | null): string {
  return EMAIL_KIND_INFO[kind].subject.replace("{child}", child ?? "Your child").replace("{grade}", grade === null ? "?" : String(grade));
}

/** The newest delivery event of each email, by its id in the email list. */
function deliveriesByEmail(rows: readonly RawDelivery[]): Map<string, Delivery> {
  const out = new Map<string, Delivery>();
  for (const d of rows) {
    const key = d.email_ref ?? d.email_log_id ?? (d.report_id && reportEmailId(d.report_id, d.report_email === "alert" ? "alert" : "report"));
    const held = key ? out.get(key) : undefined;
    if (key && (!held || held.at <= d.occurred_at)) out.set(key, { type: d.type, at: d.occurred_at, detail: d.detail });
  }
  return out;
}

const SEND_STATE: Record<SendOutcome, DeliveryState> = { sent: "sent", refused: "refused", unknown: "unknown" };

/** A send log row as an email in the lists. `family`: null for a team email about no family. */
export function sendEvent(r: RawSend, family: { id: string; name: string } | null, childName: string | null, delivery: Delivery | null): EmailEvent {
  const state = SEND_STATE[r.outcome];
  return {
    id: sendEmailId(r.id), kind: r.kind, at: r.created_at, state, status: DELIVERY_STATUS[state],
    familyId: family?.id ?? null, familyName: family?.name ?? null, childName,
    subject: r.subject ?? subjectFor(r.kind, childName, null),
    attempts: 1, error: r.error, delivery, clicks: null,
  };
}

const WORKBOOK_LIST_KIND: Record<WorkbookEmailKind, WorkbookListKind | "plan_start"> = {
  welcome: "workbook_welcome", ready: "workbook_ready", dispatch: "workbook_dispatch", plan_start: "plan_start",
};
const WORKBOOK_STATE: Record<Exclude<WorkbookEmailStatus, "skipped">, DeliveryState> = {
  pending: "unsent", sending: "claimed", sent: "sent", failed: "refused", unknown: "unknown",
};

/** A workbook email as an email in the lists; null for a skipped one (a later email took its place; none went). */
export function workbookEvent(r: RawWorkbookEmail, family: { id: string; name: string }, childName: string | null, delivery: Delivery | null): EmailEvent | null {
  if (r.status === "skipped") return null;
  const kind = WORKBOOK_LIST_KIND[r.kind];
  const state = WORKBOOK_STATE[r.status];
  return {
    id: workbookEmailId(r.id), kind, at: r.sent_at ?? r.created_at, state, status: DELIVERY_STATUS[state],
    familyId: family.id, familyName: family.name, childName,
    subject: r.subject ?? subjectFor(kind, childName, null),
    attempts: Math.max(1, r.attempts), error: r.error, delivery, clicks: null,
  };
}

/** The team emails about no family, newest first. */
export function teamEmails(rows: DashboardRows): EmailEvent[] {
  const deliveryOf = deliveriesByEmail(rows.deliveries);
  return (rows.sends ?? []).filter((s) => s.parent_id === null).map((s) => sendEvent(s, null, null, deliveryOf.get(sendEmailId(s.id)) ?? null)).sort(newestFirst);
}

export function buildFamilies(rows: DashboardRows, now = new Date()): Family[] {
  const cutoff = signupPauseCutoff();
  const testIds = new Set(rows.testIds);
  const childName = new Map(rows.children.map((c) => [c.id, c.first_name]));
  const testById = new Map(rows.tests.map((t) => [t.id, t]));
  const reportByTest = new Map(rows.reports.map((r) => [r.assessment_id, r.id]));
  const deliveryOf = deliveriesByEmail(rows.deliveries);
  const sends = (rows.sends ?? []).filter((s): s is RawSend & { parent_id: string } => s.parent_id !== null);
  const workbookEmails = rows.workbookEmails ?? [];
  const subsOf = new Map<string, RawSubscription[]>();
  for (const s of rows.subscriptions) if (!NEVER_STARTED.has(s.status)) subsOf.set(s.customer, [...(subsOf.get(s.customer) ?? []), s]);

  return rows.parents.map((p) => {
    const mine = <T extends { parent_id: string }>(xs: T[]) => xs.filter((x) => x.parent_id === p.id);
    const children = mine(rows.children);
    const tests = mine(rows.tests).sort((a, b) => b.started_at.localeCompare(a.started_at));
    const cards = mine(rows.cards).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const waits = mine(rows.waitlist);
    const customers = new Set(cards.flatMap((c) => (c.stripe_customer_id ? [c.stripe_customer_id] : [])));
    const subs = [...customers].flatMap((c) => subsOf.get(c) ?? []).sort((a, b) => a.created.localeCompare(b.created));
    const paying = subs.filter((s) => PAYING.has(s.status));
    const trialing = subs.filter((s) => s.status === "trialing");
    const shown = paying.at(-1) ?? trialing.at(-1) ?? subs.at(-1) ?? null;

    const emails: EmailEvent[] = mine(rows.emails).map((e) => {
      const child = e.child_id ? (childName.get(e.child_id) ?? null) : null;
      const grade = e.assessment_id ? (testById.get(e.assessment_id)?.grade ?? null) : null;
      // An unsubscribe row is no email: it counts as done.
      const state: DeliveryState = isUnsubscribe(e.kind) ? "sent" : logDeliveryState(e.status, e.error);
      return {
        id: e.id, kind: e.kind, at: e.sent_at ?? e.created_at, familyId: p.id, familyName: p.name, childName: child, attempts: e.attempts, error: e.error,
        state, status: DELIVERY_STATUS[state],
        subject: subjectFor(e.kind, child, grade),
        delivery: deliveryOf.get(e.id) ?? null,
        clicks: e.clicks > 0 && e.first_clicked_at ? { count: e.clicks, first: e.first_clicked_at } : null,
      };
    });
    for (const r of mine(rows.reports)) {
      const child = childName.get(r.child_id) ?? null;
      const grade = testById.get(r.assessment_id)?.grade ?? null;
      const base = { familyId: p.id, familyName: p.name, childName: child, attempts: 1 };
      const delivered = (which: "report" | "alert") => deliveryOf.get(reportEmailId(r.id, which)) ?? null;
      const parentState = reportEmailState(r), alertState = reportAlertState(r);
      emails.push({ ...base, id: reportEmailId(r.id, "report"), kind: "report", at: r.emailed_at ?? r.created_at, error: r.email_error, state: parentState, status: DELIVERY_STATUS[parentState], subject: subjectFor("report", child, grade), delivery: delivered("report"), clicks: r.email_clicks > 0 && r.email_first_clicked_at ? { count: r.email_clicks, first: r.email_first_clicked_at } : null });
      emails.push({ ...base, id: reportEmailId(r.id, "alert"), kind: "alert", at: r.alerted_at ?? r.created_at, error: r.alert_error, state: alertState, status: DELIVERY_STATUS[alertState], subject: subjectFor("alert", child, grade), delivery: delivered("alert"), clicks: null });
    }
    const family = { id: p.id, name: p.name };
    const nameOf = (id: string | null) => (id ? (childName.get(id) ?? null) : null);
    for (const s of mine(sends)) emails.push(sendEvent(s, family, nameOf(s.child_id), deliveryOf.get(sendEmailId(s.id)) ?? null));
    for (const w of mine(workbookEmails)) {
      const e = workbookEvent(w, family, nameOf(w.child_id), deliveryOf.get(workbookEmailId(w.id)) ?? null);
      if (e) emails.push(e);
    }
    for (const r of mine(rows.planStartEmails ?? [])) {
      if (!r.email_send_status) continue;
      const child = nameOf(cards.find((c) => c.id === r.card_setup_id)?.child_id ?? null);
      const state = WORKBOOK_STATE[r.email_send_status];
      const id = planStartEmailId(r.card_setup_id, r.generation);
      emails.push({
        id, kind: "plan_start", at: r.email_sent_at ?? r.email_claimed_at ?? r.started_at,
        familyId: p.id, familyName: p.name, childName: child, state, status: DELIVERY_STATUS[state],
        subject: r.email_subject ?? subjectFor("plan_start", child, null), attempts: r.email_attempts,
        error: r.email_error, delivery: deliveryOf.get(id) ?? null, clicks: null,
      });
    }
    emails.sort(newestFirst);

    const reached: Partial<Record<Stage, string>> = { account: p.created_at };
    const at = {
      started: earliest(tests.map((t) => t.started_at)),
      finished: earliest(tests.map((t) => t.completed_at)),
      waitlist: earliest(waits.map((w) => w.created_at)),
      card_started: earliest(cards.map((c) => c.created_at)),
      card_saved: earliest(cards.map((c) => c.card_saved_at)),
      // the start of the free trial running now, else of the first subscription
      trial: trialing.at(-1)?.created ?? subs[0]?.created ?? null,
      // the first charge: the end of the trial (or the start, without one) of a subscription that is paying, or one
      // that ended after its trial (or had none). A family in a free trial with nothing paying now is in the trial,
      // even when an older paid subscription ended.
      paying: paying.length === 0 && trialing.length > 0 ? null
        : earliest(subs.filter((s) => PAYING.has(s.status) || (s.endedAt && (!s.trialEnd || s.endedAt > s.trialEnd))).map((s) => s.trialEnd ?? s.created)),
      cancelled: subs.length > 0 && paying.length === 0 && trialing.length === 0 ? latest(subs.map((s) => s.endedAt ?? s.created)) : null,
    };
    for (const [s, when] of Object.entries(at)) if (when) reached[s as Stage] = when;
    // the furthest stage; waitlist beats finished and cancelled beats paying (same ranks), since each came after
    const stage = (Object.keys(reached) as Stage[]).reduce<Stage>((best, s) => (RANK[s] > RANK[best] || (RANK[s] === RANK[best] && (s === "waitlist" || s === "cancelled")) ? s : best), "account");
    const card = cards[0] ?? null;
    const unsubscribed = emails.some((e) => e.kind === "unsubscribe");
    const logOf = mine(rows.emails);
    const nextReminders = signupPauseAt(cutoff, p.created_at) !== "open" || unsubscribed || !canGetEmail(p.email) ? [] : children.flatMap((c) => {
      if (tests.some((t) => t.child_id === c.id)) return [];
      const first = logOf.find((e) => e.kind === "start" && e.child_id === c.id);
      const followup = logOf.some((e) => e.kind === "start_followup" && e.child_id === c.id);
      const next = nextStartReminder(Date.parse(c.created_at), { firstStartAt: first ? Date.parse(first.created_at) : null, followup }, now.getTime());
      return next ? [{ childName: c.first_name, kind: next.kind, at: new Date(next.dueAt).toISOString() }] : [];
    });

    return {
      id: p.id, name: p.name, email: p.email, postal: p.postal, createdAt: p.created_at, source: signupSourceLabel(p.source),
      promoCode: savedSignupPromoCode(p.source) ?? undefined,
      children: children.map((c) => ({ id: c.id, name: c.first_name, grade: c.grade, province: c.province })),
      stage, stageAt: reached[stage] ?? p.created_at, reached,
      tests: tests.map((t) => ({ id: t.id, childId: t.child_id, childName: childName.get(t.child_id) ?? "Child", status: t.status, startedAt: t.started_at, completedAt: t.completed_at, lastAnswerAt: t.last_answer_at, answered: t.answered, reportId: reportByTest.get(t.id) ?? null })),
      expired: tests.length > 0 && tests.every((t) => t.status === "expired"),
      card: card ? { plan: card.plan === "one" ? "Math" : "Math and reading", price: card.price, savedAt: card.card_saved_at, updatedAt: card.updated_at, customerId: card.stripe_customer_id } : null,
      cards: [...cards].reverse().map((c) => ({ childId: c.child_id, savedAt: c.card_saved_at, createdAt: c.created_at, customerId: c.stripe_customer_id, foundInStripe: !!c.saved_in_stripe_only })),
      subscription: shown ? { status: shown.status, since: shown.created, endedAt: shown.endedAt, monthly: (paying.length > 0 ? paying : trialing).reduce((n, s) => n + monthlyAmount(s), 0) } : null,
      subscriptions: subs,
      emails,
      lastEmail: emails.find((e) => !isTeamEmail(e.kind) && !isUnsubscribe(e.kind)) ?? null,
      unsubscribed,
      nextReminders,
      test: testIds.has(p.id),
      lastActivityAt: latest([p.created_at, ...tests.flatMap((t) => [t.started_at, t.last_answer_at, t.completed_at]), ...cards.flatMap((c) => [c.updated_at, c.card_saved_at]), ...waits.map((w) => w.created_at), ...subs.flatMap((s) => [s.created, s.endedAt])]),
    };
  });
}

// Activity

export type ActivityKind = "account" | "test_start" | "test_finish" | "card_start" | "card_saved" | "paying" | "cancelled" | "waitlist" | "email";
export interface Activity { at: string; kind: ActivityKind; familyId: string; familyName: string; text: string; email?: EmailEvent }

/** Everything that happened, newest first: signups, tests, payment steps and every email. */
export function activities(families: Family[]): Activity[] {
  const out: Activity[] = [];
  for (const f of families) {
    const add = (at: string | null | undefined, kind: ActivityKind, text: string, email?: EmailEvent) => {
      if (at) out.push({ at, kind, familyId: f.id, familyName: f.name, text, email });
    };
    const kids = f.children.map((c) => c.name).join(" and ");
    add(f.createdAt, "account", kids ? `signed up for ${kids}` : "signed up");
    for (const t of f.tests) {
      add(t.startedAt, "test_start", `${t.childName} started the test`);
      add(t.completedAt, "test_finish", `${t.childName} finished the test (${t.answered} answers)`);
    }
    add(f.reached.card_started, "card_start", "opened the payment page");
    for (const c of f.cards) add(c.savedAt, "card_saved", `saved a card for ${f.children.find((k) => k.id === c.childId)?.name ?? "a child"}`);
    for (const s of f.subscriptions) {
      add(s.created, "paying", `subscription started in Stripe (CAD ${monthlyAmount(s).toFixed(2)}/month)`);
      if (s.endedAt) add(s.endedAt, "cancelled", "subscription ended in Stripe");
    }
    add(f.reached.waitlist, "waitlist", "joined the waitlist");
    for (const e of f.emails) add(e.at, "email", e.kind === "unsubscribe" ? "turned reminders off" : e.kind === "maya_unsubscribe" ? "turned Maya emails off" : e.kind === "monthly_summary_unsubscribe" ? "turned monthly summary emails off" : `${EMAIL_LABEL[e.kind]}: "${e.subject}"`, e);
  }
  return out.sort(newestFirst);
}

// Days and ranges

export const RANGES = { today: { label: "Today", days: 1 }, "7d": { label: "7 days", days: 7 }, "30d": { label: "30 days", days: 30 }, all: { label: "All time", days: 0 } } as const;
export type RangeKey = keyof typeof RANGES;
export const pickRange = (raw: unknown): RangeKey => (typeof raw === "string" && Object.hasOwn(RANGES, raw) ? (raw as RangeKey) : "7d");

/** The Pacific day of a time, as YYYY-MM-DD. */
export const dayKey = (iso: string | Date) => localDay(iso, PACIFIC_ZONE);
/** The day `n` days after `day` (n may be negative). Date arithmetic on the calendar day, so DST never skips one. */
export function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const daysBack = (last: string, n: number) => Array.from({ length: n }, (_, i) => shiftDay(last, i - n + 1));

/** The Pacific days of a range, oldest first, ending today. "all" starts at the first signup (at least 14 days). */
export function rangeDays(range: RangeKey, now: Date, first: string | null): string[] {
  const today = dayKey(now);
  let n: number = RANGES[range].days;
  if (n === 0) {
    n = 14;
    if (first) for (let d = dayKey(first); d < shiftDay(today, -13); d = shiftDay(d, 1)) n++;
  }
  return daysBack(today, n);
}

// The dashboard

/**
 * One number of a range. `prev`: the same span just before (cut at the same time of day, so "today" is compared with
 * yesterday up to this time); null for all time and for point-in-time numbers. `spark`: one value per day.
 */
export interface Kpi { key: string; label: string; value: number; prev: number | null; format?: "%" | "cad"; spark: number[]; hint: string }
export interface DayCounts { day: string; accounts: number; started: number; finished: number; cards: number; emails: number }

export interface Dashboard {
  now: string;
  range: RangeKey;
  days: string[];
  /** The listed families (with the test families while "Show test families" is on), most recent activity first. */
  families: Family[];
  activity: Activity[];
  emails: EmailEvent[];
  /**
   * The same three lists for the real families only. Every count a page shows (tabs, pills, totals, charts) is taken
   * from these, never from the listed ones above: test families are listed, never counted (D-313).
   */
  real: { families: Family[]; activity: Activity[]; emails: EmailEvent[] };
  kpis: Kpi[];
  series: DayCounts[];
  /** Families that reached each funnel stage: ever, and among those who signed up in the range. */
  funnel: { stage: FunnelStage; ever: number; inRange: number }[];
  stageCounts: Record<Stage, number>;
  emailSummary: (EmailKindInfo & { sent: number; failed: number; pending: number; sentInRange: number; last: string | null; clicked: number })[];
  needs: { title: string; detail: string; tone: "warn" | "bad" | "info"; families: Family[] }[];
  stripeNote: string | null;
  stripeMode: "live" | "test" | null;
  /** Saved cards that only Stripe knew about (see confirmCardsInStripe in admin-store). */
  cardsFoundInStripe: number;
  /** Team and test families: how many there are, whether they are listed (never counted), and their parent ids. */
  tests: { count: number; shown: boolean; ids: string[] };
}

type Pick = (f: Family) => (string | null | undefined)[];
const PICK: Record<Exclude<keyof DayCounts, "day">, Pick> = {
  accounts: (f) => [f.createdAt],
  started: (f) => f.tests.map((t) => t.startedAt),
  finished: (f) => f.tests.map((t) => t.completedAt),
  cards: (f) => f.cards.map((c) => c.savedAt),
  emails: (f) => f.emails.filter((e) => e.status === "sent" && !isUnsubscribe(e.kind) && !isTeamEmail(e.kind)).map((e) => e.at),
};
const pickSubscriptions: Pick = (f) => f.subscriptions.map((s) => s.created);
const STUCK_DAYS = 2;
const DAY_MS = 86_400_000;

/**
 * `withTests`: list the team and test families too ("Show test families", D-313). They never count: every number, chart,
 * funnel and to-do list is worked out from the real families only.
 */
export function buildDashboard(rows: DashboardRows, range: RangeKey, now: Date, { withTests = false } = {}): Dashboard {
  const everyone = buildFamilies(rows, now);
  const families = everyone.filter((f) => withTests || !f.test).sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
  // The team emails about no family are listed and counted with the real families' emails.
  const team = teamEmails(rows);
  const emails = [...families.flatMap((f) => f.emails), ...team].sort(newestFirst);
  // the real families: the only ones any number counts
  const counted = families.filter((f) => !f.test);
  const countedEmails = [...counted.flatMap((f) => f.emails), ...team].sort(newestFirst);
  const first = earliest(counted.map((f) => f.createdAt));
  const all = range === "all";
  const days = rangeDays(range, now, first);
  const sparkDays = range === "today" ? rangeDays("7d", now, first) : days;
  const cur = new Set(days);
  const prev = new Set(days.map((d) => shiftDay(d, -days.length)));
  // the previous span ends at the same time of day as now, n days back
  const prevEnd = now.getTime() - days.length * DAY_MS;
  const inCur = (iso: string | null | undefined) => !!iso && cur.has(dayKey(iso)) && new Date(iso).getTime() <= now.getTime();
  const inPrev = (iso: string | null | undefined) => !!iso && prev.has(dayKey(iso)) && new Date(iso).getTime() <= prevEnd;
  const onDay = (day: string) => (iso: string | null | undefined) => !!iso && dayKey(iso) === day;

  const count = (pick: Pick, test: (iso: string | null | undefined) => boolean) => counted.reduce((n, f) => n + pick(f).filter(test).length, 0);
  const kpi = (key: string, label: string, pick: Pick, hint: string): Kpi => ({
    key, label, hint,
    value: all ? count(pick, Boolean) : count(pick, inCur),
    prev: all ? null : count(pick, inPrev),
    spark: sparkDays.map((d) => count(pick, onDay(d))),
  });

  // finish rate: of the tests started in the span, the share finished by now (bounded at 100%)
  const tests = counted.flatMap((f) => f.tests);
  const rate = (inSpan: (iso: string) => boolean) => {
    const begun = tests.filter((t) => inSpan(t.startedAt));
    return begun.length === 0 ? 0 : Math.round((begun.filter((t) => t.completedAt).length / begun.length) * 100);
  };
  const payingFamilies = counted.filter((f) => f.stage === "paying");
  const mrr = Math.round(payingFamilies.reduce((n, f) => n + (f.subscription?.monthly ?? 0), 0) * 100) / 100;

  const kpis: Kpi[] = [
    kpi("accounts", "New accounts", PICK.accounts, "Parents who finished making an account (email confirmed)"),
    kpi("started", "Tests started", PICK.started, "Tests begun. A child who starts again after a test expired counts again."),
    kpi("finished", "Tests finished", PICK.finished, "Tests finished. Each one sends the parent a report."),
    {
      key: "completion", label: "Finish rate", format: "%", hint: "Of the tests started in these days, the share finished by now. Tests still in progress count as not finished.",
      value: rate(all ? () => true : inCur), prev: all ? null : rate(inPrev), spark: sparkDays.map((d) => rate(onDay(d))),
    },
    kpi("saved", "Cards saved", PICK.cards, "Cards saved in Stripe, one per child. Nothing is charged."),
    kpi("subscribed", "Subscriptions started", pickSubscriptions, "Stripe subscriptions you started on a saved card"),
    { key: "trial", label: "In free trial", hint: "Families in their free first month, before the first charge on day 30", value: counted.filter((f) => f.stage === "trial").length, prev: null, spark: [] },
    { key: "paying", label: "Paying now", hint: "Families with a Stripe subscription that is active or past due, right now (not in the free trial)", value: payingFamilies.length, prev: null, spark: [] },
    { key: "mrr", label: "Monthly revenue", format: "cad", hint: "The monthly price of every paying subscription", value: mrr, prev: null, spark: [] },
    kpi("emails", "Emails to parents", PICK.emails, "Every email sent to a parent"),
  ];

  const series = days.map((day) => {
    const on = onDay(day);
    return { day, accounts: count(PICK.accounts, on), started: count(PICK.started, on), finished: count(PICK.finished, on), cards: count(PICK.cards, on), emails: count(PICK.emails, on) };
  });

  const reachedStage = (f: Family, s: FunnelStage) => !!f.reached[s] || (s === "finished" && !!f.reached.waitlist);
  const funnel = STAGES.map((stage) => ({
    stage,
    ever: counted.filter((f) => reachedStage(f, stage)).length,
    inRange: counted.filter((f) => (all || inCur(f.createdAt)) && reachedStage(f, stage)).length,
  }));
  const stageCounts = Object.fromEntries(ALL_STAGES.map((s) => [s, counted.filter((f) => f.stage === s).length])) as Record<Stage, number>;

  const emailSummary = EMAIL_KINDS.map((k) => {
    const list = countedEmails.filter((e) => e.kind === k.kind);
    const sent = list.filter((e) => e.status === "sent");
    return { ...k, sent: sent.length, failed: list.filter(emailFailed).length, pending: list.filter((e) => e.status === "pending").length, sentInRange: sent.filter((e) => all || inCur(e.at)).length, last: sent[0]?.at ?? null, clicked: sent.filter((e) => e.clicks).length };
  });

  const ageDays = (iso: string) => (now.getTime() - new Date(iso).getTime()) / DAY_MS;
  const needs: Dashboard["needs"] = [
    { title: "Payment failing", detail: "A Stripe subscription is past due: the last charge did not go through", tone: "bad" as const, families: counted.filter((f) => f.subscriptions.some((s) => s.status === "past_due")) },
    { title: "Start a subscription", detail: "Card saved, and no Stripe subscription yet", tone: "warn" as const, families: counted.filter((f) => f.stage === "card_saved") },
    { title: "Left the payment page", detail: "Opened the payment page but did not save a card", tone: "info" as const, families: counted.filter((f) => f.stage === "card_started") },
    { title: "Stuck in the test", detail: `Test started more than ${STUCK_DAYS} days ago and not finished`, tone: "info" as const, families: counted.filter((f) => f.stage === "started" && ageDays(f.stageAt) > STUCK_DAYS) },
    { title: "Email failed", detail: "An email to the parent did not send, bounced, or was marked as spam", tone: "bad" as const, families: counted.filter((f) => f.emails.some((e) => emailFailed(e) && !isTeamEmail(e.kind))) },
  ].filter((n) => n.families.length > 0);

  return {
    now: now.toISOString(), range, days, families, activity: activities(families), emails, kpis, series, funnel, stageCounts, emailSummary, needs,
    real: { families: counted, activity: activities(counted), emails: countedEmails },
    stripeNote: rows.stripeNote, stripeMode: rows.stripeMode, cardsFoundInStripe: rows.cards.filter((c) => c.saved_in_stripe_only && counted.some((f) => f.id === c.parent_id)).length, tests: { count: everyone.filter((f) => f.test).length, shown: withTests, ids: everyone.filter((f) => f.test).map((f) => f.id) },
  };
}

// Words for the pages

/** "Oct 12, 6:10 p.m." in Pacific time. */
export const at = (iso: string | null | undefined) => (iso ? formatInZone(iso, PACIFIC_ZONE, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "-");
/** "Last start reminder for Kingston, Oct 18, 1:09 p.m.": a family's next start reminder, or "due now" once its time passed. */
export const nextReminderText = (r: Family["nextReminders"][number], now: string) =>
  `${EMAIL_LABEL[r.kind]} for ${r.childName}, ${Date.parse(r.at) <= Date.parse(now) ? "due now (the job runs every 15 minutes)" : at(r.at)}`;
/** "5 min ago", "3 h ago", "2 days ago". */
export function ago(iso: string | null | undefined, now: string): string {
  if (!iso) return "-";
  const m = Math.round((new Date(now).getTime() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}
/** How long, without "ago": "3 h", "2 days". */
/**
 * The tests whose live progress the page shows (admin-progress.ts): every test still marked in progress of the families
 * shown, the most recently active first, up to `max`. Taken from the shown families, so the hidden test families never
 * crowd out a real one.
 */
export function progressTestIds(families: readonly Family[], max: number): string[] {
  return families.flatMap((f) => f.tests).filter((t) => t.status === "in_progress")
    .sort((a, b) => (b.lastAnswerAt ?? b.startedAt).localeCompare(a.lastAnswerAt ?? a.startedAt)).slice(0, max).map((t) => t.id);
}
export const since = (iso: string | null | undefined, now: string) => ago(iso, now).replace(/ ago$/, "");
/** "Oct 12" for a YYYY-MM-DD day. */
export const dayLabel = (day: string) => formatCalendarDate(day, { month: "short", day: "numeric" });
/** The family's payment in words, for the family panel and page. */
export function paymentText(f: Family): string {
  const s = f.subscription;
  if (s?.endedAt && f.stage === "cancelled") return `Stripe subscription ended ${at(s.endedAt)} (started ${at(s.since)}).`;
  if (s) return `Stripe subscription ${s.status.replace("_", " ")} since ${at(s.since)}: CAD ${s.monthly.toFixed(2)} a month.`;
  const saved = f.cards.filter((c) => c.savedAt).length;
  if (saved > 0) return `${saved} card${saved === 1 ? "" : "s"} saved, no subscription yet.`;
  if (f.card) return "Opened the payment page, no card saved.";
  return f.reached.waitlist ? "On the waitlist." : "Has not opened the payment page.";
}
export const kidsText = (f: Family) => f.children.map((c) => `${c.name} (gr ${c.grade})`).join(", ") || "No child";
