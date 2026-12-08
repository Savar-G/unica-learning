import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { readAttemptRow, readWaitlistRow, type AttemptRow, type WaitlistRow } from "@/lib/admin-assessment";

// Assessment > Overview: the rows of one page load, read with the admin's own session through the two admin-only
// functions of migration 20261208181151_admin_assessment_v2_overview.sql. No polling. Until that migration is applied,
// PostgREST answers PGRST202 (no such function) and the page says the numbers are not ready instead of failing.

/** Rows per request; PostgREST caps each response, so a short page means the end. */
export const ASSESSMENT_PAGE = 500;
/** Pages read at most per list, so one load stays bounded. */
export const ASSESSMENT_MAX_PAGES = 40;

export type AssessmentLoad =
  | { ok: true; attempts: AttemptRow[]; waitlist: WaitlistRow[]; cut: boolean }
  | { ok: false; reason: "not_ready" | "unavailable" };

type RpcPage = PromiseLike<{ data: unknown[] | null; error: { code?: string; message: string } | null }>;
type Ranged = { range: (from: number, to: number) => RpcPage };

class Missing extends Error {}

async function allRows<R>(read: () => Ranged, parse: (r: Record<string, unknown>) => R | null, what: string): Promise<{ rows: R[]; cut: boolean }> {
  const rows: R[] = [];
  for (let page = 0; page < ASSESSMENT_MAX_PAGES; page++) {
    const from = page * ASSESSMENT_PAGE;
    const { data, error } = await read().range(from, from + ASSESSMENT_PAGE - 1);
    if (error) {
      if (error.code === "PGRST202") throw new Missing(what);
      throw new Error(`[admin] assessment ${what}: ${error.message}`);
    }
    for (const r of data ?? []) {
      const row = typeof r === "object" && r !== null ? parse(r as Record<string, unknown>) : null;
      if (row) rows.push(row);
    }
    if ((data ?? []).length < ASSESSMENT_PAGE) return { rows, cut: false };
  }
  return { rows, cut: true };
}

/** The v2 attempts started and the v2 waitlist joins made since `from` (null: all time). Call only after requireAdmin. */
export async function loadAssessment(a: AdminSession, from: Date | null, withTests: boolean): Promise<AssessmentLoad> {
  const args = { p_from: from?.toISOString() ?? null, p_to: null, p_with_tests: withTests };
  try {
    const [attempts, waitlist] = await Promise.all([
      allRows(() => a.db.rpc("admin_assessment_v2_attempts", args) as unknown as Ranged, readAttemptRow, "attempts"),
      allRows(() => a.db.rpc("admin_assessment_v2_waitlist", args) as unknown as Ranged, readWaitlistRow, "waitlist"),
    ]);
    return { ok: true, attempts: attempts.rows, waitlist: waitlist.rows, cut: attempts.cut || waitlist.cut };
  } catch (e) {
    if (e instanceof Missing) return { ok: false, reason: "not_ready" };
    console.error(e instanceof Error ? e.message : String(e));
    return { ok: false, reason: "unavailable" };
  }
}
