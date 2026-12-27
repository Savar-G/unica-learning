import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { markedFamily } from "@/lib/marked-family";
import { childPlanAccess, familyPlanAccess, type PlanAccess, type PlanAccessDeps } from "@/lib/plan-access";
import { adminClient } from "@/lib/supabase-auth";

export { markedFamily };

export interface ScanAccessReads {
  marked(parent: string, db: SupabaseClient<Database> | null): Promise<boolean>;
  childPlan(input: { parentId: string; childId: string }, deps?: PlanAccessDeps): Promise<PlanAccess>;
}

export function scanAccessReads(db: SupabaseClient<Database> | null): ScanAccessReads {
  const marked = new Map<string, Promise<boolean>>();
  const plans = new Map<string, Promise<PlanAccess>>();
  return {
    marked(parent, client) {
      if (client !== db) return markedFamily(parent, client);
      let read = marked.get(parent);
      if (!read) marked.set(parent, read = markedFamily(parent, client));
      return read;
    },
    childPlan(input, deps = {}) {
      if (deps.db !== db || deps.now) return childPlanAccess(input, deps);
      const key = `${input.parentId}\n${input.childId}`;
      let read = plans.get(key);
      if (!read) plans.set(key, read = childPlanAccess({ parentId: input.parentId, childId: input.childId }, { db }));
      return read;
    },
  };
}

export async function scanReleased(
  parent: string,
  db: SupabaseClient<Database> | null = adminClient(),
  env: Readonly<Record<string, string | undefined>> = process.env,
  reads?: ScanAccessReads,
): Promise<boolean> {
  if (env.SCAN_PAGES_ENABLED === "on") return true;
  return reads ? reads.marked(parent, db) : markedFamily(parent, db);
}

export async function scanPagesAccess(
  parent: string,
  db: SupabaseClient<Database> | null = adminClient(),
  env: Readonly<Record<string, string | undefined>> = process.env,
  reads?: ScanAccessReads,
): Promise<boolean> {
  return await scanReleased(parent, db, env, reads) || (await familyPlanAccess({ parentId: parent }, { db })).open;
}

export async function scanChildAccess(
  parent: string,
  child: string,
  db: SupabaseClient<Database> | null = adminClient(),
  env: Readonly<Record<string, string | undefined>> = process.env,
  reads?: ScanAccessReads,
): Promise<boolean> {
  const plan = reads ? reads.childPlan.bind(reads) : childPlanAccess;
  return await scanReleased(parent, db, env, reads) || (await plan({ parentId: parent, childId: child }, { db })).open;
}
