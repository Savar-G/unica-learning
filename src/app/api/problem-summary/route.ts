import { timingSafeEqual } from "node:crypto";
import { morningText } from "@/lib/problems";
import { openProblems } from "@/lib/problems-server";
import { productAlertsWebhook } from "@/lib/product-monitoring-delivery";
import { monitored } from "@/lib/sentry-cron";

async function run(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ ok: false }, { status: 503 });
  const given = Buffer.from(request.headers.get("authorization") ?? ""), expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return new Response("Unauthorized", { status: 401 });
  const webhook = productAlertsWebhook(process.env.SLACK_PRODUCT_ALERTS_WEBHOOK_URL);
  if (process.env.VERCEL_ENV !== "production" || !webhook) return Response.json({ ok: true, sent: false });
  try {
    const open = await openProblems(AbortSignal.timeout(10_000));
    const text = morningText(open, new Date());
    if (!text) return Response.json({ ok: true, sent: false });
    const response = await fetch(webhook, {
      method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }),
    });
    if (!response.ok) throw new Error("refused");
    return Response.json({ ok: true, sent: true });
  } catch {
    console.error("[problems] morning summary failed");
    return Response.json({ ok: false }, { status: 502 });
  }
}

export const GET = monitored("problem-summary", run);
