import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isUuid } from "@/lib/assessment-store";
import { adminClient } from "@/lib/supabase-auth";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CAL_WEBHOOK_SECRET;
  if (process.env.REPORT_V2_ENABLED !== "on" || !secret) return new Response(null, { status: 503 });

  const signature = request.headers.get("x-cal-signature-256");
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) return new Response(null, { status: 401 });

  let event: unknown;
  try {
    const raw = Buffer.from(await request.arrayBuffer());
    const expected = createHmac("sha256", secret).update(raw).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) return new Response(null, { status: 401 });
    event = JSON.parse(raw.toString("utf8"));
  } catch {
    return new Response(null, { status: 400 });
  }

  if (!isRecord(event)) return new Response(null, { status: 400 });
  if (event.triggerEvent !== "BOOKING_CREATED") return new Response(null, { status: 200 });
  if (!isRecord(event.payload)) return new Response(null, { status: 400 });
  const { metadata, uid } = event.payload;
  if (!isRecord(metadata) || !isUuid(metadata.report_key)) return new Response(null, { status: 204 });
  if (typeof uid !== "string" || uid.trim() === "") return new Response(null, { status: 400 });

  // Only the report key and a digest for deduplication cross into the store.
  const bookingHash = createHash("sha256").update(uid).digest("hex");
  const admin = adminClient();
  if (!admin) return new Response(null, { status: 503 });
  try {
    const { data, error } = await admin.rpc("record_report_call_booking", {
      p_key: metadata.report_key, p_booking_hash: bookingHash,
    });
    if (error) throw error;
    if (data === "duplicate") return new Response(null, { status: 409 });
    if (data === "recorded" || data === "unmatched") return new Response(null, { status: 204 });
  } catch {
    console.error("[cal webhook] booking event write failed");
  }
  return new Response(null, { status: 503 });
}
