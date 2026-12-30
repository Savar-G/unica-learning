import { after } from "next/server";
import { productAfter } from "@/lib/product-monitoring";
import { recoverRefusedScans } from "@/lib/scan-recovery";
import { monitored } from "@/lib/sentry-cron";
import { timingSafeEqual } from "node:crypto";
import { adminClient } from "@/lib/supabase-auth";
import { cleanupScanPhotos, scanJson } from "@/lib/scan-photo-server";

export const maxDuration = 180;
const RECOVERY_START_MS = 100_000;
const RECOVERY_DB_LIMIT_MS = 170_000;

async function run(request: Request) {
  const startedAt = Date.now();
  const secret = process.env.CRON_SECRET;
  if (!secret) return scanJson({ error: "unavailable" }, 503);
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return scanJson({ error: "refused" }, 401);
  const db = adminClient(AbortSignal.timeout(55_000));
  const recovery = adminClient(AbortSignal.timeout(RECOVERY_DB_LIMIT_MS));
  if (!db || !recovery) return scanJson({ error: "unavailable" }, 503);
  productAfter(after, () => recoverRefusedScans(recovery, startedAt + RECOVERY_START_MS), "scan.recovery_failed", { step: "check" });
  try { return scanJson({ removed: await cleanupScanPhotos(db, Date.now() + 45_000) }); }
  catch { return scanJson({ error: "unavailable" }, 503); }
}

export const POST = monitored("scan-cleanup", run);
