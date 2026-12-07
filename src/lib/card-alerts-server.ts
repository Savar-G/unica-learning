import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { readCardAlerts, type CardAlert } from "@/lib/card-alerts";

/** Open alerts and those resolved in the last 30 days, for the admin signed in. Test families follow the switch. */
export async function loadCardAlerts(a: AdminSession, withTests: boolean): Promise<CardAlert[]> {
  const { data, error } = await a.db.rpc("admin_card_setup_alerts", { p_with_tests: withTests });
  if (error) throw new Error(`[admin] card alerts: ${error.message}`);
  return readCardAlerts(data ?? []);
}

/** Marks one open alert resolved. False when it is not an open alert. Throws when the write fails. */
export async function resolveCardAlert(a: AdminSession, id: string): Promise<boolean> {
  const { data, error } = await a.db.rpc("admin_resolve_card_setup_alert", { p_id: id });
  if (error) throw new Error(`[admin] card alert resolve: ${error.message}`);
  return data === true;
}
