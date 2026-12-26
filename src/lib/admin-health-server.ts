import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import type { HealthRow } from "@/lib/admin-health";

export async function loadHealth(a: AdminSession, withTests: boolean): Promise<HealthRow[]> {
  const { data, error } = await a.db.rpc("admin_health_v2", { p_with_tests: withTests });
  if (error) throw new Error(`[admin] health: ${error.message}`);
  return data ?? [];
}
