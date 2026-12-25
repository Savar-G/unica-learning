import { createHash, timingSafeEqual } from "node:crypto";

export const WEBHOOK_MAX_BYTES = 1_048_576;
export const WEBHOOK_MAX_SPANS = 256;
export const WEBHOOK_TIMEOUT_MS = 8_000;

export interface ProviderReceipt {
  workspace_id: string;
  generation_id: string;
  occurred_at: string;
  model: string;
  api_key_id: string | null;
  cost_usd: number | null;
  input_cost_usd: number | null;
  output_cost_usd: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
}

type Reason =
  | "workspace_not_set" | "secret_not_set" | "content_type" | "content_encoding"
  | "body_missing" | "body_size" | "body_timeout" | "body_unreadable" | "bad_utf8" | "bad_json" | "test_not_empty"
  | "payload_shape" | "resource_shape" | "scope_shape" | "span_shape" | "attribute_shape"
  | "service_name" | "too_many_spans" | "duplicate_key" | "value_type" | "bad_value" | "values_disagree"
  | "no_usage" | "missing_id" | "bad_id" | "missing_model" | "bad_model" | "other_workspace" | "bad_start_time"
  | "write_timeout" | "write_failed" | "all_spans_skipped" | "unexpected";

class Refused extends Error {
  constructor(readonly reason: Reason, readonly allowlistedKey?: string) { super(reason); }
}

type Obj = Record<string, unknown>;
const object = (v: unknown, reason: Reason, key?: string): Obj => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Refused(reason, key);
  return v as Obj;
};
const list = (v: unknown, reason: Reason): unknown[] => {
  if (!Array.isArray(v)) throw new Refused(reason);
  return v;
};

function attributes(v: unknown, allowed: readonly string[]): Map<string, unknown> {
  const result = new Map<string, unknown>();
  for (const item of list(v ?? [], "attribute_shape")) {
    const a = object(item, "attribute_shape");
    if (typeof a.key !== "string" || !allowed.includes(a.key)) continue;
    if (result.has(a.key)) throw new Refused("duplicate_key", a.key);
    const value = object(a.value, "value_type", a.key);
    const keys = Object.keys(value);
    if (keys.length !== 1 || !["stringValue", "intValue", "doubleValue"].includes(keys[0])) throw new Refused("value_type", a.key);
    const kind = keys[0], scalar = value[kind];
    if (kind === "stringValue" && typeof scalar !== "string") throw new Refused("value_type", a.key);
    if (kind === "doubleValue" && (typeof scalar !== "number" || !Number.isFinite(scalar))) throw new Refused("value_type", a.key);
    if (kind === "intValue" && !(typeof scalar === "string" && /^-?\d+$/.test(scalar)) &&
      !(typeof scalar === "number" && Number.isSafeInteger(scalar))) throw new Refused("value_type", a.key);
    result.set(a.key, scalar);
  }
  return result;
}

const prefix = "span.metadata.openrouter_generation.";
const allowed = [
  "gen_ai.response.id", "gen_ai.response.model", "gen_ai.request.model", "gen_ai.usage.total_cost",
  "gen_ai.usage.input_cost", "gen_ai.usage.output_cost", "gen_ai.usage.input_tokens", "gen_ai.usage.output_tokens",
  "gen_ai.usage.prompt_tokens", "gen_ai.usage.completion_tokens",
  `${prefix}workspace_id`, `${prefix}api_key_id`, `${prefix}api_key.id`, `${prefix}usage`,
];
const identity = (v: unknown, key?: string): string => {
  const s = typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? String(v) : v;
  if (typeof s !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(s)) throw new Refused("bad_value", key);
  return s;
};
const number = (v: unknown, key?: string): number | null => {
  if (v === undefined) return null;
  if (typeof v !== "number" && !(typeof v === "string" && /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(v))) throw new Refused("bad_value", key);
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n >= 1_000_000) throw new Refused("bad_value", key);
  if (n === 0 && typeof v === "string" && /[1-9]/.test(v.split(/[eE]/)[0])) throw new Refused("bad_value", key);
  return n;
};
const tokens = (v: unknown, key?: string): number | null => {
  if (v === undefined) return null;
  if (typeof v !== "number" && !(typeof v === "string" && /^\d+$/.test(v))) throw new Refused("bad_value", key);
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0 || n > 2_147_483_647) throw new Refused("bad_value", key);
  return n;
};
function same<T>(a: T | null, b: T | null, key: string): T | null {
  if (a !== null && b !== null && a !== b) throw new Refused("values_disagree", key);
  return a ?? b;
}

// External (OpenRouter OTLP Broadcast): mixes generation spans with provider attempt/timing spans and arbitrary parentSpanId values, so identify billable generations by gen_ai.response.id and usage totals.
export function parseProviderReceipts(payload: unknown, workspaceId: string, seen: { spans?: number } = {}): ProviderReceipt[] {
  const workspace = identity(workspaceId);
  const receipts: ProviderReceipt[] = [];
  seen.spans = 0;
  for (const resource of list(object(payload, "payload_shape").resourceSpans, "payload_shape")) {
    const r = object(resource, "resource_shape");
    const service = attributes(object(r.resource, "resource_shape").attributes, ["service.name"]).get("service.name");
    if (service !== "openrouter") throw new Refused("service_name");
    for (const scope of list(r.scopeSpans, "scope_shape")) {
      for (const span of list(object(scope, "scope_shape").spans, "scope_shape")) {
        if (++seen.spans > WEBHOOK_MAX_SPANS) throw new Refused("too_many_spans");
        const s = object(span, "span_shape");
        const a = attributes(s.attributes, allowed);
        const id = a.get("gen_ai.response.id");
        const hasCost = a.has("gen_ai.usage.total_cost") || a.has(`${prefix}usage`);
        if (id === undefined && !hasCost) continue;
        if (!hasCost && !["gen_ai.usage.input_tokens", "gen_ai.usage.output_tokens",
          "gen_ai.usage.prompt_tokens", "gen_ai.usage.completion_tokens"].some((key) => a.has(key))) throw new Refused("no_usage");
        if (typeof id !== "string" || !/^gen-[a-zA-Z0-9_-]{1,196}$/.test(id)) throw new Refused(id === undefined ? "missing_id" : "bad_id");
        const model = a.get("gen_ai.response.model") ?? a.get("gen_ai.request.model");
        if (typeof model !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_./:@+~-]{0,199}$/.test(model)) throw new Refused(model === undefined ? "missing_model" : "bad_model");
        const suppliedWorkspace = a.get(`${prefix}workspace_id`);
        if (suppliedWorkspace !== undefined && identity(suppliedWorkspace, `${prefix}workspace_id`) !== workspace) throw new Refused("other_workspace");
        const nano = s.startTimeUnixNano;
        if (typeof nano !== "string" || !/^\d{1,20}$/.test(nano)) throw new Refused("bad_start_time");
        const ms = Number(BigInt(nano) / BigInt(1_000_000));
        if (ms < Date.UTC(2020, 0, 1) || ms >= Date.UTC(2100, 0, 1)) throw new Refused("bad_start_time");
        const checked = <T>(check: (v: unknown, key: string) => T, key: string) => check(a.get(key), key);
        const optionalIdentity = (v: unknown, key: string) => v === undefined ? null : identity(v, key);
        receipts.push({
          workspace_id: workspace, generation_id: id, occurred_at: new Date(ms).toISOString(), model,
          api_key_id: same(checked(optionalIdentity, `${prefix}api_key_id`), checked(optionalIdentity, `${prefix}api_key.id`), `${prefix}api_key_id`),
          cost_usd: same(checked(number, "gen_ai.usage.total_cost"), checked(number, `${prefix}usage`), "gen_ai.usage.total_cost"),
          input_cost_usd: checked(number, "gen_ai.usage.input_cost"), output_cost_usd: checked(number, "gen_ai.usage.output_cost"),
          input_tokens: same(checked(tokens, "gen_ai.usage.input_tokens"), checked(tokens, "gen_ai.usage.prompt_tokens"), "gen_ai.usage.input_tokens"),
          output_tokens: same(checked(tokens, "gen_ai.usage.output_tokens"), checked(tokens, "gen_ai.usage.completion_tokens"), "gen_ai.usage.output_tokens"),
        });
      }
    }
  }
  return receipts;
}

export function webhookAuthorized(header: string | null, secret: string): boolean {
  // External (Node.js crypto): SHA-256 hash both operands to equal 32-byte lengths because timingSafeEqual throws on mismatched lengths and to avoid leaking secret length.
  if (!secret || secret.length < 32 || secret.length > 512) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(header ?? ""), digest(`Bearer ${secret}`));
}

async function boundedBody(request: Request, signal: AbortSignal): Promise<string> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > WEBHOOK_MAX_BYTES)) throw new Refused("body_size");
  if (!request.body) throw new Refused("body_missing");
  const reader = request.body.getReader();
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > WEBHOOK_MAX_BYTES) throw new Refused("body_size");
      chunks.push(value);
    }
    try { return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)); } catch { throw new Refused("bad_utf8"); }
  } catch (error) {
    if (error instanceof Refused) throw error;
    throw new Refused(signal.aborted ? "body_timeout" : "body_unreadable");
  } finally {
    signal.removeEventListener("abort", abort);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export interface WebhookOptions {
  secret?: string;
  workspaceId?: string;
  write: (rows: ProviderReceipt[], signal: AbortSignal) => Promise<void>;
}

export async function receiveProviderUsage(request: Request, options: WebhookOptions): Promise<Response> {
  const response = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });
  const seen: { spans?: number } = {};
  const logged = (status: number, reason: Reason, allowlistedKey?: string) => {
    console.error(`[openrouter-usage] ${reason}${seen.spans === undefined ? "" : ` spans=${seen.spans}`}${allowlistedKey ? ` key=${allowlistedKey}` : ""}`);
    return response(status);
  };
  if (!options.workspaceId) return logged(503, "workspace_not_set");
  if (!options.secret) return logged(503, "secret_not_set");
  // External (public internet): anyone can cause a 401, so it is never logged.
  if (!webhookAuthorized(request.headers.get("authorization"), options.secret)) return response(401);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return logged(415, "content_type");
  if (request.headers.has("content-encoding")) return logged(415, "content_encoding");
  const signal = AbortSignal.timeout(WEBHOOK_TIMEOUT_MS);
  let rows: ProviderReceipt[];
  try {
    const text = await boundedBody(request, signal);
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new Refused("bad_json"); }
    // External (OpenRouter): webhook Test Connection sends an empty OTLP export that must authenticate and succeed.
    if (request.headers.get("x-test-connection") === "true") {
      const o = object(body, "payload_shape");
      if (Object.keys(o).some((k) => k !== "resourceSpans") || (o.resourceSpans !== undefined && list(o.resourceSpans, "payload_shape").length !== 0)) throw new Refused("test_not_empty");
      return response(204);
    }
    rows = parseProviderReceipts(body, options.workspaceId, seen);
  } catch (error) {
    return error instanceof Refused ? logged(400, error.reason, error.allowlistedKey) : logged(400, "unexpected");
  }
  if (!rows.length) return logged(204, "all_spans_skipped");
  try {
    await options.write(rows, signal);
    return response(204);
  } catch { return logged(503, signal.aborted ? "write_timeout" : "write_failed"); }
}
