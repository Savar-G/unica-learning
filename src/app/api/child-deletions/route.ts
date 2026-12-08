import { monitored } from "@/lib/sentry-cron";
import { timingSafeEqual } from "node:crypto";
import { deleteExpiredUnclaimedV2Attempts, supabaseUnclaimedCleanupStore } from "@/lib/assessment-v2-attempt/cleanup";
import { retryChildDeletions } from "@/lib/child-delete-server";
import { adminClient } from "@/lib/supabase-auth";

export const maxDuration = 60;
async function run(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  const given = Buffer.from(request.headers.get("authorization") ?? ""), expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return new Response("Unauthorized", { status: 401 });
  const db = adminClient(AbortSignal.timeout(45_000));
  if (!db) return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  try {
    const counts = await retryChildDeletions(db, Date.now() + 40_000);
    // Unclaimed v2 tests older than 7 days (UNI-318). Its failure keeps the child deletion counts and answers 500, so the
    // Sentry check-in records the failed run.
    const unclaimed = await deleteExpiredUnclaimedV2Attempts({ store: supabaseUnclaimedCleanupStore(db), now: Date.now, deadlineMs: Date.now() + 5_000 }).catch(() => null);
    if (!unclaimed || unclaimed.dry) return Response.json({ ok: false, ...counts, unclaimedV2Deleted: null }, { status: 500 });
    return Response.json({ ok: counts.failed === 0, ...counts, unclaimedV2Deleted: unclaimed.deleted });
  } catch {
    return Response.json({ ok: false, error: "unavailable" }, { status: 503 });
  }
}

// Each scheduled call checks in with Sentry (src/lib/sentry-cron.ts).
export const GET = monitored("child-deletions", run);
