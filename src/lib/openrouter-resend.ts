const NEVER_SENT: ReadonlySet<string> = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]);
const NOT_RUN: ReadonlySet<number> = new Set([429, 500, 502, 503]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function showsGeneration(v: unknown): boolean {
  if (typeof v === "string") { try { return showsGeneration(JSON.parse(v)); } catch { return false; } }
  return v !== null && typeof v === "object" && Object.entries(v).some(([k, x]) => ["id", "generation_id", "generationId", "usage", "choices"].includes(k) || showsGeneration(x));
}

const allZero = (v: unknown): boolean => (typeof v === "object" && v !== null ? Object.values(v).every(allZero) : typeof v !== "number" || v === 0);

export function neverSent(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  return isObject(cause) && typeof cause.code === "string" && NEVER_SENT.has(cause.code);
}

// External (OpenRouter): a non-streaming request the client gives up on keeps running and is billed in full; only a request that failed in OpenRouter's own error envelope with no usage is free.
export function neverRan(status: number, body: unknown): boolean {
  if (!NOT_RUN.has(status) || !isObject(body) || !isObject(body.error)) return false;
  const { usage, ...rest } = body;
  return !showsGeneration(rest) && (usage === undefined || usage === null || (isObject(usage) && usage.cost === 0 && allZero(usage)));
}
