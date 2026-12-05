import { supabaseUnclaimedCleanupStore, unclaimedCleanupRoute } from "@/lib/assessment-v2-attempt/cleanup";
import { adminClient } from "@/lib/supabase-auth";

// Deletes Assessment v2 attempts no parent claimed within 7 days (UNI-318), with CRON_SECRET; `?dry=1` only counts them.
// The daily /api/child-deletions job runs the same pass, so this route is for a manual run or a check.
export const maxDuration = 60;

function run(request: Request) {
  return unclaimedCleanupRoute(request, {
    env: process.env,
    store: () => {
      const db = adminClient(AbortSignal.timeout(45_000));
      return db ? supabaseUnclaimedCleanupStore(db) : null;
    },
    now: Date.now,
  });
}

export const GET = run;
export const POST = run;
