// The next-book step on the service client, for the /api/next-book-prepare cron route (#476). Off unless
// NEXT_BOOK_PREPARE_ENABLED is "test-only" or "families"; with no planner it answers planner-not-ready before any read or
// write.
//
// Every request of the step goes through one client bound to the step's deadline signal, with the SDK's retries off: a
// GET that times out is not tried again after the deadline (the SDK retries a TimeoutError after 1, 2 and 4 seconds).
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database";
import { lowerPlacement } from "./lower-placement";
import { NEXT_BOOK_REAL_FAMILIES, nextBookPlanner, nextBookWiring } from "./next-book-planner";
import { nextBookSnapshotServer } from "./next-book-snapshot-server";
import { nextBookRelease, runNextBookStep, type NextBookStepEnvironment, type NextBookStepResult } from "./next-book-step";
import { inBank, isTestAccount, nextBookDueStore } from "./next-book-step-store";
import { childPlanAccess } from "./plan-access";
import { adminClient } from "./supabase-auth";
import { isV2Family } from "./workbook-v2-family";
import { v2NextBookEnabled } from "./workbook-v2-publish/next-book-claims";

/** Null when the switch is off: the step does not run. */
export function createNextBookStepServer(env: NextBookStepEnvironment,
  client: (signal: AbortSignal) => SupabaseClient<Database> | null = signal => adminClient(signal, { retry: false })) {
  const release = nextBookRelease(env);
  if (!release) return null;
  return {
    async run(time: { now(): number; endAt: number }): Promise<NextBookStepResult> {
      const clients = new WeakMap<AbortSignal, SupabaseClient<Database> | null>();
      /** One client per step signal, made only once a planner exists. */
      const clientFor = (signal: AbortSignal) => {
        if (!clients.has(signal)) clients.set(signal, client(signal));
        return clients.get(signal) ?? null;
      };
      const service = (signal: AbortSignal) => clientFor(signal) ?? (() => { throw new Error("next_book_service_unavailable"); })();
      return runNextBookStep({
        release, planner: nextBookPlanner(), time, realFamilies: NEXT_BOOK_REAL_FAMILIES,
        prepare: (planner, signal) => {
          const wiring = nextBookWiring(planner);
          if (!wiring) return null;
          // The readiness check (no signal) only asks whether a client can be made; it sends nothing.
          const db = clientFor(signal ?? new AbortController().signal);
          if (!db || !signal) return db ? async () => { throw new Error("next_book_no_signal"); } : null;
          return nextBookSnapshotServer(wiring, db)?.prepare ?? null;
        },
        reader: { page: input => nextBookDueStore(service(input.signal!)).page(input) },
        testAccount: (parentId, signal) => isTestAccount(service(signal), parentId, signal),
        openPlan: async (input, signal) => (await childPlanAccess(input, { db: service(signal) })).open,
        placedLower: async (childId, signal) => await lowerPlacement(service(signal), childId, signal) !== null,
        // The next v2 book is only for a child of the v2 group (public.is_v2_family: a test family or one on the v2 list,
        // UNI-408) with a level in the bank; an unseeded child keeps this step. testAccount above stays the v1 rollout check.
        ...(v2NextBookEnabled(env) ? { v2Child: async (input: { parentId: string; childId: string }, signal: AbortSignal) =>
          await isV2Family(service(signal), input.parentId, signal) && await inBank(service(signal), input, signal) } : {}),
      });
    },
  };
}
