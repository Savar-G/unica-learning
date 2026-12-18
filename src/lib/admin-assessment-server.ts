import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { readAttemptRow, readWaitlistRow, type AttemptRow, type WaitlistRow } from "@/lib/admin-assessment";

export const ASSESSMENT_CAP = 999;
// External (PostgREST): silently caps every response at max-rows (default 1,000) without error.

export type AssessmentLoad =
  | { ok: true; attempts: AttemptRow[]; waitlist: WaitlistRow[]; cut: boolean }
  | { ok: false; reason: "not_ready" | "unavailable" };

type RpcAnswer = { data: unknown[] | null; error: { code?: string; message: string } | null };

class Missing extends Error {}

async function capped<R>(read: PromiseLike<RpcAnswer>, parse: (r: Record<string, unknown>) => R | null, what: string): Promise<{ rows: R[]; cut: boolean }> {
  const { data, error } = await read;
  if (error) {
    if (error.code === "PGRST202") throw new Missing(what);
    throw new Error(`[admin] assessment ${what}: ${error.message}`);
  }
  const all = data ?? [];
  const rows: R[] = [];
  for (const r of all.slice(0, ASSESSMENT_CAP)) {
    const row = typeof r === "object" && r !== null ? parse(r as Record<string, unknown>) : null;
    if (row) rows.push(row);
  }
  return { rows, cut: all.length > ASSESSMENT_CAP };
}

export async function loadAssessment(a: AdminSession, from: Date | null, withTests: boolean): Promise<AssessmentLoad> {
  const args = { p_from: from?.toISOString() ?? null, p_to: null, p_with_tests: withTests, p_limit: ASSESSMENT_CAP + 1 };
  try {
    const [attempts, waitlist] = await Promise.all([
      capped(a.db.rpc("admin_assessment_v2_attempts", args) as unknown as PromiseLike<RpcAnswer>, readAttemptRow, "attempts"),
      capped(a.db.rpc("admin_assessment_v2_waitlist", args) as unknown as PromiseLike<RpcAnswer>, readWaitlistRow, "waitlist"),
    ]);
    return { ok: true, attempts: attempts.rows, waitlist: waitlist.rows, cut: attempts.cut || waitlist.cut };
  } catch (e) {
    if (e instanceof Missing) return { ok: false, reason: "not_ready" };
    console.error(e instanceof Error ? e.message : String(e));
    return { ok: false, reason: "unavailable" };
  }
}
