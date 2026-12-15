// Only a confirmed provider refusal releases a hold. The store independently checks the transport body.
import type { MarkingFailure } from "@/lib/scan-marking";
import { cleanOpenRouterErrorEnvelope } from "@/lib/scan-marking-comparison";

/** The longest error body kept as evidence (the database refuses a longer one too). */
export const MAX_EVIDENCE_CHARS = 20_000;
/** RFC 7231 IMF-fixdate, the only HTTP-date form read here: "Sun, 06 Nov 1994 08:49:37 GMT". */
const IMF_FIXDATE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
/** Retry-After as whole delay seconds or an IMF-fixdate, in ms from `now`; null for anything else (the default wait). */
function retryAfterMs(value: string | null, now: number): number | null {
  const text = value?.trim() ?? "";
  if (/^\d{1,6}$/.test(text)) return Number(text) * 1000;
  if (!IMF_FIXDATE.test(text)) return null;
  const at = Date.parse(text);
  // The date must be a real one: its weekday and day, printed back, give the same text.
  return Number.isFinite(at) && new Date(at).toUTCString() === text ? Math.max(0, at - now) : null;
}

const IN_FLIGHT_BACKOFF_MS = 120_000;
const CREDIT_BACKOFF_MS = 3_600_000;

function creditBackoff(envelope: unknown, headers: Headers, now: number): number | null {
  const { metadata } = (envelope as { error: { metadata?: {
    limit_source?: unknown; reason?: unknown; headers?: Record<string, unknown>;
  } } }).error;
  const bodyDelay = metadata?.headers?.["Retry-After"];
  const hinted = retryAfterMs(headers.get("retry-after"), now) ??
    retryAfterMs(typeof bodyDelay === "string" ? bodyDelay : null, now) ?? 0;
  if (metadata?.limit_source === "openrouter_in_flight_budget" && metadata.reason === "in_flight_budget_exhausted") {
    return Math.max(IN_FLIGHT_BACKOFF_MS, hinted);
  }
  if (metadata?.limit_source === "openrouter_credits" || metadata?.limit_source === "openrouter_key_limit") {
    return Math.max(CREDIT_BACKOFF_MS, hinted);
  }
  return null;
}

/** Read only HTTP refusals whose envelopes have no sign of a billed generation. */
export function markingFailure(status: number, body: string, headers: Headers, now = Date.now()): MarkingFailure | null {
  // The store checks the body again; one too long to send it is not clean.
  if ((status !== 429 && status !== 402) || body.length > MAX_EVIDENCE_CHARS) return null;
  let envelope: unknown;
  try { envelope = JSON.parse(body); } catch { return null; }
  if (!cleanOpenRouterErrorEnvelope(envelope, status)) return null;
  const evidence = { status, body };
  if (status === 429) return { kind: "rate-limit", retryAfterMs: retryAfterMs(headers.get("retry-after"), now), evidence };
  const wait = creditBackoff(envelope, headers, now);
  return wait === null ? null : { kind: "credit-limit", retryAfterMs: wait, evidence };
}
