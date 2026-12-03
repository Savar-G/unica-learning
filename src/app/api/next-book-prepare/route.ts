import { monitored } from "@/lib/sentry-cron";
import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { createNextBookStepServer } from "@/lib/next-book-step-server";
import { monitorProduct, productAfter } from "@/lib/product-monitoring";
import { productAlertsWebhook } from "@/lib/product-monitoring-delivery";
import { adminClient } from "@/lib/supabase-auth";
import { v2NextBookEnabled } from "@/lib/workbook-v2-publish/make-book";
import { runV2NextBooks, type V2PhaseResult } from "@/lib/workbook-v2-publish/next-book-claims";

// The next-book step (#476, src/lib/next-book-step.ts): prepares book 2 from the frozen snapshot of a delivered book 1.
// Supabase pg_cron posts here every 15 minutes (migration next_book_prepare_cron) with "Authorization: Bearer
// <CRON_SECRET>", read from the reminders' Vault secrets. It is its own route, not a step of /api/reminders, because the
// step reads the plan gate (childPlanAccess) and no email sender may reach it (src/lib/plan-access-emails.test.ts). It
// sends no email. Preparation runs only when NEXT_BOOK_PREPARE_ENABLED turns it on and a planner is present.
// The separate workbook job alert check runs even when preparation is off.
// ?dry=1 answers at once and writes nothing. The answer holds counts only, never a family's details.
// UNI-260: when WORKBOOK_V2_NEXT_BOOK is "test-only", a v2 phase runs first: it gives the newest day-7 trigger of each
// test family to makeBook (src/lib/workbook-v2-publish/next-book-claims.ts), at most one book a run. The v1 step then
// skips test families only when the v2 server could be made (a database client and the book job's keys); without it,
// test families keep the v1 step. A stopped v2 phase is reported with its step and the v1 step still runs. The v1 step
// keeps its deadline, so a v2 book can only shorten it, never extend the route.

export const maxDuration = 60;
/** The step's budget: it answers by this long after the request began, inside the 60-second limit. */
const STEP_MS = 55_000;

function scheduleWorkbookAlerts() {
  if (process.env.VERCEL_ENV !== "production" || !productAlertsWebhook(process.env.SLACK_PRODUCT_ALERTS_WEBHOOK_URL)) return;
  // Leave time for this read and the Slack request even when preparation uses its full budget.
  productAfter(after, async () => {
    const db = adminClient(AbortSignal.timeout(2_000), { retry: false });
    if (!db) throw Error("workbook_alert_database_unavailable");
    const { data, error } = await db.rpc("claim_workbook_job_alerts");
    if (error || !data) throw Error("workbook_alert_claim_failed");
    for (const { reason, job_count } of data) {
      if (reason === "failed" || reason === "stalled" || reason === "waiting") {
        monitorProduct(`workbook.job_${reason}`, { count: job_count });
      }
    }
  }, "workbook.alert_check_failed");
}

function authorized(header: string | null, secret: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * The v2 phase: absent from the answer when the switch is off. Loaded only when on, so the v1 path loads no v2 code.
 * `v2Families`: the v2 server was made, so test families get v2 books and the v1 step skips them.
 */
async function v2Phase(endAt: number): Promise<{ answer: { v2?: V2PhaseResult | { status: "failed" } }; v2Families: boolean }> {
  const env = { WORKBOOK_V2_NEXT_BOOK: process.env.WORKBOOK_V2_NEXT_BOOK };
  if (!v2NextBookEnabled(env)) return { answer: {}, v2Families: false };
  let made = false;
  try {
    const { v2NextBookServer } = await import("@/lib/workbook-v2-publish/make-book-server");
    const server = v2NextBookServer(env);
    made = server !== null;
    const v2 = await runV2NextBooks(server && { reader: server.claims, make: server.make, time: { now: () => Date.now(), endAt } });
    if (v2.status === "ran" && v2.readFailed) monitorProduct("workbook.v2_book_failed", { step: "claims" });
    if (v2.status === "ran" && v2.due > 0) console.info("[next book] v2 run", JSON.stringify(v2));
    return { answer: { v2 }, v2Families: made };
  } catch {
    monitorProduct("workbook.v2_book_failed", { step: "phase" });
    return { answer: { v2: { status: "failed" } }, v2Families: made };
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
  try {
    const { answer: v2, v2Families } = await v2Phase(startedAt + STEP_MS);
    const step = createNextBookStepServer({
      NEXT_BOOK_PREPARE_ENABLED: process.env.NEXT_BOOK_PREPARE_ENABLED,
      WORKBOOK_SCAN_TEST_PARENT_IDS: process.env.WORKBOOK_SCAN_TEST_PARENT_IDS,
      ...(v2Families ? { WORKBOOK_V2_NEXT_BOOK: process.env.WORKBOOK_V2_NEXT_BOOK } : {}),
    });
    if (!step) return Response.json({ ok: true, status: "off", ...v2 });
    const result = await step.run({ now: () => Date.now(), endAt: startedAt + STEP_MS });
    if (result.status === "ran" && result.due > 0) console.info("[next book] run", JSON.stringify(result));
    return Response.json({ ok: true, ...result, ...v2 });
  } catch {
    console.error("[next book] step stopped");
    return Response.json({ ok: false, error: "run_failed" }, { status: 500 });
  }
}

// Each scheduled call checks in with Sentry (src/lib/sentry-cron.ts).
export const POST = monitored("next-book-prepare", run);
