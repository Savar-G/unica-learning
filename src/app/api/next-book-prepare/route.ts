import { beginWorkbookAlertCheck, monitored } from "@/lib/sentry-cron";
import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { nextBookRelease, PLACED_LOWER } from "@/lib/next-book-step";
import { monitorProduct, productAfter, productEvent } from "@/lib/product-monitoring";
import { productAlertsWebhook } from "@/lib/product-monitoring-delivery";
import { adminClient } from "@/lib/supabase-auth";
import { v2NextBookEnabled, runV2NextBooks, type V2PhaseResult } from "@/lib/workbook-v2-publish/next-book-claims";
import type { V2NextBookServer } from "@/lib/workbook-v2-publish/make-book-server";

export const maxDuration = 60;
const STEP_MS = 55_000;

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
  const { data, error } = await db.rpc("claim_workbook_job_alerts_v2");
  if (error || !Array.isArray(data)) throw Error("workbook_alert_claim_failed");
  let invalid = false;
  for (const row of data) {
    const reason = row?.reason;
    if ((reason === "failed" || reason === "stalled" || reason === "waiting")
      && Number.isSafeInteger(row.job_count) && row.job_count > 0 && row.job_count <= 1_000_000) {
      monitorProduct(`workbook.job_${reason}`, { count: row.job_count, ...(row.test === true ? { kind: "admin_test" } : {}) });
    } else invalid = true;
  }
  if (invalid) throw Error("workbook_alert_claim_invalid");
}

function scheduleWorkbookAlerts() {
  if (process.env.VERCEL_ENV !== "production") return;
  const finish = beginWorkbookAlertCheck();
  if (!productAlertsWebhook(process.env.SLACK_PRODUCT_ALERTS_WEBHOOK_URL)) return finish("error");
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

async function v2Setup(env: { WORKBOOK_V2_NEXT_BOOK?: string }): Promise<V2Setup> {
  if (!v2NextBookEnabled(env)) return { on: false };
  try {
    const { v2NextBookServer } = await import("@/lib/workbook-v2-publish/make-book-server");
    return { on: true, server: v2NextBookServer(env), failed: false };
  } catch {
    return { on: true, server: null, failed: true };
  }
}

const START_STOPS = ["refused:newer-start", "refused:newer-clear", "refused:level-not-open"];

const reportsPlacedLower = (now: number) => { const at = new Date(now); return at.getUTCHours() === 16 && at.getUTCMinutes() < 15; };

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
  const left = [v1, v2.v2].some((ran) => ran && "outcomes" in ran && PLACED_LOWER in (ran.outcomes as Record<string, number>));
  if (left && reportsPlacedLower(startedAt)) monitorProduct("workbook.v2_book_failed", { step: "level" });
  const ran = v2.v2;
  const stopped = ran && "outcomes" in ran && START_STOPS.some((key) => key in ran.outcomes);
  if (stopped && reportsPlacedLower(startedAt)) monitorProduct("workbook.v2_book_failed", { step: "start" });
  return v1 ? Response.json({ ok: true, ...v1, ...v2 }) : Response.json({ ok: false, error: "run_failed" }, { status: 500 });
}

export const POST = monitored("next-book-prepare", run);
