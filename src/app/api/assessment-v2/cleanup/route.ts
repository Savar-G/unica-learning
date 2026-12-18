import { supabaseUnclaimedCleanupStore, unclaimedCleanupRoute } from "@/lib/assessment-v2-attempt/cleanup";
import { adminClient } from "@/lib/supabase-auth";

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
