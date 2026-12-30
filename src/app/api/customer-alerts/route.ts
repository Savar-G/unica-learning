import { timingSafeEqual } from "node:crypto";
import { sendCustomerAlerts } from "@/lib/customer-alerts-server";
import { productAlertsWebhook } from "@/lib/product-monitoring-delivery";
import { adminClient } from "@/lib/supabase-auth";

export const maxDuration = 60;
const RUN_MS = 45_000;

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  const given = Buffer.from(request.headers.get("authorization") ?? ""), expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return new Response("Unauthorized", { status: 401 });
  if (process.env.VERCEL_ENV !== "production") return Response.json({ ok: true, status: "off" });
  const endAt = Date.now() + RUN_MS;
  const webhook = productAlertsWebhook(process.env.SLACK_PRODUCT_ALERTS_WEBHOOK_URL);
  const activity = process.env.SLACK_CUSTOMER_ACTIVITY_WEBHOOK_URL;
  const activityWebhook = activity ? productAlertsWebhook(activity) : undefined;
  const db = adminClient(AbortSignal.timeout(RUN_MS + 10_000), { retry: false });
  if (!webhook || !db) {
    console.error("[customer alerts] not configured");
    return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  }
  try {
    const result = await sendCustomerAlerts(db, { webhook, activityWebhook, endAt });
    if (result.failed || result.unknown) console.error("[customer alerts] not all sent", JSON.stringify(result));
    return Response.json({ ok: !result.failed && !result.unknown, ...result });
  } catch {
    console.error("[customer alerts] stopped");
    return Response.json({ ok: false, error: "run_failed" }, { status: 500 });
  }
}
