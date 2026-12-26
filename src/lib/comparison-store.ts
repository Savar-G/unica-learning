import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ComparisonInput } from "@/lib/assessment";
import type { ReportComparisonInput } from "@/lib/assessment/comparison";
import { comparisonRows } from "@/lib/comparison-rows";
import { isUuid } from "@/lib/uuid";

function excludedEmails() {
  return (process.env.ASSESSMENT_COMPARISON_EXCLUDED_EMAILS ?? "").split(",").map((e) => e.trim()).filter(Boolean);
}

export async function loadReportComparison(admin: SupabaseClient<Database>, assessmentId: string): Promise<ReportComparisonInput> {
  const cutoff = new Date().toISOString();
  const deadline = AbortSignal.timeout(20_000);
  if (isUuid(assessmentId)) {
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(2_500)]);
    try {
      const { data, error } = await admin.rpc("report_comparison_v1", { p_assessment: assessmentId, p_cutoff: cutoff })
        .retry(false).abortSignal(signal);
      const tests = !error && comparisonRows(data, assessmentId, Date.parse(cutoff));
      if (tests && !signal.aborted) return { assessmentId, tests, excludedEmails: excludedEmails() };
    } catch {
      deadline.throwIfAborted();
    }
  }
  return pagedComparison(admin, assessmentId, cutoff, deadline);
}

export function loadComparisonInput(admin: SupabaseClient<Database>, assessmentId: string): Promise<ComparisonInput> {
  return pagedComparison(admin, assessmentId, new Date().toISOString(), AbortSignal.timeout(20_000));
}

// External (PostgREST): max-rows can cap responses below .limit(500), so paginate until an empty page.
async function pagedComparison(admin: SupabaseClient<Database>, assessmentId: string, cutoff: string, signal: AbortSignal): Promise<ComparisonInput> {
  const tests: ComparisonInput["tests"][number][] = [];
  let cursor: string | null = null;
  let expected: number | null = null;
  while (true) {
    let query = admin.from("assessments")
      .select("id, child_id, status, completed_at, placement, parent:parents(email)", cursor === null ? { count: "exact" } : {})
      .eq("status", "completed").lte("completed_at", cutoff).order("id", { ascending: true }).limit(500).abortSignal(signal);
    if (cursor !== null) query = query.gt("id", cursor);
    const { data, error, count } = await query;
    if (error || !data) throw new Error(`comparison source: ${error?.message ?? "missing rows"}`);
    if (cursor === null) {
      if (count === null) throw new Error("comparison source: missing exact count");
      expected = count;
    }
    if (data.length === 0) break;
    for (const row of data) {
      const id: string = row.id;
      if (cursor !== null && id <= cursor) throw new Error("comparison source: page did not advance");
      if (!row.parent || !row.placement || !row.completed_at || !Number.isFinite(Date.parse(row.completed_at))) throw new Error("comparison source: incomplete test");
      tests.push({ id, childId: row.child_id, status: row.status, completedAt: row.completed_at, email: row.parent.email, placement: row.placement });
      cursor = id;
    }
  }
  if (tests.length !== expected) throw new Error("comparison source: completed set changed during read");
  return { assessmentId, tests, excludedEmails: excludedEmails() };
}
