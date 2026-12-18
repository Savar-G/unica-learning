import type { AttemptV2Error } from "./types";

export const V2_BODY_MAX = 4096;
export const FORBIDDEN_START_KEYS = ["firstName", "first_name", "childName", "child_name", "name", "email", "parentEmail"] as const;

export type Parsed<T> = { ok: true; value: T } | AttemptV2Error;
const bad = (message: string): AttemptV2Error => ({ ok: false, code: "bad_request", status: 400, message });

// External (PostgreSQL): UTF-8 text columns reject NUL bytes (\u0000).
export const hasNul = (value: string): boolean => value.includes("\0");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isAttemptId = (value: string): boolean => UUID.test(value);

export function parseJsonBody(raw: string): Parsed<Record<string, unknown>> {
  if (raw.length > V2_BODY_MAX) return { ok: false, code: "bad_request", status: 413, message: "The request is too big." };
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return bad("The request must be a JSON object.");
    return { ok: true, value: value as Record<string, unknown> };
  } catch {
    return bad("The request is not valid JSON.");
  }
}

export function parseStartBody(body: Record<string, unknown>): Parsed<{ grade: unknown }> {
  const pii = FORBIDDEN_START_KEYS.filter((key) => Object.hasOwn(body, key));
  if (pii.length > 0) return bad(`Do not send ${pii.join(", ")}: the test keeps only the grade until a parent signs in.`);
  const extra = Object.keys(body).filter((key) => key !== "grade");
  if (extra.length > 0) return bad(`Unknown field: ${extra.join(", ")}.`);
  return { ok: true, value: { grade: body.grade } };
}

export function attemptTokenOf(headers: Headers): string | null {
  const bearer = /^Bearer\s+(\S+)$/i.exec(headers.get("authorization") ?? "");
  const token = bearer?.[1] ?? headers.get("x-attempt-token")?.trim() ?? "";
  return token.length > 0 && token.length <= 200 ? token : null;
}

const NO_STORE = { "cache-control": "no-store" };
export const v2Json = (body: unknown, status = 200): Response => Response.json(body, { status, headers: NO_STORE });
export const v2Error = (error: AttemptV2Error): Response => v2Json({ error: error.code, message: error.message }, error.status);
export const v2Closed = (): Response => v2Json({ error: "not_found" }, 404);

export async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > V2_BODY_MAX) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > V2_BODY_MAX) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export const bodyTooBig = (): AttemptV2Error => ({ ok: false, code: "bad_request", status: 413, message: "The request is too big." });

export async function readJsonBody(request: Request): Promise<Parsed<Record<string, unknown>>> {
  const raw = await readBody(request);
  return raw === null ? bodyTooBig() : parseJsonBody(raw);
}
