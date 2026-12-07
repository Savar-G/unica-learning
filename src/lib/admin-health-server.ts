import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { readHealthRows, type HealthRow } from "@/lib/admin-health";

/**
 * The failure and quality counts of the last 7 and 30 days: one admin-only call (admin_health_v2), no polling. Until the
 * migration that adds admin_health_v2 is applied, the old function answers (PostgREST: no such function) without the
 * card alerts measure.
 */
export async function loadHealth(a: AdminSession, withTests: boolean): Promise<HealthRow[]> {
  const v2 = await a.db.rpc("admin_health_v2", { p_with_tests: withTests });
  if (!v2.error) return readHealthRows(v2.data ?? []);
  if (v2.error.code !== "PGRST202") throw new Error(`[admin] health: ${v2.error.message}`);
  const { data, error } = await a.db.rpc("admin_health_v1", { p_with_tests: withTests });
  if (error) throw new Error(`[admin] health: ${error.message}`);
  return readHealthRows(data ?? []);
}
