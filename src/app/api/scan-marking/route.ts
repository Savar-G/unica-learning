import { after } from "next/server";
import { deliverSheetHelpNotices } from "@/lib/sheet-help-server";
import { monitored } from "@/lib/sentry-cron";
import { timingSafeEqual } from "node:crypto";
import { monitorProduct } from "@/lib/product-monitoring";
import { adminClient } from "@/lib/supabase-auth";
import { scanJson } from "@/lib/scan-photo-server";
import { RECOVERY_DB_LIMIT_MS, recoverScanMarking, scanMarkingServerReadiness } from "@/lib/scan-marking-server";
import { sendDuePhotos } from "@/lib/scan-send";
import { deliverMarksReady, marksReadyEmailOn } from "@/lib/marks-ready-server";

const DUE_SENDS_PER_RUN = 100;

export const maxDuration = 180;
async function run(request: Request) {
  const startedAt = Date.now();
  const secret = process.env.CRON_SECRET;
  if (!secret) return scanJson({ error: "unavailable" }, 503);
  const supplied = Buffer.from(request.headers.get("authorization") ?? ""), expected = Buffer.from(`Bearer ${secret}`);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return scanJson({ error: "refused" }, 401);
  const db = adminClient(AbortSignal.timeout(RECOVERY_DB_LIMIT_MS));
  if (!db) return scanJson({ error: "unavailable" }, 503);
  if (process.env.SHEET_HELP_NOTICES === "on") {
    const delivery = deliverSheetHelpNotices();
    after(() => delivery);
  }
  const dueSent = (await sendDuePhotos(db, { limit: DUE_SENDS_PER_RUN })).reduce((n, d) => n + d.byChild.reduce((m, c) => m + c.sent.length, 0), 0);
  if (scanMarkingServerReadiness().mode === "off") return scanJson({ status: "off", dueSent });
  try {
    const recovery = await recoverScanMarking(db, process.env, undefined, { startedAt });
    try {
      const sweep = await db.rpc("recover_scan_time_logs");
      if (sweep.error) throw sweep.error;
    } catch {
      monitorProduct("scan.recovery_failed", { step: "recovery" });
    }
    if (marksReadyEmailOn()) after(() => deliverMarksReady(() => startedAt + RECOVERY_DB_LIMIT_MS - Date.now()));
    return scanJson({ ...recovery, dueSent });
  } catch { return scanJson({ error: "unavailable" }, 503); }
}
export const POST = monitored("scan-marking", run);
export const GET = POST;
