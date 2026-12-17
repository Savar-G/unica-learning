import { parseDeliveryEvent, verifySignature } from "@/lib/resend-webhook";
import { adminClient } from "@/lib/supabase-auth";

// External (Resend / Svix): retries webhook deliveries until a 2xx response is returned, so ignored event types return 2xx while transient errors return 500.

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[resend-webhook] RESEND_WEBHOOK_SECRET is not set");
    return new Response(null, { status: 503 });
  }
  // External (Svix / Resend): HMAC signatures cover exact raw bytes, so read the request body as text before JSON parsing.
  const body = await request.text();
  const headers = { id: request.headers.get("svix-id"), timestamp: request.headers.get("svix-timestamp"), signature: request.headers.get("svix-signature") };
  if (!verifySignature(secret, headers, body, Date.now())) return new Response(null, { status: 401 });

  let event;
  try {
    event = parseDeliveryEvent(body, Date.now());
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!event) return new Response(null, { status: 204 });

  const admin = adminClient();
  if (!admin) return new Response(null, { status: 503 });
  const { error } = await admin.from("email_events").upsert(
    { webhook_id: headers.id!.slice(0, 100), email_id: event.emailId, type: event.type, occurred_at: event.occurredAt, detail: event.detail },
    { onConflict: "webhook_id", ignoreDuplicates: true },
  );
  if (error) {
    console.error("[resend-webhook] event not kept; Resend sends it again", event.type, error.message);
    return new Response(null, { status: 500 });
  }
  return new Response(null, { status: 204 });
}
