import "server-only";
import { adminTestPath } from "@/lib/admin-view";
import { sendEmailOnceInTime, type MailTransport, type ReleasableLedger } from "@/lib/email-delivery";

export interface ReportRetryPolicy {
  minAgeMs: number;
  emailAgeMs: number;
  maxAttempts: number;
  delaysMs: number[];
  perRun: number;
}

const MINUTE = 60_000;

export const REPORT_RETRY: ReportRetryPolicy = {
  minAgeMs: 10 * MINUTE,
  emailAgeMs: 48 * 60 * MINUTE,
  maxAttempts: 4,
  delaysMs: [15 * MINUTE, 30 * MINUTE, 60 * MINUTE, 15 * MINUTE],
  perRun: 10,
};

export interface DueRetry {
  assessmentId: string;
  attempts: number;
}

export interface ReportRetryStore<H = unknown> {
  due(limit: number): Promise<DueRetry[]>;
  claimAttempt(assessmentId: string): Promise<{ attempt: number; email: boolean } | null>;
  mayEmail(assessmentId: string): Promise<boolean>;
  giveUp: ReleasableLedger<string, H>;
}

export interface ReportRetryRun<H = unknown> {
  store: ReportRetryStore<H>;
  retry(assessmentId: string, options: { email: boolean; signal: AbortSignal }): Promise<void>;
  signal: AbortSignal;
  transport?: MailTransport;
  alertTo?: string;
  origin: string;
  policy?: ReportRetryPolicy;
}

export interface ReportRetryResult {
  due: number;
  retried: number;
  emailing: number;
  gaveUp: number;
  skipped: number;
  failed: number;
  outOfTime: boolean;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function runReportRetries<H>(run: ReportRetryRun<H>): Promise<ReportRetryResult> {
  const { store, signal, policy = REPORT_RETRY } = run;
  const result: ReportRetryResult = { due: 0, retried: 0, emailing: 0, gaveUp: 0, skipped: 0, failed: 0, outOfTime: false };
  let due: DueRetry[];
  try {
    due = signal.aborted ? [] : await store.due(policy.perRun);
  } catch (e) {
    console.error("[report retry] list failed", message(e));
    return { ...result, failed: 1, outOfTime: signal.aborted };
  }
  result.due = due.length;
  for (const test of due) {
    if (signal.aborted) {
      result.outOfTime = true;
      break;
    }
    try {
      if (test.attempts >= policy.maxAttempts) {
        if (await giveUp(run, test)) result.gaveUp++;
        else result.skipped++;
        continue;
      }
      const claim = await store.claimAttempt(test.assessmentId);
      if (!claim) {
        result.skipped++;
        continue;
      }
      result.retried++;
      if (claim.email) result.emailing++;
      console.info("[report retry] retry", test.assessmentId, claim.attempt, claim.email ? "with email" : "build only");
      await run.retry(test.assessmentId, { email: claim.email, signal });
    } catch (e) {
      result.failed++;
      console.error("[report retry] failed", test.assessmentId, message(e));
    }
  }
  return result;
}

async function giveUp<H>(run: ReportRetryRun<H>, test: DueRetry): Promise<boolean> {
  const { store, signal, policy = REPORT_RETRY } = run;
  if (!run.alertTo) {
    const held = await store.giveUp.claim(test.assessmentId, {});
    if (held !== null) console.error("[report retry] gave up, no alert address", test.assessmentId);
    return held !== null;
  }
  const outcome = await sendEmailOnceInTime(store.giveUp, test.assessmentId, {
    sender: { to: "savar" },
    to: run.alertTo,
    subject: `Report still not sent for assessment ${test.assessmentId}`,
    log: { kind: "report_retry_alert" },
    text: [
      `The report step was retried ${test.attempts} times after the finish, and the test still has no report, or its parent email did not go.`,
      `No more retries run. The parent page says the result is taking longer than it should.`,
      `Assessment id: ${test.assessmentId}`,
      `Admin: ${run.origin}${adminTestPath(test.assessmentId)}`,
      `Retries stop after ${policy.maxAttempts}; the email goes only within ${Math.round(policy.emailAgeMs / 3_600_000)} hours of the finish.`,
    ].join("\n"),
  }, { transport: run.transport, inTime: () => !signal.aborted });
  if (outcome.status === "busy" || outcome.status === "not_sent") return false;
  if (outcome.status === "sent") console.info("[report retry] gave up, alert sent", test.assessmentId);
  else console.error("[report retry] gave up, alert", outcome.status, test.assessmentId, outcome.error);
  return outcome.status !== "refused";
}
