import { createHash, timingSafeEqual } from "node:crypto";
import { isUuid } from "@/lib/assessment-store";
import { findUnknownKeysDeep, isPlainObject } from "@/lib/input-validation";
import { AGENT_KEY_SHA256, agentList, saveFindings, weeklyText } from "@/lib/problem-agent";
import { productAlertsWebhook } from "@/lib/product-monitoring-delivery";

const FIX_URL = /^https:\/\/github\.com\/Savar-G\/unica-learning\/pull\/[0-9]+$/;
const words = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const bad = (message: string) => Response.json({ ok: false, message }, { status: 400 });

function refused(request: Request): Response | null {
  const given = createHash("sha256").update((request.headers.get("authorization") ?? "").replace(/^Bearer /, "")).digest();
  return timingSafeEqual(given, Buffer.from(AGENT_KEY_SHA256, "hex")) ? null : new Response("Unauthorized", { status: 401 });
}

function failed(what: string) {
  console.error(`[problems] agent ${what} failed`);
  return Response.json({ ok: false }, { status: 502 });
}

export async function GET(request: Request) {
  const no = refused(request);
  if (no) return no;
  try { return Response.json({ ok: true, ...await agentList(AbortSignal.timeout(10_000)) }, { headers: { "Cache-Control": "no-store" } }); }
  catch { return failed("read"); }
}

async function sendWeekly(note: string) {
  const webhook = productAlertsWebhook(process.env.SLACK_PRODUCT_ALERTS_WEBHOOK_URL);
  if (process.env.VERCEL_ENV !== "production" || !webhook) return Response.json({ ok: true, sent: false });
  try {
    const response = await fetch(webhook, {
      method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ text: weeklyText(note), unfurl_links: false, unfurl_media: false }),
    });
    return response.ok ? Response.json({ ok: true, sent: true }) : failed("weekly note");
  } catch { return failed("weekly note"); }
}

export async function POST(request: Request) {
  const no = refused(request);
  if (no) return no;
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Unsupported media type", { status: 415 });
  const body = await request.json().catch(() => null) as unknown;
  if (!isPlainObject(body) || findUnknownKeysDeep(body, { id: "primitive", readAt: "primitive", affects: "primitive", cause: "primitive", fix: "primitive", fixUrl: "primitive", weekly: "primitive" }).length)
    return bad("Send id, readAt, cause, and optionally affects, fix and fixUrl. Or send only weekly.");
  if ("weekly" in body) {
    const note = words(body.weekly, 1500);
    return note && Object.keys(body).length === 1 ? sendWeekly(note) : bad("Send only weekly, as text.");
  }
  const cause = words(body.cause, 2000), readAt = new Date(typeof body.readAt === "string" ? body.readAt : "");
  if (typeof body.id !== "string" || !isUuid(body.id)) return bad("id must be a problem id from the list.");
  if (Number.isNaN(readAt.getTime())) return bad("readAt must be the readAt from the list.");
  if (!cause) return bad("cause is required.");
  const fixUrl = body.fixUrl ?? null;
  if (fixUrl !== null && (typeof fixUrl !== "string" || !FIX_URL.test(fixUrl))) return bad("fixUrl must be a pull request in Savar-G/unica-learning.");
  try {
    const saved = await saveFindings(body.id.toLowerCase(), { affects: words(body.affects, 500) || null, cause, fix: words(body.fix, 2000) || null, fixUrl }, readAt.toISOString(), AbortSignal.timeout(10_000));
    return saved ? Response.json({ ok: true }) : Response.json({ ok: false, message: "That problem is gone, already fixed, or came back after you read the list." }, { status: 409 });
  } catch { return failed("save"); }
}
