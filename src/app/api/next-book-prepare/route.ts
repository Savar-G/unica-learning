import { beginWorkbookAlertCheck, monitored } from "@/lib/sentry-cron";
import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { nextBookRelease, PLACED_LOWER } from "@/lib/next-book-step";
import { monitorProduct, productAfter, productEvent } from "@/lib/product-monitoring";
import { productAlertsWebhook } from "@/lib/product-monitoring-delivery";
import { adminClient } from "@/lib/supabase-auth";
import { v2NextBookEnabled, runV2NextBooks, type V2PhaseResult } from "@/lib/workbook-v2-publish/next-book-claims";
import type { V2NextBookServer } from "@/lib/workbook-v2-publish/make-book-server";

// The next-book step (#476, src/lib/next-book-step.ts): prepares book 2 from the frozen snapshot of a delivered book 1.
// Supabase pg_cron posts here every 15 minutes (migration next_book_prepare_cron) with "Authorization: Bearer
// <CRON_SECRET>", read from the reminders' Vault secrets. It is its own route, not a step of /api/reminders, because the
// step reads the plan gate (childPlanAccess) and no email sender may reach it (src/lib/plan-access-emails.test.ts). It
// sends no email. Preparation runs only when NEXT_BOOK_PREPARE_ENABLED turns it on and a planner is present.
// The separate workbook job alert check runs even when preparation is off.
// ?dry=1 answers at once and writes nothing. The answer holds counts only, never a family's details.
// UNI-260: when WORKBOOK_V2_NEXT_BOOK is "test-only", the v1 step runs first and skips each test family's child with a
// level in the bank, but only when the v2 server could be made (a database client and the book job's keys); without it,
// and for a test child with no level in the bank, the v1 step runs as before. A v2 phase then gives the newest day-7
// trigger of each test family to makeBook (src/lib/workbook-v2-publish/next-book-claims.ts), at most one book a run, in
// the time the v1 step left: no claim read or book starts with less than 45 seconds left, so a v2 book never delays the
// v1 step of other families. A stopped v2 phase is reported with its step only.

export const maxDuration = 60;
/** The step's budget: it answers by this long after the request began, inside the 60-second limit. */
const STEP_MS = 55_000;

// Keep the start check independent of the job queue. A successful assessment
// can still leave setup pending without creating a workbook job.
async function checkStarts() {
  const db = adminClient(AbortSignal.timeout(2_000), { retry: false });
  if (!db) throw Error("workbook_alert_database_unavailable");
  const { data, error } = await db.rpc("claim_workbook_start_alerts", { p_report_enabled: process.env.REPORT_V2_ENABLED === "on" });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) throw Error("workbook_start_check_failed");
  const { state, count, oldest_minutes: oldestMinutes, missed } = data;
  const pending = productEvent("workbook.start_stalled", { count, oldestMinutes });
  const empty = count === 0 && oldestMinutes === 0;
  if (typeof missed !== "boolean" || !(state === "opened" && pending || state === "recovered" && empty
    || state === "unchanged" && (pending || empty))) throw Error("workbook_start_check_invalid");
  if (missed) monitorProduct("workbook.start_check_missed");
  if (state === "opened") monitorProduct("workbook.start_stalled", { count, oldestMinutes });
  if (state === "recovered") monitorProduct("workbook.start_recovered");
}

async function checkJobs() {
  const db = adminClient(AbortSignal.timeout(2_000), { retry: false });
  if (!db) throw Error("workbook_alert_database_unavailable");
  const { data, error } = await db.rpc("claim_workbook_job_alerts");
  if (error || !Array.isArray(data)) throw Error("workbook_alert_claim_failed");
  let invalid = false;
  for (const row of data) {
    const reason = row?.reason;
    if ((reason === "failed" || reason === "stalled" || reason === "waiting")
      && Number.isSafeInteger(row.job_count) && row.job_count > 0 && row.job_count <= 1_000_000) {
      monitorProduct(`workbook.job_${reason}`, { count: row.job_count });
    } else invalid = true;
  }
  // Valid rows have already been claimed. Do not lose them to a malformed sibling.
  if (invalid) throw Error("workbook_alert_claim_invalid");
}

function scheduleWorkbookAlerts() {
  if (process.env.VERCEL_ENV !== "production") return;
  const finish = beginWorkbookAlertCheck();
  if (!productAlertsWebhook(process.env.SLACK_PRODUCT_ALERTS_WEBHOOK_URL)) return finish("error");
  // Start both reads together so either can still report when the other fails.
  const scheduled = productAfter(after, async () => {
    const [starts, jobs] = await Promise.allSettled([checkStarts(), checkJobs()]);
    if (starts.status === "rejected") monitorProduct("workbook.start_check_failed");
    if (jobs.status === "rejected") monitorProduct("workbook.alert_check_failed");
    finish(starts.status === "fulfilled" && jobs.status === "fulfilled" ? "ok" : "error");
  }, "workbook.alert_check_failed");
  if (!scheduled) finish("error");
}

function authorized(header: string | null, secret: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type V2Setup = { on: false } | { on: true; server: V2NextBookServer | null; failed: boolean };

/** The v2 server, made before the v1 step: only a made server takes test children from it. Loaded only when the switch is on. */
async function v2Setup(env: { WORKBOOK_V2_NEXT_BOOK?: string }): Promise<V2Setup> {
  if (!v2NextBookEnabled(env)) return { on: false };
  try {
    const { v2NextBookServer } = await import("@/lib/workbook-v2-publish/make-book-server");
    return { on: true, server: v2NextBookServer(env), failed: false };
  } catch {
    return { on: true, server: null, failed: true };
  }
}

/** The run that reports children left out because they were placed below the levels sold: the first from 16:00 UTC. */
const reportsPlacedLower = (now: number) => { const at = new Date(now); return at.getUTCHours() === 16 && at.getUTCMinutes() < 15; };

/** The v2 phase, after the v1 step: absent from the answer when the switch is off. */
async function v2Phase(setup: V2Setup, endAt: number): Promise<{ v2?: V2PhaseResult | { status: "failed" } }> {
  if (!setup.on) return {};
  try {
    if (setup.failed) throw new Error("v2 server");
    const { server } = setup;
    const v2 = await runV2NextBooks(server && { reader: server.claims, make: server.make, time: { now: () => Date.now(), endAt } });
    if (v2.status === "ran" && v2.readFailed) monitorProduct("workbook.v2_book_failed", { step: "claims" });
    if (v2.status === "ran" && v2.due > 0) console.info("[next book] v2 run", JSON.stringify(v2));
    return { v2 };
  } catch {
    monitorProduct("workbook.v2_book_failed", { step: "phase" });
    return { v2: { status: "failed" } };
  }
}

async function run(request: Request) {
  // Never open: without a secret the step does not run at all.
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  if (!authorized(request.headers.get("authorization"), secret)) return new Response("Unauthorized", { status: 401 });
  if (new URL(request.url).searchParams.get("dry") === "1") return Response.json({ ok: true, dry: true });
  const startedAt = Date.now();
  scheduleWorkbookAlerts();
  const endAt = startedAt + STEP_MS;
  const setup = await v2Setup({ WORKBOOK_V2_NEXT_BOOK: process.env.WORKBOOK_V2_NEXT_BOOK });
  let v1: Record<string, unknown> | null;
  try {
    const env = {
      NEXT_BOOK_PREPARE_ENABLED: process.env.NEXT_BOOK_PREPARE_ENABLED,
      WORKBOOK_SCAN_TEST_PARENT_IDS: process.env.WORKBOOK_SCAN_TEST_PARENT_IDS,
      ...(setup.on && setup.server ? { WORKBOOK_V2_NEXT_BOOK: process.env.WORKBOOK_V2_NEXT_BOOK } : {}),
    };
    const step = nextBookRelease(env) ? (await import("@/lib/next-book-step-server")).createNextBookStepServer(env) : null;
    const result = step ? await step.run({ now: () => Date.now(), endAt }) : { status: "off" as const };
    if (result.status === "ran" && result.due > 0) console.info("[next book] run", JSON.stringify(result));
    v1 = result;
  } catch {
    console.error("[next book] step stopped");
    v1 = null;
  }
  const v2 = await v2Phase(setup, endAt);
  // UNI-383: staff check these children (the child's page says why). Once a day: the same claims come back every run.
  const left = [v1, v2.v2].some((ran) => ran && "outcomes" in ran && PLACED_LOWER in (ran.outcomes as Record<string, number>));
  if (left && reportsPlacedLower(startedAt)) monitorProduct("workbook.v2_book_failed", { step: "level" });
  return v1 ? Response.json({ ok: true, ...v1, ...v2 }) : Response.json({ ok: false, error: "run_failed" }, { status: 500 });
}

// Each scheduled call checks in with Sentry (src/lib/sentry-cron.ts).
export const POST = monitored("next-book-prepare", run);
