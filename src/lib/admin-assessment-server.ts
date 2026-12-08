import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { readAttemptRow, readWaitlistRow, type AttemptRow, type WaitlistRow } from "@/lib/admin-assessment";

// Assessment > Overview: the rows of one page load, read with the admin's own session through the two admin-only
// functions of migration 20261208181151_admin_assessment_v2_overview.sql. One call of each per load, newest first and
// capped in SQL (p_limit), so a load's database work is bounded and the two lists page in memory from the same rows
// (no offset paging over rows that change between clicks). No polling. Until that migration is applied, PostgREST
// answers PGRST202 (no such function) and the page says the numbers are not ready instead of failing.

/** The newest rows one load reads from each function. One more is asked for, to tell whether the range had more. */
export const ASSESSMENT_CAP = 999;
// CAP + 1 stays within PostgREST's default response cap (1000 rows), which would otherwise hide the extra row.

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

/** The v2 attempts started and the v2 waitlist joins made since `from` (null: all time). Call only after requireAdmin. */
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
