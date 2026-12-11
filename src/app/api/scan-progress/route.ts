import { monitored } from "@/lib/sentry-cron";
import { timingSafeEqual } from "node:crypto";
import { adminClient } from "@/lib/supabase-auth";
import { scanMaintenanceRelease } from "@/lib/workbook-scan-release";

export const maxDuration = 60;

async function run(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return new Response("Unauthorized", { status: 401 });
  // ?dry=1 writes nothing, as /api/reminders?dry=1 did for this sweep before it moved here.
  if (new URL(request.url).searchParams.get("dry") === "1") return Response.json({ ok: true, dry: true });
  const startedAt = Date.now();
  const signal = AbortSignal.timeout(55_000);
  const db = adminClient(signal);
  if (!db) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  const env = {
    WORKBOOK_SCAN_PROGRESS_ENABLED: process.env.WORKBOOK_SCAN_PROGRESS_ENABLED,
    WORKBOOK_SCAN_REMINDERS_ENABLED: process.env.WORKBOOK_SCAN_REMINDERS_ENABLED,
    WORKBOOK_SCAN_TEST_PARENT_IDS: process.env.WORKBOOK_SCAN_TEST_PARENT_IDS,
  };
  if (!scanMaintenanceRelease(env)) return Response.json({ ok: true, status: "off" });
  try {
    const { createWorkbookScanProgressSweep } = await import("@/lib/workbook-scan-progress-sweep-server");
    const sweep = createWorkbookScanProgressSweep(db, { env, signal });
    if (!sweep) return Response.json({ ok: true, status: "off" });
    const result = await sweep.run({ now: () => Date.now(), endAt: startedAt + 55_000 });
    return Response.json({ ok: true, ...result });
  } catch {
    console.error("[scan progress] scheduled turn stopped");
    return Response.json({ ok: false, error: "run_failed" }, { status: 500 });
  }
}

// Each scheduled call checks in with Sentry (src/lib/sentry-cron.ts).
export const POST = monitored("scan-progress", run);
