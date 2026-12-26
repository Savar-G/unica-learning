import { signupPauseAt, signupPauseCutoff } from "@/lib/signup-pause-server";
import { savedSignupPromoCode, type SignupPromoCode } from "@/lib/signup-promo";
import { formatCalendarDate, formatInZone, localDay, PACIFIC_ZONE } from "@/lib/family-time";
import { familyPlanWords } from "@/lib/family-plan-words";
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
import { spendConfig } from "@/lib/maya-spend";
import { signupSourceLabel } from "@/lib/visit-source";

export interface RawParent { id: string; created_at: string; name: string; email: string; postal: string | null; source: Record<string, string> | null }
export interface RawChild { id: string; created_at: string; parent_id: string; first_name: string; grade: number; province: Province }
export interface RawTest { id: string; created_at: string; status: AssessmentStatus; parent_id: string; child_id: string; grade: number; province: Province; started_at: string; completed_at: string | null; last_answer_at: string | null; answered: number }
export interface RawReport { id: string; created_at: string; assessment_id: string; parent_id: string; child_id: string; emailed_at: string | null; email_id: string | null; email_error: string | null; alerted_at: string | null; alert_error: string | null; email_clicks: number; email_first_clicked_at: string | null }
export interface RawCard {
  id: string; created_at: string; updated_at: string; parent_id: string; child_id: string; plan: "one" | "both"; price: number;
  stripe_customer_id: string | null; card_saved_at: string | null;
  saved_in_stripe_only?: boolean;
}
export interface RawWaitlist { id: string; created_at: string; parent_id: string; child_id: string; province: Province }
export interface RawEmail { id: string; created_at: string; parent_id: string; child_id: string | null; assessment_id: string | null; kind: LogKind; status: LogStatus | null; attempts: number; sent_at: string | null; error: string | null; clicks: number; first_clicked_at: string | null }
export interface RawSubscription {
  id: string;
  customer: string;
  status: string;
  created: string;
  endedAt: string | null;
  trialEnd: string | null;
  amount: number | null;
  quantity: number;
  interval: "day" | "week" | "month" | "year" | null;
  intervalCount: number;
  currency: string | null;
}

export interface RawSend { id: string; created_at: string; kind: SendKind; parent_id: string | null; child_id: string | null; outcome: SendOutcome; email_id: string | null; error: string | null; subject: string | null }
export interface RawWorkbookEmail { id: string; created_at: string; parent_id: string; child_id: string; kind: WorkbookEmailKind; status: WorkbookEmailStatus; attempts: number; sent_at: string | null; email_id: string | null; error: string | null; subject: string | null }

export interface RawPlanStartEmail {
  card_setup_id: string; generation: number; parent_id: string; started_at: string;
  email_send_status: "sending" | "sent" | "failed" | "unknown" | null;
  email_attempts: number; email_claimed_at: string | null; email_sent_at: string | null;
  email_provider_id: string | null; email_error: string | null; email_subject: string | null;
}

export interface RawDelivery { email_log_id: string | null; report_id: string | null; report_email: "parent" | "alert" | null; email_ref?: string | null; type: DeliveryType; occurred_at: string; detail: string | null }

export interface DashboardRows {
  parents: RawParent[];
  children: RawChild[];
  tests: RawTest[];
  reports: RawReport[];
  cards: RawCard[];
  waitlist: RawWaitlist[];
  emails: RawEmail[];
  sends?: RawSend[];
  workbookEmails?: RawWorkbookEmail[];
  planStartEmails?: RawPlanStartEmail[];
  deliveries: RawDelivery[];
  subscriptions: RawSubscription[];
  testIds: string[];
  stripeNote: string | null;
  stripeMode: "live" | "test" | null;
}


export const STAGES = ["account", "started", "finished", "card_started", "card_saved", "trial", "paying"] as const;
export type FunnelStage = (typeof STAGES)[number];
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
const PAYING = new Set(["active", "past_due"]);
const NEVER_STARTED = new Set(["incomplete", "incomplete_expired"]);
const currencyOf = (s: RawSubscription) => (s.currency ?? "cad").toUpperCase();
const inCad = (s: RawSubscription, usdToCad: number) => monthlyAmount(s) * (currencyOf(s) === "USD" ? usdToCad : 1);
function monthlyText(subs: readonly RawSubscription[]): string {
  const totals = new Map<string, number>();
  for (const s of subs) totals.set(currencyOf(s), (totals.get(currencyOf(s)) ?? 0) + monthlyAmount(s));
  return [...totals].map(([currency, amount]) => `${currency} ${amount.toFixed(2)}`).join(" and ");
}

export function monthlyAmount(s: RawSubscription): number {
  if (s.amount === null || !s.interval) return 0;
  const months = { day: 12 / 365, week: 12 / 52, month: 1, year: 12 }[s.interval] * Math.max(1, s.intervalCount);
  return (s.amount * Math.max(1, s.quantity)) / 100 / months;
}

export type WorkbookListKind = "workbook_welcome" | "workbook_ready" | "workbook_dispatch";
export type EmailKind = LogKind | "report" | "alert" | SendKind | WorkbookListKind;
export interface EmailKindInfo { kind: EmailKind; label: string; subject: string; to: string; trigger: string }
const EMAIL_KIND_INFO: { readonly [K in EmailKind]: Omit<EmailKindInfo, "kind"> } = {
  start: { label: "Start reminder", subject: "{child}'s free math test is ready", to: "Parent", trigger: "Account made, no test started" },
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
  plan_start: { label: "Plan start email", subject: "Welcome to Unica Learning: {child}'s plan", to: "Parent", trigger: "You started the plan after the first workbook arrived" },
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
export const EMAIL_KINDS: readonly EmailKindInfo[] = (Object.keys(EMAIL_KIND_INFO) as EmailKind[]).map((kind) => ({ kind, ...EMAIL_KIND_INFO[kind] }));
export const isUnsubscribe = (kind: EmailKind) => kind === "unsubscribe" || kind === "maya_unsubscribe" || kind === "monthly_summary_unsubscribe";
export const EMAIL_LABEL = Object.fromEntries(EMAIL_KINDS.map((k) => [k.kind, k.label])) as Record<EmailKind, string>;
export const isTeamEmail = (kind: EmailKind) => EMAIL_KIND_INFO[kind].to === "You";
export const keepsNoCopy = (kind: EmailKind) => isSendKind(kind) && keepsNoSendCopy(kind);

export const DELIVERY_TEXT: Record<DeliveryType, string> = {
  delivered: "Delivered", delivery_delayed: "Delivery delayed", bounced: "Bounced", complained: "Marked as spam", failed: "Not delivered", suppressed: "Not sent: address on the suppression list",
};
export const deliveryProblem = (type: DeliveryType | undefined) => type === "bounced" || type === "complained" || type === "failed" || type === "suppressed";
export interface Delivery { type: DeliveryType; at: string; detail: string | null }
export const emailFailed = (e: EmailEvent) => e.status === "failed" || deliveryProblem(e.delivery?.type);
export function deliveryLine(e: EmailEvent): { text: string; bad: boolean } | null {
  if (e.status !== "sent" || !e.delivery) return null;
  const { type, detail } = e.delivery;
  return { text: `${DELIVERY_TEXT[type]}${detail ? `: ${detail}` : ""}`, bad: deliveryProblem(type) };
}
export const clicksText = (e: EmailEvent) => (e.clicks ? `Clicked ${e.clicks.count === 1 ? "once" : `${e.clicks.count} times`}` : null);
const CLICK_KINDS: ReadonlySet<EmailKind> = new Set<EmailKind>([...REMINDER_KINDS, "report"]);
export const countsClicks = (kind: EmailKind) => CLICK_KINDS.has(kind);
export const clickable = (e: EmailEvent) => countsClicks(e.kind);
export const emailDot = (e: EmailEvent) => (emailFailed(e) ? "failed" : e.status);

export interface EmailCopyView {
  outcome: "sent" | "refused" | "unknown";
  from: string | null;
  to: string;
  replyTo: string | null;
  subject: string;
  text: string;
  html: string | null;
  keptAt: string;
  events: Delivery[];
}
export const reportEmailId = (reportId: string, which: "report" | "alert") => `${reportId}:${which}`;
export const sendEmailId = (id: string) => `${id}:send`;
export const workbookEmailId = (id: string) => `${id}:workbook`;
export const planStartEmailId = (cardId: string, generation: number) => `${cardId}:${generation}:plan`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
  at: string;
  state: DeliveryState;
  status: "sent" | "failed" | "pending";
  familyId: string | null;
  familyName: string | null;
  childName: string | null;
  subject: string;
  attempts: number;
  error: string | null;
  delivery: Delivery | null;
  clicks: { count: number; first: string } | null;
}

export interface FamilyTest { id: string; childId: string; childName: string; status: AssessmentStatus; startedAt: string; completedAt: string | null; lastAnswerAt: string | null; answered: number; reportId: string | null }

export interface Family {
  id: string;
  name: string;
  email: string;
  postal: string | null;
  createdAt: string;
  source: string | null;
  promoCode?: SignupPromoCode;
  children: { id: string; name: string; grade: number; province: Province }[];
  stage: Stage;
  stageAt: string;
  reached: Partial<Record<Stage, string>>;
  tests: FamilyTest[];
  expired: boolean;
  card: { plan: string; price: number; savedAt: string | null; updatedAt: string; customerId: string | null } | null;
  cards: { childId: string; savedAt: string | null; createdAt: string; customerId: string | null; foundInStripe: boolean }[];
  subscription: { status: string; since: string; endedAt: string | null; monthlyCad: number; monthlyText: string } | null;
  subscriptions: RawSubscription[];
  emails: EmailEvent[];
  lastEmail: EmailEvent | null;
  unsubscribed: boolean;
  nextReminders: { childName: string; kind: StartKind; at: string }[];
  lastActivityAt: string;
  test: boolean;
}

const latest = (xs: (string | null | undefined)[]) => xs.reduce<string>((m, x) => (x && x > m ? x : m), "");
const earliest = (xs: (string | null | undefined)[]) => xs.reduce<string | null>((m, x) => (x && (!m || x < m) ? x : m), null);
const newestFirst = <T extends { at: string }>(a: T, b: T) => b.at.localeCompare(a.at);

function subjectFor(kind: EmailKind, child: string | null, grade: number | null): string {
  return EMAIL_KIND_INFO[kind].subject.replace("{child}", child ?? "Your child").replace("{grade}", grade === null ? "?" : String(grade));
}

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

export function teamEmails(rows: DashboardRows): EmailEvent[] {
  const deliveryOf = deliveriesByEmail(rows.deliveries);
  return (rows.sends ?? []).filter((s) => s.parent_id === null).map((s) => sendEvent(s, null, null, deliveryOf.get(sendEmailId(s.id)) ?? null)).sort(newestFirst);
}

function byParent<T extends { parent_id: string | null }>(rows: readonly T[]): (parentId: string) => T[] {
  const groups = Map.groupBy(rows, (row) => row.parent_id);
  return (parentId) => groups.get(parentId) ?? [];
}

export function buildFamilies(rows: DashboardRows, now = new Date(), { usdToCad } = spendConfig()): Family[] {
  const cutoff = signupPauseCutoff();
  const testIds = new Set(rows.testIds);
  const childName = new Map(rows.children.map((c) => [c.id, c.first_name]));
  const testById = new Map(rows.tests.map((t) => [t.id, t]));
  const reportByTest = new Map(rows.reports.map((r) => [r.assessment_id, r.id]));
  const deliveryOf = deliveriesByEmail(rows.deliveries);
  const childrenOf = byParent(rows.children), testsOf = byParent(rows.tests), cardsOf = byParent(rows.cards), waitsOf = byParent(rows.waitlist);
  const logsOf = byParent(rows.emails), reportsOf = byParent(rows.reports);
  const sendsOf = byParent(rows.sends ?? []);
  const workbookEmailsOf = byParent(rows.workbookEmails ?? []), planStartEmailsOf = byParent(rows.planStartEmails ?? []);
  const subsOf = new Map<string, RawSubscription[]>();
  for (const s of rows.subscriptions) if (!NEVER_STARTED.has(s.status)) subsOf.set(s.customer, [...(subsOf.get(s.customer) ?? []), s]);

  return rows.parents.map((p) => {
    const children = childrenOf(p.id);
    const tests = testsOf(p.id).sort((a, b) => b.started_at.localeCompare(a.started_at));
    const cards = cardsOf(p.id).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const waits = waitsOf(p.id);
    const customers = new Set(cards.flatMap((c) => (c.stripe_customer_id ? [c.stripe_customer_id] : [])));
    const subs = [...customers].flatMap((c) => subsOf.get(c) ?? []).sort((a, b) => a.created.localeCompare(b.created));
    const paying = subs.filter((s) => PAYING.has(s.status));
    const trialing = subs.filter((s) => s.status === "trialing");
    const shown = paying.at(-1) ?? trialing.at(-1) ?? subs.at(-1) ?? null;

    const logs = logsOf(p.id);
    const emails: EmailEvent[] = logs.map((e) => {
      const child = e.child_id ? (childName.get(e.child_id) ?? null) : null;
      const grade = e.assessment_id ? (testById.get(e.assessment_id)?.grade ?? null) : null;
      const state: DeliveryState = isUnsubscribe(e.kind) ? "sent" : logDeliveryState(e.status, e.error);
      return {
        id: e.id, kind: e.kind, at: e.sent_at ?? e.created_at, familyId: p.id, familyName: p.name, childName: child, attempts: e.attempts, error: e.error,
        state, status: DELIVERY_STATUS[state],
        subject: subjectFor(e.kind, child, grade),
        delivery: deliveryOf.get(e.id) ?? null,
        clicks: e.clicks > 0 && e.first_clicked_at ? { count: e.clicks, first: e.first_clicked_at } : null,
      };
    });
    for (const r of reportsOf(p.id)) {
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
    for (const s of sendsOf(p.id)) emails.push(sendEvent(s, family, nameOf(s.child_id), deliveryOf.get(sendEmailId(s.id)) ?? null));
    for (const w of workbookEmailsOf(p.id)) {
      const e = workbookEvent(w, family, nameOf(w.child_id), deliveryOf.get(workbookEmailId(w.id)) ?? null);
      if (e) emails.push(e);
    }
    for (const r of planStartEmailsOf(p.id)) {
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
      trial: trialing.at(-1)?.created ?? subs[0]?.created ?? null,
      paying: paying.length === 0 && trialing.length > 0 ? null
        : earliest(subs.filter((s) => PAYING.has(s.status) || (s.endedAt && (!s.trialEnd || s.endedAt > s.trialEnd))).map((s) => s.trialEnd ?? s.created)),
      cancelled: subs.length > 0 && paying.length === 0 && trialing.length === 0 ? latest(subs.map((s) => s.endedAt ?? s.created)) : null,
    };
    for (const [s, when] of Object.entries(at)) if (when) reached[s as Stage] = when;
    const stage = (Object.keys(reached) as Stage[]).reduce<Stage>((best, s) => (RANK[s] > RANK[best] || (RANK[s] === RANK[best] && (s === "waitlist" || s === "cancelled")) ? s : best), "account");
    const card = cards[0] ?? null;
    const charged = paying.length > 0 ? paying : trialing;
    const unsubscribed = emails.some((e) => e.kind === "unsubscribe");
    const nextReminders = signupPauseAt(cutoff, p.created_at) !== "open" || unsubscribed || !canGetEmail(p.email) ? [] : children.flatMap((c) => {
      if (tests.some((t) => t.child_id === c.id)) return [];
      const first = logs.find((e) => e.kind === "start" && e.child_id === c.id);
      const followup = logs.some((e) => e.kind === "start_followup" && e.child_id === c.id);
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
      subscription: shown ? { status: shown.status, since: shown.created, endedAt: shown.endedAt, monthlyCad: charged.reduce((n, s) => n + inCad(s, usdToCad), 0), monthlyText: monthlyText(charged) } : null,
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

export type ActivityKind = "account" | "test_start" | "test_finish" | "card_start" | "card_saved" | "paying" | "cancelled" | "waitlist" | "email";
export interface Activity { at: string; kind: ActivityKind; familyId: string; familyName: string; text: string; email?: EmailEvent }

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
      add(s.created, "paying", `subscription started in Stripe (${monthlyText([s])}/month)`);
      if (s.endedAt) add(s.endedAt, "cancelled", "subscription ended in Stripe");
    }
    add(f.reached.waitlist, "waitlist", "joined the waitlist");
    for (const e of f.emails) add(e.at, "email", e.kind === "unsubscribe" ? "turned reminders off" : e.kind === "maya_unsubscribe" ? "turned Maya emails off" : e.kind === "monthly_summary_unsubscribe" ? "turned monthly summary emails off" : `${EMAIL_LABEL[e.kind]}: "${e.subject}"`, e);
  }
  return out.sort(newestFirst);
}

export const RANGES = { today: { label: "Today", days: 1 }, "7d": { label: "7 days", days: 7 }, "30d": { label: "30 days", days: 30 }, all: { label: "All time", days: 0 } } as const;
export type RangeKey = keyof typeof RANGES;
export const pickRange = (raw: unknown): RangeKey => (typeof raw === "string" && Object.hasOwn(RANGES, raw) ? (raw as RangeKey) : "7d");

export const dayKey = (iso: string | Date) => localDay(iso, PACIFIC_ZONE);
// External (Calendars / DST): use UTC calendar-day arithmetic (setUTCDate) so 23h/25h DST transitions never skip or repeat days.
export function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const daysBack = (last: string, n: number) => Array.from({ length: n }, (_, i) => shiftDay(last, i - n + 1));

export function rangeDays(range: RangeKey, now: Date, first: string | null): string[] {
  const today = dayKey(now);
  let n: number = RANGES[range].days;
  if (n === 0) {
    n = 14;
    if (first) for (let d = dayKey(first); d < shiftDay(today, -13); d = shiftDay(d, 1)) n++;
  }
  return daysBack(today, n);
}

export interface Kpi { key: string; label: string; value: number; prev: number | null; format?: "%" | "cad"; spark: number[]; hint: string }
export interface DayCounts { day: string; accounts: number; started: number; finished: number; cards: number; emails: number }

export interface Dashboard {
  now: string;
  range: RangeKey;
  days: string[];
  families: Family[];
  activity: Activity[];
  emails: EmailEvent[];
  real: { families: Family[]; activity: Activity[]; emails: EmailEvent[] };
  kpis: Kpi[];
  series: DayCounts[];
  funnel: { stage: FunnelStage; ever: number; inRange: number }[];
  stageCounts: Record<Stage, number>;
  emailSummary: (EmailKindInfo & { sent: number; failed: number; pending: number; sentInRange: number; last: string | null; clicked: number })[];
  needs: { title: string; detail: string; tone: "warn" | "bad" | "info"; families: Family[] }[];
  stripeNote: string | null;
  stripeMode: "live" | "test" | null;
  cardsFoundInStripe: number;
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
const pickFinishedStarts: Pick = (f) => f.tests.filter((t) => t.completedAt).map((t) => t.startedAt);
const percent = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 100));
function rememberedDayKey(): (iso: string) => string {
  const known = new Map<string, string>();
  return (iso) => {
    let day = known.get(iso);
    if (day === undefined) {
      day = dayKey(iso);
      known.set(iso, day);
    }
    return day;
  };
}
const STUCK_DAYS = 2;
const DAY_MS = 86_400_000;

export function buildDashboard(rows: DashboardRows, range: RangeKey, now: Date, { withTests = false } = {}): Dashboard {
  const everyone = buildFamilies(rows, now);
  const families = everyone.filter((f) => withTests || !f.test).sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
  const team = teamEmails(rows);
  const emails = [...families.flatMap((f) => f.emails), ...team].sort(newestFirst);
  const counted = families.filter((f) => !f.test);
  const countedEmails = [...counted.flatMap((f) => f.emails), ...team].sort(newestFirst);
  const first = earliest(counted.map((f) => f.createdAt));
  const all = range === "all";
  const days = rangeDays(range, now, first);
  const sparkDays = range === "today" ? rangeDays("7d", now, first) : days;
  const cur = new Set(days);
  const prev = new Set(days.map((d) => shiftDay(d, -days.length)));
  const prevEnd = now.getTime() - days.length * DAY_MS;
  const dayOf = rememberedDayKey();
  const inCur = (iso: string) => cur.has(dayOf(iso)) && new Date(iso).getTime() <= now.getTime();
  const inPrev = (iso: string) => prev.has(dayOf(iso)) && new Date(iso).getTime() <= prevEnd;

  const tally = (pick: Pick) => {
    const times = counted.flatMap(pick).filter((iso): iso is string => !!iso);
    const byDay = Map.groupBy(times, dayOf);
    return {
      value: all ? times.length : times.filter(inCur).length,
      prev: all ? 0 : times.filter(inPrev).length,
      onDay: (day: string) => byDay.get(day)?.length ?? 0,
    };
  };
  const accounts = tally(PICK.accounts), started = tally(PICK.started), finished = tally(PICK.finished), cards = tally(PICK.cards), emailed = tally(PICK.emails);
  const finishedStarts = tally(pickFinishedStarts);
  const kpi = (key: string, label: string, { value, prev, onDay }: ReturnType<typeof tally>, hint: string): Kpi => ({
    key, label, hint, value, prev: all ? null : prev, spark: sparkDays.map(onDay),
  });
  const payingFamilies = counted.filter((f) => f.stage === "paying");
  const mrr = Math.round(payingFamilies.reduce((n, f) => n + (f.subscription?.monthlyCad ?? 0), 0) * 100) / 100;

  const kpis: Kpi[] = [
    kpi("accounts", "New accounts", accounts, "Parents who finished making an account (email confirmed)"),
    kpi("started", "Tests started", started, "Tests begun. A child who starts again after a test expired counts again."),
    kpi("finished", "Tests finished", finished, "Tests finished. Each one sends the parent a report."),
    {
      key: "completion", label: "Finish rate", format: "%", hint: "Of the tests started in these days, the share finished by now. Tests still in progress count as not finished.",
      value: percent(finishedStarts.value, started.value), prev: all ? null : percent(finishedStarts.prev, started.prev),
      spark: sparkDays.map((d) => percent(finishedStarts.onDay(d), started.onDay(d))),
    },
    kpi("saved", "Cards saved", cards, "Cards saved in Stripe, one per child. Nothing is charged."),
    kpi("subscribed", "Subscriptions started", tally(pickSubscriptions), "Stripe subscriptions you started on a saved card"),
    { key: "trial", label: "In free trial", hint: "Families in their free first month, before the first charge on day 30", value: counted.filter((f) => f.stage === "trial").length, prev: null, spark: [] },
    { key: "paying", label: "Paying now", hint: "Families with a Stripe subscription that is active or past due, right now (not in the free trial)", value: payingFamilies.length, prev: null, spark: [] },
    { key: "mrr", label: "Monthly revenue", format: "cad", hint: "The monthly price of every paying subscription. US dollar prices are converted to Canadian dollars.", value: mrr, prev: null, spark: [] },
    kpi("emails", "Emails to parents", emailed, "Every email sent to a parent"),
  ];

  const series = days.map((day) => ({
    day, accounts: accounts.onDay(day), started: started.onDay(day), finished: finished.onDay(day), cards: cards.onDay(day), emails: emailed.onDay(day),
  }));

  const reachedStage = (f: Family, s: FunnelStage) => !!f.reached[s] || (s === "finished" && !!f.reached.waitlist);
  const funnel = STAGES.map((stage) => ({
    stage,
    ever: counted.filter((f) => reachedStage(f, stage)).length,
    inRange: counted.filter((f) => (all || inCur(f.createdAt)) && reachedStage(f, stage)).length,
  }));
  const stageCounts = Object.fromEntries(ALL_STAGES.map((s) => [s, counted.filter((f) => f.stage === s).length])) as Record<Stage, number>;

  const emailsByKind = Map.groupBy(countedEmails, (e) => e.kind);
  const emailSummary = EMAIL_KINDS.map((k) => {
    const list = emailsByKind.get(k.kind) ?? [];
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

export const at = (iso: string | null | undefined) => (iso ? formatInZone(iso, PACIFIC_ZONE, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "-");
export const nextReminderText = (r: Family["nextReminders"][number], now: string) =>
  `${EMAIL_LABEL[r.kind]} for ${r.childName}, ${Date.parse(r.at) <= Date.parse(now) ? "due now (the job runs every 15 minutes)" : at(r.at)}`;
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
export function progressTestIds(families: readonly Family[], max: number): string[] {
  return families.flatMap((f) => f.tests).filter((t) => t.status === "in_progress")
    .sort((a, b) => (b.lastAnswerAt ?? b.startedAt).localeCompare(a.lastAnswerAt ?? a.startedAt)).slice(0, max).map((t) => t.id);
}
export const since = (iso: string | null | undefined, now: string) => ago(iso, now).replace(/ ago$/, "");
export const dayLabel = (day: string) => formatCalendarDate(day, { month: "short", day: "numeric" });
export function paymentText(f: Family): string {
  const s = f.subscription;
  if (s?.endedAt && f.stage === "cancelled") return `Stripe subscription ended ${at(s.endedAt)} (started ${at(s.since)}).`;
  if (s) return `Stripe subscription ${s.status.replace("_", " ")} since ${at(s.since)}: ${s.monthlyText} a month.`;
  const saved = f.cards.filter((c) => c.savedAt).length;
  if (saved > 0) return `${saved} card${saved === 1 ? "" : "s"} saved, no subscription yet.`;
  if (f.card) return "Opened the payment page, no card saved.";
  return f.reached.waitlist ? "On the waitlist." : "Has not opened the payment page.";
}
export const kidsText = (f: Family) => f.children.map((c) => `${c.name} (gr ${c.grade})`).join(", ") || "No child";
