import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";

type PauseState = "open" | "paused" | "unavailable";

/** An unset switch restores access. An invalid cutoff must not admit a new signup. */
export function signupPauseCutoff(env: Readonly<Record<string, string | undefined>> = process.env): number | null {
  const value = env.SIGNUP_PAUSE_FROM;
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return NaN;
  const timestamp = Date.parse(value);
  const canonical = value.length === 20 ? value.replace("Z", ".000Z") : value;
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === canonical ? timestamp : NaN;
}

/** Once configured, block new tests independently of the family's signup cohort. */
export function assessmentStartsPaused(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return signupPauseCutoff(env) !== null;
}

export function signupPauseAt(cutoff: number | null, createdAt: string | null): PauseState {
  if (cutoff === null) return "open";
  if (createdAt === null) return "unavailable";
  const created = Date.parse(createdAt);
  if (!Number.isFinite(cutoff) || !Number.isFinite(created)) return "unavailable";
  return created >= cutoff ? "paused" : "open";
}

/** Only the saved parent row decides cohort membership. A verified account can exist before it has a family. */
export async function signupPauseState(
  parent: string | null,
  { db, cutoff = signupPauseCutoff(), requireFamily = true }: {
    db: SupabaseClient<Database> | null;
    cutoff?: number | null;
    requireFamily?: boolean;
  },
): Promise<PauseState> {
  if (cutoff === null) return "open";
  if (!Number.isFinite(cutoff)) return "unavailable";
  if (!parent) return requireFamily ? "paused" : "open";
  if (!db) return "unavailable";
  try {
    const { data, error } = await db.from("parents").select("created_at").eq("id", parent).maybeSingle();
    if (error) return "unavailable";
    if (!data) return requireFamily ? "unavailable" : "open";
    return signupPauseAt(cutoff, data.created_at);
  } catch {
    return "unavailable";
  }
}
