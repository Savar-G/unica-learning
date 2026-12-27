import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { FoundProblem } from "@/lib/problems";

export interface RecordedProblem { id: string; alert: boolean; held: number }
export interface ProblemRecorder {
  record: (found: FoundProblem) => Promise<RecordedProblem | null>;
  unsent: (id: string) => Promise<void>;
}

export function problemRecorder(client: () => SupabaseClient<Database> | null): ProblemRecorder {
  return {
    async record(found) {
      const { data, error } = await client()?.rpc("record_problem", {
        p_fingerprint: found.fingerprint, p_source: found.source, p_area: found.area, p_title: found.title, p_what: found.what, p_count: found.count,
      }) ?? { data: null, error: null };
      const row = error ? undefined : data?.[0];
      return row ? { id: row.problem_id, alert: row.alert, held: row.was_held } : null;
    },
    async unsent(id) { await client()?.from("problems").update({ alerted_at: null }).eq("id", id); },
  };
}
