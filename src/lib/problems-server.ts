import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { PROBLEM_AREAS, PROBLEM_SOURCES, PROBLEM_STATUSES, type MorningProblem, type Problem, type ProblemAction, type ProblemArea, type ProblemSource, type ProblemStatus } from "@/lib/problems";
import { adminClient } from "@/lib/supabase-auth";

const oneOf = <T extends string>(list: readonly T[], value: string, fallback: T): T => list.find((v) => v === value) ?? fallback;
const area = (value: string): ProblemArea => oneOf(PROBLEM_AREAS, value, "website");
const source = (value: string): ProblemSource => oneOf(PROBLEM_SOURCES, value, "app");
const status = (value: string): ProblemStatus => oneOf(PROBLEM_STATUSES, value, "new");

export async function loadProblems(a: AdminSession): Promise<Problem[]> {
  const { data, error } = await a.db.rpc("admin_problems");
  if (error) throw new Error(`[admin] problems: ${error.message}`);
  return (data ?? []).map((r) => ({
    id: r.id, source: source(r.source), area: area(r.area), title: r.title, what: r.what || null, status: status(r.status),
    mine: r.owner_id === a.userId, owner: r.owner_name || null, reporter: r.reporter_name || null,
    seen: Number(r.seen), firstSeen: r.first_seen_at, lastSeen: r.last_seen_at, fixedAt: r.fixed_at || null, cameBack: Boolean(r.reopened_at),
    affects: r.affects || null, cause: r.cause || null, fix: r.fix || null, fixUrl: r.fix_url || null,
  }));
}

export async function updateProblem(a: AdminSession, id: string, action: ProblemAction): Promise<boolean> {
  const { data, error } = await a.db.rpc("admin_update_problem", { p_id: id, p_action: action });
  if (error) throw new Error(`[admin] problem ${action}: ${error.message}`);
  return data === true;
}

export async function reportProblem(a: AdminSession, input: { title: string; what: string | null; area: ProblemArea }): Promise<string> {
  const { data, error } = await a.db.rpc("admin_report_problem", { p_title: input.title, p_what: input.what ?? undefined, p_area: input.area });
  if (error || !data) throw new Error(`[admin] problem report: ${error?.message ?? "no id"}`);
  return data;
}

export async function openProblems(signal: AbortSignal): Promise<MorningProblem[]> {
  const db = adminClient(signal, { retry: false });
  if (!db) throw new Error("database unavailable");
  const { data, error } = await db.from("problems")
    .select("title, status, seen, source, first_seen_at, fix_url, owner:admin_users!problems_owner_id_fkey(name)")
    .neq("status", "fixed").order("status", { ascending: false }).order("last_seen_at", { ascending: false }).limit(300);
  if (error) throw new Error(error.message);
  return data.map((r) => ({ title: r.title, status: status(r.status), seen: Number(r.seen), source: source(r.source), owner: r.owner?.name ?? null, firstSeen: r.first_seen_at, fixReady: Boolean(r.fix_url) }));
}
