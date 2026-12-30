import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { customerNotifications } from "@/lib/scan-alerts";
import type { Database } from "@/lib/database";
import { postToSlack } from "@/lib/product-monitoring-delivery";

const SPACING_MS = 1_100;

export interface CustomerAlertsRun {
  webhook: URL;
  activityWebhook?: URL | null;
  endAt: number;
  request?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export async function sendCustomerAlerts(db: SupabaseClient<Database>, run: CustomerAlertsRun): Promise<{ sent: number; failed: number; unknown: number }> {
  const now = run.now ?? Date.now, sleep = run.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const { data, error } = await db.rpc("claim_customer_alerts");
  if (error || !Array.isArray(data)) throw new Error("customer_alerts_claim");
  const { messages, unknown } = customerNotifications(data);
  const result = { sent: 0, failed: 0, unknown };
  for (const { keys, text, product } of messages) {
    if (now() > run.endAt) break;
    const webhook = product || run.activityWebhook === undefined ? run.webhook : run.activityWebhook;
    if (!webhook) { result.failed++; continue; }
    if (result.sent + result.failed) await sleep(SPACING_MS);
    try { await postToSlack(webhook, text, run.request); } catch { result.failed++; continue; }
    result.sent++;
    const done = await db.rpc("finish_customer_alerts", { p_keys: keys });
    if (done.error) throw new Error("customer_alerts_finish");
  }
  return result;
}
