import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { adminClient } from "@/lib/supabase-auth";
import { needsGoals, type ChildGoals } from "@/lib/child-goals";

type Db = SupabaseClient<Database>;

export interface GoalsChild {
  id: string;
  firstName: string;
}

/**
 * The parent's children that must answer the goals before the test (D-325), oldest first, read with the parent's own
 * session. A failed read returns an empty list: the goals never stop a test because the database did not answer.
 */
export async function childrenNeedingGoals(db: Db, parent: string, onlyChild?: string): Promise<GoalsChild[]> {
  // The parent filter matters: an admin's session reads every family's rows.
  let query = db.from("children").select("id, first_name, learning_goal").eq("parent_id", parent).order("created_at").order("id");
  if (onlyChild) query = query.eq("id", onlyChild);
  const c = await query;
  if (c.error) {
    console.error("[child-goals] read failed", c.error.message);
    return [];
  }
  const kids = c.data ?? [];
  const missing = kids.filter((kid) => needsGoals(kid, false));
  if (missing.length === 0) return [];
  const admin = adminClient();
  if (!admin) return [];
  const ids = missing.map((kid) => kid.id);
  const [v1, v2] = await Promise.all([
    db.from("assessments").select("child_id").in("child_id", ids),
    // v2 attempts are service-only. The trusted parent and owned child ids bound the lookup.
    admin.from("assessment_v2_attempts").select("child_id").eq("parent_id", parent).in("child_id", ids),
  ]);
  const error = v1.error ?? v2.error;
  if (error) {
    console.error("[child-goals] read failed", error.message);
    return [];
  }
  const tested = new Set([...(v1.data ?? []), ...(v2.data ?? [])].map((r) => r.child_id));
  return missing
    .filter((k) => !tested.has(k.id))
    .map((k) => ({ id: k.id, firstName: k.first_name }));
}

/** Whether this one child must answer the goals before the test. A failed read answers false (see above). */
export async function childNeedsGoals(db: Db, parent: string, childId: string): Promise<boolean> {
  return (await childrenNeedingGoals(db, parent, childId)).length > 0;
}

/**
 * Saves one child's goal and any supplied legacy answers with the secret key, only on the parent's own child (the parent filter); the family
 * write fence on public.children refuses a family being deleted. False when nothing was saved. A second save replaces
 * the answers.
 */
export async function saveChildGoals(admin: Db, parent: string, childId: string, goals: ChildGoals): Promise<boolean> {
  const { data, error } = await admin
    .from("children")
    .update({
      learning_goal: goals.goal,
      ...(goals.feeling !== undefined && { math_feeling: goals.feeling }),
      ...(goals.help !== undefined && { math_help: goals.help }),
    })
    .eq("id", childId)
    .eq("parent_id", parent)
    .select("id");
  if (error) console.error("[child-goals] save failed", error.message);
  return !error && (data ?? []).length === 1;
}
