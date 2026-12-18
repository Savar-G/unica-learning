import { createHmac, timingSafeEqual } from "node:crypto";

// External (Svix / Resend): signs '<svix-id>.<svix-timestamp>.<raw body>' with base64 HMAC-SHA256 using the base64-decoded whsec_ key.

export const TOLERANCE_MS = 5 * 60_000;

export interface SvixHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

export function verifySignature(secret: string, headers: SvixHeaders, body: string, now: number): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now - Number(timestamp) * 1000) > TOLERANCE_MS) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  if (key.length === 0) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export const DELIVERY_TYPES = ["delivered", "delivery_delayed", "bounced", "complained", "failed", "suppressed"] as const;
export type DeliveryType = (typeof DELIVERY_TYPES)[number];

export interface DeliveryEvent {
  type: DeliveryType;
  emailId: string;
  occurredAt: string;
  detail: string | null;
}

export const hideAddresses = (s: string) => s.replace(/[^\s<>()"',;:]+@[^\s<>()"',;:]+/g, "[address]");

const text = (v: unknown) => (typeof v === "string" ? v : null);

export function parseDeliveryEvent(body: string, now: number): DeliveryEvent | null {
  const event = JSON.parse(body) as { type?: unknown; created_at?: unknown; data?: Record<string, unknown> };
  const type = text(event.type)?.replace(/^email\./, "");
  if (!type || !(DELIVERY_TYPES as readonly string[]).includes(type)) return null;
  const data = event.data ?? {};
  const emailId = text(data.email_id);
  if (!emailId) return null;
  const at = Date.parse(text(event.created_at) ?? text(data.created_at) ?? "");
  const bounce = data.bounce as { type?: unknown; subType?: unknown; message?: unknown } | undefined;
  const failed = data.failed as { reason?: unknown } | undefined;
  const reason = bounce
    ? [text(bounce.type), text(bounce.subType)].filter(Boolean).join(", ") + (text(bounce.message) ? `: ${text(bounce.message)}` : "")
    : text(failed?.reason);
  return {
    type: type as DeliveryType,
    emailId: emailId.slice(0, 100),
    occurredAt: new Date(Number.isNaN(at) ? now : at).toISOString(),
    detail: reason ? hideAddresses(reason).slice(0, 500) : null,
  };
}
