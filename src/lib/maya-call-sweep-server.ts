import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { MailTransport } from "@/lib/email-delivery";
import { mayaCalls } from "@/lib/maya-call";
import { writeNoteAfterCall } from "@/lib/maya-call-note-server";
import { callSeams } from "@/lib/maya-call-seams";
import { sweepCallSource } from "@/lib/maya-call-store";
import { SWEEP_START_MS, SWEEP_TIME_LIMIT_MS, sweepAbandonedCalls, sweepSeams, type SweepResult } from "@/lib/maya-call-sweep";

export function sweepAbandonedCallsNow(admin: SupabaseClient<Database>, options: { origin?: string; startedAt?: number; dry?: boolean; transport?: MailTransport } = {}): Promise<SweepResult> {
  const { alerts, ...live } = callSeams(admin, { origin: options.origin, transport: options.transport });
  const seams = sweepSeams({ ...live, alerts, note: writeNoteAfterCall(admin, { codeOnly: true }) });
  const startedAt = options.startedAt ?? Date.now();
  return sweepAbandonedCalls({
    calls: mayaCalls(seams), source: sweepCallSource(admin), alerts, clock: () => Date.now(), dry: options.dry,
    deadline: startedAt + SWEEP_START_MS, timeLimitMs: Math.max(0, startedAt + SWEEP_TIME_LIMIT_MS - Date.now()),
  });
}
