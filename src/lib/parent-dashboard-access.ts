import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { familyHasPlanHistory, familyPlanAccess } from "@/lib/plan-access";
import { adminClient } from "@/lib/supabase-auth";
import { markedFamily } from "@/lib/scan-pages-access";

export async function dashboardSwitchOpen(
  parent: string,
  db: SupabaseClient<Database> | null = adminClient(),
  env: Readonly<Record<string, string | undefined>> = process.env,
  signal?: AbortSignal,
): Promise<boolean> {
  return env.PARENT_DASHBOARD_ENABLED === "on" || markedFamily(parent, db, signal);
}

export async function parentDashboardAccess(
  parent: string,
  db: SupabaseClient<Database> | null = adminClient(),
  env: Readonly<Record<string, string | undefined>> = process.env,
  signal?: AbortSignal,
): Promise<boolean> {
  return await dashboardSwitchOpen(parent, db, env, signal) || (await familyPlanAccess({ parentId: parent }, { db })).open;
}

export async function planManagementAccess(
  parent: string,
  db: SupabaseClient<Database> | null = adminClient(),
  env: Readonly<Record<string, string | undefined>> = process.env,
  signal?: AbortSignal,
): Promise<boolean> {
  return await parentDashboardAccess(parent, db, env, signal) || familyHasPlanHistory({ parentId: parent }, { db });
}
