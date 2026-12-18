import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { readHealthRows, type HealthRow } from "@/lib/admin-health";

export async function loadHealth(a: AdminSession, withTests: boolean): Promise<HealthRow[]> {
  const v2 = await a.db.rpc("admin_health_v2", { p_with_tests: withTests });
  if (!v2.error) return readHealthRows(v2.data ?? []);
  if (v2.error.code !== "PGRST202") throw new Error(`[admin] health: ${v2.error.message}`);
  const { data, error } = await a.db.rpc("admin_health_v1", { p_with_tests: withTests });
  if (error) throw new Error(`[admin] health: ${error.message}`);
  return readHealthRows(data ?? []);
}
