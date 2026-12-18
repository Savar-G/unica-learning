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

export function createNextBookStepServer(env: NextBookStepEnvironment,
  client: (signal: AbortSignal) => SupabaseClient<Database> | null = signal => adminClient(signal, { retry: false })) {
  const release = nextBookRelease(env);
  if (!release) return null;
  return {
    async run(time: { now(): number; endAt: number }): Promise<NextBookStepResult> {
      const clients = new WeakMap<AbortSignal, SupabaseClient<Database> | null>();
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
          const db = clientFor(signal ?? new AbortController().signal);
          if (!db || !signal) return db ? async () => { throw new Error("next_book_no_signal"); } : null;
          return nextBookSnapshotServer(wiring, db)?.prepare ?? null;
        },
        reader: { page: input => nextBookDueStore(service(input.signal!)).page(input) },
        testAccount: (parentId, signal) => isTestAccount(service(signal), parentId, signal),
        openPlan: async (input, signal) => (await childPlanAccess(input, { db: service(signal) })).open,
        placedLower: async (childId, signal) => await lowerPlacement(service(signal), childId, signal) !== null,
        ...(v2NextBookEnabled(env) ? { v2Child: async (input: { parentId: string; childId: string }, signal: AbortSignal) =>
          await isV2Family(service(signal), input.parentId, signal) && await inBank(service(signal), input, signal) } : {}),
      });
    },
  };
}
