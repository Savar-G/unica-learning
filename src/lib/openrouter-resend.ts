const NEVER_SENT: ReadonlySet<string> = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]);
const NOT_RUN: ReadonlySet<number> = new Set([429, 500, 502, 503]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function neverSent(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  return isObject(cause) && typeof cause.code === "string" && NEVER_SENT.has(cause.code);
}

// External (OpenRouter): a non-streaming request the client gives up on keeps running and is billed in full; only a request that failed in OpenRouter's own error envelope with no usage is free.
export function neverRan(status: number, body: unknown): boolean {
  if (!NOT_RUN.has(status) || !isObject(body) || !isObject(body.error)) return false;
  const { usage } = body;
  return usage === undefined || usage === null || (isObject(usage) && Object.values(usage).every((n) => typeof n !== "number" || n === 0));
}
