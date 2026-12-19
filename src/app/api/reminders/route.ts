import { monitored } from "@/lib/sentry-cron";
import { recoverReferralsNow } from "@/lib/referral-server";
import { reverifyParentExplanationPrice } from "@/lib/parent-explanation-price-server";
import { timingSafeEqual } from "node:crypto";
import { linkOrigin } from "@/lib/account-server";
import { sweepOpenCancelsNow } from "@/lib/plan-cancel-recovery-server";
import { dueCardCount, duePlanReadCount, sweepCardsNow } from "@/lib/card-sweep-server";
import { emailConfigProblem, pacedTransport } from "@/lib/email-delivery";
import { resendTransport } from "@/lib/email-resend";
import { sweepAbandonedCallsNow } from "@/lib/maya-call-sweep-server";
import { dueWeeklyEmails, runWeeklyEmails } from "@/lib/maya-weekly-email";
import { mayaWeeklyStore } from "@/lib/maya-weekly-email-store";
import { dueMonthlyEmails, runMonthlyEmails } from "@/lib/monthly-summary-email";
import { monthlySummaryEmailStore } from "@/lib/monthly-summary-email-store";
import { reminderMessage, reminderStore } from "@/lib/reminder-store";
import { recoverV2ResultsEmails } from "@/lib/assessment-v2-report/results-email-recovery";
import { retryReportsNow } from "@/lib/report-retry-server";
import { REMINDER_KINDS, dueReminders, runReminders, type DueReminder } from "@/lib/reminders";
import { newToken } from "@/lib/sign-in-link";
import { runFirstPagesEmails } from "@/lib/first-pages-email";
import { firstPagesEmailStore } from "@/lib/first-pages-email-store";
import { firstPagesEmailEnabled, restartFirstPagesNow } from "@/lib/first-pages-server";
import { runScanTeamEmail } from "@/lib/scan-team-email";
import { scanTeamEmailStore } from "@/lib/scan-team-email-store";
import { runTeamDigest } from "@/lib/team-digest-send";
import { teamDigestStore } from "@/lib/team-digest-store";
import { stripe } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase-auth";
import { reconcileBook1BaselinesNow } from "@/lib/workbook-book1-capture-server";
import { createWorkbookScanMaintenanceServer, scanMaintenanceRelease } from "@/lib/workbook-scan-maintenance-server";

// External (Vercel Hobby): Vercel Cron is limited to once per day, requiring Supabase pg_cron + pg_net for 15-minute runs.

export const maxDuration = 60;

// External (Resend): free plan caps throughput at 2 requests/second, requiring 600 ms pacing between emails.
const SEND_GAP_MS = 600;
const MONTHLY_END_MS = 50_000;
const FIRST_PAGES_END_MS = 52_000;
const BOOK1_END_MS = 30_000;
const BOOK1_ABORT_MS = 45_000;
const REPORT_V2_SEND_END_MS = 40_000;
const REPORT_V2_DB_END_MS = 45_000;

function authorized(header: string | null, secret: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const byKind = (due: DueReminder[]) => Object.fromEntries(REMINDER_KINDS.map((kind) => [kind, due.filter((r) => r.kind === kind).length]));

async function run(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("[reminders] CRON_SECRET is not set");
    return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  }
  if (!authorized(request.headers.get("authorization"), secret)) return new Response("Unauthorized", { status: 401 });
  const admin = adminClient();
  const problem = admin ? emailConfigProblem() : "SUPABASE_SECRET_KEY is not set";
  if (!admin || problem) {
    console.error("[reminders]", problem);
    return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  }

  const now = Date.now();
  const store = reminderStore(admin);
  const origin = linkOrigin(request);
  let sweep: Promise<unknown> | null = null;
  let explanationPrice: Promise<unknown> | null = null;
  let cards: Promise<unknown> | null = null;
  let cancels: Promise<unknown> | null = null;
  let reports: Promise<unknown> | null = null;
  let reportV2Emails: Promise<unknown> | null = null;
  let scanTeam: Promise<Awaited<ReturnType<typeof runScanTeamEmail>>> | null = null;
  let teamDigest: Promise<Awaited<ReturnType<typeof runTeamDigest>>> | null = null;
  let book1: Promise<unknown> | null = null;
  let referrals: Promise<unknown> | null = null;
  try {
    if (new URL(request.url).searchParams.get("dry") === "1") {
      const maya = dueWeeklyEmails(await mayaWeeklyStore(admin).load(now), now).length;
      const monthly = dueMonthlyEmails(await monthlySummaryEmailStore(admin).load(now), now).length;
      const abandoned = (await sweepAbandonedCallsNow(admin, { dry: true })).due;
      return Response.json({ ok: true, dry: true, due: byKind(dueReminders(await store.load(now), now)), maya, monthly, sweep: abandoned, cards: await dueCardCount(now), planReads: await duePlanReadCount(), reports: await retryReportsNow({ origin, startedAt: now, dry: true }) });
    }
    const scanEnv = {
      WORKBOOK_SCAN_PROGRESS_ENABLED: process.env.WORKBOOK_SCAN_PROGRESS_ENABLED,
      WORKBOOK_SCAN_REMINDERS_ENABLED: process.env.WORKBOOK_SCAN_REMINDERS_ENABLED,
      WORKBOOK_SCAN_TEST_PARENT_IDS: process.env.WORKBOOK_SCAN_TEST_PARENT_IDS,
    };
    const scanSignal = scanMaintenanceRelease(scanEnv) ? AbortSignal.timeout(55_000) : undefined;
    const scanDb = scanSignal ? adminClient(scanSignal) : null;
    const provider = resendTransport();
    const scan = scanDb ? createWorkbookScanMaintenanceServer(scanDb, {
      env: scanEnv, origin, provider, gapMs: SEND_GAP_MS, signal: scanSignal,
    }) : null;
    const transport = scan?.transport ?? pacedTransport(provider, SEND_GAP_MS);
    referrals = recoverReferralsNow(now, origin, transport);
    const priceDb = adminClient(AbortSignal.timeout(20_000), { retry: false });
    explanationPrice = priceDb ? reverifyParentExplanationPrice(priceDb, { now }).catch(() => {
      console.error("[parent explanation price] refresh failed");
      return "failed";
    }) : Promise.resolve("failed");
    const teamDb = adminClient(AbortSignal.timeout(Math.max(1, now + 55_000 - Date.now())), { retry: false });
    scanTeam = teamDb ? runScanTeamEmail(scanTeamEmailStore(teamDb), now, {
      enabled: process.env.SCAN_TEAM_EMAIL_ENABLED, to: process.env.SIGNUP_NOTIFY_EMAIL, origin, transport, time: { now: () => Date.now(), endAt: now + 55_000 },
    }).then((r) => {
      if (!["off", "too_early", "none_waiting", "already_sent"].includes(r.status)) console.info("[scan team email] run", JSON.stringify(r));
      return r;
    }, (e) => {
      console.error("[scan team email] run failed", e instanceof Error ? e.message : e);
      return { status: "failed" as const };
    }) : Promise.resolve({ status: "failed" });
    sweep = sweepAbandonedCallsNow(admin, { origin, startedAt: now, transport }).then(
      (r) => {
        if (r.due > 0) console.info("[maya sweep] run", JSON.stringify(r));
        return r;
      },
      (e) => {
        console.error("[maya sweep] run failed", e instanceof Error ? e.message : e);
        return { error: "run_failed" as const };
      },
    );
    cards = sweepCardsNow({ origin, startedAt: now, transport });
    cancels = sweepOpenCancelsNow({ origin, startedAt: now, transport });
    reports = retryReportsNow({ origin, startedAt: now, transport }).then((r) => {
      if ("due" in r && r.due > 0) console.info("[report retry] run", JSON.stringify(r));
      return r;
    });
    if (process.env.REPORT_V2_ENABLED === "on") {
      const reportDb = adminClient(AbortSignal.timeout(Math.max(1, now + REPORT_V2_DB_END_MS - Date.now())), { retry: false });
      if (reportDb) {
        const signal = AbortSignal.timeout(Math.max(1, now + REPORT_V2_SEND_END_MS - Date.now()));
        reportV2Emails = recoverV2ResultsEmails(reportDb, { transport, signal });
      }
    }
    book1 = reconcileBook1BaselinesNow(adminClient(AbortSignal.timeout(BOOK1_ABORT_MS), { retry: false }) ?? admin, { inTime: () => Date.now() < now + BOOK1_END_MS }).then((r) => {
      if (!("error" in r) && r.due > 0) console.info("[book1 baseline] run", JSON.stringify(r));
      return r;
    }, (e) => {
      console.error("[book1 baseline] run failed", e instanceof Error ? e.message : e);
      return { error: "run_failed" as const };
    });
    const result = await runReminders(store, now, {
      newToken,
      message: (reminder, token, state) => reminderMessage(reminder, token, state, origin),
      transport,
    });
    if (result.due > 0) console.info("[reminders] run", JSON.stringify(result));
    let maya: Awaited<ReturnType<typeof runWeeklyEmails>> | { error: "run_failed" };
    try {
      maya = await runWeeklyEmails(mayaWeeklyStore(admin), now, { origin, newToken, transport });
      if (maya.due > 0) console.info("[maya weekly] run", JSON.stringify(maya));
    } catch (e) {
      console.error("[maya weekly] run failed", e instanceof Error ? e.message : e);
      maya = { error: "run_failed" };
    }
    let monthly: Awaited<ReturnType<typeof runMonthlyEmails>> | { error: "run_failed" };
    try {
      monthly = await runMonthlyEmails(monthlySummaryEmailStore(admin), now, { origin, newToken, transport, time: { now: () => Date.now(), endAt: now + MONTHLY_END_MS } });
      if (monthly.due > 0 || monthly.outOfTime) console.info("[monthly summary] run", JSON.stringify(monthly));
    } catch (e) {
      console.error("[monthly summary] run failed", e instanceof Error ? e.message : e);
      monthly = { error: "run_failed" };
    }
    let firstPages: unknown;
    try {
      const restarted = await restartFirstPagesNow(origin);
      const emails = await runFirstPagesEmails(firstPagesEmailStore(admin, stripe()), {
        enabled: firstPagesEmailEnabled(), origin, transport, newToken, inTime: () => Date.now() < now + FIRST_PAGES_END_MS,
      });
      firstPages = { restarted, emails };
      if (!("off" in emails) && emails.due > 0) console.info("[first pages email] run", JSON.stringify(emails));
    } catch (e) {
      console.error("[first pages] run failed", e instanceof Error ? e.message : e);
      firstPages = { error: "run_failed" };
    }
    let scans: Awaited<ReturnType<NonNullable<typeof scan>["run"]>> | { error: "run_failed" } | undefined;
    if (scan) {
      try { scans = await scan.run({ now: () => Date.now(), endAt: now + 55_000 }); }
      catch {
        console.error("[scan progress] scheduled turn stopped");
        scans = { error: "run_failed" };
      }
    }
    await Promise.allSettled([referrals, sweep, cards, cancels, reports, reportV2Emails]);
    const digestDb = process.env.TEAM_DIGEST_EMAIL_ENABLED === "on" ? adminClient(AbortSignal.timeout(Math.max(1, now + 55_000 - Date.now())), { retry: false }) : null;
    teamDigest = digestDb ? runTeamDigest(teamDigestStore(digestDb), now, {
      enabled: process.env.TEAM_DIGEST_EMAIL_ENABLED, to: process.env.SIGNUP_NOTIFY_EMAIL, origin, transport, time: { now: () => Date.now(), endAt: now + 55_000 },
    }).then((r) => {
      if (!["off", "too_early", "already_sent"].includes(r.status)) console.info("[team digest] run", JSON.stringify(r));
      return r;
    }, (e) => {
      console.error("[team digest] run failed", e instanceof Error ? e.message : e);
      return { status: "failed" as const };
    }) : Promise.resolve({ status: "off" as const });
    return Response.json({ ok: true, ...result, maya, scanTeam: await scanTeam, teamDigest: await teamDigest, monthly, firstPages, referrals: await referrals, book1: await book1, sweep: await sweep, explanationPrice: await explanationPrice, cards: await cards, cancels: await cancels, reports: await reports,
      ...(scans ? { scans } : {}), ...(reportV2Emails && { reportV2Emails: await reportV2Emails }) });
  } catch (e) {
    console.error("[reminders] run failed", e instanceof Error ? e.message : e);
    await sweep;
    await explanationPrice;
    await cards;
    await cancels;
    await reports;
    await reportV2Emails;
    await book1;
    await referrals;
    await scanTeam;
    await teamDigest;
    return Response.json({ ok: false, error: "run_failed" }, { status: 500 });
  }
}

export const POST = monitored("reminders", run);
